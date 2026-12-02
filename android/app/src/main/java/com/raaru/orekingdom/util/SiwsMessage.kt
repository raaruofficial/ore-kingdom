package com.raaru.orekingdom.util

import java.time.Instant

/**
 * Builds the Sign-In With Solana message the Ore Kingdom host verifies.
 *
 * The host's `authenticateSiws` (bundle actions.ts) runs the
 * wallet-standard `verifySignIn` over the parsed message: it re-derives
 * the canonical message text from the parsed fields
 * (`createSignInMessageText`) and checks the signature against THOSE
 * bytes. So the text built here must be byte-identical to the canonical
 * form — same field order, same separators — or verification fails with
 * no server-side detail. This builder mirrors `createSignInMessageText`
 * from @solana/wallet-standard-util exactly:
 *
 *   ${domain} wants you to sign in with your Solana account:\n
 *   ${address}[\n\n${statement}][\n\nURI: ...\nVersion: ...\n...]
 *
 * There is no server challenge/nonce in this host's contract — sign-in
 * is single-shot (census §2): the client constructs the message, the
 * wallet signs it via signMessage (WalletManager.signMessageRaw), and
 * the host verifies signature + binds the wallet to its .skr name.
 *
 * B-6 proof shape (Phase 3 audit; the wrapper's `requireSiwsIdentity`
 * enforces it fail-closed): every proof this client presents names the
 * ONE action it authorises in Request ID, carries an Expiration Time,
 * and is freshly issued. The expiry stamped here is issuedAt + the
 * host's own freshness window (SIWS_FRESHNESS_MS, 5 minutes), so the
 * host's two time checks — fresh issuedAt, unexpired — lapse together
 * and a proof can never outlive its freshness. A proof made for one
 * action is refused for any other; the ViewModel therefore makes (and
 * caches) proofs per action, never one proof for everything.
 *
 * The statement is the estate's verbatim linkability disclosure — the
 * same words the sign-in screen shows before any wallet action exists,
 * so what the member reads is what the wallet signs.
 */
object SiwsMessage {

    const val DOMAIN = "orekingdom.137-184-143-128.sslip.io"
    const val URI = "https://orekingdom.137-184-143-128.sslip.io"
    const val VERSION = "1"
    const val CHAIN_ID = "mainnet"

    /** The host's issuedAt freshness window, in seconds (wrapper
     *  SIWS_FRESHNESS_MS). A bound proof's Expiration Time is its
     *  Issued At plus exactly this, per the B-6 shape above. */
    const val PROOF_TTL_SECONDS = 300L

    /** Verbatim (listing draft + census item 13). Do not paraphrase. */
    const val DISCLOSURE =
        "Your forum name is your wallet. Everything you do here is " +
            "permanently linkable to your on-chain finances"

    /**
     * The canonical message text. With [action] null this is the
     * legacy unbound shape (kept for the canonical pin tests); with an
     * action named, the B-6 fields ride in canonical order —
     * Expiration Time directly after Issued At, Request ID after it —
     * and [expirationTime] defaults to issuedAt + [PROOF_TTL_SECONDS].
     */
    fun buildText(
        address: String,
        action: String? = null,
        issuedAt: String = Instant.now().toString(),
        expirationTime: String? = null
    ): String {
        val message = StringBuilder()
        message.append("$DOMAIN wants you to sign in with your Solana account:\n")
        message.append(address)
        message.append("\n\n").append(DISCLOSURE)
        val fields = mutableListOf(
            "URI: $URI",
            "Version: $VERSION",
            "Chain ID: $CHAIN_ID",
            "Issued At: $issuedAt"
        )
        if (action != null) {
            val expiry = expirationTime
                ?: Instant.parse(issuedAt).plusSeconds(PROOF_TTL_SECONDS).toString()
            fields.add("Expiration Time: $expiry")
            fields.add("Request ID: $action")
        }
        message.append("\n\n").append(fields.joinToString("\n"))
        return message.toString()
    }

    fun build(
        address: String,
        action: String? = null,
        issuedAt: String = Instant.now().toString()
    ): ByteArray = buildText(address, action, issuedAt).toByteArray(Charsets.UTF_8)
}
