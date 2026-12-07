// When a terminal opened on the phone is shown: once its replay and redraw have been quiet for a
// moment, and never later than a ceiling. The ceiling is the promise, so nothing cancels it: an
// agent whose terminal redraws a working timer several times a second is never quiet, and when
// the resize that follows opening cancelled the ceiling, the phone showed "Opening the
// terminal…" for as long as that agent ran.

/** How long output must pause before the terminal is shown. */
export const QUIET_MS = 260;
/** The longest a terminal is kept back, however busy it is. */
export const CEILING_MS = 2500;

export interface Settle {
  /** Output arrived: the quiet moment starts again. */
  output(): void;
  /** The screen was opened or resized: whatever is drawn next is a redraw. */
  resize(): void;
  /** The terminal ended or the view went: shown now, and nothing left to fire. */
  stop(): void;
}

/** Calls `show` once: after a pause in output, or at the ceiling, whichever comes first. */
export function settle(show: () => void, quiet = QUIET_MS, ceiling = CEILING_MS): Settle {
  let shown = false;
  let pause: ReturnType<typeof setTimeout> | undefined;
  const once = () => {
    if (shown) return;
    shown = true;
    clearTimeout(pause);
    clearTimeout(limit);
    show();
  };
  const limit = setTimeout(once, ceiling);
  const restart = () => {
    if (shown) return;
    clearTimeout(pause);
    pause = setTimeout(once, quiet);
  };
  return { output: restart, resize: restart, stop: once };
}
