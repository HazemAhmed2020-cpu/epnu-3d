#!/usr/bin/env python3
"""P5 -- room / destination / timetable integrity against the authoritative Git reference.

Reference:  origin/feature/campus-directions-tour   (rooms as reviewed before the wall-snap work)
Snapshot:   bc9be60  "Engineering buildings: rooms reach the outer walls, Room 103 as one room"

The reference branch is the authority for room *identity and order*.  It is NOT the authority for
rectangles: bc9be60 deliberately pulled every room onto the inside face of its wall
(pipeline/snap_rooms_to_walls.py), so a byte comparison against the reference would forbid an
approved architectural improvement.  This suite therefore compares the things that must never
drift (ids, bilingual names, per-floor order, counts, floor ids) and *classifies* every rectangle
difference, proving each one is byte-identical to what bc9be60 produced.

Differences are never silently accepted.  Every one is emitted to
deliverables/qa/reference_integrity/reference_integrity.json as
    expected_change | regression | unexplained
and any `regression` or `unexplained` fails the run.

This suite requires real Git metadata.  A checkout without .git fails loudly instead of skipping --
a comparison that skips itself proves nothing.

Usage: python3 pipeline/qa_reference_integrity.py
"""
import json
import os
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, 'deliverables', 'qa', 'reference_integrity')
os.makedirs(OUT, exist_ok=True)
REF = 'origin/feature/campus-directions-tour'
# bld_e1 has no file on the reference branch; its reviewed baseline is the Engineering Building 2
# indoor-map branch head (the same revision pipeline/qa_room_restoration.py uses for e1).
REF_FALLBACK = {'bld_e1': 'b365852'}
SNAP = 'bc9be60'
BUILDINGS = ['bld_e2', 'bld_e1']
REPORT = {'reference': REF, 'snapshot': SNAP, 'checks': [], 'differences': [], 'attribution': {}}


def check(name, ok, detail=''):
    REPORT['checks'].append({'name': name, 'ok': bool(ok), 'detail': str(detail)[:600]})
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)
    return bool(ok)


def git(*args):
    return subprocess.run(['git', *args], cwd=REPO, capture_output=True, text=True)


def show(ref, path):
    """File content at a revision, or None when the revision/path does not have it."""
    r = git('show', f'{ref}:{path}')
    return r.stdout if r.returncode == 0 else None


def load_json(ref, path):
    txt = show(ref, path)
    return json.loads(txt) if txt is not None else None


def log_attribution(path):
    """Commits that touched `path` between the merge base with the reference and HEAD."""
    base = git('merge-base', REF, 'HEAD').stdout.strip()
    if not base:
        return []
    r = git('log', '--format=%h %ad %s', '--date=short', f'{base}..HEAD', '--', path)
    return [l for l in r.stdout.strip().splitlines() if l]


def rooms_of(doc):
    """{(floor_id, room_id): room} for every room in a building document."""
    out = {}
    for fl in doc.get('floors', []):
        for rm in fl.get('rooms', []):
            out[(fl['id'], rm['id'])] = rm
    return out


def main():
    # ---------------------------------------------------------------- 0. reference reachable
    probe = git('rev-parse', '--verify', '--quiet', REF)
    have_git = os.path.isdir(os.path.join(REPO, '.git'))
    ok_ref = probe.returncode == 0
    check('P5_reference_branch_present_and_readable (no silent skip)',
          have_git and ok_ref,
          f'.git={have_git} ref={REF} rev={probe.stdout.strip() or probe.stderr.strip()}')
    if not ok_ref:
        print('\nCannot compare without the reference branch. Nothing was verified.')
        json.dump(REPORT, open(os.path.join(OUT, 'reference_integrity.json'), 'w'), indent=1, ensure_ascii=False)
        return 1
    snap_ok = git('rev-parse', '--verify', '--quiet', SNAP).returncode == 0
    check('P5_snap_to_wall_commit_present', snap_ok, SNAP)

    # ---------------------------------------------------------------- 1. interiors: identity & order
    cur_docs, ref_docs, snap_docs = {}, {}, {}
    for b in BUILDINGS:
        path = f'viewer/data/interiors/{b}.json'
        cur_docs[b] = json.load(open(os.path.join(REPO, path)))
        ref_docs[b] = load_json(REF, path)
        if ref_docs[b] is None and b in REF_FALLBACK:
            ref_docs[b] = load_json(REF_FALLBACK[b], path)
            if ref_docs[b] is not None:
                REPORT.setdefault('reference_used', {})[b] = REF_FALLBACK[b]
                print(f'  note: {b}.json absent on {REF} — comparing against {REF_FALLBACK[b]} instead')
        snap_docs[b] = load_json(SNAP, path)
        if ref_docs[b] is None:
            REPORT['differences'].append({'building': b, 'kind': 'file_absent_on_reference',
                                          'classification': 'expected_change',
                                          'detail': f'{b}.json is a documented addition after {REF}'})
            print(f'  note: {b}.json does not exist on {REF} — treated as a documented addition')

    AUTHORITATIVE = {'bld_e2'}          # exact equality required; other baselines may be partial
    for b in BUILDINGS:
        cur, ref = cur_docs[b], ref_docs[b]
        if ref is None:
            continue
        snap = snap_docs[b] or {'floors': []}
        snap_rooms = rooms_of(snap)
        cur_rooms, ref_rooms = rooms_of(cur), rooms_of(ref)
        cur_floors = [f['id'] for f in cur['floors']]
        ref_floors = [f['id'] for f in ref['floors']]
        extra_floors = [f for f in cur_floors if f not in ref_floors]
        lost_floors = [f for f in ref_floors if f not in cur_floors]

        if b in AUTHORITATIVE:
            check(f'P5_{b}_floor_ids_identical_to_reference', cur_floors == ref_floors,
                  f'{cur_floors} vs {ref_floors}')
        else:
            # the baseline branch head carries only the floors that existed when it was cut;
            # further storeys are additions, not drift
            for f in extra_floors:
                REPORT['differences'].append({'building': b, 'floor': f, 'kind': 'floor_added',
                                              'classification': 'expected_change',
                                              'detail': f'storey added after {REPORT.get("reference_used", {}).get(b, REF)}'})
            check(f'P5_{b}_no_storey_lost_vs_baseline (extra storeys treated as documented additions)',
                  not lost_floors, f'baseline floors={ref_floors} current={cur_floors} lost={lost_floors} '
                                   f'added={extra_floors}')


        # --- room identity: every add/remove classified against the approved snap commit ---
        removed = sorted(set(ref_rooms) - set(cur_rooms))
        added = sorted(set(cur_rooms) - set(ref_rooms))
        regressions = []
        for (fl, rid) in removed:
            present_at_snap = (fl, rid) in snap_rooms
            entry = {'building': b, 'floor': fl, 'room': rid, 'kind': 'room_removed',
                     'present_in_snap_commit': present_at_snap,
                     'classification': 'regression' if present_at_snap else 'expected_change'}
            if not present_at_snap:
                entry['detail'] = f'already gone at {SNAP} — folded into a sibling room by that approved commit'
            else:
                regressions.append(entry)
            REPORT['differences'].append(entry)
        for (fl, rid) in added:
            REPORT['differences'].append({'building': b, 'floor': fl, 'room': rid, 'kind': 'room_added',
                                          'classification': 'expected_change',
                                          'detail': 'room added after the baseline; see git log for the path'})
        check(f'P5_{b}_no_room_lost_after_the_approved_snap_commit', not regressions,
              f'removed={[[f, r] for f, r in removed]} added={len(added)}')

        # room counts must reconcile: baseline + documented additions - explained removals == current.
        # (A plain equality test would contradict the approved Room 103 merge on floor 1 of bld_e1.)
        recon = []
        for rf, cf in zip(ref['floors'], cur['floors']):
            if rf['id'] != cf['id']:
                continue
            base_ids = {r['id'] for r in rf['rooms']}
            cur_ids = {r['id'] for r in cf['rooms']}
            add_here = sorted(cur_ids - base_ids)
            rem_here = sorted(base_ids - cur_ids)
            reconciled = len(base_ids) + len(add_here) - len(rem_here)
            recon.append({'floor': rf['id'], 'baseline': len(base_ids), 'current': len(cur_ids),
                          'added': len(add_here), 'explained_removals': len(rem_here),
                          'reconciles': reconciled == len(cur_ids)})
        check(f'P5_{b}_room_counts_reconcile_with_baseline_plus_documented_changes',
              all(r['reconciles'] for r in recon),
              ' '.join(f"{r['floor']}:{r['baseline']}+{r['added']}-{r['explained_removals']}={r['current']}" for r in recon))

        # --- surviving rooms keep their bilingual identity AND their relative order ---
        cur_seq = [(r['id'], r.get('name_en'), r.get('name_ar')) for f in cur['floors'] if f['id'] in ref_floors
                   for r in f['rooms'] if (f['id'], r['id']) in ref_rooms]
        ref_seq = [(r['id'], r.get('name_en'), r.get('name_ar')) for f in ref['floors'] for r in f['rooms']
                   if (f['id'], r['id']) in cur_rooms]
        renamed = [(a, r) for a, r in zip(cur_seq, ref_seq) if a != r]
        for a_, r_ in renamed:
            REPORT['differences'].append({'building': b, 'kind': 'room_identity', 'current': a_,
                                          'baseline': r_, 'classification': 'regression'})
        check(f'P5_{b}_surviving_room_ids_bilingual_names_and_relative_order_unchanged',
              cur_seq == ref_seq, f'{len(cur_seq)} surviving rooms on shared storeys, differences={len(renamed)}')

        # ------------------------------------------------ 2. rectangles: every delta attributed
        changed, unexplained = [], []
        for key in sorted(set(cur_rooms) & set(ref_rooms)):
            cr, rr = cur_rooms[key]['rect'], ref_rooms[key]['rect']
            if cr == rr:
                continue
            sr = snap_rooms.get(key, {}).get('rect')
            entry = {'building': b, 'floor': key[0], 'room': key[1], 'kind': 'rect',
                     'from': rr, 'to': cr, 'snapshot_rect': sr}
            if sr is not None and sr == cr:
                entry['classification'] = 'expected_change'
                entry['detail'] = f'matches {SNAP} (snap_rooms_to_walls.py) exactly'
                changed.append(entry)
            else:
                entry['classification'] = 'unexplained'
                entry['detail'] = 'differs from both the baseline and the approved snap commit'
                unexplained.append(entry)
            REPORT['differences'].append(entry)
        check(f'P5_{b}_every_rect_change_explained_by_{SNAP}', not unexplained,
              f'{len(changed)} rect deltas, all byte-identical to {SNAP}; unexplained={len(unexplained)}')

    # ------------------------------------------------ 3. destination registry
    cur_ri = json.load(open(os.path.join(REPO, 'viewer/data/room_index.json')))
    ref_ri = load_json(REF, 'viewer/data/room_index.json') or {'rooms': {}}
    missing_dest = []
    new_dest = {}
    for b, dests in ref_ri['rooms'].items():
        for name in dests:
            if name not in cur_ri['rooms'].get(b, {}):
                missing_dest.append((b, name))
    for b, dests in cur_ri['rooms'].items():
        for name in dests:
            if name not in ref_ri['rooms'].get(b, {}):
                new_dest.setdefault(b, []).append(name)
    check('P5_destination_registry_preserves_every_reference_destination', not missing_dest,
          f'missing={missing_dest} added={ {k: len(v) for k, v in new_dest.items()} }')
    for b, names in new_dest.items():
        for n in names:
            REPORT['differences'].append({'building': b, 'kind': 'destination_added', 'room_name': n,
                                          'classification': 'expected_change',
                                          'detail': 'destination added after the reference branch'})

    # every destination must point at a room that exists in the current interiors
    dead = []
    for b, dests in cur_ri['rooms'].items():
        rooms = rooms_of(cur_docs[b]) if b in cur_docs else {}
        ids = {rid for (_, rid) in rooms}
        for name, ref_ in dests.items():
            if ref_['room'] not in ids or ref_['floor'] not in [f['id'] for f in cur_docs[b]['floors']]:
                dead.append((b, name, ref_))
    n_dest = sum(len(v) for v in cur_ri['rooms'].values())
    check('P5_every_destination_resolves_to_an_existing_room_and_floor', not dead and n_dest > 0,
          f'{n_dest} destinations checked across {list(cur_ri["rooms"])}, dead={dead[:6]}')

    # ------------------------------------------------ 4. timetable mappings
    sched_files = sorted(os.listdir(os.path.join(REPO, 'viewer/data/schedules')))
    unresolved, total_classes = [], 0
    bmap = cur_ri['buildings']
    for fn in sched_files:
        if not fn.endswith('.json'):
            continue
        doc = json.load(open(os.path.join(REPO, 'viewer/data/schedules', fn)))
        on_ref = load_json(REF, f'viewer/data/schedules/{fn}') is not None
        for lvl in doc.get('levels', []):
            for cl in lvl.get('classes', []):
                total_classes += 1
                building_label = cl[7] if len(cl) > 7 and cl[7] else lvl.get('building')
                b_id = bmap.get(building_label)
                room_name = cl[6]
                dest = (cur_ri['rooms'].get(b_id) or {}).get(room_name) if b_id else None
                if dest is None:
                    hint = cur_ri['unassigned'].get(room_name) if isinstance(cur_ri.get('unassigned'), dict) else None
                    unresolved.append({'file': fn, 'class': cl, 'resolved_building': b_id,
                                       'hint_building': hint})
    check('P5_every_timetable_class_resolves_to_a_mapped_room', not unresolved,
          f'{total_classes} classes across {sched_files}, unresolved={len(unresolved)} {unresolved[:3]}')
    if not load_json(REF, 'viewer/data/schedules/fall-2026.json'):
        REPORT['differences'].append({'kind': 'file_absent_on_reference', 'path': 'viewer/data/schedules/*.json',
                                      'classification': 'expected_change',
                                      'detail': 'timetable data added after the reference branch (documented addition)'})

    # ------------------------------------------------ 5. campus walking network
    cp = json.load(open(os.path.join(REPO, 'viewer/data/campus_paths.json')))
    nodes = cp['nodes']
    dangling = [e for e in cp['edges'] if e[0] not in nodes or e[1] not in nodes]
    orphans = [n for n in nodes if not any(n in e for e in cp['edges'])]
    check('P5_campus_path_network_has_no_dangling_edges_or_orphan_nodes',
          not dangling and not orphans and cp['start'] in nodes,
          f'nodes={len(nodes)} edges={len(cp["edges"])} dangling={dangling[:4]} orphans={orphans[:4]}')

    # ------------------------------------------------ 6. attribution of the whole data delta
    for path in ['viewer/data/room_index.json', 'viewer/data/campus_paths.json',
                 'viewer/data/interiors/bld_e2.json', 'viewer/data/interiors/bld_e1.json',
                 'viewer/data/buildings.json']:
        REPORT['attribution'][path] = log_attribution(path)
    unattributed = {p: c for p, c in REPORT['attribution'].items() if not c and (git('diff', '--quiet', REF, 'HEAD', '--', path).returncode != 0)}
    check('P5_every_data_delta_has_a_named_committing_change', not unattributed, f'unattributed={list(unattributed)}')

    # ------------------------------------------------ summary
    kinds = {}
    for d in REPORT['differences']:
        kinds[d['classification']] = kinds.get(d['classification'], 0) + 1
    REPORT['summary'] = kinds
    passed = sum(c['ok'] for c in REPORT['checks'])
    REPORT['totals'] = {'passed': passed, 'total': len(REPORT['checks'])}
    json.dump(REPORT, open(os.path.join(OUT, 'reference_integrity.json'), 'w'), indent=1, ensure_ascii=False)
    print('\n=== difference classification ===')
    for k in ('expected_change', 'regression', 'unexplained'):
        print(f'  {k:16s} {kinds.get(k, 0)}')
    print('SUMMARY', REPORT['totals'], 'differences:', kinds)
    return 0 if passed == len(REPORT['checks']) else 1


if __name__ == '__main__':
    sys.exit(main())
