// Settings › Account: signing in with GitHub, at the top of Settings. Teams and 4G both need the
// account, and when the sign-in lived under the 4G choice nobody found it.
import { Banner } from "../kit";
import { SIGN_IN_FAILED, useAccount, type Account } from "../../devices";
import "./Devices.css";

export function AccountSection() {
  const state = useAccount();
  return <AccountView {...state} />;
}

interface Props { account?: Account; error?: string; busy: boolean; signIn(): void; cancel(): void; signOut(): void }

/** Every state the account can be in, drawn from the gateway's view alone. */
export function AccountView({ account, error, busy, signIn, cancel, signOut }: Props) {
  const signInButton = <button className="primary" disabled={busy} onClick={signIn}>Sign in with GitHub</button>;
  return <div className="settings-section">
    {error && <Banner tone="error">{error}</Banner>}
    {!account && !error && <p className="muted">Checking…</p>}
    {account?.state === "signing-in" && <div className="pair-row"><span className="muted">Waiting for you to sign in in your browser…</span><button disabled={busy} onClick={cancel}>Cancel</button></div>}
    {account?.state === "signed-out" && <>
      {account.error && <Banner tone="error">{SIGN_IN_FAILED[account.error]}</Banner>}
      <p className="muted">Sign in to join your team and to use 4G. Oya Factory works without an account.</p>
      <div className="pair-row">{signInButton}</div>
    </>}
    {account?.state === "signed-in" && <>
      {account.legacy && <Banner tone="warn">This computer is signed in the older way, through oyabrowser.com. Sign in with GitHub to join a team or use 4G.</Banner>}
      <div className="pair-row">
        <span className="muted">Signed in as {account.email ?? "your GitHub account"}.</span>
        {account.legacy && signInButton}
        <button className="link" disabled={busy} onClick={signOut}>Sign out</button>
      </div>
    </>}
  </div>;
}
