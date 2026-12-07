// Oya Factory teams (people, not the agent team in `team.ts`): the teams this computer's account is on, and joining one with an invitation
// code. A team's GitHub repositories take pull requests pushed by Oya Factory only; the daemon
// records each push it makes (`gateway::account::attest`), and this is where a person joins.
// The gateway asks oyafactory.com with the account's key, so nothing here holds a credential.
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { get, post, type Endpoint } from "./api";

export interface TeamSummary { name: string; admin: boolean; repos: string[] }
/** What the gateway says: the teams, or why there are none to show. */
export type Teams = { state: "signed-out" } | { state: "unreachable" } | { state: "ok"; teams: TeamSummary[] };
export interface Joined { team: string; repos: string[] }

export interface TeamState {
  teams?: Teams;
  /** The gateway itself could not be reached. */
  error?: string;
  joined?: Joined;
  /** Why the last join failed, in oyafactory.com's words when it gave some. */
  failed?: string;
  busy: boolean;
}
export interface TeamActions {
  retry(): void;
  join(code: string): void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The sentence that says what joining did. */
export const joinedLine = ({ team, repos }: Joined) =>
  repos.length
    ? `Joined ${team}. Pull requests you open here on ${repos.join(", ")} now pass its “Oya Factory” check.`
    : `Joined ${team}. It has no repositories yet; the admin chooses them on oyafactory.com.`;

/** Everything Settings › Teams shows and does. Asked once when shown, and after a join. */
export function useTeam(): [TeamState, TeamActions] {
  const [ep, setEp] = useState<Endpoint>();
  const [teams, setTeams] = useState<Teams>();
  const [error, setError] = useState<string>();
  const [joined, setJoined] = useState<Joined>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError(undefined);
    void (async () => {
      const endpoint = await invoke<Endpoint>("gateway");
      if (live) setEp(endpoint);
      const answer = await get<Teams>(endpoint, "/api/account/team");
      if (live) setTeams(answer);
    })().catch((e) => { if (live) setError(message(e)); });
    // Signing in happens in Account, on this same page: look again when the window comes back.
    const again = () => setAttempt((n) => n + 1);
    window.addEventListener("focus", again);
    return () => { live = false; window.removeEventListener("focus", again); };
  }, [attempt]);
  const join = useCallback((code: string) => {
    if (!ep || !code.trim()) return;
    setBusy(true); setFailed(undefined); setJoined(undefined);
    void post<Joined>(ep, "/api/account/team/join", { code: code.trim() })
      .then((done) => { setJoined(done); setAttempt((n) => n + 1); }, (e) => setFailed(message(e)))
      .finally(() => setBusy(false));
  }, [ep]);
  return [{ teams, error, joined, failed, busy }, { retry: () => setAttempt((n) => n + 1), join }];
}
