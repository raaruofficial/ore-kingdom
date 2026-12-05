package com.raaru.orekingdom.kingdom

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CountDownLatch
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
