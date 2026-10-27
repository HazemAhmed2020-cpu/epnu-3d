# EPNU 3D Campus Guide — QA report (GitHub publication phase)

**Repository:** `https://github.com/HazemAhmed2020-cpu/epnu-3d` (private)
**Work branch:** `hazem/voice-fixes-camera-and-minimized-card`
**Base branch for the pull request:** `main`
**Date:** 2026-10-27
**Environment:** `node viewer/dev-server.mjs 8090`, headless Chromium 156 (SwiftShader), Playwright.

---

## A. What this phase covered

The work was split into `Inspect → Compare → Diagnose → Implement → Test Locally → Visual QA → Commit → Push → PR`.
This report records only what was actually executed and measured in a **real clone with full Git history**
(`/home/user/epnu-git`), not in the metadata-less source snapshot used earlier.

Two defects were fixed and verified; three pre-existing defects were found, bisected, and reported
without being silently "fixed" or papered over.

---

## B. Repository state, verified against GitHub

| Ref | SHA | Notes |
|---|---|---|
| `origin/main` | `0e3eb81` | 2026-10-25 21:24 |
| `origin/hazem/voice-fixes-camera-and-minimized-card` | `d374f6b` | **repository default branch**; contains `main` entirely (1 ahead, 0 behind) |
| `origin/feature/campus-directions-tour` | `87943d7` | authoritative room-order reference |
| `origin/feat/eng2-first-floor` | `b365852` | Engineering Building 2 indoor map |
| `origin/Hazem-Ahmed's-latest-3D-edits` | `fa6aea6` | older snapshot of the work branch |
| `origin/hazem/timetable-voice-camera-updates` | `0fb89a8` | 17 commits **behind** `main`; fully superseded |

Destination branch was therefore unambiguous: `hazem/voice-fixes-camera-and-minimized-card`, the branch the
owner named and the repository's default, with a strict-superset relationship to `main`.

**Release-state correction:** the previous local pass was run against `/home/user/epnu-3d`, a snapshot with no
`.git` that has since diverged from the repository (`app.js`, `interior.js`, `route.js`, `schedule.js`,
`index.html`, `style.css`, both interior datasets and the three.js bundle all differ). Everything below was
re-measured on the real checkout.

---

## C. P0 — the lightweight model crashed the whole viewer (fixed and verified)

### Symptom

On any device that the app classifies as low-memory, the viewer never started:

```
Loading failed: Cannot read properties of undefined (reading 'uri').
```

`#error` was visible, `window.__campus` was never created, and the *"Try lightweight version"* button was
**hidden** (`quality === 'lite'`), so there was no recovery path at all.

### Root cause

`viewer/js/app.js` selects `models/campus_model_mobile.glb` when `navigator.deviceMemory <= 4`.
That file contained **43 images but 44 textures**: texture index 40 — the `baseColorTexture` of material
`M_Campus_Ground_Plan` — had neither `source` nor `EXT_texture_webp.source`. `GLTFLoader.loadTexture`
evaluates `json.images[undefined].uri` and throws, aborting the entire boot.

The asset came from `pipeline/blender_build.py`, which re-points the ground-plan image at
`//textures/site_plan_basecolor_2k.jpg` and calls `im.reload()` before the mobile export. When that reload
produces an empty image, Blender drops the image but keeps the material's texture index, producing exactly
this corrupt GLB.

Chrome in the test environment reports `deviceMemory = 2`, so *every* automated run without an explicit
`quality` parameter hit this path — which is why the earlier room-restoration run timed out at its
readiness gate instead of failing a check.

### Fix

1. **`pipeline/repair_mobile_glb.py`** (new) — re-encodes the 2048² ground plan to 1024² WebP and re-injects it
   into the mobile GLB (new bufferView + image, texture 40 repointed). It also has a `--check` mode that
   validates texture→image references in every shipped GLB.
2. **`viewer/models/campus_model_mobile.glb` + both `deliverables/` copies** — repaired and byte-identical.
3. **`viewer/js/app.js`** — a model that fails to load now falls back to the other variant automatically, and the
   error panel always offers the variant that is *not* currently running.
4. **`pipeline/blender_build.py`** — the mobile export now raises if `site_plan_basecolor_2k.jpg` is missing or
   reloads empty, and runs the GLB integrity check after export, so a corrupt model can never ship again.

### Before → after

| Measurement | Before | After |
|---|---|---|
| mobile GLB images / textures | 43 / 44, texture 40 dangling | **44 / 44, none dangling** |
| mobile GLB size | 528,708 B | 587,828 B (still 49 % of the 1,148,768 B full model) |
| boot on a `deviceMemory = 2` profile | error panel, `__campus` undefined | **boots, `quality = 'lite'`, 13 items, 0 console errors** |
| recovery when the lite model is broken | button hidden, dead end | **auto-falls back to the full model, boots** |

The fallback was verified by temporarily restoring the corrupt GLB, confirming the app recovered to the full
model with no error panel, and then restoring the repaired file.

---

## D. P1 — route ribbon ignored scene depth (fixed and visually verified)

The tube material in `viewer/js/route.js` was `depthTest: false`, so the guided-route ribbon was painted over
every wall, arch and facade — it read as a line drawn on the screen rather than a path inside the building.

**Fix:** `depthTest: true, depthWrite: false` plus a small `polygonOffset` so the two concentric tubes do not
z-fight.

**Evidence:** `analysis/fixes/before_ribbon.png` shows the orange ribbon crossing straight over the gate arch
and the building front; `analysis/fixes/after_ribbon.png` shows the same camera with the ribbon correctly
hidden behind the arch and reappearing only in the opening. Classification: *implemented and visually verified*.

---

## E. Room restoration vs `feature/campus-directions-tour` (§6)

Structural comparison, `bld_e2` (Engineering Building 1):

| Floor | Reference rooms | Current rooms | IDs / names / order | Rectangles changed |
|---|---|---|---|---|
| G | 14 | 14 | identical | 11 |
| 1 | 29 | 29 | identical | 15 |
| 2 | 25 | 25 | identical | 15 |
| 3 | 21 | 21 | identical | 14 |

No room was removed on any floor. The rectangle differences are the deliberate result of commit `bc9be60`
("rooms reach the outer walls", produced by `pipeline/snap_rooms_to_walls.py`), so the correct migration is
*keep the current rectangles, keep the reference names/ids/order* — which is what the tree already does.
No blind overwrite and no third layout was introduced.

`bld_e1` (Engineering Building 2), vs its own source `feat/eng2-first-floor`:

* floor G: 19 → 19 rooms, identical ordering;
* floor 1: 41 → 40 rooms — `room_103_b` disappeared because `bc9be60` merged Room 103 back into one room;
  no dangling reference to `room_103_b` remains anywhere in `viewer/`;
* floors 2 and 3 (21 and 20 rooms) were added later and have no reference counterpart.

`room_index.json`: no destination was removed versus the reference (+2 in `bld_e2`, +22 in `bld_e1`);
all 35 destinations resolve to a real room id; `buildings.json` differs only by `bld_e1.interior` being wired up;
`campus_paths.json` lost no node, door or edge (one node, `e1_mouth`, was added).

Schedule mapping: all **114** timetable rows across the three terms resolve to a `room_index` destination.
Each row carries its own building at index 7; that per-row override takes precedence over the level default —
ignoring it produces six false "Drawing Hall 3 is unknown" mismatches.

---

## F. Navigation (§8) — pre-existing defect found and bisected, **not** fixed

All 35 mapped destinations were walked end-to-end in the live app.

* **13 / 35 arrive inside their room.**
* **22 / 35 — every `bld_e1` destination — arrive but stop outside the target room.** Example: `Hall 3`
  (`rect x 166 … 183.56`) ends with the walker at `x = 159.54`, roughly 6.5 m short, standing in the lift lobby.

Bisect (identical probe, same harness):

| Revision | Destinations arriving inside |
|---|---|
| `69f8ba7` (before `bc9be60`) | **35 / 35** |
| `bc9be60` … `d374f6b` (HEAD) | 22 / 35 |
| `origin/main` `0e3eb81` | 22 / 35 |

So this is a **pre-existing regression introduced by `bc9be60`**, present on `main`, and *not* caused by this
branch's work. Investigation so far: the door portal is byte-identical before and after
(`hall_3.inside = [168.1, -3.65]` in both), `route.js` is unchanged between those commits, and collision
clearances along the corridor are effectively the same (2.86 m vs 2.81 m). The failure is consistent with the
A\* goal cell becoming unreachable so `planCollisionFreeWalk` falls back to a straight line that the character
collides with — but the exact cause was **not** isolated, so no code was changed here.

**Classification: `Not implemented` (reported, reproduced, bisected).**

I also did **not** touch the stair-landing waypoint code: the duplicate-landing reversal reported against an
older snapshot does **not** reproduce on HEAD (0 reversals across four multi-floor routes). Nothing was
"fixed" that could not be demonstrated.

---

## G. Test matrix — and proof that this branch adds no regressions

Suites were run with a plain base URL (these scripts append `?qa=1` themselves; passing
`?qa=1&quality=high` silently corrupts the `quality` parameter and invalidates the run).

| Suite | This branch | Clean `d374f6b` + repaired GLB (control) |
|---|---|---|
| `smoke_viewer.py` | **10 / 10** | 10 / 10 |
| `qa_navigation.py` | **28 / 28** | 28 / 28 |
| `qa_collision_and_ceilings.py` | 28 / 31 | 28 / 31 (identical 3 failures) |
| `qa_engineering_realism.py` | 10 / 16 | 10 / 16 (identical 6 failures) |
| `qa_room_restoration.py` | runs to completion, reports honestly | aborts at readiness gate (corrupt model) |

The failing sets are **byte-identical** between this branch and the control, so the changes in this pull
request neither fix nor worsen them:

* `GBC_B3/B4_e1_*_stairs_G_to_3_ascent` — `minDoorClear = -0.058 m` / `-0.055 m`;
* `GBC_C3_e1_north_stairs_3_to_G_descent` — `maxPen = 0.382 m`;
* six `qa_engineering_realism` checks around the floor gate, eye-level pitch and the `APPROACHING_STAIRS`
  state.

`qa_room_restoration.py` also reports 6 failures that are **stale assertions, not regressions**: it demands
`bld_e2.json` be byte-identical to the 2026-10-17 reference, which contradicts the later, deliberate
`snap_rooms_to_walls` work. The assertions should be restated as "ids + names + order must match; rectangles
may evolve", which is what section E measures and passes.

---

## H. Entrance office (§5) — still blocked

Unchanged from the local analysis and deliberately untouched: the four candidate offices cluster around the
**side** entrance (`off_s_in_w` and `off_s_in_e` both 4.70 m from it), while the rooms nearest the **main**
entrance are `cafeteria`, `stair_n`, `stair_s` and `off_n_out_e`. None of the candidates is a navigation
destination or referenced by any timetable. An A/B routing test showed 13 of 15 routes byte-identical with the
whole side cluster treated as passable, so no waypoint exclusion was justified and **no exclusion was added**.
No room was deleted, moved, renamed or re-identified. This item remains **Blocked pending owner confirmation**.

---

## Credentials

The token was used only through the local Git credential store outside the repository. No credential appears in
any file, commit, remote URL, log or screenshot in this change set; this was re-verified with a recursive scan
of the working tree before committing.

---

Pull request opened for review. Not merged. Awaiting the project owner's explicit merge authorization.
