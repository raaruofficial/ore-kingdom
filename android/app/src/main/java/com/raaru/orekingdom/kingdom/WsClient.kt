package com.raaru.orekingdom.kingdom

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.Executors
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * The host's single websocket connection (CONTRACT.md §1: one connection
 * per device, authenticated at upgrade). Blocking socket on its own
 * thread; [KingdomTransport] owns reconnect/backoff policy — this class
 * only connects, speaks, and reports. No third-party websocket library:
 * the framing is [WsCodec]'s.
 */
class WsClient(
    private val url: String,
    private val headers: Map<String, String> = emptyMap(),
    private val listener: Listener,
    private val connectTimeoutMs: Int = DEFAULT_CONNECT_TIMEOUT_MS,
    private val handshakeTimeoutMs: Int = DEFAULT_HANDSHAKE_TIMEOUT_MS,
) {
    companion object {
        const val DEFAULT_CONNECT_TIMEOUT_MS = 10_000
        const val DEFAULT_HANDSHAKE_TIMEOUT_MS = 15_000
    }
    interface Listener {
        fun onOpen()
        fun onMessage(text: String)
        fun onClosed(reason: String)
        fun onFailure(error: Exception)
    }

    private val random = SecureRandom()
    private val writeLock = Any()

    @Volatile private var socket: Socket? = null
    @Volatile private var output: BufferedOutputStream? = null
    @Volatile private var closedByUs = false
    @Volatile private var opened = false

    /**
     * All post-handshake writes run on this single writer thread —
     * NEVER on the caller's thread. Root cause of the in-app posting
     * defect (pinned by the 2026-12-04 instrumented proof): callers
     * (the session, the composer) live on the Android main thread,
     * where the platform's network policy throws
     * NetworkOnMainThreadException for socket writes; the old
     * sendFrame caught that exception and returned false, so every
     * subscribe/send/typing frame died silently while the socket —
     * connected and read on its own IO thread — looked healthy.
     * FIFO single thread: frame order is preserved exactly.
     */
    private val writeExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "kingdom-ws-writer").apply { isDaemon = true }
    }

    val isOpen: Boolean get() = opened && socket?.isConnected == true && socket?.isClosed == false && output != null

    /** Blocking connect + read loop. Call on a background thread; returns when the connection ends. */
    fun run() {
        var failure: Exception? = null
        var closeReason = "closed"
        try {
            val uri = URI(url)
            val secure = uri.scheme == "wss" || uri.scheme == "https"
            val port = when {
                uri.port > 0 -> uri.port
                secure -> 443
                else -> 80
            }
            val host = uri.host ?: throw IllegalArgumentException("websocket url has no host: $url")
            val path = (uri.rawPath?.takeIf { it.isNotEmpty() } ?: "/") +
                (uri.rawQuery?.let { "?$it" } ?: "")
            // Bounded connect + upgrade (P2 follow-on, found by the
            // 2026-12-04 surface proof): the previous form —
            // Socket(host, port) with no timeouts anywhere — let a
            // single stalled connect/handshake park the transport's
            // one reconnect loop for minutes (kernel SYN retries ran
            // ~176s in the proof while HTTP on the same host answered
            // in milliseconds; Caddy logged no /ws attempt for the
            // whole window). A dead path must FAIL the attempt so the
            // loop's backoff policy stays in charge.
            val sock = if (secure) {
                SSLSocketFactory.getDefault().createSocket()
            } else {
                Socket()
            }
            try {
                sock.connect(InetSocketAddress(host, port), connectTimeoutMs)
                // The TLS handshake + the 101 response must complete
                // promptly; a peer (or path) that accepts and then
                // goes silent fails this attempt instead of parking
                // it. Cleared once the socket is open — the read
                // loop's blocking reads are the live state.
                sock.soTimeout = handshakeTimeoutMs
                if (sock is SSLSocket) sock.startHandshake()
            } catch (e: Exception) {
                try { sock.close() } catch (_: Exception) {
                }
                throw e
            }
            socket = sock
            val input = BufferedInputStream(sock.getInputStream())
            val out = BufferedOutputStream(sock.getOutputStream())
            output = out

            val keyBytes = ByteArray(16).also { random.nextBytes(it) }
            val key = Base64.getEncoder().encodeToString(keyBytes)
            val request = buildString {
                append("GET ").append(path).append(" HTTP/1.1\r\n")
                append("Host: ").append(host).append(':').append(port).append("\r\n")
                append("Upgrade: websocket\r\n")
                append("Connection: Upgrade\r\n")
                append("Sec-WebSocket-Key: ").append(key).append("\r\n")
                append("Sec-WebSocket-Version: 13\r\n")
                headers.forEach { (name, value) -> append(name).append(": ").append(value).append("\r\n") }
                append("\r\n")
            }
            synchronized(writeLock) {
                out.write(request.toByteArray(Charsets.US_ASCII))
                out.flush()
            }
            val statusLine = readHttpLine(input)
                ?: throw IllegalStateException("websocket upgrade: no response")
            if (!statusLine.contains(" 101")) {
                // Drain the response headers before failing.
                while (true) {
                    val line = readHttpLine(input) ?: break
                    if (line.isEmpty()) break
                }
                throw IllegalStateException("websocket upgrade refused: $statusLine")
            }
            while (true) {
                val line = readHttpLine(input) ?: throw IllegalStateException("websocket upgrade truncated")
                if (line.isEmpty()) break
            }

            sock.soTimeout = 0
            opened = true
            listener.onOpen()
            val assembler = WsFrameAssembler()
            val chunk = ByteArray(16 * 1024)
            while (true) {
                val read = input.read(chunk)
                if (read < 0) break
                if (read == 0) continue
                for (frame in assembler.feed(chunk, 0, read)) {
                    when (frame) {
                        is WsFrame.Text -> listener.onMessage(frame.text)
                        is WsFrame.Ping -> writeFrameNow(WsCodec.OP_PONG, frame.payload)
                        is WsFrame.Close -> {
                            closeReason = "server close ${frame.code} ${frame.reason}".trim()
                            return
                        }
                        else -> Unit // binary + pong: no contract traffic uses them
                    }
                }
            }
        } catch (e: Exception) {
            failure = e
        } finally {
            opened = false
            writeExecutor.shutdown()
            try { socket?.close() } catch (_: Exception) {
            }
            socket = null
            output = null
        }
        if (closedByUs) {
            listener.onClosed("closed locally")
        } else if (failure != null) {
            listener.onFailure(failure)
        } else {
            listener.onClosed(closeReason)
        }
    }

    /**
     * Queues one text frame for the writer thread (see [writeExecutor]
     * for why the write must not happen here). Returns false when the
     * connection is not open; true means the frame is queued in
     * order. A write that fails on the writer thread closes the
     * socket, which surfaces the failure through the read loop and
     * the listener — a broken pipe can no longer fail silently.
     */
    fun send(text: String): Boolean {
        if (!isOpen) return false
        val payload = text.toByteArray(Charsets.UTF_8)
        return try {
            writeExecutor.execute {
                if (!writeFrameNow(WsCodec.OP_TEXT, payload)) {
                    try { socket?.close() } catch (_: Exception) {
                    }
                }
            }
            true
        } catch (_: Exception) {
            false // writer already shut down: the client is closing
        }
    }

    /** Direct blocking write — background threads only (read loop, writer). */
    private fun writeFrameNow(opcode: Int, payload: ByteArray): Boolean {
        val out = output ?: return false
        val maskKey = ByteArray(4).also { random.nextBytes(it) }
        val frame = WsCodec.encodeFrame(opcode, payload, maskKey)
        return try {
            synchronized(writeLock) {
                out.write(frame)
                out.flush()
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    fun close() {
        closedByUs = true
        opened = false
        if (output != null) {
            writeFrameNow(WsCodec.OP_CLOSE, byteArrayOf(0x03, 0xE8.toByte()))
        }
        try { socket?.close() } catch (_: Exception) {
        }
    }

    /** Reads one CRLF-terminated line from the upgrade response (headers are ASCII). */
    private fun readHttpLine(input: BufferedInputStream): String? {
        val sb = StringBuilder()
        var prev = -1
        while (true) {
            val b = input.read()
            if (b < 0) return if (sb.isEmpty()) null else sb.toString()
            if (prev == '\r'.code && b == '\n'.code) {
                return sb.substring(0, sb.length - 1)
            }
            sb.append(b.toChar())
            prev = b
        }
    }
}
