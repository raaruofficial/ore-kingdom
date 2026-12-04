package com.raaru.orekingdom

import com.raaru.orekingdom.util.SiwsMessage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * The SIWS text is a wire contract: the host re-derives the canonical
 * message from its parsed fields and verifies the signature against
 * those bytes. These tests pin the exact canonical shape (mirroring
 * @solana/wallet-standard-util's createSignInMessageText) so a casual
 * edit to the builder fails loudly here instead of as "sign-in broken"
 * against the production host.
 */
class SiwsMessageTest {

    @Test
    fun canonicalShape() {
        val text = SiwsMessage.buildText(
            address = "FRShnxX7exampleaddress1111111111111111111",
            issuedAt = "2026-11-02T00:00:00Z"
        )
        val expected = "orekingdom.137-184-143-128.sslip.io wants you to sign in with your Solana account:\n" +
            "FRShnxX7exampleaddress1111111111111111111\n\n" +
            "Your forum name is your wallet. Everything you do here is " +
            "permanently linkable to your on-chain finances\n\n" +
            "URI: https://orekingdom.137-184-143-128.sslip.io\n" +
            "Version: 1\n" +
            "Chain ID: mainnet\n" +
            "Issued At: 2026-11-02T00:00:00Z"
        assertEquals(expected, text)
    }

    @Test
    fun noTrailingNewline() {
        // The parse regex tolerates trailing newlines, but the derived
        // canonical text has none — signed bytes must match it exactly.
        val text = SiwsMessage.buildText("FRShnxX7exampleaddress1111111111111111111", "2026-11-02T00:00:00Z")
        assertFalse(text.endsWith("\n"))
    }

    @Test
    fun actionBoundShape() {
        // B-6: a proof for an action carries Expiration Time and
        // Request ID in canonical positions — Expiration Time directly
        // after Issued At, Request ID after it — matching the field
        // order createSignInMessageText re-derives on the host.
        val text = SiwsMessage.buildText(
            address = "FRShnxX7exampleaddress1111111111111111111",
            action = "createThread",
            issuedAt = "2026-11-02T00:00:00Z",
            expirationTime = "2026-11-02T00:05:00Z"
        )
        val expected = "orekingdom.137-184-143-128.sslip.io wants you to sign in with your Solana account:\n" +
            "FRShnxX7exampleaddress1111111111111111111\n\n" +
            "Your forum name is your wallet. Everything you do here is " +
            "permanently linkable to your on-chain finances\n\n" +
            "URI: https://orekingdom.137-184-143-128.sslip.io\n" +
            "Version: 1\n" +
            "Chain ID: mainnet\n" +
            "Issued At: 2026-11-02T00:00:00Z\n" +
            "Expiration Time: 2026-11-02T00:05:00Z\n" +
            "Request ID: createThread"
        assertEquals(expected, text)
    }

    @Test
    fun nonceRidesInCanonicalPosition() {
        // Phase 3 (m-2): the nonce sits after Chain ID and before
        // Issued At — the position the host's canonical
        // re-serialization derives. Any other position fails the
        // host's byte-equality check.
        val text = SiwsMessage.buildText(
            address = "FRShnxX7exampleaddress1111111111111111111",
            action = "createThread",
            issuedAt = "2026-11-02T00:00:00Z",
            expirationTime = "2026-11-02T00:05:00Z",
            nonce = "abc123nonce"
        )
        assertTrue(text.contains("Chain ID: mainnet\nNonce: abc123nonce\nIssued At: 2026-11-02T00:00:00Z\n"))
    }

    @Test
    fun builtProofsCarryFreshNonces() {
        // The default build (what the ViewModel signs) always carries
        // a nonce, and two builds never share one — a consumed proof
        // can therefore never shadow the next proof for the action.
        val a = String(SiwsMessage.build("FRShnxX7exampleaddress1111111111111111111", "createThread"), Charsets.UTF_8)
        val b = String(SiwsMessage.build("FRShnxX7exampleaddress1111111111111111111", "createThread"), Charsets.UTF_8)
        val nonceA = a.substringAfter("Nonce: ").substringBefore("\n")
        val nonceB = b.substringAfter("Nonce: ").substringBefore("\n")
        assertTrue(nonceA.isNotEmpty() && nonceB.isNotEmpty())
        assertTrue(nonceA != nonceB)
    }

    @Test
    fun boundProofExpiryDefaultsToTheFreshnessWindow() {
        // No explicit expiry: the builder stamps issuedAt + the host's
        // 5-minute freshness window, so the proof's expiry and its
        // freshness lapse together (B-6 shape, SiwsMessage docs).
        val text = SiwsMessage.buildText(
            address = "FRShnxX7exampleaddress1111111111111111111",
            action = "getCatchUp",
            issuedAt = "2026-11-02T00:00:00Z"
        )
        assertTrue(text.contains("\nExpiration Time: 2026-11-02T00:05:00Z\n"))
        assertTrue(text.endsWith("Request ID: getCatchUp"))
    }

    @Test
    fun builtProofIsFreshBoundAndShortLived() {
        // The default build (what the ViewModel signs): Issued At is
        // now, Request ID names the action, and the Expiration Time is
        // exactly PROOF_TTL_SECONDS after the Issued At.
        val before = Instant.now()
        val text = String(
            SiwsMessage.build("FRShnxX7exampleaddress1111111111111111111", "advanceCatchUp"),
            Charsets.UTF_8
        )
        val after = Instant.now()
        val issuedAt = Instant.parse(
            text.substringAfter("Issued At: ").substringBefore("\n")
        )
        val expiration = Instant.parse(
            text.substringAfter("Expiration Time: ").substringBefore("\n")
        )
        assertTrue(issuedAt >= before && issuedAt <= after)
        assertEquals(
            SiwsMessage.PROOF_TTL_SECONDS,
            expiration.epochSecond - issuedAt.epochSecond
        )
        assertTrue(text.endsWith("Request ID: advanceCatchUp"))
    }

    @Test
    fun disclosureIsVerbatim() {
        assertEquals(
            "Your forum name is your wallet. Everything you do here is " +
                "permanently linkable to your on-chain finances",
            SiwsMessage.DISCLOSURE
        )
    }
}
