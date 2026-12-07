-- Teams: an admin's chosen GitHub repositories, the people invited to work on them, and the
-- record of every commit Oya Factory pushed there for one of them. A pull request on a team's
-- repository passes the "Oya Factory" check only when its head commit is in `attests`.

-- One team per admin. `installation_id` is the Oya Factory GitHub App installation the admin
-- connected; it is set only once GitHub said the admin installed it (see `installations`).
CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  admin_account TEXT NOT NULL UNIQUE REFERENCES accounts(id),
  installation_id INTEGER,
  created INTEGER NOT NULL
);

-- Who installed each installation, from GitHub's own `installation` webhook: the proof that an
-- admin connecting installation N is the person who made it, whoever owns the org it is on.
CREATE TABLE installations (
  id INTEGER PRIMARY KEY,
  sender_id INTEGER NOT NULL,
  created INTEGER NOT NULL
);

-- A repository belongs to at most one team, so a pull request has one answer.
CREATE TABLE team_repos (
  repo_id INTEGER PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id),
  full_name TEXT NOT NULL
);
CREATE INDEX team_repos_team ON team_repos(team_id);

CREATE TABLE members (
  team_id TEXT NOT NULL REFERENCES teams(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  joined INTEGER NOT NULL,
  PRIMARY KEY (team_id, account_id)
);
CREATE INDEX members_account ON members(account_id);

-- An invitation for one GitHub user, by GitHub's numeric id (a login can be renamed and
-- re-registered). The code itself is never kept, only its SHA-256.
CREATE TABLE invites (
  hash TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id),
  github_id INTEGER NOT NULL,
  github_login TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX invites_team ON invites(team_id);

-- A commit Oya Factory pushed to a team's repository, and for whom. Keyed by the person too, so
-- one member recording a commit can never take a teammate's record of it away.
CREATE TABLE attests (
  repo_id INTEGER NOT NULL,
  sha TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  at INTEGER NOT NULL,
  PRIMARY KEY (repo_id, sha, account_id)
);
