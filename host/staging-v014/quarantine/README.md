# QUARANTINE — actions.bundle.js (Phase 3, 2026-12-03)

The file in this directory is the compiled bundle that used to sit at
`host/staging-v014/actions.bundle.js`. It is **quarantined**: it must
never be deployed, served, or loaded by a shipping host.

Why (destroy list M-1/M-2, 2026-12-03 sweep, verified firsthand):

- It is a build of a **different product** ("The Claim" —
  its compiled source paths are `the-claim-build/...`), not of
  Ore Kingdom.
- `SIMULATION_MODE: true` is compiled in as a literal. Its economy
  contradicts the ratified price model of record (2026-11-27) on
  every line: pins $2.00/24h flat (model: auctioned, 2 slots × 12h,
  $50 floor), 15% ORE discount (model: 30%), 72h subscription grace
  (ruled: none), founder/access/patron prices that do not exist in
  the model, and `REPLACE_...` placeholder treasury/admin/program
  IDs.
- Its `verifyFinalizedPayment` **always throws** — it can never
  verify a real payment — and its `getPublicConfig` broadcasts
  `simulationMode: true` to any caller.
- It contains a literal admin backdoor: in simulation mode the
  wallet string `"DEMO-OWNER"` is accepted as admin by
  `getOwnerStats` / `updateOwnerSettings`, and the latter can
  rewrite prices and the treasury wallet (destroy list M-2).

State after Phase 3:

- The wrapper (`../server.ts`) no longer imports this file. It
  loads a bundle **only** from the explicit `OK_BUNDLE_PATH`
  environment variable and refuses to boot without one — fail
  closed. The only bundle that may ever be pointed at a
  payments-enabled host is a fresh SIM-off rebuild from
  `bundle-src/` carrying the ratified config (30% ORE discount,
  no grace, auctioned pins, no access/founder/patron prices, real
  treasury/admin/program IDs, the DEMO-OWNER branch deleted).
- The wrapper's own test harnesses load this quarantined file as a
  **test fixture only** (via `OK_BUNDLE_PATH`), to prove the
  wrapper's gates — allow-list, SIWS proofs, payment refusals —
  hold in front of a hostile bundle. That is the file's only
  remaining use.
- The DEMO-OWNER branch is additionally dead at the wrapper layer:
  any argument carrying a `DEMO-` wallet string refuses, and the
  operator actions (including `getOwnerStats`) refuse by name.
