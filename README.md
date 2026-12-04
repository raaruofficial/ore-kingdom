# Ore Kingdom

**The ORE miners' forum. Read free — post with your wallet.**

Ore Kingdom is a community forum for the ORE ecosystem on the Solana
Seeker: mining, markets, development, and the people digging. Reading
is free and open to anyone. To take part — posting, replying, tipping,
bidding on pins — you sign in with a Solana wallet holding a .skr
name, and that name is your forum name.

**Your forum name is your wallet. Everything you do here is
permanently linkable to your on-chain finances.** That disclosure is
shown before sign-in and is part of the signed message itself.

## The economy (price model of record, ratified 2026-11-27)

- **Reading is free**, forever, member or not.
- **Membership is a pass** — Member $7/week or $20/month; Operator
  $49/week or $99/month (includes the ORE PUMP module days, ATM, and
  NIGHTSHIFT intel); Syndicate $299/month (not yet open). Posting is
  included with an active pass. **Prestige** is the lifetime pass:
  10,000 SKR, one-time, 100 places. Membership is unlimited — there
  is no member cap. Passes never auto-renew, and there is no grace
  period: a lapsed pass is read-only until renewed.
- **Paying in ORE takes 30% off** the dollar price.
- **Commercial threads** are $25, labeled commercial.
- **Pin spots are auctioned** — 2 spots, 12-hour runs, bids from a
  $50 floor. (Settlement of winning bids is not open yet.)
- **Tips** carry a flat $1 platform fee on tips of $5 or more.
- The **Founding Member mark** — numbered, cosmetic — goes to the
  first 1,000 members who buy a pass or Prestige.

## This repo

- `android/` — the native client (Kotlin + Jetpack Compose): the
  River, boards, catch-up, inbox, the pass and Prestige purchases,
  tips, the pin auction, and SIWS sign-in via Mobile Wallet Adapter.
- `server/kingdom/` — the local kingdom backend (stub) with its test
  suite: forum logic, sessions, and the spotlight auction model.
- `host/staging-v014/` — the production host wrapper: an allow-list
  gate, SIWS proof verification (domain-pinned, nonce-bearing,
  replay-hardened), and the wrapper-native money surfaces (pass
  sessions, commercial sessions, the pin auction) in front of the
  compiled forum actions. The compiled bundle is loaded only via an
  explicit `OK_BUNDLE_PATH` — see `host/staging-v014/FLIP_GATES.md`
  for the gates that stand before any money flip.
- `.github/workflows/` — CI: the kingdom suite, the Android build
  gate, and the M4 emulator cold-run gate (online / no-wallet /
  offline).

## Build

CI provisions its own Gradle and is the build of record (the Android
workflows build and test on every relevant push). The debug APK
lands in `android/app/build/outputs/apk/debug/`.

## Status

In active development toward dApp Store publication. The money rail
is OFF in every shipped configuration: the host refuses payment
actions until the flip gates in `host/staging-v014/FLIP_GATES.md`
are satisfied and the owner gives the fire word.

Solo builder — raaru.skr · X / Twitter:
[@raaruofficial](https://x.com/raaruofficial)
