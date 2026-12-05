// Kingdom backend (stage 3 of the 2026-11-26 autonomous run;
// production SIWS session auth added 2026-12-04). Implements the
// pinned client contract (goals/.../fable-build/CONTRACT.md) plus
// the INTEGRATION_MAP §3 TODO-CONTRACT read models, exactly as the
// Android host layer (android/app/.../kingdom/KingdomTransport.kt)
// calls them.
//
// Identity: production shape is a SIWS session (auth.mjs — the host
// wrapper's verification, mirrored; B-6 discipline preserved). The
// KINGDOM_DEV_HOOKS=1 stub identity remains for local rigs only and
// is hard-off in any default boot. State: seeded in memory, and —
// when KINGDOM_STATE_FILE names a path (P1, 2026-12-04) — durable
// across restarts via store.mjs (atomic JSON write-rename; the seed
// is a first-boot bootstrap only, never written over existing
// state). No payment / signing / money shape of any kind
// (CONTRACT.md §8). Zero dependencies: node:http + a hand-rolled
// RFC 6455 server, mirroring the client's hand-rolled WsClient.
//
// Config (environment): KINGDOM_PORT (default 8799),
// KINGDOM_HOST (default 0.0.0.0 — the Android emulator reaches the
// host at 10.0.2.2, which is the client's default KINGDOM_API_URL),
// KINGDOM_STATE_FILE (unset = in-memory only, the local-rig shape).

import http from "node:http";
import crypto from "node:crypto";
import { computeSpotlightState } from "./spotlight.mjs";
import { verifySiwsProof, decodeBearerProof, createSessionStore, SESSION_ACTION } from "./auth.mjs";
import { createFileStore, STATE_FORMAT_VERSION } from "./store.mjs";

const SEARCH_RESULT_CAP = 50;
const PORT = Number(process.env.KINGDOM_PORT ?? 8799);
const HOST = process.env.KINGDOM_HOST ?? "0.0.0.0";
const STATE_FILE = process.env.KINGDOM_STATE_FILE ?? null;
// Dev surface (stub identity + /api/dev/* hooks) exists ONLY under an
// explicit KINGDOM_DEV_HOOKS=1 — the local test rigs set it; a default
// boot has neither (Phase 3 audit B-1/B-2, fail closed).
const DEV_HOOKS = process.env.KINGDOM_DEV_HOOKS === "1";
const nowIso = () => new Date().toISOString();
const plusDays = (d) => new Date(Date.now() + d * 86_400_000).toISOString();

/* ============================== seed state ============================== */

const ROLE_RANK = { free: 0, member: 1, operator: 2, syndicate: 3, prestige: 4 };

const users = new Map(); // user_id -> user record
function seedUser(id, displayName, role, opts = {}) {
  users.set(id, {
    id, displayName, role,
    founding: !!opts.founding,
    moderator: !!opts.moderator,
    wallet: opts.wallet ?? null,
    lapsed: false,
    banned: false,
  });
}
seedUser("u_host", "Host Miner", "member", { founding: true, wallet: "wallet_host" });
seedUser("u_mod", "Mod Mara", "member", { founding: true, moderator: true, wallet: "wallet_mod" });
seedUser("u_op", "Operator Ola", "operator", { wallet: "wallet_op" });
seedUser("u_free", "Free Fran", "free", { wallet: "wallet_free" });
seedUser("u_spammer", "Spammy Pete", "member", { wallet: "wallet_spam" });
// u_sess carries a REAL wallet address — the auth-test fixture
// identity (fixtures/auth-test-identity.json, a TEST-ONLY keypair
// that holds nothing) — so the production SIWS session path can be
// exercised end-to-end against a seeded member.
seedUser("u_sess", "Session Sue", "member", { wallet: "5cVgvHZkB8GBW5Md4RiAnj3yeYJE8uKqJvNV5YQXSv7T" });

const channels = [
  { id: "ch_announcements", category: "TOWN CRIER", name: "announcements", kind: "text", slowmode_sec: 0, min_role_read: "free", min_role_post: "house", position: 0 },
  { id: "ch_general", category: "THE FLOOR", name: "general", kind: "text", slowmode_sec: 0, min_role_read: "free", min_role_post: "member", position: 0 },
  { id: "ch_introductions", category: "THE FLOOR", name: "introductions", kind: "text", slowmode_sec: 0, min_role_read: "free", min_role_post: "member", position: 1 },
  { id: "ch_help_desk", category: "THE FLOOR", name: "help-desk", kind: "text", slowmode_sec: 0, min_role_read: "free", min_role_post: "member", position: 2 },
  { id: "ch_strategy", category: "THE FLOOR", name: "strategy", kind: "text", slowmode_sec: 30, min_role_read: "member", min_role_post: "member", position: 3 },
  { id: "ch_town_square_tips", category: "THE FLOOR", name: "town-square-tips", kind: "text", slowmode_sec: 0, min_role_read: "member", min_role_post: "member", position: 4 },
  { id: "ch_pump", category: "THE PUMP", name: "pump-console", kind: "module", slowmode_sec: 0, min_role_read: "free", min_role_post: "member", position: 0 },
  { id: "ch_nightshift", category: "NIGHTSHIFT", name: "nightshift-console", kind: "module", slowmode_sec: 0, min_role_read: "free", min_role_post: "member", position: 0 },
];
const channelById = new Map(channels.map((c) => [c.id, c]));

let msgCounter = 0;
let seqByChannel = new Map(channels.map((c) => [c.id, 0]));
const messages = []; // ContractMessage store records (+ reactions as actor sets)
function seedMessage(channelId, authorId, body, opts = {}) {
  const seq = seqByChannel.get(channelId) + 1;
  seqByChannel.set(channelId, seq);
  const m = {
    id: `m_${++msgCounter}`,
    channel_id: channelId,
    seq,
    author_id: authorId,
    body,
    thread_id: opts.threadId ?? null,
    reply_to: null,
    created_at: opts.at ?? nowIso(),
    edited_at: null,
    deleted_at: null,
    reactions: new Map(), // emoji -> Set<userId>
    commercial: !!opts.commercial,
  };
  if (opts.reactions) for (const [emoji, actors] of opts.reactions) m.reactions.set(emoji, new Set(actors));
  messages.push(m);
  return m;
}
seedMessage("ch_announcements", "u_mod", "Welcome to Ore Kingdom. Read the rules, then say hello in #introductions.");
seedMessage("ch_general", "u_host", "Morning. Round window opens soon — rigs ready?");
seedMessage("ch_general", "u_op", "Ready. Strategy notes are in #strategy for members.", { reactions: [["🔥", ["u_host", "u_mod"]]] });
const spamMessage = seedMessage("ch_general", "u_spammer", "Send 1 SOL to double it, trust me — limited time!!");
seedMessage("ch_general", "u_mod", "That last one is exactly what the report button is for.");
seedMessage("ch_strategy", "u_op", "Slowmode is on here (30s) — make each post count.");
seedMessage("ch_strategy", "u_host", "Noted. Watching the motherlode rounds before I commit a wallet.");
seedMessage("ch_introductions", "u_free", "Hi all — new here, reading for now.");

const threads = [
  { id: "t_1", channel_id: "ch_strategy", anchor_message_id: null, title: "Motherlode watch — weekly thread", state: "active", reply_count: 2, last_activity_at: nowIso() },
];

// presence: user_id -> { state, activity, invisible }
const presence = new Map([
  ["u_op", { state: "online", activity: "in a round", invisible: false }],
  ["u_mod", { state: "online", activity: null, invisible: false }],
  ["u_spammer", { state: "idle", activity: null, invisible: false }],
  ["u_free", { state: "offline", activity: null, invisible: false }],
  ["u_host", { state: "offline", activity: null, invisible: false }],
]);

const sanctions = [ // per-recipient records
  { sanction_id: "san_1", user_id: "u_free", rung: "mute", reason_category: "spam", duration_sec: 86400, appeal: { state: "none" }, statement: null },
];
let reportCounter = 0;
let sanctionCounter = 1;
const modQueue = [
  {
    report_id: "r_seed1", state: "open", claimed_by: null, reason: "scam", reporter_count: 3,
    snapshot: null, // filled below from spamMessage
    author_history: [{ rung: "mute", reason_category: "spam", at: nowIso() }],
    appeal: null, sanction_id: null,
  },
];
modQueue[0].snapshot = snapshotOf(spamMessage);
const modLog = [
  { actor_id: "u_mod", action: "mute", target_id: "u_spammer", reason: "spam", at: nowIso() },
];
// Spotlight auction wins (spotlight.mjs holds the state model).
// No bid shape exists in the contract, so nothing records wins yet;
// the read below serves the state model over this list.
const spotlightWins = [];

const suggestions = [
  { id: "sug_1", title: "Move rig 2 to the night window", body: "Rounds after 02:00 UTC paid out 12% more this week." },
  { id: "sug_2", title: "Arm the standing pump rule", body: "Wallet 1 drops below the tank threshold most mornings." },
];

function snapshotOf(m) {
  const ctx = messages
    .filter((x) => x.channel_id === m.channel_id && Math.abs(x.seq - m.seq) <= 2 && x.id !== m.id)
    .sort((a, b) => a.seq - b.seq);
  return {
    // message_id/seq are the removal identity (A-2): content_removed
    // targets exactly this message, never a body-text lookalike. The
    // /api/mod/queue mapper does not expose them; they are internal.
    message_id: m.id, seq: m.seq,
    body: m.body, author_id: m.author_id, channel_id: m.channel_id,
    created_at: m.created_at, context: ctx,
  };
}

/* ================================ identity ================================ */
// Two shapes, exactly one live per boot:
//
// DEV STUB — only under KINGDOM_DEV_HOOKS=1 (B-2): `Authorization:
// Bearer local:<user_id>` or an X-Kingdom-Wallet header matching a
// seed wallet selects the user; anything else falls back to u_host.
// Local rigs only; the flag is never a default, and with it unset
// these credentials are refused like any other forgery (the auth
// tests pin this).
//
// PRODUCTION — a SIWS session (auth.mjs): the Bearer slot carries
// the app's SIWS proof (the HostApi.siwsIdentity object, base64'd
// for header carriage), minted with Request ID = SESSION_ACTION.
// It is verified under the host wrapper's requireSiwsIdentity
// checks (signature, canonical form, wallet binding, mandatory
// expiry, B-6 freshness) and establishes at most one server-side
// session (consumed-proof ledger: no replay). The X-Kingdom-Wallet
// header the transport also sends must equal the proof's verified
// address — the header is a claim, the proof is the evidence.
// Authorization (entitlements, pass checks, moderation) keys off
// the user record bound to that validated wallet.

const sessions = createSessionStore();

// Resolve the user record for a validated wallet. A seed wallet
// match wins; otherwise the wallet IS the identity (CONTRACT §1
// binds the connection to the caller's wallet identity) and a free
// record is provisioned for it — pass state can only ever attach
// to the wallet-keyed record from here.
function userForWallet(wallet) {
  for (const u of users.values()) if (u.wallet === wallet) return u;
  const id = "u_w" + crypto.createHash("sha256").update(wallet).digest("hex").slice(0, 12);
  const user = {
    id,
    displayName: `${wallet.slice(0, 4)}…${wallet.slice(-4)}`,
    role: "free",
    founding: false,
    moderator: false,
    wallet,
    lapsed: false,
    banned: false,
  };
  users.set(id, user);
  presence.set(id, { state: "offline", activity: null, invisible: false });
  persist();
  return user;
}

function productionCaller(req) {
  const authz = req.headers["authorization"] ?? "";
  const m = /^Bearer (.+)$/.exec(authz);
  if (!m) return null;
  const proof = decodeBearerProof(m[1]);
  if (!proof) return null;
  let verified;
  try {
    verified = verifySiwsProof(proof, { action: SESSION_ACTION });
  } catch (err) {
    // Refusal detail is server-side only; the wire gets a plain 401.
    console.error("kingdom auth refused:", err.code ?? err.message);
    return null;
  }
  const headerWallet = req.headers["x-kingdom-wallet"];
  if (!headerWallet || headerWallet !== verified.address) return null;
  const user = userForWallet(verified.address);
  const session = sessions.establish(verified, user.id);
  if (!session) return null; // a spent proof minting a second session: replay
  req.kingdomSession = session;
  persist(); // a session was established (or swept): make it durable
  return user;
}

function callerOf(req) {
  if (DEV_HOOKS) {
    const auth = req.headers["authorization"] ?? "";
    const m = /^Bearer local:(.+)$/.exec(auth);
    if (m && users.has(m[1])) return users.get(m[1]);
    const wallet = req.headers["x-kingdom-wallet"];
    if (wallet) for (const u of users.values()) if (u.wallet === wallet) return u;
    return users.get("u_host");
  }
  return productionCaller(req);
}

/* ============================ entitlements ============================== */

function effectiveRole(user) {
  if (user.lapsed || user.banned) return "free";
  return user.role;
}
function readableChannels(user) {
  const rank = ROLE_RANK[effectiveRole(user)];
  return channels.filter((c) => ROLE_RANK[c.min_role_read] !== undefined && rank >= ROLE_RANK[c.min_role_read]);
}
function entitlementsFor(user) {
  const role = effectiveRole(user);
  const rank = ROLE_RANK[role];
  const postable = channels
    .filter((c) => c.kind === "text" && ROLE_RANK[c.min_role_post] !== undefined && rank >= ROLE_RANK[c.min_role_post])
    .map((c) => c.id);
  const member = rank >= 1;
  const operator = rank >= 2;
  return {
    role,
    capabilities: {
      post: member ? postable : [],
      react: member ? postable : [],
      tip: member,
      gift: member,
      commercial_post: member,
      spotlight_bid: member,
      pump_module: member ? "enter" : "none",
      pump_day_included: operator,
      atm_unlock_included: operator,
      nightshift_console: operator,
      autopilot_surface: false,
      mod_loft: !!user.moderator && !user.lapsed && !user.banned,
    },
    expires_at: role === "free" ? null : plusDays(30),
    founding: user.founding,
    modules: operator
      ? { pump: "on", nightshift: "on" }
      : member
        ? { pump: "on", nightshift: "preview" }
        : { pump: "off", nightshift: "off" },
  };
}
function memberShape(user) {
  return {
    user_id: user.id,
    display_name: user.displayName,
    role: effectiveRole(user),
    founding: user.founding,
    moderator: !!user.moderator,
  };
}
// B-3: deletion destroys the body. A tombstone never carries the
// original text — the store record is cleared at delete time and the
// shape blanks it again, so history, search-adjacent reads, and WS
// resume replay can never serve a deleted body.
function tombstone(m) {
  m.deleted_at = nowIso();
  m.body = "";
}
function messageShape(m, viewer) {
  return {
    id: m.id, channel_id: m.channel_id, seq: m.seq, author_id: m.author_id,
    body: m.deleted_at ? "" : m.body, thread_id: m.thread_id, reply_to: m.reply_to,
    created_at: m.created_at, edited_at: m.edited_at, deleted_at: m.deleted_at,
    reactions: [...m.reactions.entries()]
      .filter(([, actors]) => actors.size > 0)
      .map(([emoji, actors]) => ({ emoji, count: actors.size, mine: actors.has(viewer.id) })),
    commercial: m.commercial,
  };
}
function presenceShape(userId) {
  const p = presence.get(userId) ?? { state: "offline", activity: null, invisible: false };
  return { user_id: userId, state: p.state, activity: p.activity, invisible: p.invisible };
}

/* ============================== HTTP layer ============================== */

const sockets = new Set(); // live WS connections: { user, subs:Set, send(obj) }

function broadcast(channelId, frame, except = null) {
  for (const s of sockets) {
    if (s === except) continue;
    if (channelId === null || s.subs.has(channelId)) s.send(frame);
  }
}
function pushEntitlements(user) {
  // SW2-03 server half: the push carries the server-filtered channel
  // list alongside the entitlements, so a lapse lands atomically.
  const frame = {
    type: "role.update",
    payload: {
      entitlements: entitlementsFor(user),
      channels: readableChannels(user),
    },
  };
  for (const s of sockets) if (s.user.id === user.id) s.send(frame);
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "content-type": "application/json" });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => { data += c; });
    req.on("end", () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname;
  const user = callerOf(req);
  if (!user) return json(res, 401, { error: "unauthorized" });
  // Every POST route in this surface is a mutation (reports,
  // appeals, mod actions, suggestion dismissal, dev hooks). Persist
  // once, when the response has finished and the mutation is
  // complete — one hook instead of a call at every return point.
  if (req.method === "POST") res.on("finish", () => persist());
  try {
    if (req.method === "GET" && path === "/api/entitlements") return json(res, 200, entitlementsFor(user));
    if (req.method === "GET" && path === "/api/channels") return json(res, 200, { channels: readableChannels(user) });
    if (req.method === "GET" && path === "/api/spotlight") {
      return json(res, 200, computeSpotlightState(spotlightWins, Date.now()));
    }
    if (req.method === "GET" && path === "/api/me") return json(res, 200, { user_id: user.id, member: memberShape(user) });
    if (req.method === "GET" && path === "/api/members") {
      return json(res, 200, { members: [...users.values()].map(memberShape) });
    }
    if (req.method === "GET" && path === "/api/history") {
      const channelId = url.searchParams.get("channel_id");
      const ch = channelById.get(channelId);
      if (!ch || !readableChannels(user).includes(ch)) return json(res, 404, { error: "not_found" });
      const beforeSeq = url.searchParams.get("before_seq");
      const threadId = url.searchParams.get("thread_id");
      const parsedLimit = Number(url.searchParams.get("limit") ?? 50);
      const limit = Math.min(parsedLimit > 0 ? parsedLimit : 50, 200);
      const eligible = messages
        .filter((m) => m.channel_id === channelId && (beforeSeq === null || m.seq < Number(beforeSeq)) && (threadId === null || m.thread_id === threadId))
        .sort((a, b) => a.seq - b.seq);
      const page = eligible.slice(-limit);
      return json(res, 200, {
        messages: page.map((m) => messageShape(m, user)),
        has_more: eligible.length > page.length,
      });
    }
    if (req.method === "GET" && path === "/api/search") {
      // B-8: search requires a real query and is capped — the old
      // no-q behaviour returned the whole readable corpus (PoC P7).
      const qRaw = url.searchParams.get("q");
      if (qRaw === null || qRaw.trim() === "") return json(res, 400, { error: "q_required" });
      const q = qRaw.toLowerCase();
      const readable = new Set(readableChannels(user).map((c) => c.id));
      return json(res, 200, {
        messages: messages
          .filter((m) => readable.has(m.channel_id) && m.deleted_at === null && m.body.toLowerCase().includes(q))
          .slice(0, SEARCH_RESULT_CAP)
          .map((m) => messageShape(m, user)),
        threads: threads.filter((t) => readable.has(t.channel_id) && t.title.toLowerCase().includes(q)).slice(0, SEARCH_RESULT_CAP),
      });
    }
    if (req.method === "GET" && path === "/api/threads") {
      const channelId = url.searchParams.get("channel_id");
      const ch = channelById.get(channelId);
      if (!ch || !readableChannels(user).includes(ch)) return json(res, 404, { error: "not_found" });
      return json(res, 200, { threads: threads.filter((t) => t.channel_id === channelId) });
    }
    if (req.method === "GET" && path === "/api/modules/pump") {
      const operator = ROLE_RANK[effectiveRole(user)] >= 2;
      return json(res, 200, {
        wallets: [
          { address_short: "HoSt…1111", balance_text: "1.2400 SOL", tank_state_text: "Tank armed" },
          { address_short: "MiNe…2222", balance_text: "0.8500 SOL", tank_state_text: "Tank low" },
        ],
        day_bank: { banked_days: 2, active_remaining_seconds: null, first_day_free: true },
        atm: { state: operator ? "included" : "locked" },
      });
    }
    if (req.method === "GET" && path === "/api/modules/nightshift") {
      return json(res, 200, {
        fleet: {
          headline: "Fleet nominal — 4 rigs reporting",
          lines: [
            { label: "Active rigs", value: "4" },
            { label: "Best round", value: "128 ORE" },
          ],
        },
        suggestions,
      });
    }
    if (req.method === "GET" && path === "/api/intel") {
      return json(res, 200, {
        items: [
          { title: "Round window shifting earlier", body: "Motherlode rounds landed 40 minutes earlier than the weekly median.", severity: "INFO", at: nowIso() },
          { title: "Two wallets went dark", body: "Regular winners from last week have not placed in 48 hours.", severity: "ALERT", at: nowIso() },
        ],
      });
    }
    if (req.method === "GET" && path === "/api/passes") {
      return json(res, 200, {
        lifetime_holder: effectiveRole(user) === "prestige",
        prestige_seats_remaining: 97,
      });
    }
    if (req.method === "GET" && path === "/api/crown") {
      return json(res, 200, { holder_name: "Operator Ola", month: "November 2026" });
    }
    if (req.method === "GET" && path === "/api/sanctions") {
      return json(res, 200, {
        sanctions: sanctions
          .filter((s) => s.user_id === user.id)
          .map((s) => ({
            sanction_id: s.sanction_id, rung: s.rung, reason_category: s.reason_category,
            duration_sec: s.duration_sec, appeal: { state: s.appeal.state },
          })),
      });
    }
    if (req.method === "GET" && path === "/api/mod/queue") {
      if (!entitlementsFor(user).capabilities.mod_loft) return json(res, 403, { error: "not_entitled" });
      return json(res, 200, {
        items: modQueue.map((item) => ({
          report_id: item.report_id, state: item.state, claimed_by: item.claimed_by,
          reason: item.reason, reporter_count: item.reporter_count,
          snapshot: {
            body: item.snapshot.body, author_id: item.snapshot.author_id,
            channel_id: item.snapshot.channel_id, created_at: item.snapshot.created_at,
            context: item.snapshot.context.map((m) => messageShape(m, user)),
          },
          author_history: item.author_history,
          appeal: item.appeal,
        })),
      });
    }
    if (req.method === "GET" && path === "/api/mod/log") {
      if (!entitlementsFor(user).capabilities.mod_loft) return json(res, 403, { error: "not_entitled" });
      return json(res, 200, { entries: modLog });
    }
    if (req.method === "POST" && path === "/api/reports") {
      const body = await readBody(req);
      const target = messages.find((m) => m.id === body.target_id);
      if (body.target_kind !== "message" || !target) return json(res, 404, { error: "not_found" });
      const targetChannel = channelById.get(target.channel_id);
      if (!targetChannel || !readableChannels(user).includes(targetChannel)) return json(res, 404, { error: "not_found" });
      modQueue.push({
        report_id: `r_${++reportCounter}`, state: "open", claimed_by: null,
        reason: body.reason ?? "other", reporter_count: 1,
        snapshot: snapshotOf(target), author_history: [], appeal: null, sanction_id: null,
      });
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && path === "/api/appeals") {
      const body = await readBody(req);
      const sanction = sanctions.find((s) => s.sanction_id === body.sanction_id && s.user_id === user.id);
      if (!sanction) return json(res, 404, { error: "not_found" });
      // A-1: an appeal is already pending on this sanction — the
      // repeat is idempotent (200, no duplicate queue item). Only a
      // decided sanction (upheld) may be appealed afresh.
      if (sanction.appeal.state === "pending") return json(res, 200, { ok: true });
      sanction.appeal.state = "pending";
      sanction.statement = body.statement ?? "";
      modQueue.push({
        report_id: `r_${++reportCounter}`, state: "open", claimed_by: null,
        reason: sanction.reason_category, reporter_count: 1,
        snapshot: { body: sanction.statement, author_id: user.id, channel_id: "ch_general", created_at: nowIso(), context: [] },
        author_history: [],
        appeal: { statement: sanction.statement, sanction_by: "u_mod", state: "pending" },
        sanction_id: sanction.sanction_id,
      });
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && path === "/api/mod/claim") {
      if (!entitlementsFor(user).capabilities.mod_loft) return json(res, 403, { error: "not_entitled" });
      const body = await readBody(req);
      const item = modQueue.find((i) => i.report_id === body.report_id);
      if (!item || item.state !== "open") return json(res, 409, { error: "not_open" });
      item.state = "claimed";
      item.claimed_by = user.id;
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && path === "/api/mod/action") {
      if (!entitlementsFor(user).capabilities.mod_loft) return json(res, 403, { error: "not_entitled" });
      const body = await readBody(req);
      const item = modQueue.find((i) => i.report_id === body.report_id);
      if (!item || item.state === "closed") return json(res, 404, { error: "not_found" });
      if (item.claimed_by && item.claimed_by !== user.id && !body.override_claim) {
        return json(res, 409, { error: "claimed_by_other" });
      }
      if (!["content_removed", "slowmode", "mute", "suspension", "ban"].includes(body.action)) {
        return json(res, 400, { error: "unknown_action" });
      }
      const authorId = item.snapshot.author_id;
      if (body.action === "content_removed") {
        // A-2: remove the reported message by its recorded identity.
        // No body-text fallback — identical bodies must never cause
        // the wrong message to be removed.
        const target = item.snapshot.message_id
          ? messages.find((m) => m.id === item.snapshot.message_id)
          : undefined;
        if (target && !target.deleted_at) {
          tombstone(target);
          broadcast(target.channel_id, {
            type: "message.delete",
            channel_id: target.channel_id,
            payload: { channel_id: target.channel_id, message_id: target.id, seq: target.seq },
          });
        }
      } else if (["slowmode", "mute", "suspension", "ban"].includes(body.action)) {
        sanctions.push({
          sanction_id: `san_${++sanctionCounter}`, user_id: authorId,
          rung: body.action, reason_category: body.reason_code ?? "other",
          duration_sec: body.duration_sec ?? null, appeal: { state: "none" }, statement: null,
        });
        if (body.action === "suspension" || body.action === "ban") {
          const author = users.get(authorId);
          if (author) { author.banned = true; pushEntitlements(author); }
        }
      }
      item.state = "closed";
      modLog.push({ actor_id: user.id, action: body.action, target_id: authorId, reason: body.reason_code ?? "other", at: nowIso() });
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && path === "/api/mod/appeal") {
      if (!entitlementsFor(user).capabilities.mod_loft) return json(res, 403, { error: "not_entitled" });
      const body = await readBody(req);
      const item = modQueue.find((i) => i.report_id === body.report_id);
      if (!item || !item.appeal || item.state === "closed") return json(res, 404, { error: "not_found" });
      const sanction = sanctions.find((s) => s.sanction_id === item.sanction_id);
      if (sanction) {
        sanction.appeal.state = body.outcome;
        if (body.outcome === "overturned") {
          sanctions.splice(sanctions.indexOf(sanction), 1);
          const author = users.get(sanction.user_id);
          if (author && author.banned) { author.banned = false; pushEntitlements(author); }
        }
      }
      if (item.appeal) item.appeal.state = body.outcome;
      item.state = "closed";
      modLog.push({ actor_id: user.id, action: `appeal_${body.outcome}`, target_id: item.snapshot.author_id, reason: body.reason_code ?? "other", at: nowIso() });
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && path === "/api/modules/nightshift/suggestions") {
      // B-9: dismissal mutates shared state — it requires the
      // nightshift console entitlement (operator+). Free callers and
      // read-only preview members are refused.
      if (!entitlementsFor(user).capabilities.nightshift_console) return json(res, 403, { error: "not_entitled" });
      const body = await readBody(req);
      const idx = suggestions.findIndex((s) => s.id === body.suggestion_id);
      if (idx === -1) return json(res, 404, { error: "not_found" });
      suggestions.splice(idx, 1);
      return json(res, 200, { ok: true });
    }
    // LOCAL TEST HOOKS (not contract surface): drive SW2-03 — a lapse
    // (or restore) pushes role.update carrying the filtered channels.
    // B-1: gated behind KINGDOM_DEV_HOOKS — in a default boot these
    // routes do not exist and fall through to the 404 below.
    if (DEV_HOOKS && req.method === "POST" && path === "/api/dev/lapse") {
      const body = await readBody(req);
      const target = users.get(body.user_id);
      if (!target) return json(res, 404, { error: "not_found" });
      target.lapsed = true;
      pushEntitlements(target);
      return json(res, 200, { ok: true });
    }
    if (DEV_HOOKS && req.method === "POST" && path === "/api/dev/restore") {
      const body = await readBody(req);
      const target = users.get(body.user_id);
      if (!target) return json(res, 404, { error: "not_found" });
      target.lapsed = false;
      target.banned = false;
      pushEntitlements(target);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: "not_found" });
  } catch (err) {
    // A-3: internal error text is logged server-side only; the
    // caller gets a generic string, never implementation detail.
    console.error("kingdom request failed:", err);
    return json(res, 500, { error: "internal_error" });
  }
});

/* ============================ WebSocket layer =========================== */

// B-8: one WS frame may carry at most 64 KiB — enforced on the
// announced length in FrameParser (before buffering) and again on
// the decoded text in handleClientFrame.
const MAX_WS_FRAME_BYTES = 64 * 1024;
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const acceptKey = (key) => crypto.createHash("sha1").update(key + WS_GUID).digest("base64");

function encodeFrame(text) {
  const payload = Buffer.from(text, "utf8");
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

// Minimal frame parser: handles masked client frames, fragmentation
// is not expected from the client (single-frame sends) but partial
// TCP chunks are buffered correctly.
class FrameParser {
  constructor(onText, onClose) {
    this.buf = Buffer.alloc(0);
    this.onText = onText;
    this.onClose = onClose;
  }
  push(chunk) {
    if (this.dead) return;
    this.buf = Buffer.concat([this.buf, chunk]);
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buf.length < off + 2) return;
        len = this.buf.readUInt16BE(off); off += 2;
      } else if (len === 127) {
        if (this.buf.length < off + 8) return;
        len = Number(this.buf.readBigUInt64BE(off)); off += 8;
      }
      if (len > MAX_WS_FRAME_BYTES) {
        // Announced length over the cap: never buffer it — close.
        this.dead = true;
        this.onClose();
        return;
      }
      const maskLen = masked ? 4 : 0;
      if (this.buf.length < off + maskLen + len) return;
      let payload = this.buf.subarray(off + maskLen, off + maskLen + len);
      if (masked) {
        const mask = this.buf.subarray(off, off + 4);
        payload = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
      }
      this.buf = this.buf.subarray(off + maskLen + len);
      if (opcode === 0x8) { this.onClose(); return; }
      if (opcode === 0x9) continue; // ping: the client's own keepalive is app-level; ignore
      if (opcode === 0x1 || opcode === 0x0) this.onText(payload.toString("utf8"));
    }
  }
}

const idempotency = new Map(); // `${userId}:${frameId}` -> { message_id, seq }
const lastSendAt = new Map(); // `${userId}:${channelId}` -> epoch ms

function frame(type, payload, channelId) {
  const env = { type, ts: nowIso(), payload };
  if (channelId) env.channel_id = channelId;
  return env;
}
function errorFrame(forId, code, message, channelId) {
  const payload = { code, message };
  if (forId) payload.for_id = forId;
  if (channelId) payload.channel_id = channelId;
  return { type: "error", ts: nowIso(), payload };
}

// B-7: typing/edit/react frames are relay-class — cheap to send,
// broadcast to subscribers, and were relayed without any limit
// (audit PoC P6: a 50-frame burst relayed in full). Per-connection
// sliding window: at most 20 relay-class frames per second; excess
// frames are dropped, never relayed.
const RELAY_CLASS = new Set(["typing", "edit", "react"]);
const RELAY_LIMIT = 20;
const RELAY_WINDOW_MS = 1000;
function relayAllowed(sock) {
  const now = Date.now();
  const times = (sock.relayTimes ??= []);
  while (times.length && now - times[0] >= RELAY_WINDOW_MS) times.shift();
  if (times.length >= RELAY_LIMIT) return false;
  times.push(now);
  return true;
}

function handleClientFrame(sock, text) {
  // A production session never outlives its proof: once the session
  // expires the connection's identity is gone, whatever the socket
  // still believes. (Dev-stub connections carry no session.)
  if (sock.session && Date.now() >= sock.session.expiresAtMs) {
    sock.send(errorFrame(null, "session_expired", "the session has expired; sign in again"));
    sock.close?.();
    return;
  }
  if (Buffer.byteLength(text, "utf8") > MAX_WS_FRAME_BYTES) {
    sock.send(errorFrame(null, "message_too_large", "frame exceeds the size cap"));
    return;
  }
  let env;
  try { env = JSON.parse(text); } catch { return; }
  if (RELAY_CLASS.has(env.type) && !relayAllowed(sock)) return;
  const user = sock.user;
  const payload = env.payload ?? {};
  const channelId = env.channel_id ?? payload.channel_id;
  switch (env.type) {
    case "subscribe": {
      const readable = new Set(readableChannels(user).map((c) => c.id));
      for (const id of payload.channel_ids ?? []) {
        if (readable.has(id)) {
          sock.subs.add(id);
        } else {
          // Per-id refusal, never silently granted (CONTRACT §3).
          sock.send(errorFrame(null, "not_entitled", `cannot subscribe to ${id}`, id));
        }
      }
      // Presence snapshot on subscribe (CONTRACT §6).
      for (const uid of users.keys()) sock.send(frame("presence", { presence: presenceShape(uid) }));
      break;
    }
    case "unsubscribe": {
      for (const id of payload.channel_ids ?? []) sock.subs.delete(id);
      break;
    }
    case "resume": {
      const readable = new Set(readableChannels(user).map((c) => c.id));
      for (const [chId, lastSeq] of Object.entries(payload.last_seq ?? {})) {
        if (!readable.has(chId)) continue;
        sock.subs.add(chId);
        const gap = messages
          .filter((m) => m.channel_id === chId && m.seq > Number(lastSeq))
          .sort((a, b) => a.seq - b.seq);
        if (gap.length > 500) {
          sock.send(frame("resync", { channel_id: chId, reason: "behind" }, chId));
        } else {
          for (const m of gap) sock.send(frame("message", { message: messageShape(m, user) }, chId));
        }
      }
      break;
    }
    case "send": {
      const key = `${user.id}:${env.id}`;
      if (env.id && idempotency.has(key)) {
        const prior = idempotency.get(key);
        sock.send(frame("ack", { for_id: env.id, message_id: prior.message_id, seq: prior.seq }, channelId));
        return;
      }
      const ch = channelById.get(channelId);
      const ents = entitlementsFor(user);
      if (!ch || !ents.capabilities.post.includes(channelId)) {
        sock.send(errorFrame(env.id, "not_entitled", "posting is not entitled in this channel", channelId));
        return;
      }
      if (ch.slowmode_sec > 0) {
        const last = lastSendAt.get(`${user.id}:${channelId}`) ?? 0;
        const waitMs = ch.slowmode_sec * 1000 - (Date.now() - last);
        if (waitMs > 0) {
          sock.send(errorFrame(env.id, "slowmode", `slowmode: wait ${Math.ceil(waitMs / 1000)}s`, channelId));
          return;
        }
      }
      const seq = seqByChannel.get(channelId) + 1;
      seqByChannel.set(channelId, seq);
      const m = {
        id: `m_${++msgCounter}`, channel_id: channelId, seq,
        author_id: user.id, body: String(payload.body ?? ""),
        thread_id: payload.thread_id ?? null, reply_to: payload.reply_to ?? null,
        created_at: nowIso(), edited_at: null, deleted_at: null,
        reactions: new Map(), commercial: false,
      };
      messages.push(m);
      if (m.thread_id !== null) {
        const thread = threads.find((t) => t.id === m.thread_id);
        if (thread) {
          thread.reply_count += 1;
          thread.last_activity_at = m.created_at;
        }
      }
      lastSendAt.set(`${user.id}:${channelId}`, Date.now());
      if (env.id) idempotency.set(key, { message_id: m.id, seq });
      sock.send(frame("ack", { for_id: env.id, message_id: m.id, seq }, channelId));
      // Broadcast incl. the sender — the client reconciles by id
      // (CONTRACT §4). A fresh message has no reactions, so the
      // serialization is viewer-independent here.
      broadcast(channelId, frame("message", { message: messageShape(m, user) }, channelId));
      persist();
      break;
    }
    case "edit": {
      const m = messages.find((x) => x.id === payload.message_id && x.channel_id === channelId);
      if (!m || m.author_id !== user.id) { sock.send(errorFrame(null, "not_entitled", "own messages only")); return; }
      if (m.deleted_at) { sock.send(errorFrame(null, "message_deleted", "deleted messages cannot be edited")); return; }
      m.body = String(payload.body ?? m.body);
      m.edited_at = nowIso();
      sendToChannel(channelId, (viewer) => frame("message.update", { message: messageShape(m, viewer) }, channelId));
      persist();
      break;
    }
    case "delete": {
      const m = messages.find((x) => x.id === payload.message_id && x.channel_id === channelId);
      if (!m || (m.author_id !== user.id && !user.moderator)) { sock.send(errorFrame(null, "not_entitled", "own messages only")); return; }
      if (!m.deleted_at) {
        tombstone(m);
        broadcast(channelId, frame("message.delete", { channel_id: channelId, message_id: m.id, seq: m.seq }, channelId));
        persist();
      }
      break;
    }
    case "react": {
      const ents = entitlementsFor(user);
      if (!ents.capabilities.react.includes(channelId)) { sock.send(errorFrame(null, "not_entitled", "reactions are not entitled in this channel")); return; }
      const m = messages.find((x) => x.id === payload.message_id && x.channel_id === channelId);
      if (!m) return;
      const actors = m.reactions.get(payload.emoji) ?? new Set();
      if (payload.op === "add") actors.add(user.id); else actors.delete(user.id);
      m.reactions.set(payload.emoji, actors);
      broadcast(channelId, frame("reaction", {
        message_id: m.id, emoji: payload.emoji, count: actors.size, actor_ids: [...actors],
      }, channelId));
      persist();
      break;
    }
    case "typing": {
      // Relay is an extension beyond CONTRACT §4 (the client's inbound
      // typing path is a stub — applyTypingStub); harmless if ignored.
      broadcast(channelId, frame("typing", { user_id: user.id, state: payload.state }, channelId), sock);
      break;
    }
    case "presence.set": {
      const p = presence.get(user.id) ?? { state: "online", activity: null, invisible: false };
      p.invisible = !!payload.invisible;
      presence.set(user.id, p);
      broadcast(null, frame("presence", { presence: presenceShape(user.id) }));
      persist();
      break;
    }
    default:
      break;
  }
}

// Broadcast with per-viewer serialization (reaction `mine` differs).
function sendToChannel(channelId, makeFrame) {
  for (const s of sockets) if (s.subs.has(channelId)) s.send(makeFrame(s.user));
}

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== "/ws") { socket.destroy(); return; }
  const key = req.headers["sec-websocket-key"];
  if (!key) { socket.destroy(); return; }
  const user = callerOf(req);
  if (!user) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
    "Upgrade: websocket\r\n" +
    "Connection: Upgrade\r\n" +
    `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`,
  );
  const sock = {
    user,
    session: req.kingdomSession ?? null,
    subs: new Set(),
    send(obj) {
      try { socket.write(encodeFrame(JSON.stringify(obj))); } catch { /* closed */ }
    },
    close() {
      try { socket.end(); } catch { /* closed */ }
    },
  };
  sockets.add(sock);
  const p = presence.get(user.id) ?? { state: "offline", activity: null, invisible: false };
  if (p.state === "offline" && !p.invisible) {
    p.state = "online";
    presence.set(user.id, p);
    broadcast(null, frame("presence", { presence: presenceShape(user.id) }));
    persist();
  }
  const parser = new FrameParser(
    (text) => handleClientFrame(sock, text),
    () => socket.end(),
  );
  socket.on("data", (chunk) => parser.push(chunk));
  const onGone = () => {
    if (!sockets.delete(sock)) return;
    const stillConnected = [...sockets].some((s) => s.user.id === user.id);
    if (!stillConnected) {
      const pp = presence.get(user.id);
      if (pp && pp.state !== "offline") {
        pp.state = "offline";
        presence.set(user.id, pp);
        broadcast(null, frame("presence", { presence: presenceShape(user.id) }));
        persist();
      }
    }
  };
  socket.on("close", onGone);
  socket.on("error", onGone);
  // HTTP upgrade sockets are allowHalfOpen: a peer that drops TCP
  // without a WS close frame emits "end" here but never "close", so
  // without this the socket wrapper (and its presence) leaks forever.
  // Complete the close; onGone is delete-guarded and idempotent.
  socket.on("end", () => { socket.end(); onGone(); });
  if (head && head.length) parser.push(head);
});

/* ============================ persistence (P1) =========================== */
// Durable state behind the seams: sessions via auth.mjs's
// snapshot/restore pair; the community state (users, messages,
// presence, sanctions, mod queue/log, spotlight wins, suggestions,
// counters, WS idempotency) via the serialize/restore pair below.
// Active only when KINGDOM_STATE_FILE is set (production unit);
// unset keeps the historical in-memory local-rig shape.
//
// Save discipline: persist() is called after every mutation —
// session establishment (productionCaller), wallet provisioning
// (userForWallet), every mutating WS frame case, presence flips on
// connect/disconnect, and (via one response-finish hook) every POST
// route. lastSendAt is deliberately NOT persisted: slowmode timing
// is an ephemeral rate limit, and a restart forgiving it is safe.

const fileStore = STATE_FILE ? createFileStore(STATE_FILE) : null;

function serializeMessageRecord(m) {
  return {
    ...m,
    reactions: [...m.reactions.entries()].map(([emoji, actors]) => [emoji, [...actors]]),
  };
}
function deserializeMessageRecord(raw) {
  return {
    ...raw,
    reactions: new Map((raw.reactions ?? []).map(([emoji, actors]) => [emoji, new Set(actors)])),
  };
}
function serializeSnapshot(snap) {
  if (!snap) return snap;
  return { ...snap, context: (snap.context ?? []).map(serializeMessageRecord) };
}
function deserializeSnapshot(raw) {
  if (!raw) return raw;
  return { ...raw, context: (raw.context ?? []).map(deserializeMessageRecord) };
}

function serializeState() {
  return {
    version: STATE_FORMAT_VERSION,
    saved_at: nowIso(),
    sessions: sessions.snapshot(),
    community: {
      users: [...users.values()].map((u) => ({ ...u })),
      messages: messages.map(serializeMessageRecord),
      msg_counter: msgCounter,
      seq_by_channel: [...seqByChannel.entries()],
      threads: threads.map((t) => ({ ...t })),
      presence: [...presence.entries()].map(([id, p]) => [id, { ...p }]),
      sanctions: sanctions.map((s) => ({ ...s, appeal: { ...s.appeal } })),
      report_counter: reportCounter,
      sanction_counter: sanctionCounter,
      mod_queue: modQueue.map((item) => ({ ...item, snapshot: serializeSnapshot(item.snapshot) })),
      mod_log: modLog.map((e) => ({ ...e })),
      spotlight_wins: spotlightWins.map((w) => ({ ...w })),
      suggestions: suggestions.map((s) => ({ ...s })),
      idempotency: [...idempotency.entries()].map(([k, v]) => [k, { ...v }]),
    },
  };
}

function restoreState(doc) {
  const c = doc.community;
  users.clear();
  for (const u of c.users) users.set(u.id, u);
  messages.length = 0;
  for (const raw of c.messages) messages.push(deserializeMessageRecord(raw));
  msgCounter = c.msg_counter;
  seqByChannel = new Map(c.seq_by_channel);
  threads.length = 0;
  threads.push(...c.threads);
  presence.clear();
  for (const [id, p] of c.presence) presence.set(id, p);
  sanctions.length = 0;
  sanctions.push(...c.sanctions);
  reportCounter = c.report_counter;
  sanctionCounter = c.sanction_counter;
  modQueue.length = 0;
  for (const item of c.mod_queue) modQueue.push({ ...item, snapshot: deserializeSnapshot(item.snapshot) });
  modLog.length = 0;
  modLog.push(...c.mod_log);
  spotlightWins.length = 0;
  spotlightWins.push(...c.spotlight_wins);
  suggestions.length = 0;
  suggestions.push(...c.suggestions);
  idempotency.clear();
  for (const [k, v] of c.idempotency) idempotency.set(k, v);
  sessions.restore(doc.sessions);
}

// Save the full state now. A failed save is logged, never thrown
// into a request/frame handler: durability degrades loudly in the
// log instead of taking the service down mid-conversation. (Boot is
// the opposite posture — see below.)
function persist() {
  if (!fileStore) return;
  try {
    fileStore.save(serializeState());
  } catch (err) {
    console.error("kingdom state save failed:", err);
  }
}

// Boot: an existing store REPLACES the seed wholesale (the seed is
// a first-boot bootstrap, never layered over real state). A store
// that exists but cannot be read or parsed fails the boot loudly —
// reseeding over a real community in silence is the one outcome
// this design refuses.
if (fileStore) {
  const doc = fileStore.load();
  if (doc) {
    restoreState(doc);
    console.log(`kingdom state restored from ${STATE_FILE} (saved_at ${doc.saved_at})`);
  } else {
    persist();
    console.log(`kingdom state seeded on first boot -> ${STATE_FILE}`);
  }
}

server.listen(PORT, HOST, () => {
  console.log(`kingdom backend listening on ${HOST}:${PORT} (ws at /ws; identity: ${DEV_HOOKS ? "DEV STUB (KINGDOM_DEV_HOOKS=1)" : "SIWS session"}; state: ${STATE_FILE ?? "in-memory"})`);
});
