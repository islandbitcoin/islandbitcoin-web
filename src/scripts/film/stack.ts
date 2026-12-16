import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

// Atoll: four slabs of glass above the lagoon, from your hardware up to your apps.
// "explode" spreads them apart like a product film's exploded view.

const TINTS = ['#ffcf73', '#7fd4ff', '#b48cff', '#ffe9c2'];

function pattern(kind: number, tint: string) {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d')!;
  x.clearRect(0, 0, s, s);
  x.strokeStyle = tint;
  x.fillStyle = tint;
  x.lineCap = 'round';
  const inset = 34;
  if (kind === 0) {
    // apps: a grid of rounded tiles
    const n = 4;
    const g = (s - inset * 2) / n;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const px = inset + i * g + g * 0.14;
        const py = inset + j * g + g * 0.14;
        const w = g * 0.72;
        x.globalAlpha = 0.45 + ((i * 7 + j * 3) % 5) * 0.12;
        x.beginPath();
        x.roundRect(px, py, w, w, w * 0.26);
        x.fill();
      }
  } else if (kind === 1) {
    // the store: concentric rings, an atoll seen from above
    x.lineWidth = 7;
    for (let r = 26; r < 112; r += 24) {
      x.globalAlpha = 1 - r / 140;
      x.beginPath();
      x.arc(s / 2, s / 2, r, 0, Math.PI * 2);
      x.stroke();
    }
  } else if (kind === 2) {
    // the operating system: horizontal rails
    x.lineWidth = 9;
    for (let i = 0; i < 6; i++) {
      const y = inset + 14 + i * 34;
      x.globalAlpha = 0.5 + (i % 2) * 0.4;
      x.beginPath();
      x.moveTo(inset + 10, y);
      x.lineTo(s - inset - 10 - (i % 3) * 30, y);
      x.stroke();
    }
  } else {
    // hardware: a chip with pins
    x.lineWidth = 7;
    x.globalAlpha = 0.95;
    x.beginPath();
    x.roundRect(78, 78, 100, 100, 14);
    x.stroke();
    x.globalAlpha = 0.6;
    for (let i = 0; i < 5; i++) {
      const p = 92 + i * 18;
      for (const [ax, ay, bx, by] of [
        [p, 78, p, 46],
        [p, 178, p, 210],
        [78, p, 46, p],
        [178, p, 210, p],
      ]) {
        x.beginPath();
        x.moveTo(ax, ay);
        x.lineTo(bx, by);
        x.stroke();
      }
    }
    x.globalAlpha = 0.8;
    x.fillRect(108, 108, 40, 40);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// Where each layer rests when the stack is complete (key 6): the construction lowers them here.
export const STACK_REST = { lift: 3.3, gap: 1.8, half: 3.3, thick: 0.42 };

export interface StackPose {
  rotation: number;
  layers: Array<{ on: boolean; x: number; y: number; z: number; yaw: number; glyph: number; rim: number }>;
}

export function createStack(useTransmission: boolean) {
  const group = new THREE.Group();
  group.position.set(0, 0, 0.4);
  const geo = new RoundedBoxGeometry(6.6, 0.42, 6.6, 4, 0.32);
  const plane = new THREE.PlaneGeometry(5.4, 5.4);
  plane.rotateX(-Math.PI / 2);
  const layers = TINTS.map((tint, i) => {
    const rim = { value: 1 };
    const col = new THREE.Color(tint);
    const m = new THREE.MeshPhysicalMaterial({
      color: useTransmission ? new THREE.Color('#ffffff') : col.clone().lerp(new THREE.Color('#ffffff'), 0.5),
      metalness: 0,
      roughness: useTransmission ? 0.17 : 0.12,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      iridescence: 0.55,
      iridescenceIOR: 1.28,
      envMapIntensity: 1.5,
      ...(useTransmission
        ? { transmission: 1, thickness: 0.42, ior: 1.45, attenuationColor: col, attenuationDistance: 0.55 }
        : { transparent: true, opacity: 0.58, depthWrite: false }),
    });
    const rimColor = { value: col.clone().multiplyScalar(1.4) };
    m.customProgramCacheKey = () => 'ib-glass-' + (useTransmission ? 't' : 'o');
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uRim = rim;
      shader.uniforms.uRimColor = rimColor;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uRim;\nuniform vec3 uRimColor;')
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float rimF = pow(clamp(1.0 - abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 3.0);
          totalEmissiveRadiance += uRimColor * (rimF * 2.6 + 0.08) * uRim;`,
        );
    };
    const slab = new THREE.Mesh(geo, m);
    const glyph = new THREE.Mesh(
      plane,
      new THREE.MeshBasicMaterial({
        map: pattern(3 - i, tint),
        color: new THREE.Color(3.2, 3.2, 3.2),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    glyph.position.y = 0.222;
    glyph.renderOrder = 4;
    const holder = new THREE.Group();
    holder.add(slab, glyph);
    slab.layers.enable(1);
    group.add(holder);
    return { holder, slab, glyph, material: m, rim };
  });

  const CORNERS = [[3.25, 3.25], [3.25, -3.25], [-3.25, 3.25], [-3.25, -3.25]];
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  return {
    group,
    layers,
    update(time: number, vis: number, explode: number) {
      group.visible = vis > 0.01;
      if (!group.visible) return;
      const e = explode * explode * (3 - 2 * explode);
      const gap = 0.5 + 1.3 * e;
      const lift = 3.3 + (1 - vis) * -4.5;
      group.rotation.y = time * 0.12 + 0.5;
      layers.forEach((L, i) => {
        L.holder.visible = true;
        L.glyph.visible = true;
        L.slab.layers.enable(1);
        L.holder.position.set(0, lift + i * gap, 0);
        L.holder.rotation.x = Math.sin(time * 0.6 + i) * 0.03 * e;
        L.holder.rotation.z = Math.cos(time * 0.5 + i * 1.3) * 0.03 * e;
        const s = 0.6 + 0.4 * vis;
        L.holder.scale.setScalar(s);
        const m = L.material;
        if (m.transparent) m.opacity = 0.58 * vis;
        (L.glyph.material as THREE.MeshBasicMaterial).opacity = vis;
        L.rim.value = vis;
      });
    },
    // The construction time-lapse places each layer itself (world positions and yaw), after update.
    pose(p: StackPose) {
      group.visible = true;
      group.rotation.set(0, p.rotation, 0);
      group.updateMatrixWorld(true);
      layers.forEach((L, i) => {
        const q = p.layers[i];
        L.holder.visible = q.on;
        // Out over the water the glass would mirror wrongly (transmission through the oblique
        // mirror camera blows out), so in-flight layers keep out of the reflection.
        if (q.y < 2.6 || Math.hypot(q.x, q.z) > 9) L.slab.layers.disable(1);
        else L.slab.layers.enable(1);
        tmp.set(q.x, q.y, q.z);
        group.worldToLocal(tmp);
        L.holder.position.copy(tmp);
        L.holder.rotation.set(0, q.yaw - p.rotation, 0);
        L.holder.scale.setScalar(1);
        if (L.material.transparent) L.material.opacity = 0.58;
        (L.glyph.material as THREE.MeshBasicMaterial).opacity = q.glyph;
        L.glyph.visible = q.glyph > 0.002;
        L.rim.value = q.rim;
      });
    },
    // For the HTML callouts: each layer's corner that sits furthest to the given side on screen
    // (+1 right, -1 left), so a label always points away from the glass.
    anchors(out: THREE.Vector3[], camera: THREE.Camera, sides: number[]) {
      layers.forEach((L, i) => {
        let best = -Infinity;
        for (const [cx, cz] of CORNERS) {
          tmp.set(cx, 0, cz);
          L.holder.localToWorld(tmp);
          tmp2.copy(tmp).project(camera);
          const score = tmp2.x * sides[i];
          if (score > best) {
            best = score;
            if (!out[i]) out[i] = new THREE.Vector3();
            out[i].copy(tmp);
          }
        }
      });
      return out;
    },
  };
}
