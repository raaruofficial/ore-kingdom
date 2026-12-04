// B-4 enumeration test (Phase 3 audit): every action in the custody
// bundle is probed against a locally booted wrapper (throwaway DB
// built from test-seed.sql) and classified by outcome. The EXPECTED
// table pins the dispatch contract: an action dispatches exactly as
// recorded, or refuses exactly as recorded. Any future drift (a new
// bundle action silently inheriting dispatch, a set edit changing
// an outcome) fails this test.
//
// Phase 3 rebuild (2026-12-03): the bundle under test is the
// QUARANTINED wrong-product build (quarantine/README.md), loaded by
// the wrapper via OK_BUNDLE_PATH as a fixture only. Deliberate
// contract changes recorded in EXPECTED below: claimFoundingSpot,
// voteFounderPoll, and listMotherlode now refuse as not-available
// (destroy list M-3 — the founder tier is deleted), and the retired
// flat pin checkouts refuse as payments (pins are auctioned).
//
// Run: bun run gate-enum.test.mjs [--print]
//   --print writes the observed table instead of asserting (used to
//   capture the baseline before the gate flip; the committed table
//   below is that baseline, captured 2026-11-27 pre-flip).
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { Actions } from "./quarantine/actions.bundle.js";

const PORT = 18391;
const HERE = new URL(".", import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), "ok-gate-enum-"));
const dbPath = join(tmp, "app.db");
const seedDb = new Database(dbPath, { create: true });
seedDb.exec(readFileSync(join(HERE, "test-seed.sql"), "utf8"));
seedDb.close();

const EXPECTED = {
  // B-6 (2026-12-02): authenticateSiws changed DISPATCHED ->
  // SIWS_REQUIRED deliberately — the wrapper now pre-verifies the
  // sign-in proof (expiry + fresh issuedAt + Request ID naming the
  // action) before bundle dispatch, so an empty-args probe refuses
  // at the proof gate. Deliberate contract change, recorded here
  // per the B-5 precedent; the enum test exists to catch SILENT
  // drift, not to forbid documented ones.
  "authenticateSiws": "SIWS_REQUIRED",
  "cancelSubscription": "REFUSED_NO_SUBSCRIPTION",
  "claimFoundingSpot": "REFUSED_NOT_AVAILABLE",
  "completeCheckout": "REFUSED_PAYMENTS",
  "completeFoundingBadgeCheckout": "REFUSED_PAYMENTS",
  "completePaidPinCheckout": "REFUSED_PAYMENTS",
  "completeTipCheckout": "SIWS_REQUIRED",
  "createCheckout": "REFUSED_PAYMENTS",
  "createFoundingBadgeCheckout": "REFUSED_PAYMENTS",
  "createPaidPinCheckout": "REFUSED_PAYMENTS",
  "createReply": "SIWS_REQUIRED",
  "createThread": "SIWS_REQUIRED",
  "createTipCheckout": "SIWS_REQUIRED",
  "getOwnerOverview": "REFUSED_OPERATOR",
  "getPublicConfig": "DISPATCHED",
  "getSubscriptionStatus": "DISPATCHED",
  "getThread": "DISPATCHED",
  "listForum": "DISPATCHED",
  "listModerationFeed": "DISPATCHED",
  "listMotherlode": "REFUSED_NOT_AVAILABLE",
  "listNotifications": "DISPATCHED",
  "markNotificationsRead": "SIWS_REQUIRED",
  "registerProspector": "DISPATCHED",
  "reportContent": "SIWS_REQUIRED",
  "simulateBillingEvent": "REFUSED_PAYMENTS",
  "toggleLike": "SIWS_REQUIRED",
  "updateOwnerSettings": "REFUSED_OPERATOR",
  "voteFounderPoll": "REFUSED_NOT_AVAILABLE",
  "voteRestore": "SIWS_REQUIRED",
  "__unknown__": "REFUSED_NOT_AVAILABLE",
};

function classify(p) {
  const e = p?.error;
  if (typeof e === "string") {
    if (e.startsWith("A verified sign-in proof is required")) return "SIWS_REQUIRED";
    if (e.startsWith("Payments are disabled")) return "REFUSED_PAYMENTS";
    if (e.startsWith("Operator actions are unavailable")) return "REFUSED_OPERATOR";
    if (e.startsWith("No paid subscription")) return "REFUSED_NO_SUBSCRIPTION";
    if (e.includes("is not available in this build")) return "REFUSED_NOT_AVAILABLE";
    if (e.startsWith("Unknown action")) return "REFUSED_UNKNOWN";
    return "DISPATCHED"; // handler reached; its own validation/business error
  }
  return "DISPATCHED";
}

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

async function act(action) {
  const r = await fetch(`http://127.0.0.1:${PORT}/actions`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args: {} }),
  });
  return r.json().catch(() => ({}));
}

const names = Object.keys(Actions).sort();
const observed = {};
for (const n of names) observed[n] = classify(await act(n));
observed["__unknown__"] = classify(await act("definitelyNotAnAction"));
srv.kill();

if (process.argv.includes("--print")) {
  console.log(JSON.stringify(observed, null, 2));
  process.exit(0);
}

let failures = 0;
if (names.length !== 29) { failures++; console.error(`FAIL: bundle enumerates ${names.length} actions, expected 29`); }
for (const [name, want] of Object.entries(EXPECTED)) {
  const got = observed[name];
  if (got !== want) { failures++; console.error(`FAIL: ${name}: expected ${want}, got ${got}`); }
  else console.log(`ok: ${name} -> ${got}`);
}
for (const name of Object.keys(observed)) {
  if (!(name in EXPECTED)) { failures++; console.error(`FAIL: ${name} observed (${observed[name]}) but absent from the EXPECTED table`); }
}
console.log(failures === 0 ? `\n${Object.keys(EXPECTED).length}/${Object.keys(EXPECTED).length} enumeration outcomes match` : `\n${failures} enumeration failure(s)`);
process.exit(failures === 0 ? 0 : 1);
