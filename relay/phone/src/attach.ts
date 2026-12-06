// A photo from the phone, made small enough to send: a camera picture is several megabytes and
// the sealed session carries a quarter of one, so it is redrawn smaller as a JPEG before it goes.
// An agent reads a screenshot or a photo of a screen as well at this size as at the original.

/** The longest side sent, in pixels. */
const LONGEST = 1600;
/** The most bytes sent: under the session's 256 KB body, with room for its framing. */
export const MOST_BYTES = 240 * 1024;
/** Tried in turn until the picture fits. */
const QUALITIES = [0.82, 0.7, 0.55, 0.4];
/** Each retry after the qualities run out draws this much smaller. */
const SMALLER = 0.75;
const SMALLEST = 320;

const encoded = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));

/** `file` as JPEG bytes no larger than `MOST_BYTES`. Throws when the phone cannot read it as a picture. */
export async function shrink(file: Blob): Promise<Uint8Array> {
  const picture = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  for (let longest = LONGEST; longest >= SMALLEST; longest = Math.round(longest * SMALLER)) {
    const scale = Math.min(1, longest / Math.max(picture.width, picture.height));
    canvas.width = Math.round(picture.width * scale);
    canvas.height = Math.round(picture.height * scale);
    canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    for (const quality of QUALITIES) {
      const blob = await encoded(canvas, quality);
      if (blob && blob.size <= MOST_BYTES) return new Uint8Array(await blob.arrayBuffer());
    }
  }
  throw new Error("That picture could not be made small enough to send.");
}
