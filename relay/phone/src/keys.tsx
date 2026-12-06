// The keys a phone keyboard does not have, in a row above it while the terminal has the
// keyboard: pressed in the lane's own terminal on the computer. Ctrl is sticky: press it, then
// a letter on the keyboard.
import type { Controller } from "./controller";

/** What each key is called on the bar, and the name the computer knows it by. */
const KEYS: [label: string, name: string, said: string][] = [
  ["esc", "esc", "Escape"],
  ["tab", "tab", "Tab"],
  ["↑", "up", "Up"],
  ["↓", "down", "Down"],
  ["←", "left", "Left"],
  ["→", "right", "Right"],
  ["^C", "ctrl-c", "Control C"],
];

/** A key acts on the press and keeps the keyboard up: a press that took focus from the
 *  terminal would put the keyboard, and this row with it, away under the finger. */
function pressed(act: () => void) {
  return (event: Event) => {
    event.preventDefault();
    act();
  };
}

export function Keys({ app, disabled, ctrl, setCtrl }: { app: Controller; disabled: boolean; ctrl: boolean; setCtrl(on: boolean): void }) {
  return (
    <div class="keybar" role="toolbar" aria-label="Terminal keys">
      <button class="key" aria-pressed={ctrl} disabled={disabled} onPointerDown={pressed(() => setCtrl(!ctrl))}>ctrl</button>
      {KEYS.map(([label, name, said]) => <button key={name} class="key" aria-label={said} disabled={disabled} onPointerDown={pressed(() => void app.term({ key: name }))}>{label}</button>)}
    </div>
  );
}
