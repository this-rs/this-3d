"""Measure distributions of ridge spacing, turn and apparent contact.

Dependencies: numpy, scipy, Pillow. No network access. Only aggregate
statistics leave the analysis. No ridge maps, identities or matching.

    python3 people-ridges.py --check
    python3 people-ridges.py --charts /path/to/people-pulp-output
    python3 people-ridges.py --archive CrossMatch_Sample_DB.zip
    python3 people-ridges.py --ppi 1000 --height a.png b.tif c.npy

Reference archive from https://www.neurotechnology.com/download/CrossMatch_Sample_DB.zip
(Verifier 300, 500 ppi, first scan of each finger). Do not redistribute
the scans. For a different source use --contact with black-on-white
grayscale images. Use square pixels and a chart in physical millimetres,
ideally at least 12 x 15 mm with 2 mm margins on each side.

--height expects monochrome arrays with high values on crests. NaNs
are excluded. Flat background at zero is acceptable for PNG. The height
range is normalized per image. Contact fraction is the proportion of
the local period above the local mean after filtering, not physical
contact area or micrometres of displacement. Samples are overlapping,
with more votes from larger coherent areas, not independent observations.
"""

import argparse
import io
import json
from pathlib import Path
import zipfile

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

PPI = 500
MM = 25.4 / PPI
STEP = 16
PERCENTILES = (10, 25, 50, 75, 90)


def read_scan(im):
    """Convert palette or grayscale scans so the dark bands are positive."""
    return 1.0 - np.asarray(im.convert("L"), dtype=np.float32) / 255.0


def first_scans(path):
    """Process one acquisition per finger in memory without extracting files."""
    with zipfile.ZipFile(path) as archive:
        n = 0
        for item in archive.infolist():
            if not item.filename.lower().endswith("_1.tif"):
                continue
            if item.file_size > 1024 * 1024 or n >= 51:
                raise ValueError("Unexpected archive contents")
            with Image.open(io.BytesIO(archive.read(item))) as im:
                if im.size != (504, 480) or im.info.get("dpi") != (PPI, PPI):
                    raise ValueError("Expected 504 x 480 scan at 500 ppi")
                yield read_scan(im)
            n += 1
        if n != 51:
            raise ValueError("Expected 51 first impressions")


def read_height(path):
    if Path(path).suffix.lower() == ".npy":
        return np.load(path, allow_pickle=False)
    with Image.open(path) as im:
        if im.mode in ("I", "F", "L") or im.mode.startswith("I;16"):
            return np.asarray(im)
        raise ValueError("Use a single-channel height map")


def positive_bands(values, ppi, height):
    p = np.asarray(values, dtype=np.float32)
    if p.ndim != 2 or ppi not in (500, 1000):
        raise ValueError("Expected a 2D array at 500 or 1000 ppi")
    valid = np.isfinite(p)
    if not valid.any():
        raise ValueError("No valid signal")
    if height:
        lo, hi = np.percentile(p[valid], (0.5, 99.5))
        if hi <= lo:
            return np.zeros_like(p), valid
        p = np.clip((p - lo) / (hi - lo), 0, 1)
    p = np.where(valid, p, 0)
    if ppi == 1000:
        # Box integrate 2 x 2 samples onto the same physical sensor grid.
        h, w = (n // 2 for n in p.shape)
        block = (h, 2, w, 2)
        p = p[:2*h, :2*w].reshape(block).mean(axis=(1, 3))
        valid = valid[:2*h, :2*w].reshape(block).all(axis=(1, 3))
    return p, valid


def pulse_widths(traces, periods):
    """Estimate occupancy from linear zero crossings in the inner 2 mm."""
    intervals, widths, changes = [], [], []
    for line, period in zip(traces, periods):
        def crossings(sign):
            i, = np.nonzero((sign*line[:-1] < 0) & (sign*line[1:] >= 0))
            return i - line[i] / (line[i+1] - line[i])
        up, down = crossings(1), crossings(-1)
        previous = endpoint = None
        for l, h in zip(up[:-1], up[1:]):
            if not (12 < (l+h)*0.5 < 52 and 0.59*period < h-l < 1.53*period):
                continue
            d = down[(down > l) & (down < h)]
            if len(d) != 1 or not 0.18 < (d[0]-l)/(h-l) < 0.82:
                continue
            intervals.append((h-l)*MM)
            widths.append((d[0]-l)/(h-l))
            if l == endpoint:
                changes.append(abs(h-l-previous)/(0.5*(h-l+previous)))
            previous, endpoint = h-l, h
    return intervals, widths, changes


def survey(values, ppi=500, height=False):
    """Signal is 0..1 with positive dark bands or a map of surface heights."""
    p, mask = positive_bands(values, ppi, height)
    if min(p.shape) < 81:
        raise ValueError("Map too small for 2 mm margins")
    def smooth(a, radius_mm):
        return ndi.gaussian_filter(a, radius_mm/MM, mode="nearest", truncate=3.0)

    # Band-pass filtering and regularized local contrast.
    high = smooth(p, 0.047) - smooth(p, 0.265)
    contrast = np.sqrt(np.maximum(smooth(high*high, 0.43), 1.e-8))
    local = high / (contrast + 0.022)

    # Structure tensor. Principal direction is normal to the ridges.
    gy, gx = np.gradient(local)
    a = smooth(gx*gx-gy*gy, 0.46)
    b = smooth(2*gx*gy, 0.46)
    energy = smooth(gx*gx+gy*gy, 0.46)
    coherence = np.hypot(a, b) / np.maximum(energy, 0.0001)
    y, x = np.mgrid[40:p.shape[0]-40:STEP, 40:p.shape[1]-40:STEP]
    direction = 0.5*np.arctan2(b[y, x], a[y, x])
    valid = (coherence[y, x] > 0.60) & (contrast[y, x] > 0.052) & (smooth(p, 0.58)[y, x] > 0.135)
    if not mask.all():
        valid &= ndi.distance_transform_edt(mask)[y, x] > 34
    if np.count_nonzero(valid) < 3:
        return {}

    # Three parallel profiles per position. Smooth locally along ridges.
    sin = np.sin(direction[valid])[:, None]
    cos = np.cos(direction[valid])[:, None]
    t = np.arange(-32, 33, 1.0)
    def trace(i):
        points = [y[valid, None] + sin*t + i*cos, x[valid, None] + cos*t - i*sin]
        return ndi.map_coordinates(local, points, order=1)
    v = 0.25*trace(-2) + 0.50*trace(0) + 0.25*trace(2)

    # Quadratic interpolation of the spectral peak in log power.
    power = np.abs(np.fft.rfft(v*np.hanning(len(t)), n=256))**2
    low, high_bin = 15, 49  # about 0.265 to 0.867 mm
    k = np.argmax(power[:, low:high_bin+1], axis=1) + low
    r = np.arange(len(k))
    A, B, C = [np.log(power[r, k+i]+1.e-10) for i in (-1, 0, 1)]
    f = k + 0.5*(A-C) / np.minimum(A+C-2*B, -1.e-6)
    peak = power[r, k] / (power[:, low:high_bin+1].sum(axis=1)+1.e-10)
    good = (k > low) & (k < high_bin) & (peak > 0.093)
    if not good.any():
        return {}
    pitch = np.full(valid.shape, np.nan)
    pitch[valid] = np.where(good, 256*MM/f, np.nan)
    ok = pitch[np.isfinite(pitch)]
    angle, step, delta = [], [], []
    for axis in (0, 1):
        field = np.moveaxis(pitch, axis, 0)
        p0, p1 = field[1:], field[:-1]
        da = np.diff(np.moveaxis(direction, axis, 0), axis=0)
        neighbors = np.isfinite(p0+p1)
        turn = np.arccos(np.clip(np.abs(np.cos(da[neighbors])), 0, 1))
        angle.extend(np.rad2deg(turn))
        step.extend(np.abs(p0-p1)[neighbors])
        delta.extend((np.abs(p0-p1)/(0.5*(p0+p1)))[neighbors])
    intervals, ratio, wobble = pulse_widths(v[good], 256/f[good])
    return dict(pitch_mm=ok, spacing_mm=intervals, contact_fraction=ratio,
                angle_change_deg_0p813mm=angle, abs_pitch_change_0p813mm=step,
                relative_pitch_change_0p813mm=delta, adjacent_spacing_relative_difference=wobble,
                per_print_median=[np.median(ok)], per_print_cv=[np.std(ok)/np.mean(ok)])


def measure(images, ppi=500, height=False):
    data = [survey(im, ppi, height) for im in images]
    valid = [d for d in data if d]
    if not valid:
        raise ValueError("No coherent ridge windows")
    output = dict(images=len(data), images_with_signal=len(valid),
                  statistics="count, 10th, 25th, median, 75th, 90th percentiles")
    for key in valid[0]:
        acc = np.concatenate([d[key] for d in valid])
        q = np.round(np.percentile(acc, PERCENTILES), 5).tolist() if len(acc) else [None]*5
        output[key] = [len(acc), *q]
    return output


def radial_alignment(image, ppi):
    """Visual regression metric for concentric ripples in synthetic relief.

    Compare the unoriented ridge normals to a radial field. A loop can
    bend around a point locally. A target aligns over several *complete*
    annuli about the same point, hence the weakest-band score.
    """
    from scipy.signal import fftconvolve
    px = ppi/25.4
    bands = (.77, 1.56, 2.52, 3.54)
    radius = int(np.ceil(bands[-1]*px))
    if min(image.shape) <= 2*radius:
        return None
    y, x = [ndi.gaussian_filter(image, .061*px, order=o) for o in [(1, 0), (0, 1)]]

    def average(data):
        return ndi.gaussian_filter(data, .136*px)

    energy = average(x*x+y*y)
    # Squaring doubles the angle, removing the sign of the gradient.
    field = average((x+1j*y)**2)/(energy+.01*np.quantile(energy, .75)+1e-12)
    axis = np.arange(-radius, radius+1)/px
    z = axis[None, :]+1j*axis[:, None]
    r = np.abs(z)
    radial = np.conj(z)**2/(r*r+1e-20)
    scores = []
    for inner, outer in zip(bands, bands[1:]):
        annulus = (r >= inner) & (r < outer)
        kernel = radial*annulus/annulus.sum()
        scores.append(fftconvolve(field, kernel, mode='same').real)
    return float(np.minimum.reduce(scores)[radius:-radius, radius:-radius].max())


def check():
    """Recover known spacing and orientation in uniform synthetic test strips."""
    n = 0
    for ppi in (500, 1000):
        y, x = np.mgrid[0:12:25.4/ppi, 0:12:25.4/ppi]
        for spacing in (0.37, 0.48, 0.59):
            for angle in (0, 0.52, 1.29):
                u = x*np.cos(angle) + y*np.sin(angle)
                z = np.cos(2*np.pi*u/spacing)
                result = measure([z], ppi, height=True)
                assert abs(result["pitch_mm"][3]-spacing) < 0.002
                assert abs(result["contact_fraction"][3]-0.5) < 0.01
                assert result["angle_change_deg_0p813mm"][3] < 0.1
                n += 1
    assert not survey(np.ones((256, 256)), height=True)
    x -= 5.3
    y -= 6.7
    for distance in (np.hypot(x, y), np.hypot(x, y)+.48*np.arctan2(y, x)/(2*np.pi)):
        assert radial_alignment(np.cos(2*np.pi*distance/.48), ppi) > .85
    for distance in (y, np.hypot(x, np.maximum(0, y)), y+.48*np.hypot(x, .83)):
        assert radial_alignment(np.cos(2*np.pi*distance/.48), ppi) < .65
    assert radial_alignment(np.zeros((12, 12)), ppi) is None
    return dict(known_period_cases=n, flat_rejected=True, radial_controls=5)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--charts", type=Path, help="Local output directory of people-pulp.mjs")
    source.add_argument("--archive", help="Path to CrossMatch_Sample_DB.zip")
    source.add_argument("--height", nargs="+", help="High crests on monochrome PNG, TIFF or .npy")
    source.add_argument("--contact", nargs="+", help="Dark contact bands on white paper")
    source.add_argument("--check", action="store_true", help="Validate against synthetic strips")
    parser.add_argument("--ppi", type=int, choices=[500, 1000], default=500)
    args = parser.parse_args()
    if args.check:
        result = check()
    elif args.charts:
        rows = json.loads((args.charts / "charts.json").read_text())
        heights = []
        for row in rows:
            data = np.fromfile(args.charts / row["file"], dtype="<f4")
            if row["ppi"] != args.ppi or not np.isfinite(data).all():
                parser.error("Unexpected chart resolution or non-finite displacement")
            heights.append(data.reshape(row["height"], row["width"], 2))
        fields = np.stack(heights)
        result = measure(fields[..., 0], args.ppi, height=True)
        result["sd_um_free_loaded"] = fields.std(axis=(0, 1, 2), dtype=np.float64).tolist()
        # Only evaluate on synthetic charts. 0.8 is a visual regression
        # threshold between the control patterns, not a population norm.
        for channel, label in enumerate(("free", "loaded")):
            scores = [radial_alignment(im, args.ppi) for im in fields[..., channel]]
            valid = [s for s in scores if s is not None]
            result["radial_"+label] = dict(charts=len(valid), maximum=max(valid, default=None),
                                           targets=sum(s > .8 for s in valid))
    elif args.archive:
        result = measure(first_scans(args.archive))
    elif args.height:
        result = measure((read_height(p) for p in args.height), args.ppi, height=True)
    else:
        def scans():
            for path in args.contact:
                with Image.open(path) as im:
                    yield read_scan(im)
        result = measure(scans(), args.ppi)
    print(json.dumps(result, indent=2))
