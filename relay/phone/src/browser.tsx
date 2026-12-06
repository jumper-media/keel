// The Browser tab: the page the lane's agent has open, as a picture that follows it, and a way
// to take it over. While the person drives, a tap on the picture is a click on the page, what
// they type goes to the field they tapped, and the agent's own browser actions are refused
// until they hand it back. Loaded the first time the tab opens. The picture is drawn on a
// canvas: the page's content policy takes no image that is not one of its own files.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Controller, LaneInfo } from "./controller";
import { Icon, Spinner } from "./icons";

interface Frame { w: number; h: number; page_w: number; page_h: number; jpeg: string }
type Driving = "agent" | "you" | "other" | "idle";
type Focused = "none" | "text" | "password";

/** The keys under the field, and the name the computer knows each by. */
const KEYS: [label: string, name: string, said: string][] = [
  ["⏎", "enter", "Enter"],
  ["tab", "tab", "Tab"],
  ["⌫", "backspace", "Delete"],
  ["↑ page", "page-up", "Page up"],
  ["↓ page", "page-down", "Page down"],
];
/** How long the ring where a tap landed stays, in milliseconds. */
const RING_MS = 400;

/** Bytes from base64, as the computer sends a picture. */
function bytes(base64: string): Uint8Array {
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const BAR: Record<Driving, string> = { agent: "Agent is driving", you: "You’re driving", other: "Another screen is driving", idle: "Control went back to the agent after 5 minutes idle." };

/** Requests that get the agent to open a page: offered when the lane has none, so the tab says
 *  how to use it and not only that it is empty. */
const EXAMPLES = ["Open github.com and show me my open pull requests", "Open the app on localhost and check the sign-in page", "Search the docs for how this API handles errors"];

/** `ask` puts a request in the lane's message field and shows the chat, for the person to send. */
export default function BrowserPane({ app, lane, online, ask }: { app: Controller; lane: LaneInfo; online: boolean; ask(words: string): void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stream = useRef<number | undefined>(undefined);
  const [state, setState] = useState<"opening" | "live" | "none" | "empty" | "closed">("opening");
  const [driving, setDriving] = useState<Driving>("agent");
  const [why, setWhy] = useState("");
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(0);
  const [focused, setFocused] = useState<Focused>("none");
  const [text, setText] = useState("");
  const [ring, setRing] = useState<{ x: number; y: number }>();
  useEffect(() => {
    setState("opening");
    let live = true;
    const stop = app.watch(
      `/api/browser/watch?lane=${encodeURIComponent(lane.id)}`,
      (event) => {
        if (event.event === "state") {
          const said = JSON.parse(event.data) as { stream: number; driving: Driving };
          stream.current = said.stream;
          setDriving(said.driving);
          // Whatever was typed and not sent does not outlive the turn at the wheel.
          if (said.driving !== "you") (setText(""), setFocused("none"));
          return;
        }
        if (event.event === "unavailable") {
          const said = JSON.parse(event.data) as { reason: string; kind?: string };
          setWhy(said.reason);
          return setState(said.kind === "no-page" ? "empty" : "none");
        }
        if (event.event !== "frame") return;
        const frame = JSON.parse(event.data) as Frame;
        // Drawn only once decoded, so the picture never blanks between two frames.
        void createImageBitmap(new Blob([bytes(frame.jpeg) as BlobPart], { type: "image/jpeg" })).then((picture) => {
          const el = canvas.current;
          if (!live || !el) return;
          if (el.width !== frame.w || el.height !== frame.h) Object.assign(el, { width: frame.w, height: frame.h });
          el.getContext("2d")?.drawImage(picture, 0, 0);
          setState("live");
        }, () => undefined);
      },
      (reason) => {
        setWhy(reason ?? "");
        setState("closed");
      },
    );
    return () => {
      live = false;
      stop();
    };
  }, [lane.id, again]);
  const you = driving === "you";
  /** One thing done to the page; why it could not be, said above the field. */
  const send = async <T,>(path: string, body: Record<string, unknown>): Promise<T | undefined> => {
    setFailed("");
    try {
      return await app.act<T>(path, { lane: lane.id, stream: stream.current, ...body });
    } catch (reason) {
      setFailed(reason instanceof Error ? reason.message : String(reason));
      return undefined;
    }
  };
  const take = async () => {
    setBusy(true);
    await send("/api/browser/drive/take", {});
    setBusy(false);
  };
  const tap = async (event: MouseEvent) => {
    const el = canvas.current;
    if (!you || !el) return;
    const box = el.getBoundingClientRect();
    const at = { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
    setRing(at);
    setTimeout(() => setRing(undefined), RING_MS);
    const done = await send<{ focused?: Focused }>("/api/browser/drive/input", { tap: [at.x, at.y] });
    if (done) setFocused(done.focused ?? "none");
  };
  const type = async () => {
    if (!text) return;
    setBusy(true);
    // Cleared only once the page has it: a failed send leaves the words in the field.
    if (await send("/api/browser/drive/input", { text })) setText("");
    setBusy(false);
  };
  const typing = (event: Event) => setText((event.target as HTMLInputElement).value);
  const entered = (event: KeyboardEvent) => void (event.key === "Enter" && type());
  const safe = app.protectedLink();
  return (
    <div class="pane browser-pane">
      <div class="term-bar">
        <span class={`drive-word${you ? " you" : ""}`}>{state === "opening" ? "Opening the browser…" : state === "live" ? BAR[driving] : state === "empty" ? "No page open" : why || "The browser can’t be shown right now."}</span>
        {(state === "closed" || state === "none") && <button class="link" onClick={() => setAgain((n) => n + 1)}>Try again</button>}
        {state === "live" && you && <button class="link" onClick={() => void send("/api/browser/drive/release", {})}>Hand back</button>}
      </div>
      <div class={`browser-frame${online ? "" : " dimmed"}${you ? " zoomed" : ""}`}>
        {state === "opening" && <p class="connecting pad" role="status"><Spinner />Opening the browser…</p>}
        {state === "empty" && (
          <div class="browser-empty">
            <span class="empty-mark"><Icon name="globe" size={28} /></span>
            <h2>No page open yet</h2>
            <p>The agent opens a page when its work needs a website. Once one is open you can watch it here, and take control to sign in or click something yourself.</p>
            <p class="eg">Ask it to open one. For example:</p>
            <ul>
              {EXAMPLES.map((words) => <li key={words}><button onClick={() => ask(words)}>{words}<Icon name="forward" size={14} /></button></li>)}
            </ul>
            <p class="dim small">Tapping an example puts it in the message field for you to send.</p>
          </div>
        )}
        <div class="browser-shot" hidden={state !== "live"}>
          <canvas ref={canvas} aria-label="The page open in this lane" role="img" onClick={(e) => void tap(e)} />
          {ring && <span class="tap-ring" style={{ left: `${ring.x * 100}%`, top: `${ring.y * 100}%` }} />}
        </div>
      </div>
      {state === "live" && (
        <footer class="composer browser-foot">
          {failed && <p class="failure" role="alert">{failed}</p>}
          {!you && driving !== "other" && safe && <button class="wide primary" disabled={!online || busy} onClick={() => void take()}>{busy ? <Spinner size={18} /> : "Take control"}</button>}
          {!you && !safe && <p class="note">Take control needs 4G or Tailscale. On this Wi-Fi link a password would travel unprotected.</p>}
          {you && (
            <>
              <div class="keybar" role="toolbar" aria-label="Page keys">
                {KEYS.map(([label, name, said]) => <button key={name} class="key" aria-label={said} disabled={!online} onClick={() => void send("/api/browser/drive/input", { key: name })}>{label}</button>)}
              </div>
              <div class="compose">
                {/* Two fields rather than one whose type changes: what was typed into a password
                    field is never shown by the other. */}
                {focused === "password" ? (
                  <input class="term-field" type="password" aria-label="Type the password" placeholder="Type the password" value={text} disabled={!online || busy} autocapitalize="off" autocorrect="off" spellcheck={false} onInput={typing} onKeyDown={entered} />
                ) : (
                  <input class="term-field" type="text" aria-label="Type into the page" placeholder={focused === "none" ? "Tap a field first" : "Type into the page"} value={text} disabled={!online || busy} autocapitalize="off" autocorrect="off" spellcheck={false} onInput={typing} onKeyDown={entered} />
                )}
                <button class="go send" aria-label="Type it into the page" disabled={!online || busy || !text} onClick={() => void type()}>{busy ? <Spinner size={18} /> : <Icon name="up" size={18} />}</button>
              </div>
            </>
          )}
        </footer>
      )}
    </div>
  );
}
