package com.raaru.orekingdom.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import com.raaru.orekingdom.data.ForumPayload
import com.raaru.orekingdom.data.ServedPinSlot
import com.raaru.orekingdom.ui.ForumViewModel
import com.raaru.orekingdom.ui.theme.OreAmber
import com.raaru.orekingdom.ui.theme.OreEdge
import com.raaru.orekingdom.ui.theme.OreSurface
import com.raaru.orekingdom.ui.theme.OreSurfaceRaised
import com.raaru.orekingdom.ui.theme.labelCaps
import com.raaru.orekingdom.ui.theme.tnum
import com.raaru.orekingdom.util.formatUsdCents
import com.solana.mobilewalletadapter.clientlib.ActivityResultSender

/**
 * The pin auction (Phase 3 — the flat pin checkout is retired): two
 * spots rotate through the top of the River, won by auction for
 * 12-hour runs. Bids start at the floor the host serves ($50, ruled
 * 2026-12-03); the top standing bid takes the next free spot, and an
 * exact tie at the top has no winner. A bid stands on your OWN
 * thread and needs an active pass — the host enforces all of it, in
 * its own words.
 *
 * Settlement is NOT open: how a winning bid is paid (escrow, refunds,
 * nonpayment) is the owner's to rule and is not built, so a winning
 * bid is an unpaid award and THIS SCREEN NEVER ASKS FOR A PAYMENT —
 * there is none to make. The auction state renders from the host's
 * getPinAuction / getPinSlots reads, never from a client table.
 */
@Composable
fun PinBuyScreen(navController: NavController, vm: ForumViewModel, sender: ActivityResultSender) {
    val forumState by vm.forumState.collectAsState()
    val servedSlots by vm.pinSlots.collectAsState()
    val auction by vm.pinAuction.collectAsState()
    val paying by vm.paying.collectAsState()
    val payload = (forumState as? ForumViewModel.LoadState.Ready<*>)?.let {
        @Suppress("UNCHECKED_CAST")
        it.value as ForumPayload
    }
    val ownThreads = payload?.threads?.filter { it.canPaidPin } ?: emptyList()

    var selectedThreadId by remember { mutableStateOf(0) }
    val effectiveThreadId =
        if (ownThreads.any { it.id == selectedThreadId }) {
            selectedThreadId
        } else {
            ownThreads.firstOrNull()?.id ?: 0
        }
    var bidText by remember { mutableStateOf("") }
    var progress by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var resultNote by remember { mutableStateOf<String?>(null) }
    val haptics = LocalHapticFeedback.current

    LaunchedEffect(Unit) {
        vm.loadPinSlots()
        vm.loadPinAuction()
    }

    Scaffold(topBar = { OreTopBar("Pin auction", navController, showBack = true) }) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(16.dp)
                .verticalScroll(rememberScrollState())
        ) {
            if (resultNote != null) {
                Text(
                    resultNote!!,
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold
                )
                Spacer(Modifier.height(16.dp))
                Button(
                    onClick = { navController.popBackStack() },
                    modifier = Modifier.fillMaxWidth()
                ) { Text("Back to the River") }
                return@Column
            }

            Text(
                "Two pin spots rotate through the top of the River, won at auction " +
                    "for 12 hours each. The top bid takes the next free spot.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Spacer(Modifier.height(12.dp))

            // The live spot state, from the getPinSlots read — one
            // plaque per spot, mirroring the spotlight above the River.
            servedSlots?.let { slots ->
                Text(
                    "THE SPOTS RIGHT NOW",
                    style = MaterialTheme.typography.labelCaps,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(Modifier.height(8.dp))
                Row(modifier = Modifier.fillMaxWidth()) {
                    slots.slots.forEachIndexed { i, slot ->
                        if (i > 0) Spacer(Modifier.width(12.dp))
                        Card(
                            colors = CardDefaults.cardColors(
                                containerColor = OreSurfaceRaised
                            ),
                            border = BorderStroke(1.dp, OreEdge),
                            modifier = Modifier.weight(1f)
                        ) {
                            Column(modifier = Modifier.padding(14.dp)) {
                                when (slot) {
                                    is ServedPinSlot.Filled -> {
                                        Text(
                                            "TAKEN",
                                            style = MaterialTheme.typography.labelCaps,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                        Spacer(Modifier.height(6.dp))
                                        Text(
                                            "“${slot.threadTitle}”",
                                            style = MaterialTheme.typography.titleSmall,
                                            maxLines = 2,
                                            overflow = androidx.compose.ui.text.style
                                                .TextOverflow.Ellipsis
                                        )
                                        Spacer(Modifier.height(4.dp))
                                        Text(
                                            "until ${formatEpochMs(slot.endsAt)}",
                                            style = MaterialTheme.typography.bodySmall.tnum(),
                                            color =
                                                MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                    ServedPinSlot.Vacant -> {
                                        Text(
                                            "OPEN",
                                            style = MaterialTheme.typography.titleMedium,
                                            color = OreAmber,
                                            fontWeight = FontWeight.Bold
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
            }

            // The auction state, from the host's read.
            auction?.let { a ->
                OrePlaque {
                    Text(
                        "THE AUCTION",
                        style = MaterialTheme.typography.labelCaps,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.height(10.dp))
                    QuoteRow("Bid floor", formatUsdCents(a.floorUsdCents))
                    QuoteRow(
                        "Top bid right now",
                        a.topBidUsdCents?.let { formatUsdCents(it) } ?: "No bids yet"
                    )
                    QuoteRow("Standing bids", a.standingBids.toString())
                    QuoteRow("Runs", "${a.windowHours} hours per spot, ${a.cap} spots")
                    if (a.yourBidUsdCents != null) {
                        QuoteRow("Your standing bid", formatUsdCents(a.yourBidUsdCents))
                    }
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "Winning bids are awards for now: how a win is paid " +
                            "(settlement) isn't open yet, so a bid never charges " +
                            "you. When settlement opens, this screen will say so.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Spacer(Modifier.height(16.dp))
            }

            if (ownThreads.isEmpty()) {
                Text(
                    "Bids stand on your own threads — post a thread first, then bid on it from here.",
                    style = MaterialTheme.typography.bodyLarge
                )
            } else {
                Text("Your thread", style = MaterialTheme.typography.labelLarge)
                Spacer(Modifier.height(4.dp))
                Column {
                    ownThreads.forEach { thread ->
                        Row {
                            FilterChip(
                                selected = effectiveThreadId == thread.id,
                                onClick = { selectedThreadId = thread.id },
                                enabled = !paying,
                                label = { Text(thread.title) }
                            )
                            Spacer(Modifier.width(8.dp))
                        }
                    }
                }
                Spacer(Modifier.height(12.dp))
                Text("Your bid (USD)", style = MaterialTheme.typography.labelLarge)
                Spacer(Modifier.height(4.dp))
                OutlinedTextField(
                    value = bidText,
                    onValueChange = { bidText = it.filter { c -> c.isDigit() || c == '.' } },
                    placeholder = { Text("50.00") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    shape = RoundedCornerShape(16.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedContainerColor = OreSurface,
                        unfocusedContainerColor = OreSurface,
                        focusedBorderColor = OreAmber,
                        unfocusedBorderColor = OreEdge
                    ),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    "One standing bid per member — a new bid replaces your old one. " +
                        "Bidding needs an active pass; the host checks.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(Modifier.height(16.dp))
                val bidCents = parseBidCents(bidText)
                Button(
                    onClick = {
                        val cents = bidCents ?: return@Button
                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        error = null
                        progress = "Placing your bid…"
                        vm.placePinBid(
                            sender,
                            threadId = effectiveThreadId,
                            bidUsdCents = cents,
                            onDone = { err ->
                                progress = null
                                if (err == null) {
                                    resultNote =
                                        "Your bid of ${formatUsdCents(cents)} stands. " +
                                            "If it's on top when a spot frees, the spot is " +
                                            "yours for 12 hours — as an award for now, " +
                                            "since settlement isn't open."
                                } else {
                                    error = err
                                }
                            }
                        )
                    },
                    enabled = !paying && effectiveThreadId != 0 && bidCents != null,
                    modifier = Modifier.fillMaxWidth()
                ) { Text(if (paying) "Working…" else "Place bid") }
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

/** "50" -> 5000, "50.5" -> 5050; null when the text is not a clean
 *  dollar figure. The floor itself is enforced by the host. */
private fun parseBidCents(text: String): Int? {
    val t = text.trim()
    if (t.isEmpty()) return null
    val parts = t.split(".")
    if (parts.size > 2) return null
    val dollars = parts[0].toIntOrNull() ?: return null
    val cents = when {
        parts.size == 1 -> 0
        parts[1].length == 1 -> (parts[1].toIntOrNull() ?: return null) * 10
        parts[1].length == 2 -> parts[1].toIntOrNull() ?: return null
        else -> return null
    }
    val total = dollars * 100 + cents
    return if (total > 0) total else null
}
