// Phase 3 rebuild test (2026-12-03): the wrapper-native economy —
// pass sessions, the pass posting gate, the pin auction, and the
// abolished surfaces — against a locally booted wrapper on a
// throwaway DB built from test-seed.sql, with stub price and RPC
// servers standing in for the quote source and the chain.
//
// What this proves offline: pass product shape and prices served
// from the wrapper (the client's single price source), the ORE 30%
// discount at quote time, the Syndicate shell refusing as not-open,
// session creation binding destination + amount, completion reaching
// the chain check and refusing honestly when no payment exists, the
// thread-fee abolition refusal, the pass gate on posting (active
// pass posts, no pass refuses), and the pin auction's floor /
// own-thread / pass rules with settlement wired off.
//
// What it cannot prove offline: a completion against a real
// finalized transfer (chain-gated), and with it the founding-mark
// stamp that rides pass/prestige completions. That leg is proven
// only by a live-chain battery run; nothing here fakes it.
//
// Run: bun run phase3.test.mjs
import { spawn } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";

const PORT = 18393;
const HERE = new URL(".", import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), "ok-phase3-"));
const dbPath = join(tmp, "app.db");

// --- stub price source (Jupiter-shaped, fresh ts, in-band prices) ---
const PRICES = {
  "oreoU2P8bN6jkk3jbaiVxYnG1dCXcYxwhwyK9jSybcp": "100",   // ORE
  "SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3": "0.05",  // SKR
  "So11111111111111111111111111111111111111112": "100",    // SOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v": "1",    // USDC
};
const priceSrv = Bun.serve({
  port: 0,
  fetch(req) {
    const id = new URL(req.url).searchParams.get("ids");
    return Response.json({ data: { [id]: { price: PRICES[id] ?? "1" } }, ts: Date.now() });
  },
});
// --- stub RPC: no signatures exist, no transaction resolves ---
const rpcSrv = Bun.serve({
  port: 0,
  async fetch(req) {
    const body = await req.json().catch(() => ({}));
    const result = body?.method === "getSignaturesForAddress" ? [] : null;
    return Response.json({ jsonrpc: "2.0", id: body?.id ?? 1, result });
  },
});

// --- base58 + throwaway wallets ---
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
function makeWallet() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const spki = publicKey.export({ format: "der", type: "spki" });
  const rawPub = new Uint8Array(spki.subarray(spki.length - 32));
  return { address: base58Encode(rawPub), rawPub, privateKey };
}
const walletA = makeWallet(); // seeded member WITH an active Member pass
const walletB = makeWallet(); // seeded member with NO pass
const walletC = makeWallet(); // unknown wallet

// --- seed DB ---
const seedDb = new Database(dbPath, { create: true });
seedDb.exec(readFileSync(join(HERE, "test-seed.sql"), "utf8"));
const now0 = Date.now();
seedDb.query(`UPDATE forum_settings SET treasury_wallet = ? WHERE id = 1`).run(walletA.address);
seedDb.query(`INSERT INTO categories (id, slug, name, description, position) VALUES (1, 'general', 'General', '', 1)`).run();
const memberA = Number(seedDb.query(
  `INSERT INTO members (wallet, display_name, created_at, is_founding_member) VALUES (?, 'Alice', ?, 0) RETURNING id`,
).get(walletA.address, now0).id);
seedDb.query(
  `INSERT INTO members (wallet, display_name, created_at, is_founding_member) VALUES (?, 'Bob', ?, 0)`,
).run(walletB.address, now0);
seedDb.query(
  `INSERT INTO memberships (member_id, tier, state, payment_asset, simulated, checkout_id, plan_id,
     period_started_at, expires_at, grace_until, cancel_at_period_end, created_at)
   VALUES (?, 'member', 'active', 'SKR', 0, 'test-seed', 'MEMBER_MONTH', ?, ?, NULL, 0, ?)`,
).run(memberA, now0, now0 + 30 * 86_400_000, now0);
const threadA = Number(seedDb.query(
  `INSERT INTO threads (category_id, author_id, title, body, created_at, updated_at)
   VALUES (1, ?, 'Bid target', 'A thread of my own.', ?, ?) RETURNING id`,
).get(memberA, now0, now0).id);
seedDb.close();

// --- canonical SIWS proofs, mirroring SiwsMessage.kt ---
const DOMAIN = "orekingdom.137-184-143-128.sslip.io";
const DISCLOSURE =
  "Your forum name is your wallet. Everything you do here is " +
  "permanently linkable to your on-chain finances";
let nonceCounter = 0;
function makeProof(wallet, action) {
  const issued = new Date();
  const fields = [
    `URI: https://${DOMAIN}`, "Version: 1", "Chain ID: mainnet",
    `Nonce: p3-${++nonceCounter}`,
    `Issued At: ${issued.toISOString()}`,
    `Expiration Time: ${new Date(issued.getTime() + 300_000).toISOString()}`,
    `Request ID: ${action}`,
  ];
  const message = `${DOMAIN} wants you to sign in with your Solana account:\n${wallet.address}\n\n${DISCLOSURE}\n\n${fields.join("\n")}`;
  const bytes = new TextEncoder().encode(message);
  return {
    messageBase64: Buffer.from(bytes).toString("base64"),
    signatureBase64: Buffer.from(sign(null, bytes, wallet.privateKey)).toString("base64"),
    publicKeyBase64: Buffer.from(wallet.rawPub).toString("base64"),
  };
}

// --- boot the wrapper ---
const srv = spawn("bun", ["run", "server.ts"], {
  cwd: HERE,
  env: {
    ...process.env, OK_PORT: String(PORT), OK_DB_PATH: dbPath, OK_CLIENT_DIR: tmp,
    OK_BUNDLE_PATH: join(HERE, "quarantine", "actions.bundle.js"),
    OK_PRICE_URL: `http://127.0.0.1:${priceSrv.port}/price`,
    OK_RPC_URL: `http://127.0.0.1:${rpcSrv.port}/`,
  },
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

// 1. Pass status for an unknown wallet: not a member, and the
//    product table carries the ratified prices + the closed shell.
{
  const p = await act("getPassStatus", { wallet: walletC.address });
  const d = p?.data ?? {};
  const mw = d.products?.find((x) => x.key === "MEMBER_WEEK");
  const syn = d.products?.find((x) => x.key === "SYNDICATE_MONTH");
  check("unknown wallet: not a member, products served",
    d.member === false && mw?.usdCents === 700 && mw?.oreUsdCents === 490 && mw?.open === true,
    JSON.stringify(d).slice(0, 300));
  check("Syndicate shell: $299/mo, closed",
    syn?.usdCents === 29900 && syn?.open === false, JSON.stringify(syn));
}

// 2. The seeded member reads active on the Member tier.
{
  const p = await act("getPassStatus", { wallet: walletA.address });
  check("seeded member: active Member pass",
    p?.data?.active === true && p?.data?.tier === "member", JSON.stringify(p?.data).slice(0, 200));
}

// 3. Pass session in ORE: 30% off the $7 Member week, quoted live.
let oreSession = null;
{
  const p = await act("createPassSession", {
    wallet: walletC.address, product: "MEMBER_WEEK", asset: "ORE",
    siwsIdentity: makeProof(walletC, "createPassSession"),
  });
  oreSession = p?.data ?? null;
  check("ORE pass session: charged $4.90 of $7.00 list",
    oreSession?.usdCents === 490 && oreSession?.listUsdCents === 700, JSON.stringify(p).slice(0, 300));
  check("ORE pass session: amount quoted at the stub price",
    oreSession?.amount === 4_900_000_000, `amount=${oreSession?.amount}`);
}

// 4. Pass session in SKR: full USD price, no discount.
{
  const p = await act("createPassSession", {
    wallet: walletC.address, product: "OPERATOR_MONTH", asset: "SKR",
    siwsIdentity: makeProof(walletC, "createPassSession"),
  });
  check("SKR pass session: full $99.00, quoted at the stub price",
    p?.data?.usdCents === 9900 && p?.data?.amount === 1_980_000_000, JSON.stringify(p).slice(0, 300));
}

// 5. The Syndicate shell refuses: contents are owner-open.
{
  const p = await act("createPassSession", {
    wallet: walletC.address, product: "SYNDICATE_MONTH", asset: "SKR",
    siwsIdentity: makeProof(walletC, "createPassSession"),
  });
  check("Syndicate checkout refuses as not open",
    errOf(p).includes("not open yet"), JSON.stringify(p).slice(0, 200));
}

// 6. Completion with no payment on chain refuses honestly.
{
  const p = await act("completePassSession", {
    wallet: walletC.address, sessionId: oreSession?.id,
    siwsIdentity: makeProof(walletC, "completePassSession"),
  });
  check("completion without a payment refuses",
    errOf(p).includes("No finalized payment found"), JSON.stringify(p).slice(0, 200));
}

// 7. The thread fee is abolished: no post session is ever created.
{
  const p = await act("createPostSession", {
    wallet: walletA.address, kind: "thread",
    siwsIdentity: makeProof(walletA, "createPostSession"),
  });
  check("createPostSession refuses: posting is included with a pass",
    errOf(p).includes("included with an active pass"), JSON.stringify(p).slice(0, 200));
}

// 8. Posting gate: a member with NO pass is read-only.
{
  const p = await act("createThread", {
    wallet: walletB.address, title: "Nope", body: "No pass, no post.", categoryId: 1,
    siwsIdentity: makeProof(walletB, "createThread"),
  });
  check("no-pass member cannot post",
    errOf(p).includes("Posting needs an active pass"), JSON.stringify(p).slice(0, 200));
}

// 9. Posting gate: an active pass clears the wrapper gate (the
//    bundle's own answer follows — dispatch, not the gate refusal).
{
  const p = await act("createThread", {
    wallet: walletA.address, title: "First post", body: "Posted on a pass.", categoryId: 1,
    siwsIdentity: makeProof(walletA, "createThread"),
  });
  check("active-pass member passes the posting gate",
    !errOf(p).includes("Posting needs an active pass"), JSON.stringify(p).slice(0, 200));
}

// 10. Pin auction: below the $50 floor refuses.
{
  const p = await act("placePinBid", {
    wallet: walletA.address, threadId: threadA, bidUsdCents: 4999,
    siwsIdentity: makeProof(walletA, "placePinBid"),
  });
  check("bid below the $50 floor refuses",
    errOf(p).includes("floor"), JSON.stringify(p).slice(0, 200));
}

// 11. Pin auction: a floor bid stands and wins the free slot as an
//     UNPAID award — settlement stays wired off.
{
  const p = await act("placePinBid", {
    wallet: walletA.address, threadId: threadA, bidUsdCents: 5000,
    siwsIdentity: makeProof(walletA, "placePinBid"),
  });
  check("floor bid stands",
    p?.data?.standingBids === 0 && p?.data?.awards?.length === 1, JSON.stringify(p?.data).slice(0, 300));
  check("award is a pledge only: settlement closed",
    p?.data?.settlementOpen === false && p?.data?.awards?.[0]?.status === "awarded-unpaid",
    JSON.stringify(p?.data?.awards).slice(0, 200));
}

// 12. Pin auction: bidding needs an active pass.
{
  const p = await act("placePinBid", {
    wallet: walletB.address, threadId: threadA, bidUsdCents: 5000,
    siwsIdentity: makeProof(walletB, "placePinBid"),
  });
  check("no-pass member cannot bid",
    errOf(p).includes("needs an active pass"), JSON.stringify(p).slice(0, 200));
}

// 13. The slot read carries the auction block.
{
  const p = await act("getPinSlots", {});
  check("getPinSlots serves the auction state",
    p?.data?.auction?.floorUsdCents === 5000 && p?.data?.auction?.settlementOpen === false,
    JSON.stringify(p?.data).slice(0, 300));
}

srv.kill();
priceSrv.stop();
rpcSrv.stop();
console.log(failures === 0 ? "\nall Phase 3 wrapper checks passed" : `\n${failures} Phase 3 wrapper failure(s)`);
process.exit(failures === 0 ? 0 : 1);
