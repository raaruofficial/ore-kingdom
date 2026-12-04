package com.raaru.orekingdom.data

import com.raaru.orekingdom.util.AssetSpec
import com.raaru.orekingdom.util.Assets
import com.raaru.orekingdom.util.decimalToBaseUnits
import org.json.JSONObject
import java.math.BigInteger

/**
 * Models for the M3 payment surfaces (R1–R6), parsed tolerantly from
 * the host's served shapes: every field the client acts on comes from
 * the response itself — amounts, destinations, references, windows —
 * never from a client-side price table. Where the host does not serve
 * a field the flow needs, the model carries null and the flow halts
 * BEFORE signing with a truthful named state (see M3_CLIENT_REPORT).
 *
 * Shapes: staging wrapper server.ts (PaySessionRow / PassSessionRow /
 * CommercialSessionRow) and bundle actions (tip checkouts). Phase 3:
 * the flat pin checkout is retired — pins are auctioned, and the
 * auction state rides the getPinSlots / getPinAuction reads.
 */

private fun jsonBaseUnits(o: JSONObject, key: String): BigInteger? {
    if (!o.has(key) || o.isNull(key)) return null
    return try {
        when (val v = o.get(key)) {
            is Number -> BigInteger.valueOf(v.toLong())
            is String -> try {
                BigInteger(v)
            } catch (e: Exception) {
                null
            }
            else -> null
        }
    } catch (e: Exception) {
        null
    }
}

private fun optString(o: JSONObject, vararg keys: String): String? {
    for (k in keys) {
        if (o.has(k) && !o.isNull(k)) {
            val v = o.optString(k, "")
            if (v.isNotEmpty()) return v
        }
    }
    return null
}

/**
 * A wrapper-native payment session (post / join / prestige /
 * commercial share the row shape): the quote IS the session — its
 * amount, destination and reference are the transfer's parameters.
 * Status of record: pending -> verified -> dispatched -> consumed,
 * with expired / forward_applied as terminal siblings (A7–A10).
 */
data class PaySession(
    val id: String,
    val kind: String,
    val asset: AssetSpec?,
    val amountBase: BigInteger,
    val usdCents: Int?,
    val destination: String,
    val reference: String,
    val status: String,
    val payExpiresAt: Long?,
    val consumeExpiresAt: Long?,
    val skrPrice: Int?,
    val prestigeClaimed: Boolean?,
    val resultRef: String?,
    /** Pass sessions only (Phase 3): the product key and tier the
     *  session buys, and the list price before any ORE discount —
     *  [usdCents] is always the CHARGED price. */
    val product: String? = null,
    val tier: String? = null,
    val listUsdCents: Int? = null
) {
    companion object {
        fun fromJson(o: JSONObject): PaySession? {
            val id = optString(o, "id") ?: return null
            val assetCode = optString(o, "asset")
            return PaySession(
                id = id,
                kind = o.optString("kind", ""),
                asset = assetCode?.let { Assets.byCode(it) },
                amountBase = jsonBaseUnits(o, "amount") ?: return null,
                usdCents = if (o.has("usdCents") && !o.isNull("usdCents")) o.optInt("usdCents") else null,
                destination = optString(o, "destination") ?: return null,
                reference = optString(o, "reference") ?: return null,
                status = o.optString("status", "pending"),
                payExpiresAt = if (o.has("payExpiresAt") && !o.isNull("payExpiresAt")) o.optLong("payExpiresAt") else null,
                consumeExpiresAt = if (o.has("consumeExpiresAt") && !o.isNull("consumeExpiresAt")) o.optLong("consumeExpiresAt") else null,
                skrPrice = if (o.has("skrPrice") && !o.isNull("skrPrice")) o.optInt("skrPrice") else null,
                prestigeClaimed = if (o.has("prestige") && !o.isNull("prestige")) o.optBoolean("prestige") else null,
                resultRef = optString(o, "resultRef"),
                product = optString(o, "product"),
                tier = optString(o, "tier"),
                listUsdCents = if (o.has("listUsdCents") && !o.isNull("listUsdCents")) o.optInt("listUsdCents") else null
            )
        }
    }
}

/** The tip fee leg as the wrapper injects it into the create response
 *  (staging wrapper server.ts: tip checkout post-dispatch injection).
 *  [reference] and [destination] are parsed tolerantly: the package
 *  (§2.3) designed them served with the injection; the current
 *  staging injection carries amount + usdCents + note only, so until
 *  the host serves the leg's reference the flow halts before signing
 *  (a transfer built without it can never verify — see report). */
data class TipFee(
    val asset: AssetSpec?,
    val amountBase: BigInteger,
    val usdCents: Int,
    val reference: String?,
    val destination: String?,
    val note: String?
) {
    companion object {
        fun fromJson(o: JSONObject): TipFee? {
            val amount = jsonBaseUnits(o, "amount") ?: return null
            return TipFee(
                asset = optString(o, "asset")?.let { Assets.byCode(it) },
                amountBase = amount,
                usdCents = o.optInt("usdCents", 0),
                reference = optString(o, "reference", "referencePubkey", "reference_pubkey"),
                destination = optString(o, "destination", "destinationWallet"),
                note = optString(o, "note")
            )
        }
    }
}

/**
 * A tip checkout (bundle session + the wrapper's fee injection).
 * The bundle serves the tip amount as a DISPLAY decimal string; its
 * own storage derived that string from the session's base units
 * (simulatedQuote), so [tipAmountBase] — derived back here with the
 * exact inverse — is the session's stored amount, not an estimate.
 */
data class TipCheckout(
    val checkoutId: String,
    val asset: AssetSpec,
    val tipAmountDisplay: String,
    val tipAmountBase: BigInteger,
    val amountUsdCents: Int,
    val recipientWallet: String,
    val recipientSkrName: String?,
    val tipReference: String,
    val fee: TipFee?
) {
    /** The review sheet's total debit: tip + fee, both served. Null
     *  when the fee leg was not served at all. */
    fun reviewTotalBase(): BigInteger? = fee?.let { tipAmountBase + it.amountBase }

    companion object {
        fun fromJson(o: JSONObject): TipCheckout? {
            val checkoutId = optString(o, "checkoutId") ?: return null
            val asset = optString(o, "asset")?.let { Assets.byCode(it) } ?: return null
            val display = optString(o, "amount") ?: return null
            val tipBase = try {
                decimalToBaseUnits(display, asset.decimals)
            } catch (e: Exception) {
                return null
            }
            return TipCheckout(
                checkoutId = checkoutId,
                asset = asset,
                tipAmountDisplay = display,
                tipAmountBase = tipBase,
                amountUsdCents = o.optInt("amountUsdCents", 0),
                recipientWallet = optString(o, "recipientWallet") ?: return null,
                recipientSkrName = optString(o, "recipientSkrName"),
                tipReference = optString(o, "referencePubkey") ?: return null,
                fee = if (o.has("platformFee") && !o.isNull("platformFee")) {
                    o.optJSONObject("platformFee")?.let { TipFee.fromJson(it) }
                } else {
                    null
                }
            )
        }
    }
}

/**
 * The double opt-in arming check (tip safety ruling, 2026-11-02):
 * the confirm arms ONLY when (a) the fee leg is fully served —
 * amount AND its own reference key, the two things the two-leg
 * transfer is built from — and (b) the total on the review sheet
 * equals the checkout's stored total (tip + fee, as served). Any
 * missing piece or any mismatch leaves the confirm disarmed; the
 * wallet is never asked to sign a checkout the host cannot verify.
 */
fun tipConfirmArmed(checkout: TipCheckout, sheetTotalBase: BigInteger): Boolean {
    val fee = checkout.fee ?: return false
    if (fee.reference.isNullOrEmpty()) return false
    val stored = checkout.reviewTotalBase() ?: return false
    return stored == sheetTotalBase
}

/**
 * The pin auction state (Phase 3), served by getPinAuction and
 * embedded in the getPinSlots read: the ruled shape — 2 slots,
 * 12-hour windows, the floor — plus the live top bid and whether
 * settlement is open. Settlement is owner-open and NOT built: while
 * [settlementOpen] is false, a winning bid is an unpaid award and
 * the client offers no pin payment, because there is none to make.
 */
data class PinAuction(
    val floorUsdCents: Int,
    val cap: Int,
    val windowHours: Int,
    val settlementOpen: Boolean,
    val topBidUsdCents: Int?,
    val standingBids: Int,
    val yourBidUsdCents: Int?,
    val yourBidThreadId: Int?
) {
    companion object {
        fun fromJson(o: JSONObject): PinAuction? {
            if (!o.has("floorUsdCents")) return null
            val your = o.optJSONObject("yourBid")
            return PinAuction(
                floorUsdCents = o.optInt("floorUsdCents", 0),
                cap = o.optInt("cap", 0),
                windowHours = o.optInt("windowHours", 12),
                settlementOpen = o.optBoolean("settlementOpen", false),
                topBidUsdCents = if (o.has("topBidUsdCents") && !o.isNull("topBidUsdCents")) o.optInt("topBidUsdCents") else null,
                standingBids = o.optInt("standingBids", 0),
                yourBidUsdCents = your?.let { if (it.has("bidUsdCents")) it.optInt("bidUsdCents") else null },
                yourBidThreadId = your?.let { if (it.has("threadId")) it.optInt("threadId") else null }
            )
        }
    }
}

/**
 * One pass product as the getPassStatus read serves it (Phase 3):
 * the ratified price, the ORE-discounted price, the period, and
 * whether the tier is open. The Syndicate shell serves open=false —
 * its contents are the owner's to rule, and the surface shows it
 * closed rather than inventing contents.
 */
data class PassProduct(
    val key: String,
    val tier: String,
    val usdCents: Int,
    val oreUsdCents: Int,
    val days: Int,
    val open: Boolean
)

/** The caller's pass state (wrapper getPassStatus): the surface
 *  renders pass state and prices ONLY from this read — no
 *  client-side price table exists for passes. */
data class PassStatus(
    val member: Boolean,
    val active: Boolean,
    val tier: String?,
    val expiresAt: Long?,
    val prestige: Boolean,
    val products: List<PassProduct>
) {
    companion object {
        fun fromJson(o: JSONObject): PassStatus? {
            val arr = o.optJSONArray("products") ?: return null
            val products = ArrayList<PassProduct>()
            for (i in 0 until arr.length()) {
                val p = arr.optJSONObject(i) ?: continue
                val key = optString(p, "key") ?: continue
                products += PassProduct(
                    key = key,
                    tier = p.optString("tier", ""),
                    usdCents = p.optInt("usdCents", 0),
                    oreUsdCents = p.optInt("oreUsdCents", 0),
                    days = p.optInt("days", 0),
                    open = p.optBoolean("open", false)
                )
            }
            return PassStatus(
                member = o.optBoolean("member", false),
                active = o.optBoolean("active", false),
                tier = optString(o, "tier"),
                expiresAt = if (o.has("expiresAt") && !o.isNull("expiresAt")) o.optLong("expiresAt") else null,
                prestige = o.optBoolean("prestige", false),
                products = products
            )
        }
    }
}

/** One spotlight slot as the getPinSlots read serves it (M2 host
 *  fixes): the spotlight renders from this read, not from a payload
 *  derivation. */
sealed interface ServedPinSlot {
    data class Filled(
        val pinId: String?,
        val threadId: String,
        val threadTitle: String,
        val startsAt: Long,
        val endsAt: Long
    ) : ServedPinSlot

    data object Vacant : ServedPinSlot
}

data class PinSlots(
    val cap: Int,
    val slots: List<ServedPinSlot>,
    val activeCount: Int,
    val deferredCount: Int,
    val auction: PinAuction? = null
) {
    companion object {
        fun fromJson(o: JSONObject): PinSlots? {
            val arr = o.optJSONArray("slots") ?: return null
            val slots = ArrayList<ServedPinSlot>()
            for (i in 0 until arr.length()) {
                val s = arr.optJSONObject(i) ?: continue
                if (s.optString("state") == "filled") {
                    val threadId = optString(s, "threadId") ?: continue
                    slots += ServedPinSlot.Filled(
                        pinId = optString(s, "pinId"),
                        threadId = threadId,
                        threadTitle = s.optString("threadTitle", ""),
                        startsAt = s.optLong("startsAt", 0),
                        endsAt = s.optLong("endsAt", 0)
                    )
                } else {
                    slots += ServedPinSlot.Vacant
                }
            }
            return PinSlots(
                cap = o.optInt("cap", slots.size),
                slots = slots,
                activeCount = o.optInt("activeCount", 0),
                deferredCount = o.optInt("deferredCount", 0),
                auction = o.optJSONObject("auction")?.let { PinAuction.fromJson(it) }
            )
        }
    }
}

/**
 * A parked payment flow (R4): everything needed to finish a payment
 * after the app closes mid-flow — the session/checkout id, the
 * draft it pays for, and the signature once one exists. Parked
 * BEFORE the completion call is attempted, so an abandoned wallet
 * approval or a killed app never strands a paid action silently.
 */
data class ParkedFlow(
    val kind: String, // commercial | pass | prestige | tip
    val id: String,
    val wallet: String,
    val signature: String?,
    val label: String,
    val createdAt: Long,
    val title: String? = null,
    val body: String? = null,
    val categoryId: Int? = null,
    val threadId: Int? = null
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("kind", kind)
        put("id", id)
        put("wallet", wallet)
        signature?.let { put("signature", it) }
        put("label", label)
        put("createdAt", createdAt)
        title?.let { put("title", it) }
        body?.let { put("body", it) }
        categoryId?.let { put("categoryId", it) }
        threadId?.let { put("threadId", it) }
    }

    companion object {
        fun fromJson(o: JSONObject): ParkedFlow? {
            val kind = optString(o, "kind") ?: return null
            val id = optString(o, "id") ?: return null
            val wallet = optString(o, "wallet") ?: return null
            return ParkedFlow(
                kind = kind,
                id = id,
                wallet = wallet,
                signature = optString(o, "signature"),
                label = o.optString("label", kind),
                createdAt = o.optLong("createdAt", 0),
                title = optString(o, "title"),
                body = optString(o, "body"),
                categoryId = if (o.has("categoryId") && !o.isNull("categoryId")) o.optInt("categoryId") else null,
                threadId = if (o.has("threadId") && !o.isNull("threadId")) o.optInt("threadId") else null
            )
        }
    }
}
