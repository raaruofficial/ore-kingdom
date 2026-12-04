-- Ore Kingdom host test seed (Phase 3, 2026-12-03).
-- Schema of record for the bundle-era tables the wrapper and its test
-- harnesses read, plus the forum_settings row (treasury/admin wallets
-- EMPTY by design — a seed never carries a destination). Replaces the
-- committed custody-app.db (destroy list m-4: demo-only contents, but a
-- committed DB in a public repo is a pattern that must not survive).
-- The two DEMO- member rows the old file carried are NOT carried here:
-- the harnesses mint their own throwaway wallets.

CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
			id SERIAL PRIMARY KEY,
			hash text NOT NULL,
			created_at numeric
		);
CREATE TABLE entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wallet TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  reputation INTEGER NOT NULL DEFAULT 0,
  strikes INTEGER NOT NULL DEFAULT 0,
  muted_until INTEGER,
  ore_balance TEXT,
  is_banned INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
, referral_code TEXT, founder_credit_days INTEGER NOT NULL DEFAULT 0, is_founding_member INTEGER NOT NULL DEFAULT 0, founding_number INTEGER, skr_name TEXT, skr_verified_at INTEGER, founding_tranche TEXT);
CREATE TABLE memberships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL REFERENCES members(id),
  expires_at INTEGER NOT NULL,
  payment_asset TEXT NOT NULL,
  simulated INTEGER NOT NULL DEFAULT 1,
  checkout_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
, tier TEXT NOT NULL DEFAULT 'standard', state TEXT NOT NULL DEFAULT 'active', plan_id TEXT, subscription_key TEXT, period_started_at INTEGER, grace_until INTEGER, cancel_at_period_end INTEGER NOT NULL DEFAULT 0, updated_at INTEGER);
CREATE TABLE checkout_sessions (
  id TEXT PRIMARY KEY,
  wallet TEXT NOT NULL,
  asset TEXT NOT NULL,
  expected_amount_base_units TEXT NOT NULL,
  expected_mint TEXT,
  destination TEXT NOT NULL,
  reference_pubkey TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  signature TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
, tier TEXT NOT NULL DEFAULT 'standard', plan_id TEXT, quote_id TEXT, quote_as_of INTEGER, price_usd_cents INTEGER, period_days INTEGER NOT NULL DEFAULT 30, referral_code TEXT);
CREATE TABLE categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE TABLE threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  author_id INTEGER REFERENCES members(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  is_locked INTEGER NOT NULL DEFAULT 0,
  is_hidden INTEGER NOT NULL DEFAULT 0,
  quarantine_reason TEXT,
  is_seed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
, audience TEXT NOT NULL DEFAULT 'public', is_announcement INTEGER NOT NULL DEFAULT 0, public_release_at INTEGER);
CREATE TABLE replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL REFERENCES threads(id),
  author_id INTEGER NOT NULL REFERENCES members(id),
  body TEXT NOT NULL,
  is_hidden INTEGER NOT NULL DEFAULT 0,
  quarantine_reason TEXT,
  created_at INTEGER NOT NULL
, parent_reply_id INTEGER);
CREATE TABLE reactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL REFERENCES members(id),
  thread_id INTEGER REFERENCES threads(id),
  reply_id INTEGER REFERENCES replies(id),
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX reaction_thread_member_unique ON reactions(member_id, thread_id);
CREATE UNIQUE INDEX reaction_reply_member_unique ON reactions(member_id, reply_id);
CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL REFERENCES members(id),
  thread_id INTEGER REFERENCES threads(id),
  reply_id INTEGER REFERENCES replies(id),
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  weight INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX report_thread_member_unique ON reports(reporter_id, thread_id);
CREATE UNIQUE INDEX report_reply_member_unique ON reports(reporter_id, reply_id);
CREATE TABLE rate_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wallet TEXT NOT NULL,
  action TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE forum_settings (
  id INTEGER PRIMARY KEY,
  price_sol TEXT NOT NULL,
  price_ore TEXT NOT NULL,
  promo_price_sol TEXT,
  promo_price_ore TEXT,
  promo_starts_at INTEGER,
  promo_ends_at INTEGER,
  report_hide_weight INTEGER NOT NULL DEFAULT 3,
  curator_threshold INTEGER NOT NULL DEFAULT 25,
  restore_quorum INTEGER NOT NULL DEFAULT 2,
  strict_no_links INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
, founder_enabled INTEGER NOT NULL DEFAULT 1, founder_tier_name TEXT NOT NULL DEFAULT 'Founders', founder_lounge_name TEXT NOT NULL DEFAULT 'The Motherlode', founder_price_sol TEXT NOT NULL DEFAULT '0.25', founder_price_ore TEXT NOT NULL DEFAULT '1', founder_upgrade_mode TEXT NOT NULL DEFAULT 'difference', founder_teaser INTEGER NOT NULL DEFAULT 1, first_strike_delay_hours INTEGER, miner_price_usd_cents INTEGER NOT NULL DEFAULT 500, founder_price_usd_cents INTEGER NOT NULL DEFAULT 2000, subscription_grace_hours INTEGER NOT NULL DEFAULT 72, referral_credit_days INTEGER NOT NULL DEFAULT 7, miner_plan_id TEXT, founder_plan_id TEXT, subscription_program_id TEXT, tip_default_usd_cents INTEGER NOT NULL DEFAULT 100, paid_pin_price_usd_cents INTEGER NOT NULL DEFAULT 200, paid_pin_hours INTEGER NOT NULL DEFAULT 24, posting_ore_gate_enabled INTEGER NOT NULL DEFAULT 0, posting_ore_minimum TEXT NOT NULL DEFAULT '0.01', treasury_wallet TEXT, admin_wallet TEXT, founding_cap INTEGER NOT NULL DEFAULT 100, allowed_link_domains TEXT NOT NULL DEFAULT 'ore.supply,solscan.io,explorer.solana.com,jup.ag,solana.com', treasury_multisig_verified INTEGER NOT NULL DEFAULT 0, legal_review_complete INTEGER NOT NULL DEFAULT 0, launch_invites_ready INTEGER NOT NULL DEFAULT 0, launch_partnership_ready INTEGER NOT NULL DEFAULT 0, launch_referral_ready INTEGER NOT NULL DEFAULT 0, patron_badge_price_usd_cents INTEGER NOT NULL DEFAULT 1000);
CREATE TABLE moderation_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  public_detail TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE restore_votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL REFERENCES members(id),
  thread_id INTEGER REFERENCES threads(id),
  reply_id INTEGER REFERENCES replies(id),
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX restore_thread_member_unique ON restore_votes(member_id, thread_id);
CREATE UNIQUE INDEX restore_reply_member_unique ON restore_votes(member_id, reply_id);
CREATE TABLE founder_polls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL UNIQUE REFERENCES threads(id),
  question TEXT NOT NULL,
  closes_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE founder_poll_options (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  poll_id INTEGER NOT NULL REFERENCES founder_polls(id),
  label TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE TABLE founder_poll_votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  poll_id INTEGER NOT NULL REFERENCES founder_polls(id),
  option_id INTEGER NOT NULL REFERENCES founder_poll_options(id),
  member_id INTEGER NOT NULL REFERENCES members(id),
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX founder_poll_member_unique ON founder_poll_votes(poll_id, member_id);
CREATE UNIQUE INDEX members_referral_code_unique ON members(referral_code);
CREATE UNIQUE INDEX memberships_subscription_key_unique ON memberships(subscription_key);
CREATE TABLE membership_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  membership_id INTEGER NOT NULL REFERENCES memberships(id),
  dedupe_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  from_state TEXT,
  to_state TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE referral_credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_key TEXT NOT NULL UNIQUE,
  referrer_member_id INTEGER NOT NULL REFERENCES members(id),
  converted_member_id INTEGER NOT NULL REFERENCES members(id),
  credit_days INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE payment_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  subscription_key TEXT,
  signer TEXT NOT NULL,
  program_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE tip_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  sender_member_id INTEGER NOT NULL REFERENCES members(id),
  recipient_member_id INTEGER NOT NULL REFERENCES members(id),
  thread_id INTEGER REFERENCES threads(id),
  reply_id INTEGER REFERENCES replies(id),
  asset TEXT NOT NULL,
  amount_base_units TEXT NOT NULL,
  amount_usd_cents INTEGER NOT NULL,
  recipient_wallet TEXT NOT NULL,
  reference_pubkey TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  signature TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE tips (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  session_id TEXT NOT NULL UNIQUE REFERENCES tip_sessions(id),
  sender_member_id INTEGER NOT NULL REFERENCES members(id),
  recipient_member_id INTEGER NOT NULL REFERENCES members(id),
  thread_id INTEGER REFERENCES threads(id),
  reply_id INTEGER REFERENCES replies(id),
  asset TEXT NOT NULL,
  amount_base_units TEXT NOT NULL,
  recipient_wallet TEXT NOT NULL,
  simulated INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE paid_pin_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  member_id INTEGER NOT NULL REFERENCES members(id),
  thread_id INTEGER NOT NULL REFERENCES threads(id),
  asset TEXT NOT NULL,
  amount_base_units TEXT NOT NULL,
  amount_usd_cents INTEGER NOT NULL,
  destination_wallet TEXT NOT NULL,
  reference_pubkey TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  signature TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE paid_pins (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  session_id TEXT NOT NULL UNIQUE REFERENCES paid_pin_sessions(id),
  thread_id INTEGER NOT NULL REFERENCES threads(id),
  member_id INTEGER NOT NULL REFERENCES members(id),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  simulated INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX paid_pins_thread_status_idx ON paid_pins(thread_id, status, ends_at);
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  member_id INTEGER NOT NULL REFERENCES members(id),
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  thread_id INTEGER REFERENCES threads(id),
  read_at INTEGER,
  dedupe_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE INDEX notifications_member_created_idx ON notifications(member_id, created_at);
CREATE UNIQUE INDEX members_founding_number_unique ON members(founding_number);
CREATE UNIQUE INDEX members_skr_name_unique ON members(skr_name);
CREATE TABLE founding_badge_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  member_id INTEGER NOT NULL REFERENCES members(id),
  wallet TEXT NOT NULL,
  skr_name TEXT NOT NULL,
  asset TEXT NOT NULL,
  amount_base_units TEXT NOT NULL,
  amount_usd_cents INTEGER NOT NULL,
  destination_wallet TEXT NOT NULL,
  reference_pubkey TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  signature TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX founding_badge_sessions_member_status_idx ON founding_badge_sessions(member_id, status);

INSERT INTO forum_settings VALUES(1,'0.05','0.25',NULL,NULL,NULL,NULL,3,25,2,1,1790480423000,1,'Founders','The Motherlode','0.25','1','full',1,NULL,0,1000,72,3,NULL,NULL,NULL,100,200,24,0,'0.01',NULL,NULL,1000,'ore.supply,solscan.io,explorer.solana.com,jup.ag,solana.com',0,0,0,0,0,1000);
