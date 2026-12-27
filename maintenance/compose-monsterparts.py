#!/usr/bin/env python3
"""Offline static compositor for vanilla multi-part monsters.
Reads a JSON job list produced by extract-vanilla-monster-composites.mjs. Each job supplies real
frame PNG rectangles plus animation part offsets (tiles). Outputs transparent single-frame PNGs.
This is static default-state composition; it is not an animated skeletal renderer.
"""
import json, pathlib, sys
from PIL import Image

def compose(job, out_dir):
    layers = sorted(job['layers'], key=lambda l: (l.get('zLevel', 0), l.get('order', 0)))
    placed, min_x, min_y, max_x, max_y = [], 0, 0, 0, 0
    for L in layers:
        dx, dy = L['offset'][0] * 8.0, -L['offset'][1] * 8.0
        left, top = dx - L['fw'] / 2.0, dy - L['fh'] / 2.0
        right, bottom = left + L['fw'], top + L['fh']
        il, it, ir, ib = round(left), round(top), round(right), round(bottom)
        placed.append((L, il, it, ir - il, ib - it))
        min_x, min_y = min(min_x, il), min(min_y, it); max_x, max_y = max(max_x, ir), max(max_y, ib)
    w, h = max_x - min_x, max_y - min_y
    if w <= 0 or h <= 0 or w > 1024 or h > 1024: raise ValueError(f"bad bounds {w}x{h}")
    canvas = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    for L, x, y, lw, lh in placed:
        im = Image.open(L['png']).convert('RGBA').crop((L['sx'], L['sy'], L['sx'] + L['fw'], L['sy'] + L['fh']))
        if im.size != (lw, lh): raise ValueError("frame rect/size mismatch")
        canvas.alpha_composite(im, (x - min_x, y - min_y))
    bbox = canvas.getbbox()
    if not bbox: raise ValueError("empty composition")
    canvas = canvas.crop(bbox)
    path = pathlib.Path(out_dir) / (job['id'] + '.png'); path.parent.mkdir(parents=True, exist_ok=True); canvas.save(path)
    return {'id': job['id'], 'fw': canvas.width, 'fh': canvas.height, 'bbox': bbox, 'original': [w, h]}

def main():
    jobs = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding='utf-8')); out_dir = sys.argv[2]; results = []
    for job in jobs:
        try: results.append({'ok': True, **compose(job, out_dir)})
        except Exception as e: results.append({'ok': False, 'id': job.get('id'), 'error': str(e)})
    print(json.dumps(results))

if __name__ == '__main__': main()
