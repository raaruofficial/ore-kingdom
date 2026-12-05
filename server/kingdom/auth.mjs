// Ore Kingdom — production SIWS session auth for the kingdom backend.
//
// THE MECHANISM IS THE HOST WRAPPER'S, MIRRORED — not a parallel
// invention. The forum host (host/staging-v014/server.ts,
// requireSiwsIdentity) already verifies SIWS proofs server-side for
// every gated action; this module ports that verification to the
// kingdom backend's zero-dependency Node shape: the message must
// parse; the parsed address must be the proof key's own address; the
// canonical re-serialization of the parsed message must byte-equal
// the signed message; the ed25519 signature must verify for the
// presented key.
//
// B-6 DISCIPLINE, PRESERVED (the login-proof replay hole B-6 closed
// on main stays closed here):
//   - a proof MUST carry an expirationTime (absent = refused, never
//     silently immortal);
//   - a proof MUST carry an issuedAt inside the 5-minute freshness
//     window (60s issuer clock skew tolerated) — a captured proof is
//     dead within minutes;
//   - a proof MUST be bound to its purpose: the signed message's
//     Request ID names the action it authorises. Here the action is
//     the kingdom session itself (SESSION_ACTION), so a proof minted
//     for any forum action replays neither across actions nor across
//     surfaces, and a kingdom session proof authorises nothing on the
//     forum host;
//   - and one step beyond the wrapper, possible because this backend
//     is session-shaped rather than per-action: ONE PROOF ESTABLISHES
//     AT MOST ONE SESSION, EVER. The session store keeps a
//     consumed-proof ledger — when a session ends (expiry, or
//     supersession by a fresher proof for the same wallet), its proof
//     can never mint a session again, even inside its freshness
//     window. Re-presenting a live session's own proof resumes that
//     session; it does not create a second one.
//
// SESSION LAYER / PERSISTENCE SEAM: createSessionStore() is the whole
// session layer behind a narrow interface (establish / retire /
// sweep). The Maps behind the interface are the state; snapshot() /
// restore() (P1, 2026-12-04) are the durability pair — a file store
// (store.mjs) carries the snapshot across restarts without touching
// proof verification or any caller.

import crypto from "node:crypto";

/* ============================ base58 (wrapper port) ============================ */

const B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Encode(bytes) {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  const digits = [];
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) { digits.push(carry % 58); carry = Math.floor(carry / 58); }
  }
  return "1".repeat(zeros) + digits.reverse().map((d) => B58_ALPHABET[d]).join("");
}

/* ====================== SIWS message shape (wrapper port) ====================== */
// Same grammar as host/staging-v014/server.ts SIWS_MESSAGE_RE and
// @solana/wallet-standard-util's createSignInMessageText — the text
// the Android client builds in util/SiwsMessage.kt.

const SIWS_MESSAGE_RE = (() => {
  const DOMAIN = "(?<domain>[^\\n]+?) wants you to sign in with your Solana account:\\n";
  const ADDRESS = "(?<address>[^\\n]+)(?:\\n|$)";
  const STATEMENT = "(?:\\n(?<statement>[\\S\\s]*?)(?:\\n|$))??";
  const URI = "(?:\\nURI: (?<uri>[^\\n]+))?";
  const VERSION = "(?:\\nVersion: (?<version>[^\\n]+))?";
  const CHAIN_ID = "(?:\\nChain ID: (?<chainId>[^\\n]+))?";
  const NONCE = "(?:\\nNonce: (?<nonce>[^\\n]+))?";
  const ISSUED_AT = "(?:\\nIssued At: (?<issuedAt>[^\\n]+))?";
  const EXPIRATION_TIME = "(?:\\nExpiration Time: (?<expirationTime>[^\\n]+))?";
  const NOT_BEFORE = "(?:\\nNot Before: (?<notBefore>[^\\n]+))?";
  const REQUEST_ID = "(?:\\nRequest ID: (?<requestId>[^\\n]+))?";
  const RESOURCES = "(?:\\nResources:(?<resources>(?:\\n- [^\\n]+)*))?";
  return new RegExp(`^${DOMAIN}${ADDRESS}${STATEMENT}${URI}${VERSION}${CHAIN_ID}${NONCE}${ISSUED_AT}${EXPIRATION_TIME}${NOT_BEFORE}${REQUEST_ID}${RESOURCES}\\n*$`);
})();

export function parseSiwsMessageText(text) {
  const match = SIWS_MESSAGE_RE.exec(text);
  if (!match?.groups) return null;
  const g = match.groups;
  return {
    domain: g.domain, address: g.address, statement: g.statement,
    uri: g.uri, version: g.version, nonce: g.nonce, chainId: g.chainId,
    issuedAt: g.issuedAt, expirationTime: g.expirationTime,
    notBefore: g.notBefore, requestId: g.requestId,
    resources: g.resources ? g.resources.split("\n- ").slice(1) : undefined,
  };
}

export function createSiwsMessageText(p) {
  let message = `${p.domain} wants you to sign in with your Solana account:\n${p.address}`;
  if (p.statement) message += `\n\n${p.statement}`;
  const fields = [];
  if (p.uri) fields.push(`URI: ${p.uri}`);
  if (p.version) fields.push(`Version: ${p.version}`);
  if (p.chainId) fields.push(`Chain ID: ${p.chainId}`);
  if (p.nonce) fields.push(`Nonce: ${p.nonce}`);
  if (p.issuedAt) fields.push(`Issued At: ${p.issuedAt}`);
  if (p.expirationTime) fields.push(`Expiration Time: ${p.expirationTime}`);
  if (p.notBefore) fields.push(`Not Before: ${p.notBefore}`);
  if (p.requestId) fields.push(`Request ID: ${p.requestId}`);
  if (p.resources) { fields.push("Resources:"); for (const r of p.resources) fields.push(`- ${r}`); }
  if (fields.length) message += `\n\n${fields.join("\n")}`;
  return message;
}

/* ============================ proof verification ============================ */

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
function verifyEd25519(message, signature, publicKeyRaw) {
  try {
    if (publicKeyRaw.length !== 32 || signature.length !== 64) return false;
    const key = crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyRaw)]),
      format: "der", type: "spki",
    });
    return crypto.verify(null, Buffer.from(message), key, Buffer.from(signature));
  } catch { return false; }
}

export const SIWS_FRESHNESS_MS = 5 * 60_000; // B-6: issuedAt freshness window
export const SIWS_CLOCK_SKEW_MS = 60_000;    // tolerated issuer clock lead
// The one action a kingdom session proof names (B-6 binding). The
// client mints it with SiwsMessage.build(address, SESSION_ACTION).
export const SESSION_ACTION = "kingdomSession";

export class SiwsRefusal extends Error {
  constructor(code) { super(code); this.code = code; }
}

// Verify a SIWS proof object { messageBase64, signatureBase64,
// publicKeyBase64 } — the exact shape HostApi.siwsIdentity produces —
// under the wrapper's requireSiwsIdentity checks, in the wrapper's
// order. Returns { address, issuedAtMs, expirationMs, proofHash }.
// Throws SiwsRefusal with a stable machine code otherwise; callers
// answer a generic 401 and log the code (no oracle on the wire).
export function verifySiwsProof(proof, { action = SESSION_ACTION, now = Date.now() } = {}) {
  if (!proof || typeof proof !== "object") throw new SiwsRefusal("proof_missing");
  const { messageBase64, signatureBase64, publicKeyBase64 } = proof;
  if (typeof messageBase64 !== "string" || typeof signatureBase64 !== "string" || typeof publicKeyBase64 !== "string")
    throw new SiwsRefusal("proof_malformed");
  let signedMessage, signature, publicKey;
  try {
    signedMessage = Buffer.from(messageBase64, "base64");
    signature = Buffer.from(signatureBase64, "base64");
    publicKey = Buffer.from(publicKeyBase64, "base64");
  } catch { throw new SiwsRefusal("proof_malformed"); }
  const text = signedMessage.toString("utf8");
  const parsed = parseSiwsMessageText(text);
  if (!parsed) throw new SiwsRefusal("proof_unparseable");
  const address = base58Encode(publicKey);
  if (parsed.address !== address) throw new SiwsRefusal("address_mismatch");
  if (createSiwsMessageText(parsed) !== text) throw new SiwsRefusal("noncanonical");
  if (!parsed.expirationTime) throw new SiwsRefusal("no_expiry");
  const expirationMs = Date.parse(parsed.expirationTime);
  if (!Number.isFinite(expirationMs) || !(now < expirationMs)) throw new SiwsRefusal("expired");
  if (parsed.notBefore) {
    const notBeforeMs = Date.parse(parsed.notBefore);
    if (Number.isFinite(notBeforeMs) && now < notBeforeMs) throw new SiwsRefusal("not_yet_valid");
  }
  if (!parsed.issuedAt) throw new SiwsRefusal("no_issued_at");
  const issuedAtMs = Date.parse(parsed.issuedAt);
  if (!Number.isFinite(issuedAtMs) || now - issuedAtMs > SIWS_FRESHNESS_MS || issuedAtMs - now > SIWS_CLOCK_SKEW_MS)
    throw new SiwsRefusal("stale");
  if (parsed.requestId !== action) throw new SiwsRefusal("wrong_action");
  if (!verifyEd25519(signedMessage, signature, publicKey)) throw new SiwsRefusal("bad_signature");
  return {
    address,
    issuedAtMs,
    expirationMs,
    proofHash: crypto.createHash("sha256").update(signature).digest("hex"),
  };
}

// The kingdom transport (KingdomTransport.kt authHeaders) carries the
// session credential in the Authorization Bearer slot. Its production
// content is the SIWS proof object above, JSON-serialized and
// base64-encoded for header carriage (base64url tolerated).
export function decodeBearerProof(token) {
  if (typeof token !== "string" || token === "") return null;
  try {
    const normalized = token.replace(/-/g, "+").replace(/_/g, "/");
    const parsed = JSON.parse(Buffer.from(normalized, "base64").toString("utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch { return null; }
}

/* =============================== session store =============================== */
// In-memory today; the interface is the persistence seam. A session
// never outlives its proof: its expiry is the earlier of the proof's
// expirationTime and the B-6 freshness horizon (issuedAt + freshness
// + skew), so no server-side state can stretch a credential past the
// window B-6 allows it.

export function createSessionStore() {
  const sessions = new Map();  // sessionId -> session
  const byProof = new Map();   // proofHash -> sessionId (live sessions only)
  const byWallet = new Map();  // wallet -> sessionId (live sessions only)
  const consumed = new Map();  // proofHash -> retainUntilMs (ended sessions' proofs)

  function retire(session, now) {
    sessions.delete(session.id);
    if (byProof.get(session.proofHash) === session.id) byProof.delete(session.proofHash);
    if (byWallet.get(session.wallet) === session.id) byWallet.delete(session.wallet);
    // The proof is spent: it may never mint a session again. Retain
    // the hash until the proof is beyond any freshness dispute.
    consumed.set(session.proofHash, session.expiresAtMs + SIWS_FRESHNESS_MS);
    void now;
  }

  function sweep(now) {
    for (const session of [...sessions.values()])
      if (now >= session.expiresAtMs) retire(session, now);
    for (const [hash, until] of [...consumed.entries()])
      if (now >= until) consumed.delete(hash);
  }

  return {
    // Present a verified proof: resume its live session, refuse a
    // spent proof, or establish the (single) session it may mint.
    // A fresher proof for a wallet supersedes that wallet's older
    // session — one live session per wallet identity.
    establish(verified, userId, now = Date.now()) {
      sweep(now);
      const liveId = byProof.get(verified.proofHash);
      if (liveId) {
        const live = sessions.get(liveId);
        if (live && now < live.expiresAtMs) return live;
      }
      if (consumed.has(verified.proofHash)) return null; // replay of an ended session's proof
      const priorId = byWallet.get(verified.address);
      if (priorId) {
        const prior = sessions.get(priorId);
        if (prior) retire(prior, now);
      }
      const session = {
        id: crypto.randomBytes(32).toString("base64url"),
        wallet: verified.address,
        userId,
        proofHash: verified.proofHash,
        issuedAtMs: verified.issuedAtMs,
        expiresAtMs: Math.min(
          verified.expirationMs,
          verified.issuedAtMs + SIWS_FRESHNESS_MS + SIWS_CLOCK_SKEW_MS,
        ),
        createdAtMs: now,
      };
      sessions.set(session.id, session);
      byProof.set(session.proofHash, session.id);
      byWallet.set(session.wallet, session.id);
      return session;
    },
    sweep,
    // Durability pair (P1). snapshot() is plain JSON data: the live
    // sessions and the consumed-proof ledger. The byProof / byWallet
    // indexes are NOT stored — they are pure functions of the live
    // session set and restore() rebuilds them. Sessions already past
    // their expiry at restore time are dropped (and their proofs
    // land in the consumed ledger, exactly as a sweep would have
    // done): a restart must never resurrect an expired credential.
    snapshot() {
      return {
        sessions: [...sessions.values()].map((s) => ({ ...s })),
        consumed: [...consumed.entries()].map(([proofHash, retainUntilMs]) => ({ proofHash, retainUntilMs })),
      };
    },
    restore(data, now = Date.now()) {
      if (!data) return;
      sessions.clear(); byProof.clear(); byWallet.clear(); consumed.clear();
      for (const entry of data.consumed ?? []) consumed.set(entry.proofHash, entry.retainUntilMs);
      for (const s of data.sessions ?? []) {
        if (now >= s.expiresAtMs) {
          consumed.set(s.proofHash, s.expiresAtMs + SIWS_FRESHNESS_MS);
          continue;
        }
        sessions.set(s.id, s);
        byProof.set(s.proofHash, s.id);
        byWallet.set(s.wallet, s.id);
      }
      sweep(now);
    },
    // Test/inspection surface.
    liveCount() { return sessions.size; },
    consumedCount() { return consumed.size; },
  };
}
