-- Oya Factory accounts: who signed in with GitHub, the computers they connected, and what they
-- paid for. Nothing here is a secret in the clear: tokens and codes are kept as their SHA-256.

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  github_id INTEGER NOT NULL UNIQUE,
  login TEXT NOT NULL,
  -- Handed to the App Store as `appAccountToken`, so a purchase names its account from Apple's
  -- own answer and never from whoever reports it.
  apple_uuid TEXT NOT NULL UNIQUE,
  stripe_customer TEXT UNIQUE,
  created INTEGER NOT NULL
);

-- A computer's key: good for asking what plan the account is on, and for nothing else.
CREATE TABLE tokens (
  id TEXT PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  label TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX tokens_account ON tokens(account_id);

-- The one-use code a browser carries back to the computer that asked to connect. Minutes long.
CREATE TABLE codes (
  hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  expires INTEGER NOT NULL
);

-- One row per paid thing, whoever sold it: a Stripe subscription or an App Store one. The plan
-- is on while any row's `paid_until` is in the future.
CREATE TABLE entitlements (
  source TEXT NOT NULL,
  ref TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  status TEXT NOT NULL,
  paid_until INTEGER NOT NULL,
  PRIMARY KEY (source, ref)
);
CREATE INDEX entitlements_account ON entitlements(account_id);
