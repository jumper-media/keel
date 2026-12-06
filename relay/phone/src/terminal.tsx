// The Terminal tab: the lane's own terminal on the computer, live. While it is open here the
// terminal is sized to this screen, and what is typed on the phone's keyboard goes straight to
// it, key by key. Loaded the first time the tab opens.
import { Terminal as Xterm } from "@xterm/xterm";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Controller, LaneInfo } from "./controller";
import { Keys } from "./keys";

/** The size text is drawn at, in CSS pixels: the smallest that reads comfortably on a phone. */
const FONT_PX = 13;
/** Lines kept above the screen. */
const SCROLLBACK = 2000;
/** A changing size (the keyboard sliding up, a rotation) is sent once it has settled. */
const SETTLE_MS = 150;
/** Never asked for: a terminal too small to draw a prompt in. */
const FEWEST = { cols: 20, rows: 6 };
const CTRL_MASK = 0x1f;
/** The least a keyboard takes of the screen's height, in CSS pixels: less is a toolbar. */
const KEYBOARD_PX = 120;

/** Bytes from base64, as the computer sends terminal output. */
function bytes(base64: string): Uint8Array {
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** The emulator writes its colours and cell sizes as `<style>` elements, which the page's
 *  content policy refuses. Their text is carried into a stylesheet built by script, which the
 *  policy allows, and kept in step as the emulator rewrites them. */
function adoptStyles(host: HTMLElement): () => void {
  const sheet = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  const sync = () => sheet.replaceSync([...host.querySelectorAll("style")].map((el) => el.textContent ?? "").join("\n"));
  // A cell in an exact colour carries it as a `style` attribute, which the policy also refuses:
  // the attribute is there and does nothing. Setting the same text through the element's own
  // style is allowed, so a highlighted row is highlighted.
  // What each element's attribute read after it was last applied: setting the style rewrites
  // the attribute, and that echo must not be taken for the emulator asking again.
  const applied = new WeakMap<Element, string>();
  const colour = (el: Element) => {
    const said = el.getAttribute("style");
    if (!(el instanceof HTMLElement) || !said || applied.get(el) === said) return;
    el.style.cssText = said;
    applied.set(el, el.getAttribute("style") ?? "");
  };
  // The sheet is rebuilt only when one of the emulator's `<style>` elements changed. Rebuilt
  // on every change to the screen, as it was, it was most of what made the terminal stutter.
  const isStyle = (node: Node | null) => node instanceof Element && node.tagName === "STYLE";
  const watcher = new MutationObserver((changes) => {
    let styles = false;
    for (const change of changes) {
      if (change.type === "attributes") colour(change.target as Element);
      else if (change.type === "characterData") styles ||= isStyle(change.target.parentNode);
      else {
        styles ||= isStyle(change.target);
        change.addedNodes.forEach((node) => {
          if (!(node instanceof Element)) return;
          styles ||= isStyle(node);
          if (node.hasAttribute("style")) colour(node);
          // A row arrives with its cells: only those that carry a colour of their own.
          if (node.firstElementChild) node.querySelectorAll("[style]").forEach(colour);
        });
      }
    }
    if (styles) sync();
  });
  watcher.observe(host, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["style"] });
  sync();
  host.querySelectorAll("[style]").forEach(colour);
  return () => {
    watcher.disconnect();
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
  };
}

/** The grid that fills `frame` at the emulator's own cell size. */
function gridFor(frame: HTMLElement, term: Xterm): { cols: number; rows: number } | undefined {
  const screen = frame.querySelector<HTMLElement>(".xterm-screen");
  if (!screen?.offsetWidth || !screen.offsetHeight) return undefined;
  const cell = { wide: screen.offsetWidth / term.cols, tall: screen.offsetHeight / term.rows };
  return { cols: Math.max(FEWEST.cols, Math.floor(frame.clientWidth / cell.wide)), rows: Math.max(FEWEST.rows, Math.floor(frame.clientHeight / cell.tall)) };
}

export default function TerminalPane({ app, lane, online }: { app: Controller; lane: LaneInfo; online: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const term = useRef<Xterm | undefined>(undefined);
  const ctrl = useRef(false);
  const [held, setHeld] = useState(false);
  const [state, setState] = useState<"opening" | "live" | "ended" | "closed">("opening");
  const [why, setWhy] = useState("");
  const [again, setAgain] = useState(0);
  const [keyboard, setKeyboard] = useState(false);
  const arm = (on: boolean) => ((ctrl.current = on), setHeld(on));
  useEffect(() => {
    const xterm = new Xterm({ fontSize: FONT_PX, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", scrollback: SCROLLBACK, cursorBlink: true, theme: { background: "#000000", foreground: "#ededea", cursor: "#cdee1f" } });
    term.current = xterm;
    xterm.open(frame.current!);
    const unadopt = adoptStyles(frame.current!);
    setState("opening");
    // What the keyboard types goes to the terminal as it is, a burst at a time. With Ctrl held,
    // the next letter is that control key.
    // A key is sent the moment it is typed. While that request is on its way, what is typed
    // next gathers and goes as one request after it: never held back, and never out of order.
    let typed = "";
    let sending = false;
    const flush = async () => {
      if (sending || !typed) return;
      sending = true;
      const raw = typed;
      typed = "";
      await app.term({ raw });
      sending = false;
      void flush();
    };
    const typing = xterm.onData((data) => {
      if (ctrl.current && /^[a-zA-Z]$/.test(data)) {
        arm(false);
        typed += String.fromCharCode(data.toLowerCase().charCodeAt(0) & CTRL_MASK);
      }
      // A phone keyboard's Return arrives as a line feed, which a terminal program reads as
      // "new line", not "send". It is the Enter key: sent as one.
      else typed += data.replace(/\r?\n/g, "\r");
      void flush();
    });
    // The key row belongs to the keyboard: there while the terminal has it, gone otherwise.
    const field = xterm.textarea;
    const focused = () => setKeyboard(true);
    const blurred = () => setKeyboard(false);
    field?.addEventListener("focus", focused);
    field?.addEventListener("blur", blurred);
    // And by what the keyboard does to the screen: a focus the phone did not report still
    // shows as the visible part getting shorter, and the row must not be lost to that.
    const view = window.visualViewport;
    const covered = () => view && setKeyboard((now) => now || window.innerHeight - view.height > KEYBOARD_PX || document.activeElement === field);
    view?.addEventListener("resize", covered);
    // The terminal is sized to this screen, and again whenever the room changes.
    let asked = "";
    let settle: ReturnType<typeof setTimeout> | undefined;
    const fit = () => {
      clearTimeout(settle);
      settle = setTimeout(() => {
        const grid = frame.current && gridFor(frame.current, xterm);
        if (!grid || `${grid.cols}x${grid.rows}` === asked) return;
        asked = `${grid.cols}x${grid.rows}`;
        void app.term({ resize: grid });
      }, SETTLE_MS);
    };
    const sized = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(fit);
    sized?.observe(frame.current!);
    const stop = app.watch(
      `/api/term/watch?lane=${encodeURIComponent(lane.id)}`,
      (event) => {
        if (event.event === "size") {
          const size = JSON.parse(event.data) as { cols: number; rows: number };
          xterm.resize(size.cols, size.rows);
          setState("live");
          fit();
        } else if (event.event === "reset") xterm.reset();
        else if (event.event === "out") xterm.write(bytes(event.data));
        else if (event.event === "ended") setState("ended");
      },
      (reason) => {
        setWhy(reason ?? "");
        setState((now) => (now === "ended" ? now : "closed"));
      },
    );
    return () => {
      stop();
      clearTimeout(settle);
      view?.removeEventListener("resize", covered);
      field?.removeEventListener("focus", focused);
      field?.removeEventListener("blur", blurred);
      sized?.disconnect();
      typing.dispose();
      unadopt();
      xterm.dispose();
    };
  }, [lane.id, again]);
  const live = state === "live" && online;
  return (
    <div class="pane term-pane">
      {state !== "live" && (
        <div class="term-bar">
          <span class="dim">{state === "opening" ? "Opening the terminal…" : state === "ended" ? "This terminal has ended." : why || "The terminal isn’t open on the computer."}</span>
          {state !== "opening" && <button class="link" onClick={() => setAgain((n) => n + 1)}>Try again</button>}
        </div>
      )}
      <div class={`term-frame${live ? "" : " dimmed"}`} ref={frame} onClick={() => term.current?.focus()} />
      {keyboard && (
        <footer class="term-keys">
          <Keys app={app} disabled={!live} ctrl={held} setCtrl={arm} />
        </footer>
      )}
    </div>
  );
}
