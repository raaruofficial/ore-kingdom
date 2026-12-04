# FLIP GATES — before any Ore Kingdom money flip

Phase 3 (2026-12-03) rebuilt the wrapper-side economy to the ratified
price model of record (2026-11-27). The money rail stays OFF. No
deployment flips any payment surface live until EVERY gate below is
verified and recorded. Production (`host/deploy/`, outside this repo)
is untouched by the rebuild and keeps refusing payment actions.

## Gate 1 — the bundle must be re-cut (destroy list M-1)

The bundle that shipped beside this wrapper was a build of a
different product ("The Claim") with `SIMULATION_MODE: true`
compiled in, a 15% ORE discount, a 72-hour subscription grace,
$2.00/24h flat pins, prices that do not exist in the model, and
`REPLACE_...` placeholder treasury/admin/program IDs. It is
quarantined in `quarantine/` and the wrapper no longer loads it
implicitly — `OK_BUNDLE_PATH` must name the bundle explicitly or the
wrapper refuses to boot.

The flip requires a fresh bundle built from `bundle-src/` with:

- SIM off — real finalized-transfer verification only;
- the ratified config: passes at $7/$20 (Member), $49/$99 (Operator),
  $299 (Syndicate), Prestige 10,000 SKR / 100 seats, commercial
  threads $25, tips $1 flat on $5+, 30% off in ORE, NO subscription
  grace, NO auto-renew, NO founder/access/patron prices, pins not
  sold flat (auction is wrapper-side);
- real treasury/admin/program IDs — no `REPLACE_` strings anywhere;
- the `DEMO-OWNER` admin branch DELETED (destroy list M-2), not
  merely unreachable;
- `getPublicConfig` must not broadcast `simulationMode: true`.

## Gate 2 — production wrapper parity (destroy list M-2)

Before the flip, verify FIRSTHAND in the production `host/deploy/`
wrapper (it is not in this repo) that all three refusals that kept
the DEMO-OWNER path unreachable are present and behave as recorded
in the 2026-12-03 destroy list:

1. arguments carrying a `DEMO-` wallet string refuse;
2. operator actions refuse by name (getOwnerOverview, getOwnerStats,
   updateOwnerSettings);
3. the dispatch gate is a true allow-list (default-deny).

If the production wrapper is replaced by this Phase 3 wrapper, this
gate is satisfied by the replacement itself — record which.

## Gate 3 — deploy environment hygiene

- `KINGDOM_DEV_HOOKS` is never set in any deploy environment (the
  kingdom stub's DEV_HOOKS impersonation surface stays default-off
  and fail-closed; destroy list m-6).
- `OK_SIWS_DOMAIN` matches the production host the client signs for.
- `OK_PRICE_URL` / `OK_RPC_URL` point at the production quote source
  and RPC; the treasury wallet in `forum_settings` is the ruled
  destination (receipts → Relay per the treasury waterfall).
- No `*.db`, `.env`, or `data/` file is committed — the pre-push
  check in `tools/check-no-db.sh` passes.

## Gate 4 — the seal

The flipped build is a NEW seal candidate: it goes through the seal
re-fire and the owner's fire word like any other. The Phase 3 branch
is not merged to main by the rebuild; merge and seal are later gates.
