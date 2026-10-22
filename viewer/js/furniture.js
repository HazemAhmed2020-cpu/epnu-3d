// Procedural furniture for interior rooms (see interior.js): classrooms, labs, study halls,
// lecture halls, WCs, offices, cafeteria and lobbies are filled with their basic contents
// so a room reads as what it is. Everything is built from scaled unit boxes and drawn as one
// InstancedMesh per colour per floor, so a fully furnished floor costs only a few draw calls.
// Input coordinates are local ENU metres (x = East, y = North); three.js uses x = East, z = -North, y = up.
import * as THREE from 'three';

const C = {
  wood: 0xd8c4a0, metal: 0x5b636e, chair: 0x2d3138, board: 0xf4f6f8, frame: 0x8a9099,
  screen: 0x1e2328, bench: 0xe6e0d4, partition: 0xb9c6d1, sink: 0xe8e4dc, cabinet: 0xcfd5db,
  plant: 0x4f8f4a, pot: 0x8c6a4f, sofa: 0x55708f, counter: 0xb08a5e, door: 0xd9c8a2, rug: 0x9a8a72, glass: 0x8fb0c4,
};
const unit = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);   // base at y = 0
const matCache = new Map();
const mat = (c) => {
  if (!matCache.has(c)) matCache.set(c, new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, metalness: c === C.metal ? 0.4 : 0 }));
  return matCache.get(c);
};

/** Collects boxes (ENU centre, base height, size) per colour, then builds the instanced meshes. */
export function createFurnisher() {
  const boxes = new Map();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
  function box(color, cx, cy, h0, sx, sy, sz) {
    if (!boxes.has(color)) boxes.set(color, []);
    boxes.get(color).push([cx, cy, h0, sx, sy, sz]);
  }
  function build(group) {
    for (const [color, list] of boxes) {
      const im = new THREE.InstancedMesh(unit, mat(color), list.length);
      list.forEach(([cx, cy, h0, sx, sy, sz], i) => {
        im.setMatrixAt(i, m.compose(p.set(cx, h0, -cy), q, s.set(sx, sz, sy)));
      });
      im.castShadow = true; im.receiveShadow = true; im.name = 'furniture';
      group.add(im);
    }
  }
  return { box, build };
}

// A facing direction as unit vectors in ENU: f = forward (where a seated person looks), r = to their right.
const DIR = {
  n: { f: [0, 1], r: [1, 0] }, s: { f: [0, -1], r: [-1, 0] },
  e: { f: [1, 0], r: [0, -1] }, w: { f: [-1, 0], r: [0, 1] },
};
const OPP = { n: 's', s: 'n', e: 'w', w: 'e' };

/** Local frame of a rect seen from a viewer facing `front`: u runs back→front, v left→right. */
function frame([x0, y0, x1, y1], front) {
  const d = DIR[front];
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const depth = d.f[0] ? x1 - x0 : y1 - y0, width = d.f[0] ? y1 - y0 : x1 - x0;
  // (u, v) from the rect centre -> ENU point
  const at = (u, v) => [cx + d.f[0] * u + d.r[0] * v, cy + d.f[1] * u + d.r[1] * v];
  // sizes along (u, v) -> ENU (sx, sy)
  const size = (su, sv) => d.f[0] ? [su, sv] : [sv, su];
  return { at, size, depth, width, front };
}

function put(F, fr, color, u, v, h0, su, sv, sz) {
  const [x, y] = fr.at(u, v); const [sx, sy] = fr.size(su, sv);
  F.box(color, x, y, h0, sx, sy, sz);
}

function table(F, fr, u, v, su, sv, h = 0.74) {
  put(F, fr, C.wood, u, v, h - 0.04, su, sv, 0.04);
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    put(F, fr, C.metal, u + a * (su / 2 - 0.05), v + b * (sv / 2 - 0.05), 0, 0.04, 0.04, h - 0.04);
  }
}

/** Chair at (u, v) whose sitter faces +u (`back` = -1) or -u (`back` = 1). */
function chair(F, fr, u, v, back = -1) {
  put(F, fr, C.chair, u, v, 0.43, 0.44, 0.44, 0.05);
  put(F, fr, C.chair, u + back * 0.2, v, 0.48, 0.04, 0.42, 0.45);
  put(F, fr, C.metal, u, v, 0, 0.36, 0.36, 0.43);   // sled base, read as legs from a distance
}

function board(F, fr, wide = 3.6) {
  const u = fr.depth / 2 - 0.08;
  put(F, fr, C.frame, u, 0, 0.85, 0.06, wide + 0.1, 1.35);
  put(F, fr, C.board, u - 0.04, 0, 0.9, 0.04, wide, 1.25);
}

function teacherDesk(F, fr) {
  const u = fr.depth / 2 - 1.3;
  table(F, fr, u, -fr.width / 4, 0.7, 1.5);
  chair(F, fr, u + 0.6, -fr.width / 4, 1);
}

/** Rows of student desk + chair pairs facing the front, with a centre aisle. */
function classroom(F, fr) {
  board(F, fr, Math.min(4, fr.width - 1.5));
  teacherDesk(F, fr);
  const uFront = fr.depth / 2 - 2.5, uBack = -fr.depth / 2 + 0.9;
  const vMax = fr.width / 2 - 0.6;
  for (let u = uFront; u >= uBack; u -= 1.25) {
    for (const side of [-1, 1]) {
      for (let v = 0.9; v + 0.55 <= vMax; v += 1.3) {
        table(F, fr, u, side * (v + 0.55), 0.55, 1.1);
        chair(F, fr, u - 0.55, side * (v + 0.3), -1);
        chair(F, fr, u - 0.55, side * (v + 0.8), -1);
      }
    }
  }
}

/** Computer lab: benches with monitors along both side walls and a double island in the middle. */
function lab(F, fr) {
  board(F, fr, Math.min(3.2, fr.width - 2));
  teacherDesk(F, fr);
  const u0 = -fr.depth / 2 + 0.8, u1 = fr.depth / 2 - 2.4;
  const pcs = (u, v, facingV) => {   // monitor + tower + chair at one seat; facingV = side the user looks to
    put(F, fr, C.screen, u, v + facingV * 0.18, 0.74, 0.5, 0.05, 0.34);
    put(F, fr, C.screen, u + 0.3, v + facingV * 0.05, 0, 0.2, 0.42, 0.42);
    put(F, fr, C.chair, u, v - facingV * 0.45, 0.43, 0.44, 0.44, 0.05);
    put(F, fr, C.chair, u, v - facingV * 0.66, 0.48, 0.42, 0.04, 0.45);
    put(F, fr, C.metal, u, v - facingV * 0.45, 0, 0.36, 0.36, 0.43);
  };
  const len = u1 - u0;
  if (len < 1.5) return;
  for (const side of [-1, 1]) {      // wall benches: users face the side wall
    const v = side * (fr.width / 2 - 0.45);
    table(F, fr, (u0 + u1) / 2, v, len, 0.7);
    for (let u = u0 + 0.6; u <= u1 - 0.5; u += 1.1) pcs(u, v, side);
  }
  if (fr.width > 6) {                // centre island, back to back
    table(F, fr, (u0 + u1) / 2, 0, len - 1, 1.4);
    for (let u = u0 + 1.1; u <= u1 - 1; u += 1.1) { pcs(u, 0.35, -1); pcs(u, -0.35, 1); }
  }
}

/** Study / drawing hall: long shared tables with chairs on both sides (as in the walk-through video). */
function studyHall(F, fr) {
  const u0 = -fr.depth / 2 + 1.4, u1 = fr.depth / 2 - 1.4;
  const v0 = -fr.width / 2 + 1.2, v1 = fr.width / 2 - 1.2;
  for (let u = u0 + 0.9; u <= u1 - 0.9; u += 2.6) {
    for (let v = v0 + 1.2; v <= v1 - 1.2; v += 3.0) {
      table(F, fr, u, v, 0.9, 2.4);
      for (const dv of [-0.6, 0.6]) { chair(F, fr, u - 0.75, v + dv, -1); chair(F, fr, u + 0.75, v + dv, 1); }
    }
  }
}

/** Lecture / meeting hall: lectern, screen and rows of fixed bench desks. */
function hall(F, fr) {
  const u = fr.depth / 2 - 0.08;
  put(F, fr, C.board, u, 0, 1.1, 0.05, Math.min(4.5, fr.width - 1.5), 1.9);
  put(F, fr, C.counter, fr.depth / 2 - 1.4, fr.width / 2 - 1.4, 0, 0.6, 0.7, 1.1);
  for (let r = fr.depth / 2 - 3; r >= -fr.depth / 2 + 0.9; r -= 1.1) {
    const w = fr.width - 2.2;
    put(F, fr, C.wood, r, 0, 0.72, 0.45, w, 0.04);
    put(F, fr, C.metal, r - 0.05, 0, 0, 0.05, w, 0.72);
    for (let v = -w / 2 + 0.35; v <= w / 2 - 0.3; v += 0.6) {
      put(F, fr, C.chair, r - 0.45, v, 0.43, 0.42, 0.46, 0.05);
      put(F, fr, C.chair, r - 0.66, v, 0.48, 0.04, 0.46, 0.42);
    }
  }
}

/** WC: a row of cubicles along the back wall, a vanity with basins along the front wall. */
function wc(F, fr) {
  const back = -fr.depth / 2;
  const n = Math.max(2, Math.floor((fr.width - 0.4) / 1.0));
  const w = (fr.width - 0.4) / n;
  for (let i = 0; i <= n; i++) put(F, fr, C.partition, back + 0.8, -fr.width / 2 + 0.2 + i * w, 0.15, 1.5, 0.04, 1.85);
  for (let i = 0; i < n; i++) {
    const v = -fr.width / 2 + 0.2 + (i + 0.5) * w;
    put(F, fr, C.partition, back + 1.55, v, 0.15, 0.04, w - 0.75, 1.85);   // cubicle front, door left open
    put(F, fr, C.sink, back + 0.3, v, 0, 0.6, 0.38, 0.42);                  // toilet
  }
  if (fr.depth > 3.6) {
    put(F, fr, C.sink, -back - 0.3, 0, 0.82, 0.55, fr.width * 0.6, 0.08);
    for (let v = -fr.width * 0.25; v <= fr.width * 0.25 + 0.01; v += fr.width * 0.25) {
      put(F, fr, C.frame, -back - 0.05, v, 1.2, 0.03, 0.7, 0.8);           // mirror
    }
  }
}

function office(F, fr) {
  // desk towards the far wall, the occupant behind it facing the door, two visitor chairs in front
  const u = fr.depth / 2 - 1.8;
  table(F, fr, u, 0, 0.8, 1.6);
  chair(F, fr, u + 0.65, 0, 1);
  chair(F, fr, u - 0.75, -0.5, -1); chair(F, fr, u - 0.75, 0.5, -1);
  put(F, fr, C.cabinet, fr.depth / 2 - 0.3, fr.width / 2 - 0.7, 0, 0.45, 1.0, 1.9);
  put(F, fr, C.cabinet, fr.depth / 2 - 0.3, -fr.width / 2 + 0.7, 0, 0.45, 1.0, 1.9);
  put(F, fr, C.plant, -fr.depth / 2 + 0.4, -fr.width / 2 + 0.4, 0.4, 0.35, 0.35, 0.6);
  put(F, fr, C.pot, -fr.depth / 2 + 0.4, -fr.width / 2 + 0.4, 0, 0.3, 0.3, 0.4);
}

function cafe(F, fr) {
  put(F, fr, C.counter, fr.depth / 2 - 0.6, 0, 0, 0.7, fr.width * 0.6, 1.05);
  put(F, fr, C.wood, fr.depth / 2 - 0.6, 0, 1.05, 0.8, fr.width * 0.6 + 0.1, 0.04);
  put(F, fr, C.cabinet, fr.depth / 2 - 0.25, 0, 1.0, 0.4, fr.width * 0.5, 1.4);
  for (let u = -fr.depth / 2 + 1.3; u <= fr.depth / 2 - 2.4; u += 1.9) {
    for (let v = -fr.width / 2 + 1.3; v <= fr.width / 2 - 1.2; v += 2.0) {
      table(F, fr, u, v, 0.8, 0.8);
      chair(F, fr, u - 0.65, v, -1); chair(F, fr, u + 0.65, v, 1);
    }
  }
}

function lobby(F, fr, desk) {
  if (desk) {   // reception / security desk against the `desk` wall, facing into the lobby
    const u = fr.depth / 2 - 1.6;
    put(F, fr, C.counter, u, 0, 0, 0.6, 3.2, 1.1);
    put(F, fr, C.wood, u, 0, 1.1, 0.75, 3.3, 0.05);
    chair(F, fr, u + 0.75, -0.6, 1); chair(F, fr, u + 0.75, 0.6, 1);
    // waiting benches and plants
    for (const side of [-1, 1]) {
      put(F, fr, C.sofa, -fr.depth / 4, side * (fr.width / 2 - 0.5), 0.0, 2.0, 0.6, 0.45);
      put(F, fr, C.sofa, -fr.depth / 4, side * (fr.width / 2 - 0.22), 0.45, 2.0, 0.12, 0.4);
      put(F, fr, C.pot, fr.depth / 2 - 0.5, side * (fr.width / 2 - 0.5), 0, 0.45, 0.45, 0.45);
      put(F, fr, C.plant, fr.depth / 2 - 0.5, side * (fr.width / 2 - 0.5), 0.45, 0.6, 0.6, 0.9);
    }
    put(F, fr, C.rug, 0, 0, 0.005, fr.depth * 0.35, fr.width * 0.3, 0.01);
  }
}

function service(F, fr, r) {
  if (/prayer|مصل/i.test(`${r.name_en} ${r.name_ar}`)) {   // carpeted prayer room with shoe racks by the door
    put(F, fr, C.rug, 0, 0, 0.005, fr.depth - 1.6, fr.width - 0.6, 0.02);
    put(F, fr, C.cabinet, -fr.depth / 2 + 0.3, 0, 0, 0.35, Math.min(3, fr.width - 1), 1.0);
    return;
  }
  for (let v = -fr.width / 2 + 0.6; v <= fr.width / 2 - 0.6; v += 1.4) {
    put(F, fr, C.cabinet, -fr.depth / 2 + 0.35, v, 0, 0.6, 1.2, 2.0);
  }
}

/** The cells of a room ("split" rooms are n equal rooms side by side along the long axis). */
export function roomCells(r) {
  const [x0, y0, x1, y1] = r.rect; const n = r.split || 1;
  const alongX = (x1 - x0) >= (y1 - y0);
  return Array.from({ length: n }, (_, k) => alongX
    ? [x0 + (x1 - x0) * k / n, y0, x0 + (x1 - x0) * (k + 1) / n, y1]
    : [x0, y0 + (y1 - y0) * k / n, x1, y0 + (y1 - y0) * (k + 1) / n]);
}

/** Facing of the seats in a cell: the room's `front`, else away from its door's side, else along the long axis. */
function frontOf(r, cell) {
  if (r.front) return r.front;
  const [x0, y0, x1, y1] = cell;
  if (r.door && (r.kind === 'wc' || r.kind === 'office' || r.kind === 'cafe' || r.kind === 'service')) return OPP[r.door];
  return (x1 - x0) >= (y1 - y0) ? 'w' : 's';
}

const BY_KIND = { room: classroom, lab, drawing: studyHall, hall, wc, office, cafe };

/** Adds the contents of room `r` to the furnisher. */
export function furnishRoom(F, r) {
  if (r.kind === 'lobby') {
    if (r.desk) lobby(F, frame(r.rect, r.desk), true);
    if (r.tables) studyHall(F, frame(r.rect, 'e'));   // open hall with study tables (the video's first hall)
    return;
  }
  if (r.kind === 'locker') {   // door seams and handles on the locker row, both faces
    const [x0, y0, x1, y1] = r.rect; const alongX = (x1 - x0) >= (y1 - y0);
    const len = alongX ? x1 - x0 : y1 - y0, depth = alongX ? y1 - y0 : x1 - x0;
    for (let a = 0.45; a < len; a += 0.45) {
      const [cx, cy] = alongX ? [x0 + a, (y0 + y1) / 2] : [(x0 + x1) / 2, y0 + a];
      F.box(C.frame, cx, cy, 0.05, alongX ? 0.02 : depth + 0.02, alongX ? depth + 0.02 : 0.02, 1.75);
      F.box(C.metal, cx - (alongX ? 0.1 : 0), cy - (alongX ? 0 : 0.1), 1.0, alongX ? 0.03 : depth + 0.04, alongX ? depth + 0.04 : 0.03, 0.12);
    }
    return;
  }
  const fill = r.kind === 'service' ? (Fu, fr) => service(Fu, fr, r) : BY_KIND[r.kind];
  if (!fill) return;
  for (const cell of roomCells(r)) {
    const fr = frame(cell, frontOf(r, cell));
    // keep 2.5 m clear behind a door so the doorway is never blocked by a desk
    if (fr.depth < 2.5 || fr.width < 2.5) continue;
    fill(F, fr);
  }
}

/** The open door leaves of a room doorway (double door, both leaves swung into the room). */
export function doorLeaves(F, side, at, width = 1.6, h = 2.2) {
  const leaf = width / 2;
  const inward = { n: [0, -1], s: [0, 1], e: [-1, 0], w: [1, 0] }[side];
  const along = side === 'n' || side === 's' ? [1, 0] : [0, 1];
  for (const k of [-1, 1]) {
    const hx = at[0] + along[0] * k * width / 2, hy = at[1] + along[1] * k * width / 2;
    const cx = hx + inward[0] * leaf / 2 - along[0] * k * 0.04, cy = hy + inward[1] * leaf / 2 - along[1] * k * 0.04;
    const sx = inward[0] ? leaf : 0.05, sy = inward[1] ? leaf : 0.05;
    F.box(C.door, cx, cy, 0, sx, sy, h);
    // the narrow glass slit and the handle of each leaf
    F.box(C.glass, cx, cy, 0.9, inward[0] ? 0.14 : 0.07, inward[1] ? 0.14 : 0.07, 1.0);
    F.box(C.metal, cx + inward[0] * 0.25, cy + inward[1] * 0.25, 1.0, inward[0] ? 0.12 : 0.09, inward[1] ? 0.12 : 0.09, 0.03);
  }
}
