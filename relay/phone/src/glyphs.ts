// Terminal characters a phone draws wrongly, and what they are drawn as instead. Apart from the
// terminal view so it can be tested without loading the emulator, which needs a page.

/** Characters a phone draws as colour emoji, wider than their cell, and the plain ones that
 *  mean the same and fit it: a terminal program's bullet came out as a blue button sitting on
 *  top of the text beside it. Each pair is the same width in a terminal's grid. */
const EMOJI_DRAWN: [RegExp, string][] = [
  [/\u23FA\uFE0F?/g, "\u25CF"], // record button → black circle
  [/\u23F9\uFE0F?/g, "\u25A0"], // stop button → black square
  [/\u23F8\uFE0F?/g, "\u2016"], // pause button → double bar
  [/\u25B6\uFE0F/g, "\u25B6"], // play button, emoji form → its text form
];

/** `text` with those characters swapped for their plain forms. */
export function plain(text: string): string {
  return EMOJI_DRAWN.reduce((now, [from, to]) => now.replace(from, to), text);
}
