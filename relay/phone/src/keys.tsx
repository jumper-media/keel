// The keys a phone keyboard does not have, in a row above it: pressed in the lane's own
// terminal on the computer. Ctrl is sticky: press it, then a letter on the keyboard.
import type { Controller } from "./controller";

/** What each key is called on the bar, and the name the computer knows it by. */
const KEYS: [label: string, name: string, said: string][] = [
  ["esc", "esc", "Escape"],
  ["tab", "tab", "Tab"],
  ["↑", "up", "Up"],
  ["↓", "down", "Down"],
  ["←", "left", "Left"],
  ["→", "right", "Right"],
  ["⏎", "enter", "Enter"],
  ["^C", "ctrl-c", "Control C"],
];

export function Keys({ app, disabled, ctrl, setCtrl, keyboard }: { app: Controller; disabled: boolean; ctrl: boolean; setCtrl(on: boolean): void; keyboard(): void }) {
  return (
    <div class="keybar" role="toolbar" aria-label="Terminal keys">
      <button class="key" aria-label="Show the keyboard" disabled={disabled} onClick={keyboard}>⌨</button>
      <button class="key" aria-pressed={ctrl} disabled={disabled} onClick={() => setCtrl(!ctrl)}>ctrl</button>
      {KEYS.map(([label, name, said]) => <button key={name} class="key" aria-label={said} disabled={disabled} onClick={() => void app.term({ key: name })}>{label}</button>)}
    </div>
  );
}
