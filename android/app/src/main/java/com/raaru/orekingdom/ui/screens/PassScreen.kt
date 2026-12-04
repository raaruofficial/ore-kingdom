package com.raaru.orekingdom.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import com.raaru.orekingdom.data.PassProduct
import com.raaru.orekingdom.data.PaySession
import com.raaru.orekingdom.data.shortWallet
import com.raaru.orekingdom.ui.ForumViewModel
import com.raaru.orekingdom.ui.theme.OreAmber
import com.raaru.orekingdom.ui.theme.labelCaps
import com.raaru.orekingdom.ui.theme.tnum
import com.raaru.orekingdom.util.AssetSpec
import com.raaru.orekingdom.util.Assets
import com.raaru.orekingdom.util.formatAssetAmount
import com.raaru.orekingdom.util.formatUsdCents
import com.solana.mobilewalletadapter.clientlib.ActivityResultSender

/**
 * The pass (Phase 3 — the 5,000 SKR join gate is abolished):
 * membership is a time-boxed pass, bought here. Reading is free for
 * everyone; an active pass is what opens posting, tipping and pin
 * bidding. The products and prices render ONLY from the host's
 * getPassStatus read — the client carries no pass price table. The
 * quote is the host's own session: the charged price (ORE pays 30%
 * off, applied by the host), the exact asset amount, the Relay as
 * destination, the session reference riding the transfer, the pay
 * window. Payment is one transfer; completion verifies by reference
 * through the pending loop. A first completed purchase creates the
 * member record — the pass IS the join. There is no auto-renew and
 * no grace period: when a pass lapses, posting closes until it is
 * renewed; reading never closes.
 */
@Composable
fun PassScreen(navController: NavController, vm: ForumViewModel, sender: ActivityResultSender) {
    val member by vm.member.collectAsState()
    val passStatus by vm.passStatus.collectAsState()
    val paying by vm.paying.collectAsState()
    var selectedKey by remember { mutableStateOf<String?>(null) }
    var asset by remember { mutableStateOf<AssetSpec>(Assets.SKR) }
    var session by remember { mutableStateOf<PaySession?>(null) }
    var progress by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var done by remember { mutableStateOf(false) }
    val haptics = LocalHapticFeedback.current

    LaunchedEffect(Unit) { vm.loadPassStatus() }

    Scaffold(topBar = { OreTopBar("Kingdom pass", navController, showBack = true) }) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(16.dp)
                .verticalScroll(rememberScrollState())
        ) {
            if (done) {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    OreCrownMark(48.dp)
                }
                Spacer(Modifier.height(16.dp))
                Text(
                    "Your pass is active.",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    "Posting, replying, tipping and pin bidding are open to this " +
                        "wallet while the pass runs. Welcome in.",
                    style = MaterialTheme.typography.bodyLarge
                )
                Spacer(Modifier.height(16.dp))
                Button(
                    onClick = { navController.popBackStack() },
                    modifier = Modifier.fillMaxWidth()
                ) { Text("Back") }
                return@Column
            }

            val status = passStatus
            when {
                status?.prestige == true -> {
                    Text(
                        "You hold Prestige — the lifetime pass.",
                        style = MaterialTheme.typography.headlineSmall
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "No time-boxed pass is offered to this wallet: Prestige " +
                            "already covers posting for life.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    return@Column
                }
                status?.active == true -> {
                    Text(
                        "Your ${status.tier ?: "member"} pass is active until " +
                            formatEpochMs(status.expiresAt) + ".",
                        style = MaterialTheme.typography.headlineSmall
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "Buying another pass extends your time from the current " +
                            "expiry — paid time never shortens, and a higher tier " +
                            "upgrades you for the time you already hold.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.height(16.dp))
                }
                status?.member == true -> {
                    Text(
                        "Your pass has lapsed.",
                        style = MaterialTheme.typography.headlineSmall
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "Reading stays open. Posting, tipping and pin bidding " +
                            "need an active pass — renew below. There is no " +
                            "grace period and no auto-renew: a pass runs exactly " +
                            "the days it says.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.height(16.dp))
                }
                else -> {
                    Text(
                        "Membership is a pass.",
                        style = MaterialTheme.typography.headlineSmall
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "Reading the kingdom is free forever, member or not. A pass " +
                            "is what opens posting, tipping, pins and the rest. " +
                            "Membership is unlimited — there is no member cap. " +
                            "Passes never auto-renew.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.height(16.dp))
                }
            }

            if (status == null) {
                Text(
                    "Asking the host for the pass table…",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            } else {
                val products = status.products
                val effectiveKey = selectedKey?.takeIf { k -> products.any { it.key == k } }
                    ?: products.firstOrNull { it.open }?.key
                val selected = products.firstOrNull { it.key == effectiveKey }

                Text("Choose your pass", style = MaterialTheme.typography.labelLarge)
                Spacer(Modifier.height(4.dp))
                Column {
                    products.forEach { product ->
                        Row {
                            FilterChip(
                                selected = effectiveKey == product.key,
                                onClick = { selectedKey = product.key; session = null },
                                enabled = !paying && product.open,
                                label = { Text(productLabel(product)) }
                            )
                            Spacer(Modifier.width(8.dp))
                        }
                    }
                }
                selected?.let { product ->
                    if (!product.open) {
                        Spacer(Modifier.height(8.dp))
                        Text(
                            "The Syndicate tier isn't open yet — what it includes " +
                                "hasn't been settled, so it can't be bought. Its " +
                                "price of record is ${formatUsdCents(product.usdCents)} a month.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
                Spacer(Modifier.height(12.dp))
                Text("Pay in", style = MaterialTheme.typography.labelLarge)
                Spacer(Modifier.height(4.dp))
                AssetPicker(assets = Assets.MENU, selected = asset, enabled = !paying) {
                    asset = it
                    session = null
                }
                if (asset == Assets.ORE) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "Paying in ORE takes 30% off the dollar price — the host " +
                            "applies it in the quote.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Spacer(Modifier.height(16.dp))

                val quote = session
                if (quote == null) {
                    Button(
                        onClick = {
                            val product = selected ?: return@Button
                            error = null
                            vm.preparePass(
                                sender,
                                product = product.key,
                                asset = asset,
                                displayName = member?.displayName,
                                skrName = member?.skrName,
                                onReady = { session = it },
                                onError = { error = it }
                            )
                        },
                        enabled = !paying && selected?.open == true,
                        modifier = Modifier.fillMaxWidth()
                    ) { Text(if (paying) "Asking the host…" else "See the pass quote") }
                } else {
                    OrePlaque {
                        Text(
                            "YOUR PASS QUOTE",
                            style = MaterialTheme.typography.labelCaps,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Spacer(Modifier.height(10.dp))
                        Text(
                            formatAssetAmount(quote.amountBase, quote.asset ?: Assets.SKR),
                            style = MaterialTheme.typography.titleLarge.tnum(),
                            color = OreAmber
                        )
                        Spacer(Modifier.height(8.dp))
                        quote.listUsdCents?.let { list ->
                            QuoteRow("Pass price", formatUsdCents(list))
                        }
                        quote.usdCents?.let { charged ->
                            QuoteRow(
                                if (quote.asset == Assets.ORE) "You pay (30% off in ORE)" else "You pay",
                                formatUsdCents(charged)
                            )
                        }
                        QuoteRow(
                            "Runs",
                            "${selected?.days ?: 0} days from activation — no auto-renew, no grace period"
                        )
                        QuoteRow(
                            "To",
                            "The Relay, the kingdom treasury (${shortWallet(quote.destination)})"
                        )
                        QuoteRow("Pay by", formatEpochMs(quote.payExpiresAt))
                    }
                    Spacer(Modifier.height(12.dp))
                    PaymentDisclosures()
                    Spacer(Modifier.height(16.dp))
                    Button(
                        onClick = {
                            haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            error = null
                            progress = null
                            vm.executePass(
                                sender, quote,
                                onProgress = { progress = it },
                                onDone = { err ->
                                    progress = null
                                    if (err == null) {
                                        done = true
                                    } else {
                                        // A finished attempt leaves the quote
                                        // behind: the next try re-quotes fresh
                                        // (R6), it never re-prices this one.
                                        error = err
                                        session = null
                                    }
                                }
                            )
                        },
                        enabled = !paying,
                        modifier = Modifier.fillMaxWidth()
                    ) { Text(if (paying) "Working…" else "Pay & activate pass") }
                }
            }

            progress?.let {
                Spacer(Modifier.height(12.dp))
                Text(it, style = MaterialTheme.typography.bodyMedium)
            }
            error?.let {
                Spacer(Modifier.height(12.dp))
                Text(
                    it,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.error
                )
            }
        }
    }
}

private fun productLabel(product: PassProduct): String {
    val tier = product.tier.replaceFirstChar { it.uppercase() }
    val period = if (product.days >= 30) "month" else "week"
    val base = "$tier — ${formatUsdCents(product.usdCents)} / $period"
    return if (product.open) base else "$base · not open yet"
}
