// User-supplied, skinned GLB avatar. +Y up, +Z travel direction, metres.
// The navigation root remains owned by tour.js; the asset's in-place clips never move the route.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';

export const WALKER_SPEC = {
  height: 1.75, // match the existing navigation capsule and door/stair clearance
  strideLength: 0.67 * 1.5666667222976685 / 2,
  stairStepRun: 0.42,
};
const MODEL_URL = new URL('../models/character/Character_3D.glb?v=tour-building-checkpoint-r29-20261031', import.meta.url).href;
let assetPromise;
let sourceAsset;
export function loadWalkerAsset() {
  if (!assetPromise) {
    assetPromise = new GLTFLoader().loadAsync(MODEL_URL).then(gltf => {
      if (!gltf.animations.find(c => c.name === 'Walk') || !gltf.animations.find(c => c.name === 'Idle')) {
        throw new Error('The character model is missing its Walk or Idle animation.');
      }
      sourceAsset = gltf;
      return gltf;
    }).catch(error => { assetPromise = null; throw error; });
  }
  return assetPromise;
}

export function createWalkerFigure(customSpec = {}) {
  if (!sourceAsset) throw new Error('Load the character asset before creating the tour.');
  const S = { ...WALKER_SPEC, ...customSpec };
  const group = new THREE.Group();
  group.name = 'walker-figure';
  const model = cloneSkeleton(sourceAsset.scene);
  model.name = 'user-character-glb';
  model.scale.setScalar(S.height / 1.82);
  group.add(model);
  const meshes = [];
  model.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    // Animated skin bounds must never cull a visible character at a stair or camera turn.
    o.frustumCulled = false;
    meshes.push(o);
  });

  const mixer = new THREE.AnimationMixer(model);
  const walkClip = sourceAsset.animations.find(c => c.name === 'Walk');
  const idleClip = sourceAsset.animations.find(c => c.name === 'Idle');
  const walk = mixer.clipAction(walkClip).play();
  const idle = mixer.clipAction(idleClip).play();
  walk.setEffectiveWeight(0);
  idle.setEffectiveWeight(1);
  mixer.update(0);

  const halo = new THREE.Mesh(
    new THREE.RingGeometry(0.33, 0.41, 48),
    new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.72, depthWrite: false, side: THREE.DoubleSide }),
  );
  halo.name = 'walker-route-halo';
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.012;
  group.add(halo);

  // Sample only the sole/foot vertices for precise grounding (not the entire face/body each frame).
  const footSamples = meshes.map(mesh => {
    const p = mesh.geometry.getAttribute('position'), indices = [];
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.18) indices.push(i);
    return { mesh, indices };
  }).filter(x => x.indices.length);
  const inverseRoot = new THREE.Matrix4(), meshToRoot = new THREE.Matrix4(), v = new THREE.Vector3();
  const telemetry = {
    asset: 'models/character/Character_3D.glb', loaded: true,
    clip: 'Idle', minFootY: 0, leftFootY: 0, rightFootY: 0,
    phase: 0, walkBlend: 0, blend: 0, stairBlend: 0,
    distanceWalked: 0, cadenceHz: 0, stanceFoot: 'double',
  };
  let blend = 0, distance = 0, walkTime = 0, idleTime = 0, haloClock = 0;

  function groundFeet() {
    model.position.y = 0;
    group.updateWorldMatrix(true, false);
    // SkinnedMesh.updateMatrixWorld also refreshes its attached bind-matrix inverse.
    model.updateMatrixWorld(true);
    inverseRoot.copy(group.matrixWorld).invert();
    let min = Infinity, left = Infinity, right = Infinity;
    for (const { mesh, indices } of footSamples) {
      meshToRoot.copy(inverseRoot).multiply(mesh.matrixWorld);
      for (const index of indices) {
        mesh.getVertexPosition(index, v).applyMatrix4(meshToRoot);
        min = Math.min(min, v.y);
        if (v.x >= 0) left = Math.min(left, v.y); else right = Math.min(right, v.y);
      }
    }
    if (!Number.isFinite(min)) return;
    model.position.y = -min;
    telemetry.leftFootY = Number.isFinite(left) ? +(left - min).toFixed(4) : 0;
    telemetry.rightFootY = Number.isFinite(right) ? +(right - min).toFixed(4) : 0;
    telemetry.minFootY = 0;
    telemetry.stanceFoot = blend < 0.08 ? 'double' : telemetry.leftFootY <= telemetry.rightFootY ? 'left' : 'right';
    model.updateMatrixWorld(true);
  }

  function update(dt, speedOrOpts = 0) {
    dt = Math.max(0, Math.min(1, Number(dt) || 0));
    const opts = typeof speedOrOpts === 'object' && speedOrOpts ? speedOrOpts : { speed: Number(speedOrOpts) || 0 };
    const speed = Math.max(0, opts.speed || 0);
    const ds = Math.max(0, Number.isFinite(opts.ds) ? opts.ds : speed * dt);
    const moving = speed > 0.03 && ds > 0.00001;
    blend += ((moving ? 1 : 0) - blend) * (1 - Math.exp(-10 * dt));
    if (moving) {
      distance += ds;
      // Use distance, not wall-clock time, so pause and playback-rate changes do not cause sliding.
      walkTime = (walkTime + ds / 0.67) % walkClip.duration;
    }
    idleTime = (idleTime + dt) % idleClip.duration;
    walk.time = walkTime;
    idle.time = idleTime;
    walk.setEffectiveWeight(blend);
    idle.setEffectiveWeight(1 - blend);
    mixer.update(0);
    groundFeet();
    haloClock += dt;
    halo.scale.setScalar(1 + 0.04 * Math.sin(haloClock * 3.5));
    Object.assign(telemetry, {
      clip: moving ? 'Walk' : 'Idle', phase: +(walkTime / walkClip.duration * Math.PI * 2).toFixed(3),
      walkBlend: +blend.toFixed(3), blend: +blend.toFixed(3),
      stairBlend: moving && (opts.isStair || opts.mode === 'stair') ? 1 : 0,
      distanceWalked: +distance.toFixed(3), cadenceHz: moving ? +(speed / (0.67 * walkClip.duration) * 2).toFixed(3) : 0,
    });
  }
  function reset() {
    blend = 0; distance = 0; walkTime = 0; idleTime = 0;
    update(0, 0);
  }
  function setHalo(visible) { halo.visible = !!visible; }
  reset();
  return { group, update, reset, setHalo, telemetry, spec: S, model, mixer, animations: [walkClip.name, idleClip.name] };
}
