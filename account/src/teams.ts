// Teams, as the routes use them: an admin's team, its GitHub installation and repositories, the
// people invited and joined, and the commits Oya Factory pushed for them. Every query is here.
import { digest } from "./crypto";
import { DAY_MS, type Env } from "./env";

export interface Team {
  id: string;
  name: string;
  admin_account: string;
  installation_id: number | null;
}

export interface TeamRepo {
  repo_id: number;
  full_name: string;
}

export interface Member {
  account_id: string;
  login: string;
  github_id: number;
}

export interface Invite {
  github_login: string;
  expires: number;
}

/** How long an invitation can be redeemed. */
const INVITE_MS = 7 * DAY_MS;
/** A name a person reads on a check and in Settings: short, and plain text. */
export const NAME_MAX = 60;
/** Crockford's base32: no I, L, O or U, so a code read aloud or retyped survives. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_CHARS = 16;
const GROUP = 4;

/** The team an installation belongs to, if any. */
export const byInstallation = (env: Env, installation: number) => env.DB.prepare("SELECT * FROM teams WHERE installation_id = ?").bind(installation).first<Team>();

export const byAdmin = (env: Env, account: string) => env.DB.prepare("SELECT * FROM teams WHERE admin_account = ?").bind(account).first<Team>();

export async function create(env: Env, admin: string, name: string): Promise<void> {
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO teams (id, name, admin_account, created) VALUES (?, ?, ?, ?) ON CONFLICT(admin_account) DO NOTHING").bind(id, name, admin, Date.now()),
    env.DB.prepare("INSERT INTO members (team_id, account_id, joined) SELECT id, ?, ? FROM teams WHERE admin_account = ? ON CONFLICT DO NOTHING").bind(admin, Date.now(), admin),
  ]);
}

/** Who installed `installation`, as GitHub's webhook said. */
export const installer = async (env: Env, installation: number) =>
  (await env.DB.prepare("SELECT sender_id FROM installations WHERE id = ?").bind(installation).first<{ sender_id: number }>())?.sender_id;

export const noteInstallation = (env: Env, installation: number, sender: number) =>
  env.DB.prepare("INSERT INTO installations (id, sender_id, created) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET sender_id = excluded.sender_id").bind(installation, sender, Date.now()).run();

/** Connect an installation. Another one replaces it, with the repositories chosen under it: the
 *  new one may not reach them, and they'd stay claimed with nothing able to check them. */
export const setInstallation = (env: Env, team: string, installation: number) =>
  env.DB.batch([
    env.DB.prepare("DELETE FROM team_repos WHERE team_id = ? AND team_id IN (SELECT id FROM teams WHERE installation_id IS NOT ?)").bind(team, installation),
    env.DB.prepare("UPDATE teams SET installation_id = ? WHERE id = ?").bind(installation, team),
  ]);

/** An installation removed on GitHub: whichever team had it keeps its people and loses its repositories. */
export const dropInstallation = (env: Env, installation: number) =>
  env.DB.batch([
    env.DB.prepare("DELETE FROM team_repos WHERE team_id IN (SELECT id FROM teams WHERE installation_id = ?)").bind(installation),
    env.DB.prepare("UPDATE teams SET installation_id = NULL WHERE installation_id = ?").bind(installation),
    env.DB.prepare("DELETE FROM installations WHERE id = ?").bind(installation),
  ]);

export const dropRepos = (env: Env, installation: number, ids: number[]) =>
  env.DB.batch(ids.map((id) => env.DB.prepare("DELETE FROM team_repos WHERE repo_id = ? AND team_id IN (SELECT id FROM teams WHERE installation_id = ?)").bind(id, installation)));

export const repos = async (env: Env, team: string) =>
  (await env.DB.prepare("SELECT repo_id, full_name FROM team_repos WHERE team_id = ? ORDER BY full_name").bind(team).all<TeamRepo>()).results;

/** Add `found` to the team's repositories, keeping the ones it has and any another team already
 *  has: what the admin picked on GitHub is what they meant, so it needs no second save here. */
export const addRepos = (env: Env, team: string, found: TeamRepo[]) =>
  env.DB.batch(found.map((r) => env.DB.prepare("INSERT INTO team_repos (repo_id, team_id, full_name) VALUES (?, ?, ?) ON CONFLICT(repo_id) DO NOTHING").bind(r.repo_id, team, r.full_name)));

/** Set the team's repositories to exactly `chosen`, leaving any another team already has. */
export async function setRepos(env: Env, team: string, chosen: TeamRepo[]): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM team_repos WHERE team_id = ?").bind(team),
    ...chosen.map((r) => env.DB.prepare("INSERT INTO team_repos (repo_id, team_id, full_name) VALUES (?, ?, ?) ON CONFLICT(repo_id) DO NOTHING").bind(r.repo_id, team, r.full_name)),
  ]);
}

/** The team a repository belongs to, with the installation that reaches it. */
export const teamForRepo = (env: Env, repo: number) =>
  env.DB.prepare("SELECT teams.* FROM team_repos JOIN teams ON teams.id = team_repos.team_id WHERE team_repos.repo_id = ?").bind(repo).first<Team>();

export const members = async (env: Env, team: string) =>
  (await env.DB.prepare("SELECT members.account_id, accounts.login, accounts.github_id FROM members JOIN accounts ON accounts.id = members.account_id WHERE members.team_id = ? ORDER BY accounts.login").bind(team).all<Member>()).results;

export const isMember = async (env: Env, team: string, account: string) =>
  !!(await env.DB.prepare("SELECT 1 FROM members WHERE team_id = ? AND account_id = ?").bind(team, account).first());

/** Remove someone from the admin's team: never the admin, who would leave the team with nobody to run it. */
export const removeMember = (env: Env, team: Team, account: string) =>
  env.DB.prepare("DELETE FROM members WHERE team_id = ? AND account_id = ? AND account_id != ?").bind(team.id, account, team.admin_account).run();

/** The teams an account is on, with their repositories. */
export async function teamsOf(env: Env, account: string): Promise<{ name: string; admin: boolean; repos: string[] }[]> {
  const rows = (await env.DB.prepare("SELECT teams.* FROM members JOIN teams ON teams.id = members.team_id WHERE members.account_id = ? ORDER BY teams.name").bind(account).all<Team>()).results;
  return Promise.all(rows.map(async (t) => ({ name: t.name, admin: t.admin_account === account, repos: (await repos(env, t.id)).map((r) => r.full_name) })));
}

/** A code as a person types it: case, spaces and dashes don't matter. */
export const normal = (code: string) => code.toUpperCase().replace(/[\s-]/g, "");

function newCode(): string {
  const raw = [...crypto.getRandomValues(new Uint8Array(CODE_CHARS))].map((b) => ALPHABET[b % ALPHABET.length]).join("");
  return raw.match(new RegExp(`.{${GROUP}}`, "g"))!.join("-");
}

/** An invitation to `team` for one GitHub user. Its code is said once, here. A new one for the
 *  same person replaces the old, so only the latest code works. */
export async function invite(env: Env, team: string, github: { id: number; login: string }): Promise<string> {
  const code = newCode();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM invites WHERE expires < ? OR (team_id = ? AND github_id = ?)").bind(Date.now(), team, github.id),
    env.DB.prepare("INSERT INTO invites (hash, team_id, github_id, github_login, expires) VALUES (?, ?, ?, ?, ?)").bind(await digest(normal(code)), team, github.id, github.login, Date.now() + INVITE_MS),
  ]);
  return code;
}

export const pending = async (env: Env, team: string) =>
  (await env.DB.prepare("SELECT github_login, expires FROM invites WHERE team_id = ? AND expires > ? ORDER BY github_login").bind(team, Date.now()).all<Invite>()).results;

export type Joined = { team: string; repos: string[] } | "unknown" | "someone-else";

/** Spend an invitation, if it is good and for this GitHub user. A code for someone else is left unspent. */
export async function join(env: Env, account: { id: string; github_id: number }, code: string): Promise<Joined> {
  const hash = await digest(normal(code));
  const row = await env.DB.prepare("SELECT * FROM invites WHERE hash = ? AND expires > ?").bind(hash, Date.now()).first<{ team_id: string; github_id: number }>();
  if (!row) return "unknown";
  if (row.github_id !== account.github_id) return "someone-else";
  await env.DB.batch([
    env.DB.prepare("DELETE FROM invites WHERE hash = ?").bind(hash),
    env.DB.prepare("INSERT INTO members (team_id, account_id, joined) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").bind(row.team_id, account.id, Date.now()),
  ]);
  const team = (await env.DB.prepare("SELECT name FROM teams WHERE id = ?").bind(row.team_id).first<{ name: string }>())!;
  return { team: team.name, repos: (await repos(env, row.team_id)).map((r) => r.full_name) };
}

export const attest = (env: Env, repo: number, sha: string, account: string) =>
  env.DB.prepare("INSERT INTO attests (repo_id, sha, account_id, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").bind(repo, sha, account, Date.now()).run();

/** The team repositories a computer may mean by `full_name`, with their teams: more than one only
 *  when a renamed repository's old name was taken, which the repository id read from GitHub settles. */
export const byName = async (env: Env, fullName: string) =>
  (await env.DB.prepare("SELECT team_repos.repo_id, teams.* FROM team_repos JOIN teams ON teams.id = team_repos.team_id WHERE lower(team_repos.full_name) = lower(?)").bind(fullName).all<Team & { repo_id: number }>()).results;

/** Whether Oya Factory pushed `sha` to `repo` for the GitHub user `author`, who is still on `team`. */
export const attested = async (env: Env, team: string, repo: number, sha: string, author: number) =>
  !!(await env.DB.prepare(
    "SELECT 1 FROM attests JOIN accounts ON accounts.id = attests.account_id JOIN members ON members.account_id = attests.account_id AND members.team_id = ? WHERE attests.repo_id = ? AND attests.sha = ? AND accounts.github_id = ?",
  ).bind(team, repo, sha, author).first());
