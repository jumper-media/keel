// The third screen: one lane's turns, the cards holding it, and the composer: a terminal lane's
// types into the computer's terminal; a lane running outside Oya Factory says to type there.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Card } from "./cards";
import { shrink } from "./attach";
import { laneState, readOnly, typed, waiting, type Attached, type Controller, type LaneInfo, type Open, type State } from "./controller";
import { STATE_WORD } from "./home";
import { Icon, Spinner } from "./icons";
import { TurnView } from "./turn";

/** Turns drawn at first; the rest are behind "Show earlier". */
const RECENT_TURNS = 30;
/** How close to the bottom still counts as being at the bottom, in pixels. */
const NEAR_BOTTOM = 80;
const DRAFT = "oya-factory.draft.";

const readDraft = (lane: string) => {
  try {
    return localStorage.getItem(DRAFT + lane) ?? "";
  } catch {
    return "";
  }
};
const writeDraft = (lane: string, text: string) => {
  try {
    if (text) localStorage.setItem(DRAFT + lane, text);
    else localStorage.removeItem(DRAFT + lane);
  } catch {
    // Storage is off; the draft lasts as long as the page.
  }
};

/** What the empty field says, by the lane's state and the connection's. It names no agent:
 *  whether words can join a running turn is the computer's to say, and it says so if not. */
function placeholder(state: ReturnType<typeof laneState>, online: boolean): string {
  if (!online) return "Reconnecting…";
  return state === "needs" ? "Answer the card above" : "Message";
}

/** The round button: Send when there is something to send, Stop when a turn runs and there is not. */
function Go({ ready, running, open, online, send, stop }: { ready: boolean; running: boolean; open: Open; online: boolean; send(): void; stop(): void }) {
  if (open.sending) return <button class="go send" disabled aria-label="Sending"><Spinner size={18} /></button>;
  if (running && !ready) return <button class="go stop" aria-label="Stop" disabled={!online} onClick={stop}><Icon name="stop" size={18} /></button>;
  return <button class="go send" aria-label="Send" disabled={!online || !ready} onClick={send}><Icon name="up" size={18} /></button>;
}

/** A picture waiting to go with the next message: what the computer holds, and a preview of it. */
type Picture = Attached & { preview: string };

/** The pictures chosen for the next message, each removable before it is sent. */
function Pictures({ pictures, adding, remove }: { pictures: Picture[]; adding: boolean; remove(path: string): void }) {
  if (!pictures.length && !adding) return null;
  return (
    <ul class="pictures" aria-label="Attached pictures">
      {pictures.map((picture) => (
        <li key={picture.path}>
          <img src={picture.preview} alt="" />
          <button aria-label="Remove picture" onClick={() => remove(picture.path)}><Icon name="close" size={12} /></button>
        </li>
      ))}
      {adding && <li class="adding" role="status" aria-label="Attaching picture"><Spinner size={18} /></li>}
    </ul>
  );
}

/** The field, its pictures and its button. In a terminal lane the words are typed into the
 *  computer's terminal, and Stop is the key a person would press there. */
function Composer({ open, app, online }: { open: Open; app: Controller; online: boolean }) {
  const [text, setText] = useState(() => readDraft(open.lane));
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [adding, setAdding] = useState(false);
  const [refused, setRefused] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const write = (next: string) => {
    setText(next);
    writeDraft(open.lane, next);
  };
  const send = async () => {
    // Kept until the computer has it: a failed send leaves the words and pictures where they were.
    if (!(await app.send(text, pictures.map(({ path, name, mime }) => ({ path, name, mime }))))) return box.current?.focus();
    pictures.forEach((picture) => URL.revokeObjectURL(picture.preview));
    setPictures([]);
    write("");
    box.current?.focus();
  };
  const add = async (file: File | undefined) => {
    if (!file) return;
    setAdding(true);
    setRefused("");
    try {
      const bytes = await shrink(file);
      const kept = await app.attach(bytes, "photo.jpg");
      if (kept) setPictures((now) => [...now, { ...kept, preview: URL.createObjectURL(new Blob([bytes as BlobPart], { type: kept.mime })) }]);
    } catch {
      setRefused("That file could not be read as a picture.");
    } finally {
      setAdding(false);
    }
  };
  const ready = !adding && (!!text.trim() || pictures.length > 0);
  return (
    <footer class="composer">
      {open.failed && <p class="failure" role="alert">{open.failed}</p>}
      {refused && <p class="failure" role="alert">{refused}</p>}
      {open.view.error && !open.view.running && <p class="failure" role="alert">{open.view.error}</p>}
      <p class="sr" role="status">{open.sending ? "Sending…" : ""}</p>
      <Pictures pictures={pictures} adding={adding} remove={(path) => setPictures((now) => now.filter((p) => p.path !== path))} />
      <div class="compose-row">
        <button class="attach" aria-label="Attach a picture" disabled={!online || adding || open.sending} onClick={() => picker.current?.click()}><Icon name="photo" size={22} /></button>
        <input ref={picker} class="sr" type="file" accept="image/*" tabIndex={-1} aria-hidden="true" onChange={(e) => { const input = e.target as HTMLInputElement; void add(input.files?.[0]); input.value = ""; }} />
        <div class="compose">
          <textarea
            ref={box}
            aria-label="Message"
            placeholder={placeholder(laneState(undefined, undefined, open), online)}
            rows={1}
            value={text}
            disabled={!online || open.sending}
            onInput={(e) => write((e.target as HTMLTextAreaElement).value)}
          />
          <Go ready={ready} running={open.view.running} open={open} online={online} send={() => void send()} stop={() => void app.stop()} />
        </div>
      </div>
    </footer>
  );
}

/** In place of the composer on a lane running outside Oya Factory: only the computer types. */
function Watching({ open, lane }: { open: Open; lane: LaneInfo }) {
  const where = lane.interface === "terminal" ? "Terminal lane" : "Outside Oya Factory";
  return (
    <footer class="composer">
      {open.failed && <p class="failure" role="alert">{open.failed}</p>}
      <p class="watching"><Icon name={lane.interface === "terminal" ? "terminal" : "laptop"} size={16} />{open.asking ? "Waiting for your answer on the computer" : `${where} · type on the computer`}</p>
    </footer>
  );
}

/** The first card waiting, docked above the composer so its buttons are never under it. */
function Dock({ open, app }: { open: Open; app: Controller }) {
  const cards = waiting(open);
  const first = cards[0];
  useEffect(() => {
    // A new card says so to a screen reader, but never takes the keyboard from someone typing.
    if (!first || document.activeElement instanceof HTMLTextAreaElement) return;
    document.getElementById(`card-${first.id}`)?.focus({ preventScroll: true });
  }, [first?.id]);
  if (!first) return null;
  return (
    <div class="dock">
      <Card key={first.id} card={first} answer={app.answer} />
      {cards.length > 1 && <p class="more">{cards.length - 1} more waiting</p>}
    </div>
  );
}

/** Follows the bottom only while the person is at the bottom, including when the dock, a
 *  "Show all" or the growing field makes the turns shorter without a scroll. */
function useFollow(deps: unknown[]) {
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [behind, setBehind] = useState(false);
  const pin = () => scroller.current && (scroller.current.scrollTop = scroller.current.scrollHeight);
  // How far from the end the person was when they asked for earlier turns: kept, so what they
  // were reading stays under their thumb while older turns arrive above it.
  const held = useRef<number | undefined>(undefined);
  const hold = () => scroller.current && (held.current = scroller.current.scrollHeight - scroller.current.scrollTop);
  // Before paint, so a lane opens at its end rather than being seen scrolling there.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && held.current !== undefined) {
      el.scrollTop = el.scrollHeight - held.current;
      // Let go once the older turns have arrived (the list grew past where it was held).
      if (el.scrollHeight - held.current > 1) held.current = undefined;
    } else if (atBottom.current) pin();
    else setBehind(true);
  }, deps);
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const sized = new ResizeObserver(() => atBottom.current && pin());
    sized.observe(el);
    return () => sized.disconnect();
  }, []);
  const scrolled = () => {
    const el = scroller.current!;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
    if (atBottom.current) setBehind(false);
  };
  const toBottom = () => {
    atBottom.current = true;
    setBehind(false);
    pin();
  };
  return { scroller, scrolled, behind, toBottom, hold };
}

export function LaneScreen({ state, app }: { state: State; app: Controller }) {
  const open = state.open!;
  const [earlier, setEarlier] = useState(false);
  const info = state.projects?.find((p) => p.id === open.project)?.lanes.find((l) => l.id === open.lane);
  const turns = open.view.conv.turns;
  const shown = earlier ? turns : turns.slice(-RECENT_TURNS);
  const cards = waiting(open);
  const { scroller, scrolled, behind, toBottom, hold } = useFollow([open.view, cards.length, earlier]);
  const now = laneState(undefined, undefined, open);
  const terminal = !!info && typed(info);
  const watched = !!info && readOnly(info) && !terminal;
  return (
    <main class="lane">
      <header class="bar">
        <a class="back" href="#home" aria-label="Back to lanes"><Icon name="back" size={24} />Lanes</a>
        <div class="bar-title">
          <h1 tabIndex={-1}>{info?.title || "Lane"}</h1>
          <p class={`status-word ${now}`}>{STATE_WORD[now]}</p>
        </div>
      </header>
      <div class="turns" ref={scroller} onScroll={scrolled}>
        {!open.view.loaded && <p class="connecting pad" role="status"><Spinner />Reading this lane…</p>}
        {open.view.loaded && turns.length === 0 && <p class="dim pad">{watched ? "Nothing here yet. Start it on the computer." : "Nothing here yet. Send a message to start."}</p>}
        {open.view.loaded && !earlier && turns.length > RECENT_TURNS && <button class="link" onClick={() => (hold(), setEarlier(true))}>Show earlier</button>}
        {/* Everything read is drawn and the lane began before it: read further back. */}
        {open.view.loaded && open.view.cut && (earlier || turns.length <= RECENT_TURNS) && <button class="link" onClick={() => (hold(), setEarlier(true), app.earlier())}>Show earlier</button>}
        {/* Drawn once caught up: a replay arrives in batches, and drawing each one is a scroll. */}
        {open.view.loaded && shown.map((turn) => <TurnView key={turn.id} turn={turn} />)}
      </div>
      <div class="lane-foot">
        {behind && <button class="jump" onClick={toBottom}>New activity</button>}
        <Dock open={open} app={app} />
        {watched ? <Watching open={open} lane={info} /> : <Composer key={open.lane} open={open} app={app} online={state.status.kind === "online"} />}
      </div>
    </main>
  );
}
