//! Images as files have them, read into three bytes for each texel and made as large as their picture is.
use crate::pictures::LARGEST;

/// Row after row from the top.
pub(crate) struct Image {
    pub size: [u32; 2],
    pub texels: Vec<[u8; 3]>,
}

pub(crate) fn read(bytes: &[u8]) -> Result<Image, String> {
    if bytes.starts_with(b"\x89PNG") {
        return png(bytes);
    }
    if bytes.starts_with(&[0xff, 0xd8]) {
        return jpeg(bytes);
    }
    let what = match bytes {
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'E',
            b'B',
            b'P',
            ..,
        ] => "a WebP",
        [0xab, b'K', b'T', b'X', ..] => "a KTX",
        _ => "of a kind that is not known",
    };
    Err(format!("an image of it is {what}, and not a PNG or a JPEG"))
}
fn sized(size: [u32; 2], texels: Vec<[u8; 3]>) -> Result<Image, String> {
    let [x, y] = size;
    if x == 0 || y == 0 || x > LARGEST || y > LARGEST {
        return Err(format!(
            "an image of it is {x} by {y} texels, and none is read beyond {LARGEST}"
        ));
    }
    if texels.len() != x as usize * y as usize {
        return Err("an image of it has not as many texels as it says".into());
    }
    Ok(Image { size, texels })
}
fn png(bytes: &[u8]) -> Result<Image, String> {
    let wrong = |error: png::DecodingError| format!("a PNG of it cannot be read: {error}");
    let mut own = png::Decoder::new(std::io::Cursor::new(bytes));
    own.set_transformations(png::Transformations::normalize_to_color8());
    let mut read = own.read_info().map_err(wrong)?;
    let long = read
        .output_buffer_size()
        .ok_or("a PNG of it is too large")?;
    let mut all = vec![0; long];
    let told = read.next_frame(&mut all).map_err(wrong)?;
    all.truncate(told.buffer_size());
    let texels = match told.color_type {
        png::ColorType::Grayscale => all.iter().map(|&x| [x; 3]).collect(),
        png::ColorType::GrayscaleAlpha => all
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&[x, _]| [x; 3])
            .collect(),
        png::ColorType::Rgb => all.as_chunks::<3>().0.to_vec(),
        png::ColorType::Rgba => all
            .as_chunks::<4>()
            .0
            .iter()
            .map(|&[r, g, b, _]| [r, g, b])
            .collect(),
        png::ColorType::Indexed => {
            return Err("a PNG of it names its colours, and they are not there".into());
        }
    };
    sized([told.width, told.height], texels)
}
fn jpeg(bytes: &[u8]) -> Result<Image, String> {
    use zune_jpeg::zune_core::{
        bytestream::ZCursor, colorspace::ColorSpace, options::DecoderOptions,
    };
    let side = LARGEST as usize;
    let options = (DecoderOptions::default().jpeg_set_out_colorspace(ColorSpace::RGB))
        .set_max_width(side)
        .set_max_height(side);
    let mut own = zune_jpeg::JpegDecoder::new_with_options(ZCursor::new(bytes), options);
    let all = own
        .decode()
        .map_err(|error| format!("a JPEG of it cannot be read: {error}"))?;
    let (x, y) = own
        .dimensions()
        .ok_or("a JPEG of it says nothing of its size")?;
    sized([x as u32, y as u32], all.as_chunks::<3>().0.to_vec())
}

/// The same image with more texels, each the mean of the four around where it is, by how near they are; `light` says what a byte stands
/// for, and `told` the other way.
pub(crate) fn enlarged(
    own: Image,
    to: [u32; 2],
    light: impl Fn(u8) -> f32,
    told: impl Fn(f32) -> u8,
) -> Vec<[u8; 3]> {
    if own.size == to {
        return own.texels;
    }
    let all: [f32; 256] = std::array::from_fn(|k| light(k as u8));
    let [wide, high] = own.size.map(|side| side as usize);
    // What is between two texels at the sides is between the last and the first: most pictures go on where they end.
    let near = |x: u32, from: usize, to: u32| {
        let at = (f64::from(x) + 0.5) * from as f64 / f64::from(to) - 0.5;
        let first = at.floor();
        let k = first as i64;
        (
            k.rem_euclid(from as i64) as usize,
            (k + 1).rem_euclid(from as i64) as usize,
            (at - first) as f32,
        )
    };
    let columns: Vec<_> = (0..to[0]).map(|x| near(x, wide, to[0])).collect();
    (0..to[1])
        .flat_map(|y| {
            let (up, down, t) = near(y, high, to[1]);
            let (own, all, told, columns) = (&own, &all, &told, &columns);
            columns.iter().map(move |&(left, right, s)| {
                [0, 1, 2].map(|i| {
                    let one = |x: usize, y: usize| all[usize::from(own.texels[y * wide + x][i])];
                    let row = |y: usize| one(left, y) * (1. - s) + one(right, y) * s;
                    told(row(up) * (1. - t) + row(down) * t)
                })
            })
        })
        .collect()
}
