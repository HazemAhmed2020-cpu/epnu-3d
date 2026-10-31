// Real user-supplied university logo composited into the existing bilingual gate signs.
// Original lettering, gate geometry, UVs, and navigation colliders remain unchanged.
import * as THREE from 'three';

export async function applyGateLogos(root, renderer) {
  const names = new Map([
    ['M_Sign_Gate_AR', '../assets/gate/gate-sign-ar.png'],
    ['M_Sign_Gate_EN', '../assets/gate/gate-sign-en.png'],
    ['M_Sign_Gate_No1', '../assets/gate/gate-sign-number.png'],
  ]);
  const gate = root.getObjectByName('gate_1');
  if (!gate) throw new Error('The main gate could not be found for its university logos.');
  const loader = new THREE.TextureLoader();
  const textures = new Map(await Promise.all([...names].map(async ([name, url]) => {
    const texture = await loader.loadAsync(new URL(url + '?v=tour-building-checkpoint-r29-20261031', import.meta.url).href);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = false; // glTF sign UV convention
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    texture.name = `${name}_user_logo`;
    return [name, texture];
  })));
  const replaced = new Map();
  gate.traverse(object => {
    if (!object.isMesh) return;
    const replace = material => {
      if (!textures.has(material.name)) return material;
      if (!replaced.has(material)) {
        const clone = material.clone();
        clone.map = textures.get(material.name);
        clone.needsUpdate = true;
        replaced.set(material, clone);
      }
      return replaced.get(material);
    };
    object.material = Array.isArray(object.material) ? object.material.map(replace) : replace(object.material);
  });
  if (replaced.size !== 3) throw new Error('All three gate signs must receive their respective logos.');
  gate.userData.universityLogos = { arabic: true, english: true, count: 4 };
  gate.userData.facultyLogos = { gateNumberSign: true, count: 2 };
}
