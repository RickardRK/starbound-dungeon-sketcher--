"""Python wrapper around the compiled OpenStarbound ImageProcessing oracle.

The exe (ship_art_oracle.exe) is built from the real OSB StarImageProcessing.cpp /
StarImageScaling.cpp / StarImage.cpp (PNG loader/saver excluded; raw RGBA in/out).

Coordinates: OSB Image has (0,0) = lower-left and raw rows are bottom-up.
This wrapper accepts a normal top-down PNG (PIL), flips rows to feed the engine,
and flips the returned rows back to a normal top-down PNG for the viewer.

Reference images (`blendscreen`, masks) must be supplied as already frame-cropped
engine-order .raw files plus a TSV mapping the exact reference name to raw/W/H.
"""
from pathlib import Path
import struct
import subprocess
import tempfile

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent
ORACLE = ROOT / "ship_art_oracle.exe"


def _raw_from_png(png, dst_raw):
    a = np.array(Image.open(png).convert("RGBA")).astype(np.uint8)
    h, w = a.shape[:2]
    # PIL top-down -> OSB lower-left row-major (bottom-up)
    Path(dst_raw).write_bytes(a[::-1].tobytes())
    return w, h


def run_oracle(base_png, directive, out_png, refs=None):
    """refs: dict {asset_path_in_directive: (raw_path,w,h)} already engine-order."""
    with tempfile.TemporaryDirectory(prefix="_oracle_", dir=ROOT) as td:
        td = Path(td)
        raw = td / "base.raw"
        w, h = _raw_from_png(base_png, raw)
        df = td / "directives.txt"
        df.write_text(directive, encoding="utf-8")
        outraw = td / "out.raw"
        args = [str(ORACLE), str(raw), str(w), str(h), str(df), str(outraw)]
        if refs:
            tsv = td / "refs.tsv"
            tsv.write_text("".join(f"{k}\t{v[0]}\t{v[1]}\t{v[2]}\n" for k, v in refs.items()), encoding="utf-8")
            args.append(str(tsv))
        r = subprocess.run(args, capture_output=True)
        if r.returncode != 0:
            raise RuntimeError("OSB oracle failed: " + r.stderr.decode("utf-8", "replace")[-2000:])
        b = Path(outraw).read_bytes()
        rw, rh = struct.unpack("<II", b[:8])
        arr = np.frombuffer(b[8:], np.uint8).reshape(rh, rw, 4)[::-1].copy()
        Image.fromarray(arr, "RGBA").save(out_png)
        return arr


def frame_raw(png, outraw, frame_name=None):
    """Convert an asset PNG (optional :frameName) to OSB-order raw + metadata.
    For now whole-image references (frame_name None) only."""
    if frame_name not in (None, ""):
        raise NotImplementedError("frame refs todo")
    return _raw_from_png(png, outraw)
