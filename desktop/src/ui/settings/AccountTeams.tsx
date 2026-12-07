// Settings › Teams: the Oya Factory teams this account is on, and joining one with the code an
// admin made. Signing in is in Account, on this same page, so a signed-out section points there.
import { useState } from "react";
import { Banner } from "../kit";
import { joinedLine, useTeam, type TeamActions, type TeamState } from "../../accountTeams";
import "./AccountTeams.css";

export function AccountTeams() {
  const [state, actions] = useTeam();
  return <AccountTeamsView state={state} actions={actions} />;
}

/** Move to Account, where signing in is. */
function toAccount() {
  const heading = document.getElementById("settings-account");
  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView({ block: "start" });
}

/** Every state the section can be in, drawn from what the hook says. */
export function AccountTeamsView({ state, actions }: { state: TeamState; actions: TeamActions }) {
  const { teams } = state;
  if (state.error) return <div className="account-teams"><Banner tone="error">Couldn’t reach Oya Factory’s background service. {state.error}</Banner><button onClick={actions.retry}>Try again</button></div>;
  if (!teams) return <p className="muted">Checking…</p>;
  if (teams.state === "signed-out") return <div className="account-teams">
    <p className="muted">To join a team, sign in with GitHub first.</p>
    <button className="primary" onClick={toAccount}>Sign in with GitHub</button>
  </div>;
  return <div className="account-teams">
    {teams.state === "unreachable" && <Banner tone="warn">oyafactory.com didn’t answer, so your teams can’t be listed. You can still join one.</Banner>}
    {teams.state === "ok" && (teams.teams.length
      ? <ul className="rules team-list">{teams.teams.map((t) => <li key={t.name}>
          <span><strong>{t.name}</strong>{t.admin && <span className="muted"> · you run it</span>}<span className="team-repos">{t.repos.length ? t.repos.join(", ") : "No repositories yet"}</span></span>
        </li>)}</ul>
      : <p className="muted">You’re not on a team.</p>)}
    {state.joined && <Banner>{joinedLine(state.joined)}</Banner>}
    {state.failed && <Banner tone="error">{state.failed}</Banner>}
    <JoinForm busy={state.busy} join={actions.join} />
  </div>;
}

function JoinForm({ busy, join }: { busy: boolean; join: (code: string) => void }) {
  const [code, setCode] = useState("");
  return <form className="team-join" onSubmit={(e) => { e.preventDefault(); join(code); }}>
    <label htmlFor="team-code">Invitation code</label>
    <div className="team-join-row">
      <input id="team-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX-XXXX-XXXX" autoComplete="off" spellCheck={false} autoCapitalize="characters" />
      <button className="primary" type="submit" disabled={busy || !code.trim()}>{busy ? "Joining…" : "Join"}</button>
    </div>
    <p className="muted small">An admin makes the code on oyafactory.com for your GitHub account. It works once, for 7 days.</p>
  </form>;
}
