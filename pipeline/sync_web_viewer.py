#!/usr/bin/env python3
"""Keep `deliverables/web_viewer/` byte-identical to the runtime part of `viewer/`.

Why this exists
---------------
`pipeline/package_deliverables.py` was written for the old sandbox layout (`/home/user/campus_project/`)
and copies `viewer/` wholesale, which drags development-only files (dev-server.mjs, package.json,
the admin tool, api/) into the shipped folder.  It also could not catch the real defect found on
2026-10-27: `deliverables/web_viewer/js/schedule.js` was an old revision while `viewer/js/schedule.js`
had grown `import { ... } from './rooms.js'` -- and `rooms.js` was never shipped.  The packaged viewer
would have thrown a module-resolution error and never rendered.

What is shipped
---------------
Exactly the files the static viewer needs at runtime, plus their `import` closure:

    index.html, css/style.css
    js/{app,schedule,collision,furniture,interior,rooms,route,tour,voice,walker}.js
    data/**  (all JSON, incl. interiors/)
    models/campus_model.glb, models/campus_model_mobile.glb
    lib/**   (three.js bundle), assets/**, audio/**

Deliberately NOT shipped (development / server-side only):
    dev-server.mjs, package.json, admin.html, css/admin.css, js/admin.js, js/midterm-parse.js,
    api/** (Vercel functions), lib/pdfjs/** (only js/admin.js loads it)

`serve.py` (a plain static server for the delivered folder) is neither copied nor removed.

Usage
-----
    python3 pipeline/sync_web_viewer.py           # copy/refresh, then verify
    python3 pipeline/sync_web_viewer.py --check   # report only, exit 1 if out of sync

The two top-level copies in `deliverables/` (`campus_model.glb`, `campus_model_mobile.glb`) are the
same artefacts offered for download, so they are kept byte-identical to `viewer/models/` too.
"""
import argparse
import hashlib
import os
import re
import shutil
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(REPO, 'viewer')
DST = os.path.join(REPO, 'deliverables', 'web_viewer')

SHIP_JS = ['app', 'schedule', 'collision', 'furniture', 'interior', 'rooms', 'route', 'tour', 'voice', 'walker']
SHIP_FILES = ['index.html', 'css/style.css'] + [f'js/{n}.js' for n in SHIP_JS]
SHIP_TREES = ['data', 'models', 'lib/three', 'assets', 'audio']
# trees/files that exist under viewer/ but must not be shipped
EXCLUDE_TREES = ['api']
EXCLUDE_FILES = ['dev-server.mjs', 'package.json', 'admin.html', 'css/admin.css', 'js/admin.js',
                 'js/midterm-parse.js', 'lib/pdfjs']

IMPORT_RE = re.compile(r"from\s+'(\.[^']+)'")


def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def ship_list():
    """Every relative path that must exist in the delivered folder."""
    out = list(SHIP_FILES)
    for tree in SHIP_TREES:
        base = os.path.join(SRC, tree)
        if not os.path.isdir(base):
            continue
        for root, dirs, files in os.walk(base):
            dirs[:] = [d for d in dirs if d != '__pycache__']
            for f in files:
                if f.endswith(('.pyc', '.blend1')):
                    continue
                out.append(os.path.relpath(os.path.join(root, f), SRC))
    return sorted(out)


def top_level_pairs():
    """deliverables/<name>.glb must be the same bytes as viewer/models/<name>.glb"""
    return [(os.path.join('models', f), os.path.join(REPO, 'deliverables', f))
            for f in ('campus_model.glb', 'campus_model_mobile.glb')
            if os.path.exists(os.path.join(SRC, 'models', f))]


def check_import_closure(paths):
    """Every relative import inside a shipped module must resolve to a shipped file."""
    missing = []
    for rel in paths:
        if not rel.startswith('js/') or not rel.endswith('.js'):
            continue
        text = open(os.path.join(SRC, rel), encoding='utf-8').read()
        for imp in IMPORT_RE.findall(text):
            target = os.path.normpath(os.path.join(os.path.dirname(rel), imp))
            if target not in paths:
                missing.append((rel, imp, target))
    return missing


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true', help='report only; exit 1 when out of sync')
    a = ap.parse_args()

    if not os.path.isdir(SRC):
        sys.exit(f'no source viewer at {SRC}')
    paths = ship_list()
    missing_imports = check_import_closure(paths)
    if missing_imports:
        for mod, imp, target in missing_imports:
            print(f'BROKEN IMPORT {mod} -> {imp}  (not in the shipped set: {target})')
        sys.exit('refusing to sync: a shipped module imports a file that would not be delivered')

    diff, copied = [], 0
    for rel in paths:
        s, d = os.path.join(SRC, rel), os.path.join(DST, rel)
        if not os.path.exists(d):
            diff.append(('missing', rel))
        elif sha(s) != sha(d):
            diff.append(('stale', rel))
    top = []
    for rel, d in top_level_pairs():
        if not os.path.exists(d) or sha(os.path.join(SRC, rel)) != sha(d):
            top.append(os.path.relpath(d, REPO))
    # note dev-only paths that leaked into the deliverable
    extras = []
    for ef in EXCLUDE_FILES:
        if os.path.exists(os.path.join(DST, ef)):
            extras.append(ef)
    for et in EXCLUDE_TREES:
        if os.path.isdir(os.path.join(DST, et)):
            extras.append(et + '/')

    print(f'shipped runtime files: {len(paths)}')
    for kind, rel in diff:
        print(f'  {kind:8s} {rel}')
    for rel in top:
        print(f'  stale    {rel} (top-level deliverables copy)')
    if extras:
        print('  dev-only leftovers in deliverables (not removed automatically): ' + ', '.join(extras))
    if not diff and not top:
        print('RESULT: deliverables/web_viewer is byte-identical to viewer/ runtime files')
        return 0
    if a.check:
        print(f'RESULT: OUT OF SYNC ({len(diff) + len(top)} files)')
        return 1

    for _, rel in diff:
        d = os.path.join(DST, rel)
        os.makedirs(os.path.dirname(d), exist_ok=True)
        shutil.copy2(os.path.join(SRC, rel), d)
        copied += 1
    for rel, d in top_level_pairs():
        if os.path.relpath(d, REPO) in top:
            shutil.copy2(os.path.join(SRC, rel), d)
            copied += 1
    # verify the copy actually took
    bad = [rel for _, rel in diff if sha(os.path.join(SRC, rel)) != sha(os.path.join(DST, rel))]
    bad += [os.path.relpath(d, REPO) for rel, d in top_level_pairs()
            if sha(os.path.join(SRC, rel)) != sha(d)]
    print(f'copied {copied} file(s); hash mismatches after copy: {len(bad)}')
    for rel in bad:
        print('  MISMATCH', rel)
    print('RESULT: ' + ('SYNCED' if not bad else 'FAILED'))
    return 0 if not bad else 1


if __name__ == '__main__':
    sys.exit(main())
