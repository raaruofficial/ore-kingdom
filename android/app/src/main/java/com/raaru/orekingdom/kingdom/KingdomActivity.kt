package com.raaru.orekingdom.kingdom

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.lifecycleScope
import com.raaru.orekingdom.BuildConfig
import com.raaru.orekingdom.OreKingdomApp

/**
 * Host activity for the Discord-framework client (:fable-client),
 * wired per INTEGRATION_MAP §2.2/§5. This activity is the app's
 * LAUNCHER and opening face (client-as-home, 2026-12-04; owner
 * directive of 2026-11-26): the Discord-class client is the product's
 * front door. MainActivity (the forum client) remains reachable from
 * inside this shell (Profile -> Forum). The session credential is
 * the kingdomSession SIWS proof minted at sign-in and stored as
 * SessionStore.kingdomToken; the wallet header carries the
 * signed-in wallet (the kingdom session's own wallet as fallback —
 * the forum and the kingdom gate independently).
 */
class KingdomActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val app = application as OreKingdomApp
        val transport = KingdomTransport(
            baseUrl = BuildConfig.KINGDOM_API_URL,
            sessionToken = { app.sessionStore.kingdomToken },
            walletAddress = { app.sessionStore.wallet ?: app.sessionStore.kingdomWallet },
        )
        // lifecycleScope is main-confined, as EntitlementStore requires.
        val session = KingdomSession(transport, lifecycleScope, applicationContext)
        session.start()
        setContent { KingdomRoot(session) }
    }
}
