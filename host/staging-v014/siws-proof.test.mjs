// B-6 proof-shape test (Phase 3 audit): the wrapper's
// requireSiwsIdentity must accept a valid, fresh, action-bound
// proof and fail closed on every deviation — a proof replayed for
// a different action, an expired proof, a stale issuedAt, and each
// missing B-6 field. Proofs are real ed25519 signatures over the
// canonical client message shape (the same bytes SiwsMessage.kt
// builds), made with a throwaway keypair against a locally booted
// wrapper on a throwaway DB built from test-seed.sql. The wrapper
// loads the QUARANTINED bundle via OK_BUNDLE_PATH (fixture only).
//
// Phase 3 hardening cases (destroy list m-1/m-2, 2026-12-03): the
// SIWS domain is pinned (case 11), a nonce is mandatory (case 12),
// and a proof for a one-shot value action is consumed on first use
// (case 13).
//
// Run: bun run siws-proof.test.mjs
import { spawn } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 18392;
const HERE = new URL(".", import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), "ok-siws-proof-"));
const dbPath = join(tmp, "app.db");
const seedDb = new Database(dbPath, { create: true });
seedDb.exec(readFileSync(join(HERE, "test-seed.sql"), "utf8"));
seedDb.close();

// --- base58 (the wrapper derives the address from the raw key) ---
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58Encode(bytes) {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  const digits = [0];
  for (const b of bytes) {
    let carry = b;
    for (let i = 0; i < digits.length; i++) {
      const v = digits[i] * 256 + carry;
      digits[i] = v % 58;
      carry = Math.floor(v / 58);
    }
    while (carry > 0) { digits.push(carry % 58); carry = Math.floor(carry / 58); }
  }
  return "1".repeat(zeros) + digits.reverse().map((d) => B58[d]).join("");
}

// --- throwaway wallet ---
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const spki = publicKey.export({ format: "der", type: "spki" });
const rawPub = new Uint8Array(spki.subarray(spki.length - 32));
const address = base58Encode(rawPub);

// --- canonical message, mirroring SiwsMessage.kt byte for byte ---
const DOMAIN = "orekingdom.137-184-143-128.sslip.io";
const DISCLOSURE =
  "Your forum name is your wallet. Everything you do here is " +
  "permanently linkable to your on-chain finances";
function buildMessage({ action = null, issuedAt, expirationTime = null, omit = [], domain = DOMAIN, nonce = "p3testnonce" } = {}) {
  const issued = issuedAt ?? new Date();
  const fields = [
    `URI: https://${domain}`,
    "Version: 1",
    "Chain ID: mainnet",
  ];
  // Canonical field order (wallet-standard): Nonce sits after
  // Chain ID, before Issued At — the same order SiwsMessage.kt
  // emits and the wrapper's re-serialization checks.
  if (!omit.includes("nonce")) fields.push(`Nonce: ${nonce}`);
  if (!omit.includes("issuedAt")) fields.push(`Issued At: ${issued.toISOString()}`);
  if (action !== null) {
    const expiry = expirationTime ?? new Date(issued.getTime() + 300_000);
    if (!omit.includes("expirationTime")) fields.push(`Expiration Time: ${expiry.toISOString()}`);
    if (!omit.includes("requestId")) fields.push(`Request ID: ${action}`);
  }
  return `${domain} wants you to sign in with your Solana account:\n${address}\n\n${DISCLOSURE}\n\n${fields.join("\n")}`;
}
function makeProof(opts) {
  const message = buildMessage(opts);
  const messageBytes = new TextEncoder().encode(message);
  const signature = sign(null, messageBytes, privateKey);
  return {
    messageBase64: Buffer.from(messageBytes).toString("base64"),
    signatureBase64: Buffer.from(signature).toString("base64"),
    publicKeyBase64: Buffer.from(rawPub).toString("base64"),
  };
}

// --- boot the wrapper ---
const srv = spawn("bun", ["run", "server.ts"], {
  cwd: HERE,
  env: { ...process.env, OK_PORT: String(PORT), OK_DB_PATH: dbPath, OK_CLIENT_DIR: tmp,
    OK_BUNDLE_PATH: join(HERE, "quarantine", "actions.bundle.js") },
  stdio: ["ignore", "pipe", "pipe"],
});
let bootLog = "";
srv.stdout.on("data", (c) => { bootLog += c; });
srv.stderr.on("data", (c) => { bootLog += c; });
let up = false;
for (let i = 0; i < 40 && !up; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); up = r.ok; } catch {}
  if (!up) await new Promise((r) => setTimeout(r, 250));
}
if (!up) { console.error("wrapper did not boot\n" + bootLog); srv.kill(); process.exit(2); }

async function act(action, args) {
  const r = await fetch(`http://127.0.0.1:${PORT}/actions`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args }),
  });
  return r.json().catch(() => ({}));
}

let failures = 0;
function check(name, cond, detail) {
  if (cond) console.log(`ok: ${name}`);
  else { failures++; console.error(`FAIL: ${name} — ${detail}`); }
}
const errOf = (p) => (typeof p?.error === "string" ? p.error : "");

// 1. A valid fresh proof bound to getCatchUp passes the identity
//    gate: the wrapper dispatches and the bundle-side business
//    rule answers (unknown wallet), not a proof refusal.
{
  const proof = makeProof({ action: "getCatchUp" });
  const p = await act("getCatchUp", { wallet: address, siwsIdentity: proof });
  check("valid fresh action-bound proof passes the gate",
    errOf(p) === "Register before opening your catch-up.", JSON.stringify(p));
}

// 2. The same proof replayed for a different action fails.
{
  const proof = makeProof({ action: "getCatchUp" });
  const p = await act("advanceCatchUp", { wallet: address, siwsIdentity: proof });
  check("proof replayed for a different action fails",
    errOf(p).includes("does not name the action"), JSON.stringify(p));
}

// 3. An expired proof fails (fresh issuedAt, expiry in the past).
{
  const now = Date.now();
  const proof = makeProof({
    action: "getCatchUp",
    issuedAt: new Date(now),
    expirationTime: new Date(now - 60_000),
  });
  const p = await act("getCatchUp", { wallet: address, siwsIdentity: proof });
  check("expired proof fails", errOf(p).includes("has expired"), JSON.stringify(p));
}

// 4. A stale issuedAt fails (issued 10 minutes ago, expiry still
//    ahead, so only the freshness window can refuse it).
{
  const now = Date.now();
  const proof = makeProof({
    action: "getCatchUp",
    issuedAt: new Date(now - 600_000),
    expirationTime: new Date(now + 600_000),
  });
  const p = await act("getCatchUp", { wallet: address, siwsIdentity: proof });
  check("stale issuedAt fails", errOf(p).includes("is stale"), JSON.stringify(p));
}

// 5. A proof with no expiry fails.
{
  const proof = makeProof({ action: "getCatchUp", omit: ["expirationTime"] });
  const p = await act("getCatchUp", { wallet: address, siwsIdentity: proof });
  check("proof without expiry fails",
    errOf(p).includes("carries no expiry"), JSON.stringify(p));
}

// 6. A proof with no Request ID fails.
{
  const proof = makeProof({ action: "getCatchUp", omit: ["requestId"] });
  const p = await act("getCatchUp", { wallet: address, siwsIdentity: proof });
  check("proof without Request ID fails",
    errOf(p).includes("does not name the action"), JSON.stringify(p));
}

// 7. A proof with no issuedAt fails.
{
  const proof = makeProof({ action: "getCatchUp", omit: ["issuedAt"] });
  const p = await act("getCatchUp", { wallet: address, siwsIdentity: proof });
  check("proof without issuedAt fails",
    errOf(p).includes("carries no issue time"), JSON.stringify(p));
}

// 8. authenticateSiws with a valid B-6 proof bound to it is NOT
//    refused by the wrapper's pre-verification (the bundle's own
//    answer — success or its own refusal — is what comes back).
{
  const proof = makeProof({ action: "authenticateSiws" });
  const p = await act("authenticateSiws", { wallet: address, ...proof });
  const s = JSON.stringify(p);
  const wrapperRefused = ["carries no expiry", "does not name the action",
    "is stale", "has expired", "carries no issue time", "carries no nonce",
    "different service", "already been used",
    "A verified sign-in proof is required"].some((t) => s.includes(t));
  check("authenticateSiws accepts a valid B-6 proof at the wrapper",
    !wrapperRefused, s);
}

// 9. authenticateSiws with an old-shape proof (no expiry, no
//    Request ID) is refused by the wrapper before dispatch.
{
  const proof = makeProof({ action: null });
  const p = await act("authenticateSiws", { wallet: address, ...proof });
  check("authenticateSiws refuses an old-shape proof",
    errOf(p).includes("carries no expiry"), JSON.stringify(p));
}

// 10. The read path stays fail-closed, not fail-dead: listForum
//     with an expired proof still serves the public read (the
//     proof reads as anonymous), it does not error.
{
  const now = Date.now();
  const proof = makeProof({
    action: "listForum",
    issuedAt: new Date(now),
    expirationTime: new Date(now - 60_000),
  });
  const p = await act("listForum", { wallet: address, siwsIdentity: proof });
  check("listForum with an expired proof still serves the public read",
    p?.data != null && !errOf(p), JSON.stringify(p).slice(0, 200));
}

// 11. A proof minted for a DIFFERENT domain fails (m-1: the domain
//     is pinned, fail closed) — even though its signature verifies.
{
  const proof = makeProof({ action: "getCatchUp", domain: "evil.example.com" });
  const p = await act("getCatchUp", { wallet: address, siwsIdentity: proof });
  check("proof for a foreign domain fails",
    errOf(p).includes("different service"), JSON.stringify(p));
}

// 12. A proof with no nonce fails (m-2: nonce is mandatory).
{
  const proof = makeProof({ action: "getCatchUp", omit: ["nonce"] });
  const p = await act("getCatchUp", { wallet: address, siwsIdentity: proof });
  check("proof without a nonce fails",
    errOf(p).includes("carries no nonce"), JSON.stringify(p));
}

// 13. A proof for a one-shot value action is consumed on first use
//     (m-2): the first presentation reaches the business layer (the
//     price source is unconfigured in this harness), the second —
//     the identical proof bytes — refuses as already used.
{
  const proof = makeProof({ action: "createPassSession" });
  const first = await act("createPassSession", { wallet: address, product: "MEMBER_WEEK", siwsIdentity: proof });
  const second = await act("createPassSession", { wallet: address, product: "MEMBER_WEEK", siwsIdentity: proof });
  check("first use of a value-action proof reaches the business layer",
    !errOf(first).includes("already been used"), JSON.stringify(first));
  check("replayed value-action proof fails as already used",
    errOf(second).includes("already been used"), JSON.stringify(second));
}

srv.kill();
console.log(failures === 0 ? "\nall B-6 proof-shape checks passed" : `\n${failures} B-6 proof-shape failure(s)`);
process.exit(failures === 0 ? 0 : 1);
