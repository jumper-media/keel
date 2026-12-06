//! A page's picture made small enough to send to a phone once a second.
//!
//! A capture is a PNG of the whole viewport, often over a megabyte at a laptop's pixel density.
//! A phone draws it 390 points wide, over a link that may be a mobile network carrying sealed
//! 32 KiB frames, so it is scaled down and re-encoded as a JPEG under a byte budget.

use image::{ImageEncoder, codecs::jpeg::JpegEncoder, imageops::FilterType};

/// How good a picture is wanted: one to watch the page by, or one sharp enough to read and tap
/// when the phone shows it zoomed in, which is what a person driving the browser needs.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(super) enum Detail {
    Glance,
    Sharp,
}

impl Detail {
    /// The most one picture may weigh. A glance is a second of a modest mobile link; a sharp
    /// one is several relay frames, paid only while someone is driving.
    pub(super) fn budget(self) -> usize {
        match self {
            Detail::Glance => 40 * 1024,
            Detail::Sharp => 140 * 1024,
        }
    }
    /// Tried in turn until the picture fits: (width in pixels, JPEG quality).
    fn steps(self) -> &'static [(u32, u8)] {
        match self {
            Detail::Glance => &[(640, 50), (640, 35), (480, 35), (360, 30)],
            Detail::Sharp => &[(1280, 50), (1280, 38), (1024, 38), (800, 35)],
        }
    }
}

/// A picture ready to send, and the size of the page it shows.
pub(super) struct Frame {
    pub jpeg: Vec<u8>,
    pub width: u32,
    pub height: u32,
    /// The capture's own size: what a tap on the picture is scaled back up to.
    pub page: (u32, u32),
}

/// `png` as a JPEG within the budget of `detail`. Decoding and encoding are CPU work: call it
/// off the executor.
pub(super) fn jpeg(png: &[u8], detail: Detail) -> Result<Frame, String> {
    let shot = image::load_from_memory_with_format(png, image::ImageFormat::Png)
        .map_err(|_| "The page's picture could not be read.".to_string())?
        .to_rgb8();
    let page = (shot.width(), shot.height());
    let mut last = None;
    for &(wide, quality) in detail.steps() {
        let width = wide.min(page.0).max(1);
        let height =
            ((u64::from(page.1) * u64::from(width)) / u64::from(page.0.max(1))).max(1) as u32;
        let small = image::imageops::resize(&shot, width, height, FilterType::Triangle);
        let mut jpeg = Vec::new();
        JpegEncoder::new_with_quality(&mut jpeg, quality)
            .write_image(&small, width, height, image::ExtendedColorType::Rgb8)
            .map_err(|_| "The page's picture could not be made smaller.".to_string())?;
        let fits = jpeg.len() <= detail.budget();
        last = Some(Frame {
            jpeg,
            width,
            height,
            page,
        });
        if fits {
            break;
        }
    }
    // A page too busy for the smallest step is sent as that step: a heavy picture beats none.
    last.ok_or_else(|| "The page's picture could not be made smaller.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(width: u32, height: u32, noisy: bool) -> Vec<u8> {
        let shot = image::RgbImage::from_fn(width, height, |x, y| {
            if noisy {
                // Worst case for a JPEG: every pixel unlike its neighbours.
                image::Rgb([
                    ((x * 37) ^ (y * 91)) as u8,
                    (x * 13 + y * 7) as u8,
                    (x ^ y) as u8,
                ])
            } else {
                image::Rgb([240, 240, 240])
            }
        });
        let mut out = std::io::Cursor::new(Vec::new());
        shot.write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }

    /// An ordinary page fits the budget at the first step, and says the page's own size so a
    /// tap can be scaled back.
    #[test]
    fn a_frame_fits_its_budget_and_keeps_the_pages_size() {
        let frame = jpeg(&png(2560, 1600, false), Detail::Glance).unwrap();
        assert!(frame.jpeg.len() <= Detail::Glance.budget());
        assert_eq!((frame.width, frame.height), (640, 400));
        assert_eq!(frame.page, (2560, 1600));
        // Someone driving gets a picture they can read when it is zoomed.
        let sharp = jpeg(&png(2560, 1600, false), Detail::Sharp).unwrap();
        assert_eq!(sharp.width, 1280);
        assert!(sharp.jpeg.len() <= Detail::Sharp.budget());
    }

    /// A page that will not compress is stepped down rather than sent whole or refused.
    #[test]
    fn a_busy_page_is_stepped_down() {
        let frame = jpeg(&png(1280, 800, true), Detail::Glance).unwrap();
        assert!(
            frame.width < 640,
            "stepped past the first size: {}",
            frame.width
        );
    }

    /// Bytes that are not a picture are an error to say, not a panic.
    #[test]
    fn what_is_not_a_picture_is_refused() {
        assert!(jpeg(b"not a png", Detail::Glance).is_err());
    }
}
