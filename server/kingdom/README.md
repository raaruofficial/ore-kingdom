# Kingdom backend

A zero-dependency Node implementation of the pinned Ore Kingdom
client contract. Local development and proof; production SIWS
session auth included (below), hosting/deployment is separate.

- Contract: `~/workspace/goals/ore-kingdom-dapp-store-submission/files/fable-build/CONTRACT.md`
  (frames §2–§4, shapes §6, history/search §7, exclusions §8) plus
  the INTEGRATION_MAP §3 TODO-CONTRACT read models, in exactly the
  paths and shapes the Android host layer calls
  (`android/app/src/main/java/com/raaru/orekingdom/kingdom/KingdomTransport.kt`).
- Run: `node server.mjs` — listens on `KINGDOM_HOST:KINGDOM_PORT`
  (default `0.0.0.0:8799`, matching the client's default
  `KINGDOM_API_URL=http://10.0.2.2:8799` from the Android emulator).
- Test: `node test.mjs` — boots scratch instances and runs the
  contract-surface checks (REST shapes, channel filtering, history
  cursors, WS ack/idempotency/slowmode/resume, moderation flow,
  sanctions/appeals, the SW2-03 lapse push, the default-boot pins,
  and the production SIWS session auth suite).

## Identity

- **Production (default boot): a SIWS session** (`auth.mjs`). The
  transport's `Authorization: Bearer` slot carries the app's SIWS
  proof — the `HostApi.siwsIdentity` object (`messageBase64`,
  `signatureBase64`, `publicKeyBase64`), JSON + base64 for header
  carriage — minted by the client with Request ID `kingdomSession`
  (`SiwsMessage.build(address, "kingdomSession")`). Verification
  mirrors the forum host wrapper's `requireSiwsIdentity`
  (host/staging-v014/server.ts): parse, address == proof key,
  canonical re-serialization byte-equality, ed25519 signature,
  mandatory expirationTime, issuedAt inside the B-6 5-minute
  freshness window. The `X-Kingdom-Wallet` header must equal the
  verified address. One proof establishes at most one server-side
  session, ever (consumed-proof ledger — no replay); a fresher
  proof for a wallet supersedes its older session. Authorization —
  entitlements, pass checks, moderation — keys off the user record
  bound to the validated wallet; an unknown wallet is provisioned
  a free record keyed by that wallet.
- **Dev stub, flag only:** with `KINGDOM_DEV_HOOKS=1` (set by the
  local test rigs, never a default), `Authorization:
  Bearer local:<user_id>` (seed users `u_host` member, `u_mod`
  moderator, `u_op` operator, `u_free` free, `u_spammer` member,
  `u_sess` member) or an `X-Kingdom-Wallet` header matching a seed
  wallet selects the user; default `u_host`. Without the flag these
  credentials are refused like any forgery: HTTP 401, WS upgrade
  refused (Phase 3 audit B-1/B-2, pinned by tests).

## Hard limits (by design)

- **Persistence is opt-in by environment (P1, 2026-12-04).** With
  `KINGDOM_STATE_FILE` set (the production unit sets it), all state
  — sessions (behind the `createSessionStore()` snapshot/restore
  pair in `auth.mjs`) and the community state in `server.mjs`
  (users, messages, presence, sanctions, mod queue/log, spotlight,
  suggestions) — is durable across restarts via `store.mjs`
  (single JSON file, atomic write-rename). The seed is a first-boot
  bootstrap only; an existing-but-unreadable store fails the boot
  rather than reseeding over real state. Unset, the backend keeps
  the in-memory local-rig shape. Pinned by test.mjs section 23.
- **No money surface:** no payment, purchase, bid, tip, gift, or
  signing shape exists (CONTRACT §8). Pass state changes happen
  only through the local test hooks below.
- **Test hooks (not contract surface, `KINGDOM_DEV_HOOKS=1` only):**
  `POST /api/dev/lapse`
  and `POST /api/dev/restore` with `{ "user_id": "…" }` flip a
  user to the lapsed (free, read-only) entitlement shape and push
  `role.update` — the push carries the server-filtered channel
  list alongside the entitlements, which is the SW2-03 server
  half. Suspension/ban mod actions push the same frame.
- **Typing relay** is broadcast to other subscribers as an
  extension beyond CONTRACT §4; the current client's inbound
  typing path is a stub (`applyTypingStub`), so it is ignored
  there today.
- Plain `ws://` locally; the contract's WSS requirement is a
  production transport property, unchanged.
