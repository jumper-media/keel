// The 4G plan, bought in the iPhone app as an App Store subscription. It goes on the account the
// paired computer is signed in to — the phone has no account of its own — so the purchase carries
// that account's purchase token, and oyafactory.com reads it back from Apple before it counts.
// In the app only: the page a browser opens never sells anything.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "preact/hooks";
import type { Controller, PlanInfo } from "./controller";
import { AppTile, Spinner } from "./icons";

/** The subscription in App Store Connect (`account/wrangler.jsonc`, APPLE_PRODUCT). */
const PRODUCT = "ai.oya.factory.4g.monthly";
/** The account last heard from the computer, kept so the plan can be bought while 4G is paused. */
const KEPT = "oya-factory.plan-account";

type Phase = "idle" | "buying" | "bought" | "untold" | "pending" | "failed" | "restoring" | "restored" | "none-found";

const SAID: Partial<Record<Phase, string>> = {
  bought: "Bought. 4G turns on within a few minutes.",
  untold: "Bought. Oya Factory hasn’t confirmed it yet; it will within a few minutes.",
  pending: "Waiting for the purchase to be approved. 4G turns on once it is.",
  failed: "The purchase didn’t go through. You weren’t charged.",
  restoring: "Looking for a purchase…",
  restored: "Restored. 4G turns on within a few minutes.",
  "none-found": "No purchase found on this Apple ID.",
};

function kept(): PlanInfo | undefined {
  try {
    return JSON.parse(localStorage.getItem(KEPT) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
}

/** The account to buy for: what the computer says now, else what it said last. */
function usePlanInfo(app: Controller): PlanInfo | undefined {
  const [info, setInfo] = useState(kept);
  useEffect(() => {
    void app.plan().then((now) => {
      if (!now) return;
      localStorage.setItem(KEPT, JSON.stringify(now));
      setInfo(now);
    });
  }, [app]);
  return info;
}

/** The price as the App Store gives it for this phone's country; nothing while it is asked. */
function usePrice(): string | undefined | null {
  const [price, setPrice] = useState<string | null>();
  useEffect(() => {
    invoke<{ price: string }>("plugin:oya|product", { id: PRODUCT }).then((p) => setPrice(p.price), () => setPrice(null));
  }, []);
  return price;
}

export function PlanScreen({ app, name, close }: { app: Controller; name: string; close(): void }) {
  const info = usePlanInfo(app);
  const price = usePrice();
  const [phase, setPhase] = useState<Phase>("idle");
  const busy = phase === "buying" || phase === "restoring";
  const buy = async () => {
    if (!info) return;
    setPhase("buying");
    const done: { state: string; recorded?: boolean } = await invoke<{ state: string; recorded?: boolean }>("plugin:oya|purchase", { id: PRODUCT, account: info.apple_account }).catch(() => ({ state: "failed" }));
    setPhase(done.state === "bought" ? (done.recorded ? "bought" : "untold") : done.state === "cancelled" ? "idle" : done.state === "pending" ? "pending" : "failed");
  };
  const restore = async () => {
    setPhase("restoring");
    const { found } = await invoke<{ found: number }>("plugin:oya|restore").catch(() => ({ found: 0 }));
    setPhase(found ? "restored" : "none-found");
  };
  const on = info?.plan === "4g" || phase === "bought" || phase === "restored";
  return (
    <main class="pair plan">
      <AppTile />
      <div class="pair-body">
        <h1 tabIndex={-1}>4G plan</h1>
        <p class="dim">Reach {name} from anywhere, not only on Wi-Fi or Tailscale.</p>
        {!info && <p class="dim">Sign in on {name} first: Settings › Devices. The plan goes on that account.</p>}
        {info && on && <p>4G is on for @{info.login}.</p>}
        {info && !on && (
          <>
            <p class="price" aria-live="polite">{price ? `${price} a month` : price === null ? "The App Store didn’t answer." : <Spinner />}</p>
            <p class="dim">Renews monthly until cancelled. Cancel any time in Settings › your name › Subscriptions.</p>
            <p class="dim">Goes on the account signed in on {name}: @{info.login}.</p>
          </>
        )}
        {SAID[phase] && <p role={phase === "failed" ? "alert" : "status"}>{SAID[phase]}</p>}
        <p class="legal"><a href="https://oyafactory.com/terms/" target="_blank" rel="noopener">Terms</a> · <a href="https://oyafactory.com/privacy/" target="_blank" rel="noopener">Privacy</a></p>
      </div>
      <div class="pair-actions">
        {info && !on && <button class="wide primary" disabled={busy || !price} onClick={() => void buy()}>{phase === "buying" ? "Subscribing…" : "Subscribe"}</button>}
        <button class="link" disabled={busy} onClick={() => void restore()}>Restore Purchases</button>
        <button class="link" onClick={close}>{on ? "Done" : "Not now"}</button>
      </div>
    </main>
  );
}
