"""Evaluate the custom `parameters.color` image directives on ObjectEntity sprites.

This replicates the small subset of OpenStarbound's StarImageProcessing used by the
16 "black-tech" objects in this shipworld.  Run from the editor directory:

    python object_directives_eval.py

Inputs : object-directive-entities.json (raw parameters extracted from the shipworld)
          ship-object-art.js (for the base image path of the orientation)
Outputs: object-directive-art/*.png, ship-object-directives.js, object-directive-meta.json

Important semantics:
  * all image math is float32 and float->byte truncates (`floatToByte`), not rounds;
  * blendscreen/blendmult aligns the other image from the bottom-left (y up), and
    blendscreen is 1-(1-a)*(1-b) on all four channels;
  * other directives are applied strictly left-to-right;
  * crop offsets are x1,y1,x2,y2 with an exclusive top-left corner in this engine.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent
REF = ROOT / "reference" / "vanilla-objects"
OUTDIR = ROOT / "object-directive-art"


def hx(s: str):
    s = s.strip()
    if len(s) == 3:
        return tuple(int(c * 2, 16) for c in s) + (255,)
    if len(s) == 4:
        return tuple(int(c * 2, 16) for c in s)
    if len(s) == 6:
        return tuple(int(s[i : i + 2], 16) for i in (0, 2, 4)) + (255,)
    if len(s) == 8:
        return tuple(int(s[i : i + 2], 16) for i in (0, 2, 4, 6))
    raise ValueError("hex " + s[:30])


def loose(s: str) -> str:
    """Strip // and /* */ comments from Starbound pseudo-JSON."""
    out = []
    i = 0
    n = len(s)
    ins = False
    esc = False
    while i < n:
        c = s[i]
        if ins:
            out.append(c)
            i += 1
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                ins = False
        else:
            if c == '"':
                ins = True
                out.append(c)
                i += 1
            elif s.startswith("//", i):
                j = s.find("\n", i)
                i = n if j < 0 else j
            elif s.startswith("/*", i):
                j = s.find("*/", i + 2)
                i = n if j < 0 else j + 2
            else:
                out.append(c)
                i += 1
    return re.sub(r",(\s*[}\]])", r"\1", "".join(out))


def res_path(spec: str) -> Path:
    rel = spec.lstrip("/")
    if rel.startswith("objects/"):
        rel = rel[8:]
    return REF / rel


def load_ref(spec: str) -> np.ndarray:
    """Load a blendscreen/mask reference, including an optional :frame name."""
    parts = spec.rsplit(":", 1)
    fp = res_path(parts[0])
    im = Image.open(fp).convert("RGBA")
    if len(parts) == 2 and parts[1]:
        fname = parts[1]
        for cand in (fp.with_suffix(".frames"), fp.parent / "default.frames"):
            if not cand.exists():
                continue
            try:
                d = json.loads(loose(cand.read_text(encoding="utf-8-sig")))
                fg = d.get("frameGrid", {})
                names = [str(n) for row in fg.get("names", []) for n in row]
                if fname in names:
                    fw, fh = map(int, fg["size"])
                    cols, _ = map(int, fg.get("dimensions", [1, 1]))
                    i = names.index(fname)
                    im = im.crop(
                        (
                            (i % cols) * fw,
                            (i // cols) * fh,
                            (i % cols + 1) * fw,
                            (i // cols + 1) * fh,
                        )
                    )
                    break
            except Exception:
                pass
    return np.array(im).astype(np.uint8)


def bil(arr: np.ndarray, sx: float, sy: float) -> np.ndarray:
    """OSB scaleBilinear: independent-channel bilinear, then byte truncation."""
    H, W = arr.shape[:2]
    dw = max(1, round(W * sx))
    dh = max(1, round(H * sy))
    x = np.arange(dw, dtype=np.float32) / np.float32(sx)
    y = np.arange(dh, dtype=np.float32) / np.float32(sy)
    x0 = np.floor(x).astype(int)
    y0 = np.floor(y).astype(int)
    fx = (x - x0)[None, :, None]
    fy = (y - y0)[:, None, None]
    x0 = np.clip(x0, 0, W - 1)
    x1 = np.clip(x0 + 1, 0, W - 1)
    y0 = np.clip(y0, 0, H - 1)
    y1 = np.clip(y0 + 1, 0, H - 1)
    f = arr.astype(np.float32)
    top = f[y0][:, x0] * (1 - fx) + f[y0][:, x1] * fx
    bot = f[y1][:, x0] * (1 - fx) + f[y1][:, x1] * fx
    z = top * (1 - fy) + bot * fy
    return np.clip(z, 0, 255).astype(np.uint8)  # float -> byte truncation


def evaluate(basepath: Path, colorstr: str) -> np.ndarray:
    arr = np.array(Image.open(basepath).convert("RGBA")).astype(np.uint8)
    ops = [o for o in colorstr.split("?") if o]
    for op in ops:
        bits = re.split("[=;]", op)
        t = bits[0]
        if t == "multiply":
            col = np.array(hx(bits[1]), dtype=np.uint32)
            arr = ((arr.astype(np.uint32) * col) // 255).astype(np.uint8)
        elif t == "crop":
            x1, y1, x2, y2 = map(int, bits[1:5])
            arr = arr[y1:y2, x1:x2].copy()
        elif t == "replace":
            mp = {hx(bits[i]): hx(bits[i + 1]) for i in range(1, len(bits) - 1, 2)}
            key = (
                (arr[:, :, 0].astype(np.uint32) << 24)
                | (arr[:, :, 1].astype(np.uint32) << 16)
                | (arr[:, :, 2].astype(np.uint32) << 8)
                | arr[:, :, 3]
            )
            new = arr.copy()
            for a, bv in mp.items():
                k = (a[0] << 24) | (a[1] << 16) | (a[2] << 8) | a[3]
                new[key == k] = bv
            arr = new
        elif t == "setcolor":
            c = hx(bits[1])
            arr[:, :, 0] = c[0]
            arr[:, :, 1] = c[1]
            arr[:, :, 2] = c[2]
        elif t == "scalenearest":
            sc = [float(v) for v in bits[1:] if v]
            sx = sc[0]
            sy = sc[1] if len(sc) > 1 else sx
            H, W = arr.shape[:2]
            dw = max(1, round(W * sx))
            dh = max(1, round(H * sy))
            xi = np.minimum(W - 1, (np.arange(dw) / sx).astype(int))
            yi = np.minimum(H - 1, (np.arange(dh) / sy).astype(int))
            arr = arr[yi][:, xi]
        elif t == "scale":
            sc = [float(v) for v in bits[1:] if v]
            sx = sc[0]
            sy = sc[1] if len(sc) > 1 else sx
            arr = bil(arr, sx, sy)
        elif t in ("blendscreen", "blendmult"):
            spec = bits[1].split("+")[0]
            b = load_ref(spec).astype(np.float32) / np.float32(255)
            f = arr.astype(np.float32) / np.float32(255)
            H, W = arr.shape[:2]
            bh, bw = b.shape[:2]
            offx = int(bits[2]) if len(bits) > 2 and bits[2] else 0
            offy = int(bits[3]) if len(bits) > 3 and bits[3] else 0
            # Starbound aligns blend references from the bottom-left (y up), so
            # current row iy (0=top) samples blend row bh-H+iy; x aligns at 0.
            ys = np.arange(H)
            by = bh - H + ys - offy
            xs = np.arange(W)
            bx = xs + offx
            vy = (by >= 0) & (by < bh)
            vx = (bx >= 0) & (bx < bw)
            vis = vy[:, None] & vx[None, :]
            bb = np.zeros((H, W, 4), np.float32)
            bb[np.ix_(vy, vx)] = b[np.ix_(by[vy], bx[vx])]
            fr = (
                1 - (np.float32(1) - f) * (np.float32(1) - bb)
                if t == "blendscreen"
                else f * bb
            )
            if t == "blendscreen":
                # Mathematically screen(x, 0) == x.  In float32, doing the
                # subtraction can yield x - epsilon (e.g. 96/255 -> 0.37647057)
                # and floatToByte truncates it to 95, missing the next replace
                # key (which is still 96).  Keep zero-blend channels bit-exact.
                fr = np.where(bb == 0, f, fr)
            f2 = f.copy()
            f2[vis] = fr[vis]
            arr = np.clip(f2 * np.float32(255), 0, 255).astype(np.uint8)
        elif t == "border":
            px = int(bits[1])
            c = hx(bits[2])
            H, W = arr.shape[:2]
            bi = np.zeros((H + 2 * px, W + 2 * px, 4), np.uint8)
            bi[px : px + H, px : px + W] = arr
            mask = np.zeros(bi.shape[:2], bool)
            mask[px : px + H, px : px + W] = arr[:, :, 3] > 0
            outline = mask.copy()
            outline[1:, :] |= mask[:-1, :]
            outline[:-1, :] |= mask[1:, :]
            outline[:, 1:] |= mask[:, :-1]
            outline[:, :-1] |= mask[:, 1:]
            outline &= ~mask
            bi[outline] = c
            arr = bi
        elif t == "flipx":
            arr = arr[:, ::-1].copy()
        elif t == "flipy":
            arr = arr[::-1].copy()
        elif t == "flipxy":
            arr = arr[::-1, ::-1].copy()
    # The evaluator above works in the engine's bottom-up image coordinates,
    # while a PNG's first row is the top of the displayed sprite.  Convert back
    # to top-down order for display.
    return arr[::-1].copy()


def decode_fade(colorstr: str):
    """Decode a RexMeck Drawable-Generator `types.fade` directive directly.

    The generator encodes each output pixel as an RGBA colour
    `(x, greenIndex, y, 0)` (bottom-up y), bilinearly scales a 2x2 block of
    corner coordinate colours, then ends with a huge `replace;code=colour`
    palette (optionally followed by one small final palette replace).
    Rather than re-implementing the tricky `border` prefix, look the coordinate
    codes up directly.
    """
    ops = [o for o in colorstr.split("?") if o]
    corner = None
    big_idx = None
    for i, op in enumerate(ops):
        if op.startswith("replace") and "fbfbfb" in op:
            corner = {}
            b = re.split("[=;]", op)
            for j in range(1, len(b) - 1, 2):
                corner[hx(b[j])] = hx(b[j + 1])
        # The coordinate palette is the FIRST replace with hundreds of pairs;
        # some objects also have a large trailing colour-name replace, so do
        # not overwrite big_idx with a later match.
        if op.startswith("replace") and op.count("=") > 100 and big_idx is None:
            big_idx = i
    if corner is None or big_idx is None:
        return None
    # The four corner colours encode (x=width,y=0), (0,y=height), etc.
    # eaeaea = (width, greenIndex, 0, 0), e4e4e4 = (0, greenIndex, height, 0)
    cw = corner.get(hx("eaeaea"))
    ch = corner.get(hx("e4e4e4"))
    if not cw or not ch:
        return None
    W, gi = cw[0], cw[1]
    H = ch[2]
    if W <= 0 or H <= 0 or W > 2048 or H > 2048:
        return None
    b = re.split("[=;]", ops[big_idx])
    mp = {hx(b[j]): hx(b[j + 1]) for j in range(1, len(b) - 1, 2)}
    arr = np.zeros((H, W, 4), np.uint8)
    for r in range(H):
        for c in range(W):
            v = mp.get((c, gi, H - 1 - r, 0))
            if v is not None:
                arr[r, c] = v
    # Apply the trailing small palette replace(s), e.g. 110=5c5c5c.
    for op in ops[big_idx + 1 :]:
        b = re.split("[=;]", op)
        if b[0] == "replace":
            mm = {hx(b[j]): hx(b[j + 1]) for j in range(1, len(b) - 1, 2)}
            key = (
                (arr[:, :, 0].astype(np.uint32) << 24)
                | (arr[:, :, 1].astype(np.uint32) << 16)
                | (arr[:, :, 2].astype(np.uint32) << 8)
                | arr[:, :, 3]
            )
            new = arr.copy()
            for a, v in mm.items():
                k = (a[0] << 24) | (a[1] << 16) | (a[2] << 8) | a[3]
                new[key == k] = v
            arr = new
    return arr


def main():
    OUTDIR.mkdir(exist_ok=True)
    data = json.loads((ROOT / "object-directive-entities.json").read_text(encoding="utf-8"))
    arttxt = (ROOT / "ship-object-art.js").read_text(encoding="utf-8")
    art = json.loads(arttxt[arttxt.index("=") + 1 :].strip().rstrip(";"))
    manifest = {}
    meta = []
    for i, e in enumerate(data):
        name = e["name"]
        rec = art["objects"][name.lower()]
        ori = rec["o"][e["orientationIndex"]] or rec["o"][next(j for j, x in enumerate(rec["o"]) if x)]
        bp = ROOT / ori["layers"][0]["img"]
        color = e["parameters"]["color"]
        arr = decode_fade(color) if "fbfbfb" in color else evaluate(bp, color)
        key = f"{name}@{e['tilePosition'][0]},{e['tilePosition'][1]}"
        fn = f"{i:02d}_{name}_{e['tilePosition'][0]}_{e['tilePosition'][1]}.png"
        Image.fromarray(arr).save(OUTDIR / fn)
        manifest[key] = {
            "img": "object-directive-art/" + fn,
            "fw": int(arr.shape[1]),
            "fh": int(arr.shape[0]),
        }
        meta.append(
            {
                "key": key,
                "name": name,
                "pos": e["tilePosition"],
                "size": [int(arr.shape[1]), int(arr.shape[0])],
                "alphaMin": int(arr[:, :, 3].min()),
                "alphaMax": int(arr[:, :, 3].max()),
                "unique": int(len(np.unique(arr.reshape(-1, 4), axis=0))),
            }
        )
        print(i, key, arr.shape, "alpha", arr[:, :, 3].min(), arr[:, :, 3].max(), "uniq", meta[-1]["unique"])
    (ROOT / "ship-object-directives.js").write_text(
        "window.STARBOUND_SHIP_OBJECT_DIRECTIVES = "
        + json.dumps(manifest, ensure_ascii=False, separators=(",", ":"))
        + ";\n",
        encoding="utf-8",
    )
    (ROOT / "object-directive-meta.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    print("DONE", len(manifest))


if __name__ == "__main__":
    main()
