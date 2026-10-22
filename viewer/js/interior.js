// Floor-by-floor interior cutaway for a building (see data/interiors/*.json).
// Input coordinates are local ENU metres (x = East, y = North); three.js uses x = East, z = -North, y = up.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { createFurnisher, furnishRoom, doorLeaves, roomCells } from './furniture.js';

// Floor finish per room kind, after the walk-through videos: polished beige tiles in rooms, the
// terrazzo with dark-brown border bands in corridors and lobbies, grey tiles in WCs and stairs.
// (Room types are told apart by the label colours, css .room-label.kind-*.)
const KIND_FLOOR = {
  lobby: 'terrazzo', cafe: 0xe4d6bd, stair: 0xcfc8bb, wc: 0xd6d9db, office: 0xe6dac4,
  lab: 0xe3d7c2, room: 0xe8dcc6, drawing: 0xe8dcc6, hall: 0xe3d5bd,
  lift: 0x9aa3ad, locker: 0xe9e2cf, exit: 0xcfc8bb, pending: 0xe8dcc6, service: 0xdcd3c3,
};
const LIFT = 0x9aa3ad, LOCKER = 0xe9e2cf;
const SLAB = 0.25, WALL_T = 0.2, EXT_T = 0.35;
// cream paint above a beige-marble dado with a darker cap, as on every wall in the videos
const PAINT = 0xf1e7d3, DADO = 0xcdb594, DADO_CAP = 0x8f735a, DADO_H = 1.2;

const matCache = new Map();
function mat(color) {
  if (!matCache.has(color)) matCache.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0 }));
  return matCache.get(color);
}
const glassMat = new THREE.MeshStandardMaterial({ color: 0x9fbfd3, roughness: 0.15, metalness: 0.35, transparent: true, opacity: 0.75 });

// wall segment between two ENU points, sitting on y = 0 of its floor group;
// full-height painted walls get the marble dado on both faces
function wall(ax, ay, bx, by, h, t, material) {
  const dx = bx - ax, dz = -(by - ay); const len = Math.hypot(dx, dz);
  if (len < 0.05) return null;
  const m = new THREE.Mesh(new THREE.BoxGeometry(len + t, h, t), material);
  m.position.set((ax + bx) / 2, h / 2, -(ay + by) / 2);
  m.rotation.y = -Math.atan2(dz, dx);
  m.receiveShadow = true;
  if (material === mat(PAINT) && h > 2.5) {
    const dado = new THREE.Mesh(new THREE.BoxGeometry(len + t, DADO_H, t + 0.03), mat(DADO));
    dado.position.y = -h / 2 + DADO_H / 2;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(len + t, 0.05, t + 0.05), mat(DADO_CAP));
    cap.position.y = -h / 2 + DADO_H;
    m.add(dado, cap);
  }
  return m;
}

function rectWalls(group, [x0, y0, x1, y1], h, material) {
  for (const [a, b, c, d] of [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]]) {
    const w = wall(a, b, c, d, h, WALL_T, material); if (w) group.add(w);
  }
}

// Walls of a room with a doorway (double door, 1.6 m) in its `side` wall for each of its cells
// (split rooms get one door each): the wall is split around every gap, a lintel spans the gap
// above the door height and both door leaves stand open into the room.
const DOOR_W = 1.6, DOOR_H = 2.2;
function rectWallsWithDoors(group, r, h, material, F) {
  const [x0, y0, x1, y1] = r.rect;
  const edges = { s: [x0, y0, x1, y0], e: [x1, y0, x1, y1], n: [x1, y1, x0, y1], w: [x0, y1, x0, y0] };
  const doors = roomCells(r)
    .map(([cx0, cy0, cx1, cy1]) => ({ s: [(cx0 + cx1) / 2, cy0], n: [(cx0 + cx1) / 2, cy1], e: [cx1, (cy0 + cy1) / 2], w: [cx0, (cy0 + cy1) / 2] })[r.door])
    .filter(([x, y]) => (r.door === 'n' || r.door === 's') ? Math.abs(y - (r.door === 'n' ? y1 : y0)) < 0.01 : Math.abs(x - (r.door === 'e' ? x1 : x0)) < 0.01);
  for (const [side, [a, b, c, d]] of Object.entries(edges)) {
    const gaps = side === r.door ? doors.map((at) => ({ at, width: DOOR_W })) : [];
    for (const [ax, ay, bx, by] of edgeWithGaps([a, b], [c, d], gaps)) {
      const w = wall(ax, ay, bx, by, h, WALL_T, material); if (w) group.add(w);
    }
  }
  const horiz = r.door === 'n' || r.door === 's';
  for (const at of doors) {
    const [ax, ay, bx, by] = horiz ? [at[0] - DOOR_W / 2, at[1], at[0] + DOOR_W / 2, at[1]] : [at[0], at[1] - DOOR_W / 2, at[0], at[1] + DOOR_W / 2];
    const lintel = wall(ax, ay, bx, by, h - DOOR_H, WALL_T, material);
    if (lintel) {
      lintel.position.y = DOOR_H + (h - DOOR_H) / 2; group.add(lintel);
      // glazed transom over the door (the classroom doors in the videos all have one)
      const tr = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W - 0.1, 0.5, WALL_T + 0.04), glassMat);
      tr.position.copy(lintel.position).setY(DOOR_H + 0.35); tr.rotation.copy(lintel.rotation);
      group.add(tr);
    }
    doorLeaves(F, r.door, at, DOOR_W, DOOR_H);
  }
}

// Terrazzo as in the corridors of the videos: a beige field framed by a dark-brown band, with
// brown-bordered panels repeating along a corridor every ~4 m. Drawn once per patch at its own
// aspect ratio so the band keeps a real width (~0.35 m) whatever the patch size.
function terrazzo(w, d) {
  const PX = 24;                                  // pixels per metre
  const cw = Math.max(32, Math.min(2048, Math.round(w * PX))), ch = Math.max(32, Math.min(2048, Math.round(d * PX)));
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const g = c.getContext('2d');
  const sx = cw / w, sy = ch / d;
  g.fillStyle = '#e4d3b4'; g.fillRect(0, 0, cw, ch);
  const band = (x, y, bw, bh, lw) => { g.lineWidth = lw * sx; g.strokeRect(x * sx, y * sy, bw * sx, bh * sy); };
  g.strokeStyle = '#6e5444';
  band(0.35, 0.35, w - 0.7, d - 0.7, 0.35);
  const long = w >= d, L = long ? w : d, S = long ? d : w;
  if (S > 1.6) {
    const n = Math.max(1, Math.round((L - 1) / 4));
    const step = (L - 1) / n;
    g.strokeStyle = '#7d5f4c';
    for (let i = 0; i < n; i++) {
      const a = 0.5 + i * step + 0.45, len = step - 0.9, ins = Math.min(0.9, S * 0.25);
      if (long) band(a, ins, len, d - 2 * ins, 0.28); else band(ins, a, w - 2 * ins, len, 0.28);
    }
  }
  // fine stone speckle
  for (let i = 0; i < cw * ch / 60; i++) {
    g.fillStyle = Math.random() < 0.5 ? 'rgba(120,95,70,0.18)' : 'rgba(255,255,255,0.25)';
    g.fillRect(Math.random() * cw, Math.random() * ch, 1.5, 1.5);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.35, metalness: 0.05 });
}

function floorPatch(group, [x0, y0, x1, y1], finish) {
  const material = finish === 'terrazzo' ? terrazzo(x1 - x0, y1 - y0) : new THREE.MeshStandardMaterial({ color: finish, roughness: 0.45, metalness: 0.02 });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), material);
  m.rotation.x = -Math.PI / 2;
  m.position.set((x0 + x1) / 2, 0.02, -(y0 + y1) / 2);
  m.receiveShadow = true;
  group.add(m);
}

// Windows along the exterior walls (the rooms in the videos each have a large white-framed window):
// a white frame and a glass pane set through the wall, every ~3.6 m, sill at 0.9 m.
function exteriorWindows(group, segs) {
  const frames = [], panes = [];
  for (const [ax, ay, bx, by] of segs) {
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.floor((len - 0.8) / 3.6);
    if (n < 1) continue;
    const ang = -Math.atan2(-(by - ay), bx - ax);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const p = [ax + (bx - ax) * t, ay + (by - ay) * t];
      frames.push([p, ang]); panes.push([p, ang]);
    }
  }
  const put = (list, geo, material) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, material, list.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    list.forEach(([[x, y], ang], i) => im.setMatrixAt(i, m.compose(new THREE.Vector3(x, 0.9 + 0.8, -y), q.setFromAxisAngle(up, ang), one)));
    group.add(im);
  };
  put(frames, new THREE.BoxGeometry(2.0, 1.75, EXT_T + 0.06), mat(0xf7f7f4));
  put(panes, new THREE.BoxGeometry(1.8, 1.55, EXT_T + 0.1), glassMat);
}

// A real stairwell flight pair (switchback): flight A climbs one lane to a half-landing,
// flight B climbs back along the other lane to the next floor — the way real building
// stair cores work, so a multi-storey climb reads as one continuous ascent that turns
// at every landing instead of replaying the same straight flight floor after floor.
// The layout is shared with route.js (stairProfile) so the walked path follows the drawn
// treads exactly: `steps` = drawn treads, `walk` = the exact walked points (treads +
// half-landing crossing), `flights`/`landings` describe the geometry for rails/platforms.
// Entry and every floor arrival happen at the along1 end, where the floor door sits.
export function stairProfile(rect, rise) {
  const [x0, y0, x1, y1] = rect;
  const alongX = (x1 - x0) >= (y1 - y0);
  const along0 = alongX ? x0 : y0, along1 = alongX ? x1 : y1;
  const cross0 = alongX ? y0 : x0, cross1 = alongX ? y1 : x1;
  const L = along1 - along0, W = cross1 - cross0;
  const landingDepth = Math.min(1.8, L * 0.2);              // west half-landing
  const runLen = L - landingDepth;                          // horizontal run of one flight
  const nF = Math.max(4, Math.round(Math.max(8, Math.round(Math.abs(rise) / 0.22)) / 2)); // treads per flight (~22 cm rise each)
  const n = nF * 2;
  const run = runLen / nF;
  const width = W * 0.45;                                   // lane width
  const laneA = cross0 + width / 2 + 0.3;                   // lane of flight A (climbs along1 → along0)
  const laneB = cross1 - width / 2 - 0.3;                   // lane of flight B (climbs back along0 → along1)
  const stepRise = rise / n, half = rise / 2;
  const P = (along, cross, h, land) => alongX
    ? { x: along, y: cross, h, ...(land ? { land: true } : {}) }
    : { x: cross, y: along, h, ...(land ? { land: true } : {}) };
  const steps = [], walk = [];
  for (let i = 0; i < nF; i++) {                            // flight A: from the door end, up to the half-landing
    const p = P(along1 - run * (i + 0.5), laneA, stepRise * (i + 1));
    steps.push(p); walk.push(p);
  }
  walk.push(P(along0 + landingDepth / 2, laneA, half, true));   // cross the half-landing (the turn)
  walk.push(P(along0 + landingDepth / 2, laneB, half, true));
  for (let j = 0; j < nF; j++) {                            // flight B: back above, up to the next floor's door
    const p = P(along0 + landingDepth + run * (j + 0.5), laneB, half + stepRise * (j + 1));
    steps.push(p); walk.push(p);
  }
  const landings = [{ alongC: along0 + landingDepth / 2, crossC: (cross0 + cross1) / 2, alongSize: landingDepth, crossSize: (laneB - laneA) + width, h: half }];
  const flights = [
    { from: along1, to: along0 + landingDepth, cross: laneA, hFrom: 0, hTo: half },
    { from: along0 + landingDepth, to: along1, cross: laneB, hFrom: half, hTo: rise },
  ];
  return { steps, walk, flights, landings, alongX, n, run, width, laneA, laneB, landingDepth };
}

function stairs(group, rect, rise) {
  const prof = stairProfile(rect, rise);
  const { alongX, run, width } = prof;
  for (const s of prof.steps) {
    const tread = new THREE.Mesh(
      new THREE.BoxGeometry(alongX ? run : width, Math.abs(s.h), alongX ? width : run),
      mat(0xcfc6b6)
    );
    tread.position.set(s.x, s.h / 2, -s.y); tread.receiveShadow = true;
    group.add(tread);
  }
  // half-landing platform the turn is walked on
  for (const l of prof.landings) {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(alongX ? l.alongSize : l.crossSize, Math.abs(l.h), alongX ? l.crossSize : l.alongSize),
      mat(0xcfc6b6)
    );
    m.position.set(alongX ? l.alongC : l.crossC, l.h / 2, -(alongX ? l.crossC : l.alongC));
    m.receiveShadow = true;
    group.add(m);
  }
  // handrails on the open (well) side of each flight, with two posts per flight
  const railMat = mat(0x46525f);
  const [x0, y0, x1, y1] = rect;
  const cross0 = alongX ? y0 : x0, cross1 = alongX ? y1 : x1, midCross = (cross0 + cross1) / 2;
  const toXYZ = (along, cross, h) => alongX ? [along, h, -cross] : [cross, h, -along];
  for (const f of prof.flights) {
    const len = Math.abs(f.to - f.from), dh = f.hTo - f.hFrom;
    // the rail stops short of both ends (as real handrails do) so the walker never
    // crosses it when turning on the half-landing or passing the floor door
    const inset = Math.min(0.9, len * 0.15), rLen = len - 2 * inset;
    const slopeLen = Math.hypot(rLen, dh * (rLen / len));
    const hAtMin = f.from < f.to ? f.hFrom : f.hTo, hAtMax = f.from < f.to ? f.hTo : f.hFrom;
    const railAng = Math.atan2(hAtMax - hAtMin, len);       // slope as the along axis increases
    const cross = f.cross + (f.cross < midCross ? 1 : -1) * (width / 2 - 0.05);
    const mid = (f.from + f.to) / 2;
    const rail = new THREE.Mesh(
      alongX ? new THREE.BoxGeometry(slopeLen, 0.07, 0.07) : new THREE.BoxGeometry(0.07, 0.07, slopeLen),
      railMat
    );
    rail.position.set(...toXYZ(mid, cross, (f.hFrom + f.hTo) / 2 + 0.95));
    if (alongX) rail.rotation.z = railAng; else rail.rotation.x = railAng;
    group.add(rail);
    for (const fr of [0.25, 0.75]) {
      const along = Math.min(f.from, f.to) + len * fr;
      const hSurf = hAtMin + (hAtMax - hAtMin) * fr;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.95, 8), railMat);
      post.position.set(...toXYZ(along, cross, hSurf + 0.475));
      group.add(post);
    }
  }
}

function label(text_en, text_ar, cls) {
  const el = document.createElement('div');
  // one short line in Arabic (the English name is in the tooltip), a coloured edge shows the room type
  el.className = 'room-label' + (cls ? ' ' + cls : '');
  el.lang = 'ar'; el.dir = 'rtl';
  el.textContent = text_ar || text_en;
  if (text_en && text_en !== el.textContent) el.title = text_en;
  return new CSS2DObject(el);
}

// The sign plate over a stairwell door ("الدور الأول"…). Deliberately NOT a room-label:
// room labels are hidden during the guided tour, and this plate must stay readable while
// climbing — it is how the student sees which floor he has reached.
function doorSign(text_en, text_ar) {
  const el = document.createElement('div');
  el.className = 'door-sign';
  el.lang = 'ar'; el.dir = 'rtl';
  el.textContent = text_ar || text_en;
  if (text_en && text_en !== el.textContent) el.title = text_en;
  return new CSS2DObject(el);
}

// Walls of a stair room, with a real doorway in the door-side wall (the along1 end, where
// every floor is entered and left): a gap in the wall, a lintel above it, the door panel
// standing OPEN (folded back against the inside of the wall) with a handle, and the
// floor-name sign plate over the door. Returns the sign so the caller can register it
// with the floor's labels (shown only while that floor is the current one).
function stairDoor(group, rect, h, wallMat, floorEn, floorAr) {
  const [x0, y0, x1, y1] = rect;
  const alongX = (x1 - x0) >= (y1 - y0);
  const along0 = alongX ? x0 : y0, along1 = alongX ? x1 : y1;
  const cross0 = alongX ? y0 : x0, cross1 = alongX ? y1 : x1;
  const mid = (cross0 + cross1) / 2;
  const doorW = 1.15, doorH = 2.2;
  const pt = (along, cross) => alongX ? [along, cross] : [cross, along];
  const addWall = (a, b) => { const w = wall(a[0], a[1], b[0], b[1], h, WALL_T, wallMat); if (w) group.add(w); return w; };
  addWall(pt(along0, cross0), pt(along0, cross1));                 // far end
  addWall(pt(along0, cross0), pt(along1, cross0));                 // sides
  addWall(pt(along0, cross1), pt(along1, cross1));
  addWall(pt(along1, cross0), pt(along1, mid - doorW / 2));        // door wall, split around the doorway
  addWall(pt(along1, mid + doorW / 2), pt(along1, cross1));
  const [la, lb] = [pt(along1, mid - doorW / 2), pt(along1, mid + doorW / 2)];
  const lintel = wall(la[0], la[1], lb[0], lb[1], h - doorH, WALL_T, wallMat);
  if (lintel) { lintel.position.y = doorH + (h - doorH) / 2; group.add(lintel); }
  // the open door panel, hinged at the cross1-side jamb, folded back inside the stairwell
  const hinge = pt(along1, mid + doorW / 2);
  const door = new THREE.Group(); door.name = 'floor-door';
  door.position.set(hinge[0], 0, -hinge[1]);
  const panel = new THREE.Mesh(new THREE.BoxGeometry(doorW, doorH, 0.06), mat(0x8a6742));
  panel.position.set(doorW / 2, doorH / 2, 0); panel.castShadow = true;
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.045, 0.045), mat(0x333c47));
  handle.position.set(doorW - 0.14, 1.02, 0.07);
  door.add(panel, handle);
  // local +X runs from hinge to free edge: rotate from "closed across the gap" to fully open inside
  door.rotation.y = alongX ? Math.PI * 0.58 : -0.25;
  group.add(door);
  // the floor-name sign plate over the door
  const sign = doorSign(floorEn, floorAr);
  const sp = pt(along1 + 0.45, mid);
  sign.position.set(sp[0], doorH + 0.42, -sp[1]);
  group.add(sign);
  return sign;
}

// split exterior edge a->b around entrance gaps that lie on it
function edgeWithGaps(a, b, gaps) {
  const dx = b[0] - a[0], dy = b[1] - a[1]; const len = Math.hypot(dx, dy);
  const cuts = [];
  for (const g of gaps) {
    const t = ((g.at[0] - a[0]) * dx + (g.at[1] - a[1]) * dy) / (len * len);
    const px = a[0] + t * dx, py = a[1] + t * dy;
    if (t > 0 && t < 1 && Math.hypot(px - g.at[0], py - g.at[1]) < 1) {
      const half = g.width / 2 / len; cuts.push([Math.max(0, t - half), Math.min(1, t + half)]);
    }
  }
  cuts.sort((p, q) => p[0] - q[0]);
  const segs = []; let s = 0;
  for (const [c0, c1] of cuts) { if (c0 > s) segs.push([s, c0]); s = c1; }
  if (s < 1) segs.push([s, 1]);
  return segs.map(([t0, t1]) => [a[0] + dx * t0, a[1] + dy * t0, a[0] + dx * t1, a[1] + dy * t1]);
}

export function buildInterior(data) {
  const root = new THREE.Group(); root.name = `interior_${data.building_id}`;
  const h = data.wall_height || 3;
  const shape = new THREE.Shape(data.footprint.map(([x, y]) => new THREE.Vector2(x, y)));
  const slabGeo = new THREE.ExtrudeGeometry(shape, { depth: SLAB, bevelEnabled: false });
  slabGeo.rotateX(-Math.PI / 2);   // (E, N, z) -> (E, z, -N)

  const floors = data.floors.map((f, fi) => {
    const g = new THREE.Group(); g.name = `floor_${f.id}`; g.position.y = f.level;
    // rooms of kind "void" are holes in this floor's slab (double-height space), fenced by a railing
    const voids = f.rooms.filter((r) => r.kind === 'void');
    let geo = slabGeo;
    if (voids.length) {
      const s = new THREE.Shape(data.footprint.map(([x, y]) => new THREE.Vector2(x, y)));
      for (const { rect: [x0, y0, x1, y1] } of voids) {
        s.holes.push(new THREE.Path([new THREE.Vector2(x0, y0), new THREE.Vector2(x0, y1), new THREE.Vector2(x1, y1), new THREE.Vector2(x1, y0)]));
      }
      geo = new THREE.ExtrudeGeometry(s, { depth: SLAB, bevelEnabled: false }); geo.rotateX(-Math.PI / 2);
    }
    const slab = new THREE.Mesh(geo, mat(0xece6da)); slab.position.y = -SLAB; slab.receiveShadow = true; g.add(slab);

    const fp = data.footprint;
    const extSegs = [];
    for (let i = 0; i < fp.length; i++) {
      for (const seg of edgeWithGaps(fp[i], fp[(i + 1) % fp.length], f.entrances || [])) {
        const w = wall(...seg, h, EXT_T, mat(PAINT)); if (w) { g.add(w); extSegs.push(seg); }
      }
    }
    exteriorWindows(g, extSegs);

    const labels = [];
    const wallMat = mat(PAINT);
    const furniture = createFurnisher();
    for (const r of f.rooms) {
      const [x0, y0, x1, y1] = r.rect;
      if (r.kind === 'void') rectWalls(g, r.rect, 1.1, mat(0xb8bcc2));   // railing
      else floorPatch(g, r.rect, KIND_FLOOR[r.kind] ?? KIND_FLOOR.room);
      if (!r.open && r.kind !== 'void') {
        // stairwell rooms get a real open door named for their floor, instead of a blank wall
        if (r.kind === 'stair') labels.push(stairDoor(g, r.rect, h, wallMat, f.name_en, f.name_ar));
        else if (r.door) rectWallsWithDoors(g, r, h, wallMat, furniture);
        else rectWalls(g, r.rect, h, wallMat);
      }
      furnishRoom(furniture, r);
      if (r.split > 1) {
        const alongX = (x1 - x0) >= (y1 - y0);
        for (let k = 1; k < r.split; k++) {
          const w = alongX
            ? wall(x0 + (x1 - x0) * k / r.split, y0, x0 + (x1 - x0) * k / r.split, y1, h, WALL_T, wallMat)
            : wall(x0, y0 + (y1 - y0) * k / r.split, x1, y0 + (y1 - y0) * k / r.split, h, WALL_T, wallMat);
          if (w) g.add(w);
        }
      }
      if (r.kind === 'stair') {
        // the flight rises to the next floor's real level (architecturally consistent with the model)
        const rise = fi < data.floors.length - 1
          ? data.floors[fi + 1].level - f.level
          : (data.floors.length > 1 ? data.floors[1].level - data.floors[0].level : h * 0.85);
        stairs(g, r.rect, rise);
      }
      if (r.kind === 'locker' || r.kind === 'lift') {   // solid blocks: locker rows, lift shafts
        const bh = r.kind === 'locker' ? 1.8 : h;
        const b = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, bh, y1 - y0), mat(r.kind === 'locker' ? LOCKER : LIFT));
        b.position.set((x0 + x1) / 2, bh / 2, -(y0 + y1) / 2); b.receiveShadow = true; g.add(b);
      }
      if (r.nolabel) continue;
      const lab = label(r.name_en, r.name_ar, `kind-${r.kind}`);
      lab.position.set((x0 + x1) / 2, h + 0.6, -(y0 + y1) / 2);
      g.add(lab); labels.push(lab);
    }
    for (const e of f.entrances || []) {
      const lab = label(e.name_en, e.name_ar, 'entrance');
      const [ox, oy] = e.label_offset || [-3, 0];   // default: outside a west-facing door
      lab.position.set(e.at[0] + ox, 1.5, -(e.at[1] + oy));
      g.add(lab); labels.push(lab);
    }
    furniture.build(g);
    root.add(g);
    return { id: f.id, name_en: f.name_en, name_ar: f.name_ar, level: f.level, group: g, labels };
  });

  // show the chosen floor and the ones below it; upper floors are removed so the cut is visible
  function setFloor(idx) {
    floors.forEach((f, i) => {
      f.group.visible = i <= idx;
      for (const l of f.labels) l.visible = i === idx;
    });
  }

  return { group: root, floors, setFloor };
}
