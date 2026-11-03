// User-supplied, skinned GLB avatar. +Y up, +Z travel direction, metres.
// The navigation root remains owned by tour.js; the asset's in-place clips never move the route.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';

export const WALKER_SPEC = {
  height: 1.75, // match the existing navigation capsule and door/stair clearance
  strideLength: 0.49, // visual step at ordinary speed; fast campus travel remains independent
  cycleDistance: 0.98,
  maxCyclesPerSecond: 1.30, // fast campus travel must not turn the gait into a flickering sprint
  stairStepRun: 0.42,
};
const MODEL_URL = new URL('../models/character/Character_3D.glb?v=tour-building-checkpoint-r29-20261031', import.meta.url).href;
// Clean copies of the supplied clips; the downloaded avatar and its bind skeleton stay unchanged.
function calmClip(source, idle = false) {
  const clip = source.clone();
  const q = new THREE.Quaternion(), ref = new THREE.Quaternion(), mean = new THREE.Vector4();
  for (const track of clip.tracks) {
    const name = track.name.slice(0, track.name.lastIndexOf('.'));
    const property = track.name.slice(track.name.lastIndexOf('.') + 1);
    let amount = 1;
    if (name === 'Bip01') amount = 0;
    else if (name === 'Bip01_Pelvis') amount = 0;
    else if (/Bip01_Spine/.test(name)) amount = 0; // no waist/lower-chest twisting
    else if (/Clavicle/.test(name)) amount = 0; // shoulder movement is isolated explicitly below
    else if (name === 'Bip01_Neck') amount = 0;
    else if (name === 'Bip01_Head') amount = idle ? 0.015 : 0.025;
    else if (/UpperArm|Forearm/.test(name)) amount = idle ? 0.025 : 0.55;
    else if (/_Hand$/.test(name)) amount = idle ? 0.025 : 0.45;
    else if (/_(Thigh|Calf)$/.test(name)) amount = idle ? 0 : 0.65;
    else if (/_Foot$/.test(name)) amount = idle ? 0 : 0.35;
    else if (/_Toe0$/.test(name)) amount = idle ? 0 : 0.15;
    if (property === 'quaternion' && amount < 1) {
      ref.fromArray(track.values, 0).normalize();
      if (!idle) {
        mean.set(0, 0, 0, 0);
        const interpolant = track.createInterpolant();
        for (let i = 0; i < 96; i++) {
          q.fromArray(interpolant.evaluate(clip.duration * i / 96)).normalize();
          const sign = ref.dot(q) < 0 ? -1 : 1;
          mean.x += q.x * sign; mean.y += q.y * sign; mean.z += q.z * sign; mean.w += q.w * sign;
        }
        ref.set(mean.x, mean.y, mean.z, mean.w).normalize();
      }
      for (let i = 0; i < track.values.length; i += 4) {
        q.fromArray(track.values, i).normalize();
        q.copy(ref).slerp(new THREE.Quaternion().fromArray(track.values, i).normalize(), amount).normalize();
        q.toArray(track.values, i);
      }
    } else if (property === 'position' && name === 'Bip01') {
      const centre = [0, 0, 0], count = track.values.length / 3;
      for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) centre[k] += track.values[3 * i + k] / count;
      for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) {
        const weight = 0; // no root sway; the navigation controller alone owns travel
        track.values[3 * i + k] = centre[k] + (track.values[3 * i + k] - centre[k]) * weight;
      }
    }
  }
  return clip;
}

// Keep the original joint lengths and local joint origins. Only rotations are edited.
// Build a sagittal heel-to-toe walk with a two-link solve, without hip twist,
// lateral knee swings, reflected coordinate frames, or independently translated leg bones.
function forwardLegCycle(scene, clip, idleClip) {
  const rig = cloneSkeleton(scene), mixer = new THREE.AnimationMixer(rig);
  const parts = ['Thigh', 'Calf', 'Foot', 'Toe0'];
  const legs = ['L', 'R'].map(side => parts.map(part => rig.getObjectByName(`Bip01_${side}_${part}`)));
  if (legs.some(leg => leg.some(bone => !bone))) return clip;
  const idle = mixer.clipAction(idleClip).play();
  mixer.update(0); rig.updateMatrixWorld(true);
  const down = new THREE.Vector3(0, -1, 0), axis = new THREE.Vector3(1, 0, 0);
  const reference = legs.map(leg => leg.map((bone, k) => {
    const q = bone.getWorldQuaternion(new THREE.Quaternion());
    if (k < 2) {
      const direction = leg[k + 1].getWorldPosition(new THREE.Vector3())
        .sub(bone.getWorldPosition(new THREE.Vector3())).normalize();
      q.premultiply(new THREE.Quaternion().setFromUnitVectors(direction, down));
    }
    return q;
  }));
  // Calibrate the supplied shoes rather than assuming their sole-to-ankle offsets match.
  const sole = [Infinity, Infinity], vertex = new THREE.Vector3();
  const ankleY = legs.map(leg => leg[2].getWorldPosition(new THREE.Vector3()).y);
  rig.traverse(mesh => {
    if (!mesh.isMesh || !mesh.geometry.getAttribute('position')) return;
    const attribute = mesh.geometry.getAttribute('position');
    for (let i = 0; i < attribute.count; i++) if (attribute.getY(i) < 0.18) {
      mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld);
      const side = vertex.x >= 0 ? 0 : 1;
      sole[side] = Math.min(sole[side], vertex.y);
    }
  });
  const arms = ['L', 'R'].map(side => ['UpperArm', 'Forearm', 'Hand']
    .map(part => rig.getObjectByName(`Bip01_${side}_${part}`)));
  const armReference = arms.map(arm => arm.map(bone => bone?.quaternion.clone()));
  const upperReference = arms.map(arm => arm[0]?.getWorldQuaternion(new THREE.Quaternion()));
  idle.stop();
  const action = mixer.clipAction(clip).play();
  mixer.update(0); rig.updateMatrixWorld(true);
  const hipY = legs.map(leg => leg[0].getWorldPosition(new THREE.Vector3()).y);
  const soleDifference = sole.every(Number.isFinite)
    ? THREE.MathUtils.clamp(hipY[0] + sole[0] - ankleY[0] - hipY[1] - sole[1] + ankleY[1], -0.016, 0.016) : 0;
  const offsets = [soleDifference / 2, -soleDifference / 2];
  const count = 96;
  const upperLength = legs[0][1].position.length();
  const lowerLength = legs[0][2].position.length();
  const reach = (upperLength + lowerLength) * 0.985;
  const halfStep = 0.28, clearance = 0.045, stanceFraction = 0.55;
  // Keep stance travel near-linear, then bring the foot forward with matching endpoint velocity.
  const footPath = phase => {
    const t = (phase % 1 + 1) % 1;
    if (t < stanceFraction) {
      const u = t / stanceFraction;
      const heel = u < 0.20 ? -0.065 * (1 - u / 0.20) ** 2 : 0;
      const toe = u > 0.72 ? 0.085 * ((u - 0.72) / 0.28) ** 2 : 0;
      return { forward: halfStep * (1 - 2 * u), lift: 0, pitch: heel + toe };
    }
    const u = (t - stanceFraction) / (1 - stanceFraction);
    const h00 = 2*u*u*u - 3*u*u + 1, h10 = u*u*u - 2*u*u + u;
    const h01 = -2*u*u*u + 3*u*u, h11 = u*u*u - u*u;
    const tangent = -2 * halfStep * (1 - stanceFraction) / stanceFraction;
    const smooth = u*u*(3 - 2*u);
    return { forward: -halfStep*h00 + tangent*h10 + halfStep*h01 + tangent*h11,
      lift: clearance * Math.sin(Math.PI*u) ** 2,
      pitch: 0.085 + (-0.065 - 0.085) * smooth };
  };
  const ankleDrop = Math.sqrt(reach * reach - halfStep * halfStep);
  const profiles = legs.map((_, side) => Array.from({ length: count }, (_, i) => {
    const { forward, lift, pitch } = footPath(i / count);
    const down = ankleDrop + offsets[side] - lift;
    const distance = Math.hypot(forward, down);
    const kneeOffset = Math.acos(THREE.MathUtils.clamp(
      (upperLength * upperLength + distance * distance - lowerLength * lowerLength)
      / (2 * upperLength * distance), -1, 1));
    const thighAngle = Math.atan2(forward, down) + kneeOffset;
    const calfAngle = Math.atan2(forward - upperLength * Math.sin(thighAngle),
      down - upperLength * Math.cos(thighAngle));
    return [thighAngle, calfAngle, pitch, forward, down, lift];
  }));
  const values = legs.map(leg => leg.map(() => []));
  const armValues = arms.map(arm => arm.map(() => []));
  const parentQ = new THREE.Quaternion(), desired = new THREE.Quaternion(), turn = new THREE.Quaternion();
  const soleVertices = [];
  rig.traverse(mesh => {
    if (!mesh.isMesh) return;
    const p = mesh.geometry.getAttribute('position');
    for (let index = 0; index < p.count; index++) if (p.getY(index) < 0.18) soleVertices.push([mesh, index]);
  });
  const groundY = ((hipY[0] + sole[0] - ankleY[0]) + (hipY[1] + sole[1] - ankleY[1])) / 2 - ankleDrop;
  const poseLeg = (side, profile) => {
    for (let k = 0; k < 4; k++) {
      const bone = legs[side][k]; desired.copy(reference[side][k]);
      if (k < 2) desired.premultiply(turn.setFromAxisAngle(axis, -profile[k]));
      else if (k === 2) desired.premultiply(turn.setFromAxisAngle(axis, profile[2]));
      bone.parent.getWorldQuaternion(parentQ);
      bone.quaternion.copy(parentQ.invert().multiply(desired)).normalize();
      bone.updateMatrixWorld(true);
    }
  };
  for (let i = 0; i < count; i++) {
    action.time = clip.duration * i / count;
    mixer.update(0); rig.updateMatrixWorld(true);
    const frameProfiles = profiles.map((list, side) => list[(i + side * count / 2) % count]);
    frameProfiles.forEach((profile, side) => poseLeg(side, profile));
    // Correct shoe contact in the rotation-only leg solve, rather than bobbing the whole body.
    // This also accounts for heel/toe roll: no floating feet and no waist bounce from shoe grounding.
    for (let iteration = 0; iteration < 3; iteration++) {
      rig.updateMatrixWorld(true);
      const minima = [Infinity, Infinity];
      for (const [mesh, index] of soleVertices) {
        mesh.getVertexPosition(index, vertex).applyMatrix4(mesh.matrixWorld);
        const side = vertex.x >= 0 ? 0 : 1;
        minima[side] = Math.min(minima[side], vertex.y);
      }
      for (let side = 0; side < 2; side++) {
        const profile = frameProfiles[side];
        const error = minima[side] - (groundY + profile[5]);
        profile[4] += THREE.MathUtils.clamp(error, -0.02, 0.02);
        const distance = Math.hypot(profile[3], profile[4]);
        const kneeOffset = Math.acos(THREE.MathUtils.clamp(
          (upperLength * upperLength + distance * distance - lowerLength * lowerLength)
          / (2 * upperLength * distance), -1, 1));
        profile[0] = Math.atan2(profile[3], profile[4]) + kneeOffset;
        profile[1] = Math.atan2(profile[3] - upperLength * Math.sin(profile[0]),
          profile[4] - upperLength * Math.cos(profile[0]));
        poseLeg(side, profile);
      }
    }
    for (let side = 0; side < 2; side++) for (let k = 0; k < 4; k++) {
      const q = legs[side][k].quaternion.clone(), data = values[side][k];
      if (data.length && q.dot(new THREE.Quaternion().fromArray(data, data.length - 4)) < 0) q.set(-q.x,-q.y,-q.z,-q.w);
      q.toArray(data, data.length);
    }
    for (let side = 0; side < 2; side++) for (let k = 0; k < 3; k++) {
      const bone = arms[side][k]; if (!bone) continue;
      if (k === 0) {
        // Same-side timing requested by the user; rotation around model X keeps the arm in one vertical plane.
        const swing = -0.18 * footPath((i / count + side / 2) % 1).forward / halfStep;
        desired.copy(upperReference[side]).premultiply(turn.setFromAxisAngle(axis, swing));
        bone.parent.getWorldQuaternion(parentQ);
        bone.quaternion.copy(parentQ.invert().multiply(desired)).normalize();
      } else bone.quaternion.copy(armReference[side][k]);
      bone.updateMatrixWorld(true);
      bone.quaternion.toArray(armValues[side][k], i * 4);
    }
  }
  const names = new Set([...legs.flat(), ...arms.flat().filter(Boolean)].map(bone => bone.name + '.quaternion'));
  const tracks = clip.tracks.filter(track => !names.has(track.name));
  const times = Float32Array.from({ length: count + 1 }, (_, i) => clip.duration * i / count);
  for (let side = 0; side < 2; side++) for (let k = 0; k < 4; k++) {
    const data = values[side][k]; data.push(...data.slice(0, 4));
    tracks.push(new THREE.QuaternionKeyframeTrack(legs[side][k].name + '.quaternion', times, data));
  }
  for (let side = 0; side < 2; side++) for (let k = 0; k < 3; k++) {
    const bone = arms[side][k]; if (!bone) continue;
    const data = armValues[side][k]; data.push(...data.slice(0, 4));
    tracks.push(new THREE.QuaternionKeyframeTrack(bone.name + '.quaternion', times, data));
  }
  mixer.stopAllAction(); mixer.uncacheRoot(rig);
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

let assetPromise;
let sourceAsset;
export function loadWalkerAsset() {
  if (!assetPromise) {
    assetPromise = new GLTFLoader().loadAsync(MODEL_URL).then(gltf => {
      if (!gltf.animations.find(c => c.name === 'Walk') || !gltf.animations.find(c => c.name === 'Idle')) {
        throw new Error('The character model is missing its Walk or Idle animation.');
      }
      const quietIdle = calmClip(gltf.animations.find(clip => clip.name === 'Idle'), true);
      gltf.animations = gltf.animations.map(clip => clip.name === 'Walk'
        ? forwardLegCycle(gltf.scene, calmClip(clip), quietIdle)
        : clip.name === 'Idle' ? quietIdle : clip);
      sourceAsset = gltf;
      return gltf;
    }).catch(error => { assetPromise = null; throw error; });
  }
  return assetPromise;
}

function keepWaistSkinWithPelvis(model) {
  model.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const pelvis = mesh.skeleton.bones.findIndex(b => b.name === 'Bip01_Pelvis');
    const thighs = new Set(mesh.skeleton.bones.map((b, i) => /Bip01_[LR]_Thigh$/.test(b.name) ? i : -1));
    thighs.delete(-1);
    if (pelvis < 0 || !thighs.size) return;
    const original = mesh.geometry, p = original.getAttribute('position');
    const indices = original.getAttribute('skinIndex'), weights = original.getAttribute('skinWeight');
    if (!indices || !weights) return;
    let geometry = null, edited = 0;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      if (y < 0.82 || y > 1.12 || Math.abs(p.getX(i)) > 0.22) continue;
      const gain = THREE.MathUtils.smoothstep(y, 0.82, 0.90);
      let pelvisSlot = -1;
      for (let k = 0; k < 4; k++) if (indices.getComponent(i, k) === pelvis && weights.getComponent(i, k) > 0) pelvisSlot = k;
      if (pelvisSlot < 0) continue;
      for (let k = 0; k < 4; k++) if (thighs.has(indices.getComponent(i, k)) && weights.getComponent(i, k) > 0) {
        if (!geometry) geometry = original.clone();
        const w = geometry.getAttribute('skinWeight');
        const moved = weights.getComponent(i, k) * gain;
        w.setComponent(i, k, w.getComponent(i, k) - moved);
        w.setComponent(i, pelvisSlot, w.getComponent(i, pelvisSlot) + moved);
        edited++;
      }
    }
    if (geometry) { geometry.getAttribute('skinWeight').needsUpdate = true; mesh.geometry = geometry; }
    mesh.userData.waistSkinCorrection = edited;
  });
}

export function createWalkerFigure(customSpec = {}) {
  if (!sourceAsset) throw new Error('Load the character asset before creating the tour.');
  const S = { ...WALKER_SPEC, ...customSpec };
  const group = new THREE.Group();
  group.name = 'walker-figure';
  const model = cloneSkeleton(sourceAsset.scene);
  model.name = 'user-character-glb';
  keepWaistSkinWithPelvis(model);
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
  const shoulders = ['Bip01_L_Clavicle', 'Bip01_R_Clavicle'].map(name => model.getObjectByName(name)).filter(Boolean);
  const shoulderRestRotations = shoulders.map(bone => bone.quaternion.clone());
  const shoulderRestPositions = shoulders.map(bone => bone.position.clone());
  const shoulderWalkRotations = shoulders.map((bone, i) => {
    const track = walkClip.tracks.find(t => t.name === bone.name + '.quaternion');
    return track ? new THREE.Quaternion().fromArray(track.values).normalize() : shoulderRestRotations[i].clone();
  });
  const shoulderTarget = new THREE.Vector3(), shoulderDelta = new THREE.Vector3();
  const modelRotation = new THREE.Quaternion(), modelScale = new THREE.Vector3();
  model.updateMatrixWorld(true);
  const armChains = ['L', 'R'].map(side => ['UpperArm', 'Forearm', 'Hand'].map(part => model.getObjectByName(`Bip01_${side}_${part}`)));
  const initialModelRotation = model.getWorldQuaternion(new THREE.Quaternion()).invert();
  const armRestDirections = armChains.map(chain => chain[0].getWorldQuaternion(new THREE.Quaternion()).premultiply(initialModelRotation));
  const armRestQuaternions = armChains.map(chain => chain.map(bone => bone.quaternion.clone()));
  const armTurn = new THREE.Quaternion(), armDesired = new THREE.Quaternion(), armParent = new THREE.Quaternion();
  const armAxis = new THREE.Vector3(1, 0, 0);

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
      // Distance-linked at ordinary speed, but cap visual cadence during fast campus travel.
      const cycles = Math.min(ds / S.cycleDistance, dt * S.maxCyclesPerSecond);
      walkTime = (walkTime + cycles * walkClip.duration) % walkClip.duration;
    }
    idleTime = (idleTime + dt) % idleClip.duration;
    walk.time = walkTime;
    idle.time = idleTime;
    walk.setEffectiveWeight(blend);
    idle.setEffectiveWeight(1 - blend);
    shoulders.forEach((bone, i) => {
      bone.position.copy(shoulderRestPositions[i]);
    });
    mixer.update(0);
    // AnimationMixer can skip writing an unchanged cached track: set this base explicitly after mixing.
    shoulders.forEach((bone, i) => bone.quaternion.copy(shoulderRestRotations[i]).slerp(shoulderWalkRotations[i], blend));
    if (blend > 0.001 && shoulders.length) {
      model.updateMatrixWorld(true);
      model.getWorldQuaternion(modelRotation); model.getWorldScale(modelScale);
      const phase = walkTime / walkClip.duration;
      for (let side = 0; side < shoulders.length; side++) {
        const shoulder = shoulders[side];
        const leg = model.getObjectByName(side === 0 ? 'Bip01_L_Foot' : 'Bip01_R_Foot');
        const hip = model.getObjectByName(side === 0 ? 'Bip01_L_Thigh' : 'Bip01_R_Thigh');
        // Use the current same-side foot/hip fore-aft offset, not a separate orbiting sine/cosine pair.
        // All shoulder movement follows one short straight line in the sagittal plane.
        let amount = Math.cos(2 * Math.PI * (phase + side / 2));
        if (leg && hip) {
          const footZ = model.worldToLocal(leg.getWorldPosition(shoulderTarget)).z;
          const hipZ = model.worldToLocal(hip.getWorldPosition(shoulderTarget)).z;
          amount = THREE.MathUtils.clamp((footZ - hipZ) / 0.28, -1.1, 1.1);
        }
        shoulderDelta.set(0, 0.002 * amount * blend, 0.012 * amount * blend)
          .multiply(modelScale).applyQuaternion(modelRotation);
        shoulder.getWorldPosition(shoulderTarget).add(shoulderDelta);
        shoulder.position.copy(shoulder.parent.worldToLocal(shoulderTarget));
        shoulder.updateMatrixWorld(true);
        // Override the complete arm chain in model space so parent-neck/clavicle frames cannot
        // turn a forward/back swing into a lateral orbit. Elbow and wrist retain their neutral bend.
        const chain = armChains[side];
        armTurn.setFromAxisAngle(armAxis, -0.18 * amount);
        armDesired.copy(armRestDirections[side]).premultiply(armTurn).premultiply(modelRotation);
        chain[0].parent.getWorldQuaternion(armParent);
        armDesired.premultiply(armParent.invert());
        chain[0].quaternion.slerp(armDesired, blend);
        chain[0].updateMatrixWorld(true);
        for (let k = 1; k < chain.length; k++) {
          chain[k].quaternion.slerp(armRestQuaternions[side][k], blend);
          chain[k].updateMatrixWorld(true);
        }
      }
    }
    groundFeet();
    haloClock += dt;
    halo.scale.setScalar(1 + 0.04 * Math.sin(haloClock * 3.5));
    Object.assign(telemetry, {
      clip: moving ? 'Walk' : 'Idle', phase: +(walkTime / walkClip.duration * Math.PI * 2).toFixed(3),
      walkBlend: +blend.toFixed(3), blend: +blend.toFixed(3),
      stairBlend: moving && (opts.isStair || opts.mode === 'stair') ? 1 : 0,
      distanceWalked: +distance.toFixed(3), cadenceHz: moving ? +(Math.min(speed / S.cycleDistance, S.maxCyclesPerSecond) * 2).toFixed(3) : 0,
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
