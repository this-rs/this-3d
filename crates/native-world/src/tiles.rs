//! The file of a tile of ground: the twin of `decodeTile` in
//! `web/support/cell-tiles.js`, with its words for what it refuses.
use super::surfaces::Surface;

const MAGIC: [u8; 4] = *b"T3DT";
const HEADER: usize = 40;
const BLOCK: usize = 64;
const ESCAPE: u32 = 20;
const MAX_CELLS: usize = 256;
const MAX_APRON: usize = 8;
const MAX_SIZE: f32 = 1e5;
/// Bytes of a vertex as a view keeps it: three singles, four halves.
const VERTEX: u64 = 20;

pub struct Tile {
    pub cells: [usize; 2],
    pub size: [f64; 2],
    pub apron: usize,
    /// How far a view hangs below its border.
    pub skirt: f64,
    pub heights: Vec<f32>,
}

/// The lowest bit first.
struct Bits<'a> {
    bytes: std::slice::Iter<'a, u8>,
    held: u32,
    count: u32,
}
impl Bits<'_> {
    fn take(&mut self, n: u32) -> Result<u32, String> {
        let (mut value, mut got) = (0, 0);
        while got < n {
            if self.count == 0 {
                self.held = u32::from(*self.bytes.next().ok_or("cell tile: it ends too soon")?);
                self.count = 8;
            }
            let more = (n - got).min(self.count);
            value |= (self.held & ((1 << more) - 1)) << got;
            self.held >>= more;
            self.count -= more;
            got += more;
        }
        Ok(value)
    }
}
/// Of the whole file but the four bytes that say it.
fn checksum(bytes: &[u8]) -> u32 {
    let told = bytes[..36].iter().chain(&bytes[HEADER..]);
    told.fold(0x811c_9dc5, |hash, byte| {
        (hash ^ u32::from(*byte)).wrapping_mul(0x0100_0193)
    })
}

pub fn decode(bytes: &[u8]) -> Result<Tile, String> {
    let fail = |why: String| Err(format!("cell tile: {why}"));
    let word = |at: usize| -> [u8; 4] { std::array::from_fn(|k| bytes[at + k]) };
    if bytes.len() < HEADER || word(0) != MAGIC {
        return fail("this is no tile".into());
    }
    if bytes[4] != 1 {
        return fail(format!("version {} is not known", bytes[4]));
    }
    let half = |at: usize| usize::from(u16::from_le_bytes([bytes[at], bytes[at + 1]]));
    let single = |at: usize| f32::from_le_bytes(word(at));
    let (apron, cells) = (usize::from(bytes[5]), [half(6), half(8)]);
    let (size, quantum, skirt) = ([single(12), single(16)], single(20), single(28));
    let (base, length) = (
        i32::from_le_bytes(word(24)),
        u32::from_le_bytes(word(32)) as usize,
    );
    if !cells.iter().all(|n| (1..=MAX_CELLS).contains(n))
        || !size.iter().all(|v| *v > 0. && *v <= MAX_SIZE)
        || apron > MAX_APRON
        || !(quantum > 0. && quantum <= 1e3)
        || !(0. ..=MAX_SIZE).contains(&skirt)
    {
        return fail("its header is out of range".into());
    }
    if bytes.len() != HEADER + length {
        let whole = HEADER + length;
        return fail(format!("it is {} bytes long, not {whole}", bytes.len()));
    }
    if checksum(bytes) != u32::from_le_bytes(word(36)) {
        return fail("its checksum is wrong".into());
    }
    let [rows, columns] = cells.map(|n| n + 1 + 2 * apron);
    let mut units: Vec<i64> = Vec::with_capacity(rows * columns);
    let mut bits = Bits {
        bytes: bytes[HEADER..].iter(),
        held: 0,
        count: 0,
    };
    let mut low = 0;
    for i in 0..rows {
        for j in 0..columns {
            let n = i * columns + j;
            if n.is_multiple_of(BLOCK) {
                low = bits.take(5)?;
            }
            let mut over = 0;
            while over < ESCAPE && bits.take(1)? == 1 {
                over += 1;
            }
            let residue = if over < ESCAPE {
                (i64::from(over) << low) + i64::from(bits.take(low)?)
            } else {
                i64::from(bits.take(32)?)
            };
            let off = if residue % 2 == 1 {
                -(residue + 1) / 2
            } else {
                residue / 2
            };
            // The plane of the three that came before.
            let guess = match (i, j) {
                (0, 0) => i64::from(base),
                (0, _) => units[n - 1],
                (_, 0) => units[n - columns],
                _ => units[n - 1] + units[n - columns] - units[n - columns - 1],
            };
            units.push(guess + off);
        }
    }
    Ok(Tile {
        cells,
        size: size.map(f64::from),
        apron,
        skirt: f64::from(skirt),
        heights: units
            .iter()
            .map(|unit| (*unit as f64 * f64::from(quantum)) as f32)
            .collect(),
    })
}

impl Tile {
    /// Bytes that it takes as ground, as `groundBytes` of the web counts them: a
    /// budget is the same in both, whatever either really keeps.
    pub fn ground_bytes(&self) -> u64 {
        let [nx, nz] = self.cells;
        let around = 2 * self.apron;
        let whole = 4 * (nx + 1 + around) * (nz + 1 + around);
        let kept = 4 * (nx + 1) * (nz + 1) + if self.apron > 0 { whole } else { 0 };
        (kept + whole + (nx + around) * (nz + around) + 5800) as u64
    }
    /// Bytes of its vertices: one for each height, and the border again for a skirt.
    pub fn view_bytes(&self) -> u64 {
        let [nx, nz] = self.cells;
        let border = if self.skirt > 0. { 2 * (nx + nz) } else { 0 };
        VERTEX * ((nx + 1) * (nz + 1) + border) as u64
    }
    pub fn surface(&self) -> Surface {
        Surface::Heights {
            id: String::new(),
            heights: self.heights.iter().copied().map(f64::from).collect(),
            cells: self.cells,
            size: self.size,
            apron: self.apron,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Written by hand from the format: two by one cells of a plane, one quantum
    /// up a row and two down a column, then one height that leaves it.
    #[test]
    fn a_file_written_by_hand_is_read() {
        let mut file = Vec::from(*b"T3DT\x01\x00\x02\x00\x01\x00\x00\x00");
        for value in [6f32, 2., 0.5] {
            file.extend(value.to_le_bytes());
        }
        file.extend(8i32.to_le_bytes());
        file.extend(0.25f32.to_le_bytes());
        // Residues 0, 4 (two up), 2 (one up), 0, 2, 5 (three down), with two low bits.
        // The number of low bits in five, then for each the ones of what is over, a zero, the low bits.
        let mut bits = String::from("01000");
        for residue in [0u32, 4, 2, 0, 2, 5] {
            let low = residue % 4;
            bits += &"1".repeat(residue as usize / 4);
            bits += ["000", "010", "001", "011"][low as usize];
        }
        let coded: Vec<u8> = bits
            .as_bytes()
            .chunks(8)
            .map(|byte| {
                let bit = |(k, b): (usize, &u8)| u8::from(*b == b'1') << k;
                byte.iter().enumerate().map(bit).sum()
            })
            .collect();
        file.extend((coded.len() as u32).to_le_bytes());
        file.extend([0; 4]);
        file.extend(&coded);
        let sum = checksum(&file);
        file[36..40].copy_from_slice(&sum.to_le_bytes());
        let tile = decode(&file).unwrap();
        assert_eq!((tile.cells, tile.size, tile.apron), ([2, 1], [6., 2.], 0));
        assert_eq!(tile.heights, [4., 5., 4.5, 5.5, 5., 4.5]);
        assert_eq!((tile.ground_bytes(), tile.view_bytes()), (5850, 20 * 12));
        for n in 0..file.len() {
            assert!(decode(&file[..n]).is_err(), "cut at {n}");
            let mut changed = file.clone();
            changed[n] ^= 1;
            assert!(decode(&changed).is_err(), "byte {n}");
        }
    }
}
