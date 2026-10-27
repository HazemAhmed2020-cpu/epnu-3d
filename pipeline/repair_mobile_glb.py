#!/usr/bin/env python3
"""Repair `viewer/models/campus_model_mobile.glb` — re-inject the missing `site_plan_basecolor` image.

Root cause
----------
`pipeline/blender_build.py` builds the lite variant by re-pointing the already-loaded
`site_plan_basecolor` image at `//textures/site_plan_basecolor_2k.jpg` and calling
`im.reload()`.  In the export that produced the shipped file that reload left the image
without pixel data, so Blender dropped it from the glTF while the material
`M_Campus_Ground_Plan` kept `baseColorTexture: {index: 40}`.  The result is a texture
entry with no `source` and no `EXT_texture_webp.source`.

At runtime GLTFLoader does `json.images[textureDef.source].uri`, i.e. `undefined.uri`,
which throws a TypeError inside `GLTFParser.loadTexture`.  The whole viewer dies before
`window.__campus` exists -> blank page on every device that selects the lite model
(`navigator.deviceMemory <= 4`, i.e. most mid-range phones).

What this does
--------------
Re-encodes the real 2048x2048 site plan down to 1024x1024 WebP (quality 82, the same
settings as the main export), appends it to the BIN chunk, and points texture 40 at it.
Geometry, materials and every other texture are untouched.

Usage:  python3 pipeline/repair_mobile_glb.py [--check]
        --check   report integrity only, change nothing (exit 1 if a model is broken)
"""
import io
import json
import os
import struct
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
MOBILE = os.path.join(ROOT, 'viewer', 'models', 'campus_model_mobile.glb')
SITE_PLAN_SRC = os.path.join(ROOT, 'deliverables', 'textures', 'site_plan_basecolor_2k.jpg')
TARGET_TEXTURE = 40            # M_Campus_Ground_Plan baseColorTexture
TEX_SIZE = 1024                # keep the lite build small
WEBP_QUALITY = 82

JSON_CHUNK = 0x4E4F534A
BIN_CHUNK = 0x004E4942


# --------------------------------------------------------------------------- glb io
def read_glb(path):
    raw = open(path, 'rb').read()
    magic, version, total = struct.unpack('<III', raw[:12])
    if magic != 0x46546C67:
        raise ValueError(f'{path}: not a GLB (bad magic)')
    if total != len(raw):
        raise ValueError(f'{path}: header length {total} != file size {len(raw)}')
    chunks, off = {}, 12
    while off < len(raw):
        clen, ctype = struct.unpack('<II', raw[off:off + 8])
        chunks[ctype] = raw[off + 8: off + 8 + clen]
        off += 8 + clen
    gj = json.loads(chunks[JSON_CHUNK].decode('utf-8'))
    return gj, chunks.get(BIN_CHUNK, b'')


def write_glb(path, gj, binary):
    js = json.dumps(gj, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    js += b' ' * (-len(js) % 4)
    binary = binary + b'\x00' * (-len(binary) % 4)
    total = 12 + 8 + len(js) + 8 + len(binary)
    out = bytearray()
    out += struct.pack('<III', 0x46546C67, 2, total)
    out += struct.pack('<II', len(js), JSON_CHUNK) + js
    out += struct.pack('<II', len(binary), BIN_CHUNK) + binary
    open(path, 'wb').write(out)
    return total


# --------------------------------------------------------------------------- checks
def dangling_textures(gj):
    """Texture indices whose image reference is missing or out of range."""
    images = gj.get('images', [])
    bad = []
    for i, tex in enumerate(gj.get('textures', [])):
        src = tex.get('source')
        if src is None:
            src = (tex.get('extensions') or {}).get('EXT_texture_webp', {}).get('source')
        if src is None or src >= len(images):
            bad.append(i)
    return bad


def report(path):
    gj, binary = read_glb(path)
    bad = dangling_textures(gj)
    names = [im.get('name') for im in gj.get('images', [])]
    has_plan = 'site_plan_basecolor' in names
    print(f'{os.path.relpath(path, ROOT)}')
    print(f'   size={os.path.getsize(path)}  images={len(names)}  '
          f'textures={len(gj.get("textures", []))}  dangling={bad or "none"}  '
          f'site_plan={has_plan}')
    return bad, has_plan


# --------------------------------------------------------------------------- repair
def encode_site_plan():
    from PIL import Image
    im = Image.open(SITE_PLAN_SRC).convert('RGB')
    im = im.resize((TEX_SIZE, TEX_SIZE), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format='WEBP', quality=WEBP_QUALITY, method=6)
    return buf.getvalue()


def main():
    args = sys.argv[1:]
    if '--check' in args:
        failures = 0
        for p in (MOBILE,
                  os.path.join(ROOT, 'viewer', 'models', 'campus_model.glb'),
                  os.path.join(ROOT, 'deliverables', 'web_viewer', 'models', 'campus_model_mobile.glb'),
                  os.path.join(ROOT, 'deliverables', 'web_viewer', 'models', 'campus_model.glb')):
            if not os.path.exists(p):
                print(f'{p}: MISSING'); failures += 1; continue
            bad, _ = report(p)
            failures += 1 if bad else 0
        print('\nRESULT:', 'all shipped GLBs are internally consistent' if not failures else f'{failures} broken')
        return 1 if failures else 0

    gj, binary = read_glb(MOBILE)
    bad = dangling_textures(gj)
    if TARGET_TEXTURE not in bad:
        names = [im.get('name') for im in gj.get('images', [])]
        if 'site_plan_basecolor' in names:
            print('mobile GLB already repaired — nothing to do')
            return 0
        raise SystemExit(f'unexpected state: texture {TARGET_TEXTURE} not dangling but site plan missing')

    img = encode_site_plan()
    print(f'encoded site plan {TEX_SIZE}x{TEX_SIZE} webp -> {len(img) / 1024:.0f} KB')

    offset = len(binary) + (-len(binary) % 4)
    binary = binary + b'\x00' * (offset - len(binary))
    binary += img + b'\x00' * (-len(img) % 4)

    gj.setdefault('bufferViews', []).append(
        {'buffer': 0, 'byteOffset': offset, 'byteLength': len(img)})
    gj.setdefault('images', []).append(
        {'name': 'site_plan_basecolor', 'mimeType': 'image/webp',
         'bufferView': len(gj['bufferViews']) - 1})

    new_image = len(gj['images']) - 1
    tex = gj['textures'][TARGET_TEXTURE]
    sampler = tex.get('sampler', 0)
    gj['textures'][TARGET_TEXTURE] = {
        'sampler': sampler,
        'extensions': {'EXT_texture_webp': {'source': new_image}},
    }
    gj['buffers'][0]['byteLength'] = len(binary)

    total = write_glb(MOBILE, gj, binary)
    print(f'wrote {os.path.relpath(MOBILE, ROOT)} -> {total / 1024:.0f} KB')

    bad_after, has_plan = report(MOBILE)
    if bad_after or not has_plan:
        raise SystemExit('repair failed verification')
    print('RESULT: mobile GLB repaired and verified')
    return 0


if __name__ == '__main__':
    sys.exit(main())
