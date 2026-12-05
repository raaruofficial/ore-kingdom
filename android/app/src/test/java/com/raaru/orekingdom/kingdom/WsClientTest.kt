package com.raaru.orekingdom.kingdom

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * WsClient before any connection exists (C-25): the unconnected
 * surface — no socket, no output — must report closed, refuse
 * sends, and tolerate close. Skeleton + listener supervisor-authored;
 * the test methods are dictated units (see the T4 run artefacts).
 */
class WsClientTest {

    private object NoOpListener : WsClient.Listener {
        override fun onOpen() = Unit
        override fun onMessage(text: String) = Unit
        override fun onClosed(reason: String) = Unit
        override fun onFailure(error: Exception) = Unit
    }

    @Test
    fun freshClientIsNotOpen() {
        val client = WsClient("ws://localhost:9/never", listener = NoOpListener)
        assertFalse(client.isOpen)
    }

    @Test
    fun sendBeforeAnyConnectionReturnsFalse() {
        val client = WsClient("ws://localhost:9/never", listener = NoOpListener)
        assertFalse(client.send("hello"))
    }

    @Test
    fun closeBeforeAnyConnectionIsHarmlessAndIdempotent() {
        val client = WsClient("ws://localhost:9/never", listener = NoOpListener)
        client.close()
        client.close()
        assertFalse(client.isOpen)
    }

    /**
     * The send contract after the main-thread fix: send() called from
     * an arbitrary caller thread (on Android: the main thread, where
     * a direct socket write throws NetworkOnMainThreadException)
     * queues the frame to the client's writer thread and the peer
     * receives it intact, in order. Exercises the real client against
     * a real socket peer performing the RFC 6455 upgrade.
     */
    @Test
    fun sendFromCallerThreadDeliversFrameToPeer() {
        val server = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
        val received = LinkedBlockingQueue<String>()
        Thread {
            try {
                val peer = server.accept()
                val input = BufferedInputStream(peer.getInputStream())
                val out = BufferedOutputStream(peer.getOutputStream())
                // Read the upgrade request byte-wise to the blank line.
                val request = StringBuilder()
                var window = 0
                while (true) {
                    val b = input.read()
                    if (b < 0) break
                    request.append(b.toChar())
                    window = (window shl 8) or b
                    if (window == 0x0D0A0D0A) break
                }
                val key = Regex("Sec-WebSocket-Key: (\\S+)").find(request)?.groupValues?.get(1)
                    ?: error("no Sec-WebSocket-Key in the upgrade request")
                val accept = Base64.getEncoder().encodeToString(
                    MessageDigest.getInstance("SHA-1")
                        .digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray(Charsets.US_ASCII)),
                )
                val crlf = String.fromCharCode(13, 10)
                out.write(
                    ("HTTP/1.1 101 Switching Protocols" + crlf +
                        "Upgrade: websocket" + crlf +
                        "Connection: Upgrade" + crlf +
                        "Sec-WebSocket-Accept: " + accept + crlf + crlf).toByteArray(Charsets.US_ASCII),
                )
                out.flush()
                val assembler = WsFrameAssembler()
                val chunk = ByteArray(4096)
                while (true) {
                    val read = input.read(chunk)
                    if (read < 0) break
                    for (frame in assembler.feed(chunk, 0, read)) {
                        if (frame is WsFrame.Text) received.put(frame.text)
                    }
                }
            } catch (_: Exception) {
                // Peer went away; the assertions carry the verdict.
            }
        }.apply { isDaemon = true; start() }

        val opened = CountDownLatch(1)
        val client = WsClient(
            "ws://127.0.0.1:${server.localPort}/ws",
            listener = object : WsClient.Listener {
                override fun onOpen() {
                    opened.countDown()
                }

                override fun onMessage(text: String) = Unit
                override fun onClosed(reason: String) = Unit
                override fun onFailure(error: Exception) = Unit
            },
        )
        Thread { client.run() }.apply { isDaemon = true; start() }
        try {
            assertTrue("the upgrade completes", opened.await(5, TimeUnit.SECONDS))
            assertTrue("send() accepts the frame once open", client.send("hello-oracle"))
            assertEquals("hello-oracle", received.poll(5, TimeUnit.SECONDS))
            assertTrue(client.send("second-frame"))
            assertEquals("second-frame", received.poll(5, TimeUnit.SECONDS))
        } finally {
            client.close()
            runCatching { server.close() }
        }
    }

    /**
     * P2 follow-on (2026-12-04 surface proof): a peer that accepts the
     * TCP connection and then never speaks must FAIL the attempt
     * within the handshake timeout — the pre-fix client parked the
     * transport's single reconnect loop on an unbounded read (a real
     * ~176s stall in the emulator proof). On the old code this test
     * never sees onFailure and fails its await.
     */
    @Test
    fun stalledUpgradeFailsFastInsteadOfParkingTheReconnectLoop() {
        val server = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
        val accepted = AtomicReference<Socket?>()
        Thread {
            try {
                accepted.set(server.accept())
            } catch (_: Exception) {
            }
            // Hold the accepted socket open and silent.
            Thread.sleep(10_000)
        }.apply { isDaemon = true; start() }
        val failure = CountDownLatch(1)
        val client = WsClient(
            "ws://127.0.0.1:${server.localPort}/ws",
            listener = object : WsClient.Listener {
                override fun onOpen() = Unit
                override fun onMessage(text: String) = Unit
                override fun onClosed(reason: String) = Unit
                override fun onFailure(error: Exception) {
                    failure.countDown()
                }
            },
            connectTimeoutMs = 2_000,
            handshakeTimeoutMs = 500,
        )
        Thread { client.run() }.apply { isDaemon = true; start() }
        try {
            assertTrue(
                "a silent peer must fail the attempt, not park it",
                failure.await(5, TimeUnit.SECONDS),
            )
        } finally {
            runCatching { accepted.get()?.close() }
            runCatching { server.close() }
        }
    }
}
