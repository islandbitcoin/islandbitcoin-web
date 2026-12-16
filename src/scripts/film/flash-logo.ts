import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// The Flash wordmark in 3D: the owner's own artwork, extruded into pearl glass with a neon bolt
// for the "s", formed as the storm's hero strike runs through the middle of it.
//
// The outlines are his exact mark. Source: the 5120 px wordmark in his flash-mobile repo
// (.readme/flash-logo-transparent.png). The app's app-logo-light*.svg files hold the same mark
// only as an embedded raster (their vector paths are an older Blink logo hidden underneath), so
// the outlines were traced from the large raster on a 4x sub-pixel grid. Front on, the extruded
// logo matches that artwork at a silhouette IoU above 0.99. As in the artwork, the bolt is one
// shape drawn three times: yellow in front, green offset down and left, the letter colour behind.

// SVG path data, 1000 units across the ink, y down. Only M, L and Z.
const VIEW_H = 325.8;
const PATHS = {
  f:
    'M132.1 4.8L125.1 2.7L120.8 1.8L115.8 1.1L112.4 0.8L107.6 0.0L92.3 -0.0L80.0 1.6L74.4 2.6L67.3 4.6L58.9 7.6L53.5 10.0L48.5 12.6L43.0 15.9L35.6 21.3L30.8 25.5L26.3 29.9L20.6 36.3L15.6 43.2L11.3 50.4L8.6 55.8L6.2 61.4L3.8 69.0L1.2 79.8L1.0 81.9L0.9 89.0L0.0 97.0L0.4 102.7L0.4 282.4L-0.0 285.7L-0.0 287.6L0.7 293.6L1.7 298.0L2.6 300.1L4.1 303.2L6.9 307.4L9.4 310.4L13.2 313.5L16.9 315.8L22.3 318.3L25.5 319.2L31.1 320.2L36.6 320.3L39.3 320.2L45.9 319.2L49.3 318.3L52.3 317.3L54.2 316.4L56.9 314.6L59.7 312.6L61.8 310.7L64.8 307.5L66.3 305.7L67.9 303.2L69.2 300.1L71.4 293.2L71.8 290.7L71.9 231.6L72.2 229.4L72.6 228.4L73.3 227.6L74.2 226.9L75.1 226.4L77.6 226.0L113.3 225.9L118.3 225.0L124.7 223.1L127.9 221.4L131.6 219.0L134.5 216.4L137.8 212.9L140.3 209.3L141.6 207.0L143.0 202.1L144.4 198.4L145.1 192.6L145.1 185.3L144.4 180.9L142.9 177.4L142.0 174.3L139.6 169.6L136.4 165.2L134.0 162.7L130.3 160.0L126.8 158.0L122.3 156.0L119.5 155.2L114.5 154.2L111.9 154.1L77.2 154.0L75.6 153.8L74.3 153.3L73.2 152.5L72.4 151.6L72.0 150.3L71.9 148.4L71.9 97.5L72.7 93.9L75.0 87.7L76.5 85.0L78.7 82.0L82.8 78.1L85.4 76.2L87.7 74.8L89.9 73.8L92.8 72.9L98.3 72.0L100.8 72.0L105.2 72.5L108.5 73.2L111.4 74.6L115.7 77.4L118.8 80.1L121.3 83.3L123.4 86.7L125.4 91.3L126.0 93.4L126.4 96.1L126.5 105.7L126.7 108.0L127.2 110.6L128.5 115.1L129.5 118.0L130.5 119.9L134.2 125.0L139.2 129.8L142.8 132.6L146.1 134.9L147.7 135.6L151.2 136.9L153.6 137.5L157.6 138.1L169.2 138.1L173.5 137.4L178.2 135.9L181.0 134.5L183.7 132.7L189.5 127.7L192.8 124.2L194.0 122.7L195.2 120.5L197.0 116.7L197.7 113.3L197.9 108.0L198.7 104.4L198.8 102.3L198.4 97.3L198.3 91.8L197.9 87.9L197.8 83.4L197.2 77.2L195.6 72.5L195.1 68.5L194.5 66.1L189.4 53.8L186.7 48.9L185.0 46.2L182.2 42.2L179.8 38.6L174.7 32.3L168.7 26.2L163.1 21.3L157.7 17.3L153.3 14.4L149.9 12.4L139.4 7.3Z',
  l:
    'M266.9 1.0L265.1 1.1L261.5 1.7L256.0 3.2L250.6 5.8L247.2 8.0L244.7 9.9L243.0 11.7L240.9 14.5L237.5 20.1L236.4 24.0L235.1 27.4L234.5 30.6L234.4 289.3L234.5 291.2L235.0 293.1L236.1 296.2L237.2 300.1L238.5 302.9L240.3 305.8L243.0 309.2L244.4 310.6L248.2 313.8L250.2 315.2L252.8 316.6L255.6 317.8L258.1 318.7L267.0 320.3L273.3 320.3L275.0 320.2L278.9 319.6L282.1 318.9L284.3 318.2L289.7 315.6L294.5 312.4L297.9 309.4L301.6 304.7L302.7 302.8L305.0 298.0L305.7 295.5L306.2 291.0L306.3 31.4L306.1 29.6L305.5 26.3L305.2 23.2L302.7 17.9L301.2 15.6L299.2 13.1L295.7 9.6L293.5 7.7L291.0 5.9L288.7 4.7L285.0 3.1L282.1 2.3L279.2 1.6L275.4 1.0Z',
  a:
    'M379.5 116.1L370.7 124.8L368.3 127.4L364.5 132.3L360.0 138.5L357.7 142.0L354.9 146.9L350.6 155.6L347.6 162.7L346.6 167.0L345.1 171.2L344.1 178.0L342.5 182.2L341.8 187.4L341.9 220.9L342.5 226.2L344.1 230.7L345.2 237.9L346.6 241.4L347.8 246.5L353.0 258.6L354.3 261.1L357.3 266.4L362.1 273.3L368.2 281.1L370.3 283.4L376.7 289.8L385.5 297.5L391.3 301.7L398.4 306.2L405.1 309.9L412.8 313.1L423.3 316.8L429.3 318.3L440.2 320.2L446.3 320.8L451.6 320.9L455.4 321.3L458.9 321.3L466.3 320.4L469.8 319.6L472.7 318.6L475.1 317.5L478.7 315.4L483.1 312.0L486.2 308.9L488.0 306.9L489.7 304.3L491.1 301.9L493.7 294.6L494.0 292.0L494.0 281.3L493.9 278.8L493.2 274.4L492.1 271.9L491.0 268.3L487.8 263.0L484.3 259.0L480.7 256.0L476.0 253.2L471.3 251.2L468.6 250.3L464.8 249.6L454.6 249.3L450.9 248.7L446.0 247.7L443.7 247.0L440.7 245.8L437.4 244.1L435.1 242.6L431.3 239.9L427.0 236.2L425.0 234.0L421.5 229.4L419.5 226.1L416.8 220.8L415.7 216.1L414.3 212.5L413.9 210.9L413.7 208.8L413.8 196.9L414.1 195.8L415.6 192.5L416.9 188.2L419.8 182.4L422.6 178.2L427.2 172.8L431.9 168.6L435.1 166.3L440.1 163.7L444.8 161.6L446.1 161.3L453.6 160.3L463.3 160.3L469.9 161.6L476.6 164.0L480.4 165.9L484.8 169.2L488.6 172.6L494.5 179.5L497.2 183.7L500.1 190.1L500.8 193.7L502.2 197.5L502.4 199.6L502.5 290.6L503.4 295.6L504.8 298.9L505.8 301.8L506.9 303.7L509.5 307.0L513.6 311.3L516.3 313.6L519.4 315.7L522.9 317.5L526.9 318.9L535.2 320.3L542.0 320.2L549.4 319.1L552.9 318.1L556.2 316.7L559.4 314.8L561.7 313.2L565.9 309.5L568.1 307.0L571.1 302.4L572.6 298.5L573.8 295.9L574.3 293.2L574.3 188.1L573.7 183.8L572.5 180.0L571.6 172.6L569.8 168.2L568.6 163.1L567.4 160.2L566.0 156.2L561.1 146.1L557.1 139.7L552.7 133.7L548.6 128.6L544.3 123.7L539.0 118.4L530.1 111.1L526.3 108.3L522.2 105.6L518.9 103.8L514.4 101.0L508.6 98.0L498.8 94.3L490.3 91.8L476.3 89.0L472.1 88.7L466.6 87.8L448.6 87.9L444.5 88.6L440.8 88.9L433.3 90.1L427.9 91.2L419.5 93.4L412.3 95.9L407.4 98.1L400.9 101.3L395.0 104.9L387.4 110.0L383.0 113.2Z',
  h:
    'M817.0 4.5L813.8 6.4L811.8 8.0L807.4 12.5L805.0 15.5L803.0 19.3L802.3 21.0L801.2 26.2L799.9 30.1L799.7 32.1L799.6 287.7L799.9 290.1L801.2 294.2L802.2 299.0L802.8 300.6L804.4 303.8L807.1 307.7L809.5 310.3L813.2 313.4L817.8 316.4L820.7 317.8L824.4 318.9L828.4 319.7L833.6 320.3L838.7 320.3L840.7 320.2L847.1 319.0L850.8 317.7L855.9 315.2L860.0 312.5L863.7 308.9L866.6 305.3L868.4 302.1L870.1 298.4L872.1 290.5L872.5 288.0L872.6 187.4L873.1 181.2L873.5 179.4L874.2 177.3L875.8 173.9L877.1 171.6L878.5 169.5L879.6 168.4L881.1 167.0L885.6 163.8L889.1 161.8L892.3 161.0L896.4 160.3L902.8 160.3L907.4 161.1L910.5 162.2L914.3 164.4L918.0 167.5L921.4 171.1L923.8 175.0L924.7 177.0L926.9 183.9L927.1 186.7L927.2 218.4L927.6 223.6L927.3 227.2L927.2 232.1L927.2 246.5L927.6 251.1L927.7 292.1L927.8 293.9L928.3 295.6L930.9 302.6L932.9 305.9L934.6 308.4L937.4 311.4L939.7 313.5L942.3 315.4L946.7 317.8L952.5 319.9L956.1 320.7L960.9 321.3L965.5 321.2L970.6 320.6L976.0 319.4L979.5 318.1L983.1 316.3L986.1 314.4L990.8 310.3L993.3 307.2L995.6 303.5L997.2 299.9L998.4 296.4L998.9 293.5L999.5 287.2L999.1 280.6L999.1 188.6L999.5 184.2L999.1 179.8L999.0 175.5L998.3 168.0L995.5 156.4L993.5 150.2L990.8 143.5L988.5 138.9L983.7 131.2L977.0 122.3L973.9 118.9L966.3 111.5L956.8 104.3L954.1 102.6L948.6 99.4L939.7 95.3L933.4 93.0L924.8 90.5L916.2 89.0L911.8 88.7L906.9 87.9L893.4 87.8L888.5 88.7L884.9 89.0L877.1 90.3L875.1 90.2L873.7 89.6L872.8 88.4L872.6 86.4L872.5 32.2L870.0 21.6L868.3 17.9L866.4 14.7L864.5 12.2L861.8 9.4L859.8 7.6L857.1 5.8L853.6 4.0L850.5 2.5L847.6 1.6L843.2 0.5L839.3 -0.0L832.8 -0.1L830.6 0.1L827.2 0.8L823.0 1.9L820.8 2.7Z',
  bolt:
    'M681.3 74.8L674.6 75.4L668.5 78.2L664.4 80.7L658.6 84.8L657.0 86.6L655.6 88.9L653.4 94.7L652.3 99.1L648.5 111.8L647.4 116.3L643.4 129.7L642.3 134.2L638.5 146.5L637.4 151.2L636.0 155.6L633.2 165.1L632.2 169.5L628.3 182.3L626.7 190.4L626.5 194.7L626.9 198.2L628.1 203.3L629.2 206.0L631.2 209.5L633.2 212.3L635.9 214.9L638.5 217.0L641.8 219.0L644.0 220.0L649.9 222.3L652.4 222.9L655.3 223.5L660.5 223.8L681.0 223.7L682.6 224.0L683.4 224.9L683.7 225.6L683.6 226.5L682.8 228.9L663.4 270.5L661.3 278.3L660.9 280.9L660.9 283.3L661.6 287.7L662.9 292.4L663.6 294.2L664.7 296.4L666.3 298.8L669.4 302.5L671.6 304.4L674.3 306.3L676.9 307.9L679.5 309.2L682.0 310.2L684.8 311.0L687.7 311.5L689.9 311.6L692.2 311.2L695.6 310.0L699.1 308.5L702.9 307.5L707.4 305.0L710.0 302.9L711.8 301.2L713.2 299.5L716.2 294.9L717.2 291.9L718.7 289.4L719.5 287.0L721.1 284.6L722.0 281.8L723.6 279.4L724.6 276.7L726.2 274.0L727.3 271.0L728.9 267.9L730.0 264.9L731.5 262.3L732.5 259.4L733.8 257.0L734.6 254.5L736.2 251.9L737.1 249.2L738.7 246.9L739.6 244.2L741.3 241.5L742.2 239.0L743.6 236.4L744.9 233.2L746.5 230.1L747.5 227.2L749.0 224.7L750.1 221.8L751.4 219.4L752.2 216.8L753.8 214.2L754.6 211.7L756.4 208.9L757.1 206.2L758.7 203.1L759.1 201.5L759.2 187.7L759.1 186.3L758.7 185.2L757.5 182.7L756.1 179.1L754.4 176.4L752.1 173.8L749.6 171.6L745.9 169.1L744.4 168.3L741.0 167.5L737.5 165.9L735.8 165.5L699.4 165.5L697.3 165.1L696.5 164.7L695.9 164.1L695.5 162.8L695.4 161.1L696.3 156.9L696.7 153.2L697.2 151.8L698.7 148.9L699.3 144.4L700.8 141.4L701.3 140.1L701.8 135.5L703.7 131.6L704.3 126.8L706.1 123.2L706.4 121.9L706.8 118.0L708.8 113.8L709.3 108.9L711.0 104.8L711.4 103.6L711.5 101.6L711.4 99.3L711.0 98.0L709.5 94.7L708.9 91.6L708.4 90.5L705.2 85.2L703.8 83.5L702.2 82.1L700.2 80.6L696.6 78.4L693.0 77.2L689.6 75.6L687.8 75.2Z',
};
// The bolt's green and back copies, offset in path units (measured from the artwork).
const MID = [-15.56, 8.03];
const BACK = [-28.61, 14.06];

const WIDTH = 5.1; // the word's width in logo units
const K = WIDTH / 1000;

const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const backOut = (t: number) => {
  const s = 1.9;
  const u = t - 1;
  return 1 + u * u * ((s + 1) * u + s);
};

// The scale at which an object `width` wide fills `frac` of what the camera sees at its distance.
function fitScale(obj: THREE.Object3D, camera: THREE.PerspectiveCamera, width: number, frac: number) {
  const d = obj.position.distanceTo(camera.position);
  const seen = 2 * d * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect;
  return (seen * frac) / width;
}

// Path data to a shape in logo units: y up, the word centred on the origin. The largest ring is
// the outline; any ring inside it (the bowl of the "a") is a hole.
function shapeOf(d: string) {
  const rings = d
    .split('Z')
    .filter((s) => s.includes('M'))
    .map((ring) =>
      ring
        .trim()
        .slice(1)
        .split('L')
        .map((pt) => {
          const [x, y] = pt.trim().split(' ').map(Number);
          return new THREE.Vector2((x - 500) * K, (VIEW_H / 2 - y) * K);
        }),
    )
    .sort((a, b) => Math.abs(THREE.ShapeUtils.area(b)) - Math.abs(THREE.ShapeUtils.area(a)));
  const shape = new THREE.Shape(rings[0]);
  shape.holes = rings.slice(1).map((r) => new THREE.Path(r));
  return shape;
}

// Extruded with a rounded bevel that stays inside the outline (bevelOffset = -size), so the
// silhouette front on is the artwork's, and with smooth normals so the bevels read as glass.
function solid(shape: THREE.Shape, depth: number, size: number, thickness: number, segments: number) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    curveSegments: 1,
    bevelEnabled: true,
    bevelThickness: thickness,
    bevelSize: size,
    bevelOffset: -size,
    bevelSegments: segments,
  });
  g.translate(0, 0, -depth / 2);
  return toCreasedNormals(g, 0.7);
}

// A distance-to-edge map, white along the spine of each stroke: the shapes filled, then eroded
// step by step with ever wider strokes and summed (plain canvas calls, so it works in every browser).
function spineMap(shapes: THREE.Shape[], width: number, deepest: number) {
  const box = new THREE.Box2();
  shapes.forEach((sh) => sh.getPoints().forEach((p) => box.expandByPoint(p)));
  const pad = 4;
  const size = box.getSize(new THREE.Vector2());
  const s = (width - 2 * pad) / size.x;
  const W = width;
  const H = Math.ceil(size.y * s + 2 * pad);
  const rings = shapes.flatMap((sh) => [sh.getPoints(), ...sh.holes.map((h) => h.getPoints())]);
  const trace = (g: CanvasRenderingContext2D) => {
    g.beginPath();
    for (const ring of rings) {
      ring.forEach((p, i) => {
        const x = pad + (p.x - box.min.x) * s;
        const y = pad + (box.max.y - p.y) * s;
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      });
      g.closePath();
    }
  };
  const canvas = document.createElement('canvas');
  const tmp = document.createElement('canvas');
  canvas.width = tmp.width = W;
  canvas.height = tmp.height = H;
  const g = canvas.getContext('2d')!;
  const t = tmp.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'lighter';
  const LEVELS = 24;
  t.lineJoin = 'round';
  for (let i = 0; i < LEVELS; i++) {
    t.fillStyle = '#000';
    t.fillRect(0, 0, W, H);
    t.fillStyle = '#fff';
    trace(t);
    t.fill('evenodd');
    if (i) {
      t.strokeStyle = '#000';
      t.lineWidth = (2 * deepest * s * i) / LEVELS;
      t.stroke();
    }
    g.globalAlpha = 1 / LEVELS;
    g.drawImage(tmp, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  // uv = ((pad + (x - minX) * s) / W, 1 - (pad + (maxY - y) * s) / H)
  return { tex, map: new THREE.Vector4(box.min.x, box.max.y, s, pad), size: new THREE.Vector2(W, H) };
}

function glowPlane(w: number, h: number, frag: string, uniforms: Record<string, THREE.IUniform>) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  m.name = 'fx';
  return m;
}

export function createFlashLogo() {
  const group = new THREE.Group();
  const inner = new THREE.Group();
  group.add(inner);

  const boltShape = shapeOf(PATHS.bolt);
  const boltPts = boltShape.getPoints();
  const boltBox = new THREE.Box2().setFromPoints(boltPts);
  const boltC = boltBox.getCenter(new THREE.Vector2());

  const U = {
    uGlow: { value: 0 },
    uSweep: { value: -9 },
    uCharge: { value: -9 },
    uStrike: { value: 0 },
    uBolt: { value: new THREE.Vector2(boltC.x, boltC.y) },
  };

  const shapes = { f: shapeOf(PATHS.f), l: shapeOf(PATHS.l), a: shapeOf(PATHS.a), h: shapeOf(PATHS.h) };
  const word = spineMap(Object.values(shapes), 512, 0.18);

  // Pearl glass: white, a thin-film sheen on the bevels, a mint glow rising from the foot.
  const pearl = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.12,
    clearcoat: 1,
    clearcoatRoughness: 0.018,
    specularIntensity: 1,
    iridescence: 0.5,
    iridescenceIOR: 1.32,
    iridescenceThicknessMinimum: 240,
    iridescenceThicknessMaximum: 520,
    envMapIntensity: 2.8,
  });
  pearl.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, { uSpineMap: { value: word.tex }, uSpine: { value: word.map }, uSpineSize: { value: word.size } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLP;\nuniform float uGlow, uSweep, uCharge, uStrike;\nuniform vec2 uBolt;\nuniform sampler2D uSpineMap;\nuniform vec4 uSpine;\nuniform vec2 uSpineSize;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mix(vec3(0.66, 1.0, 0.84), vec3(1.0), smoothstep(-0.85, 0.15, vLP.y));')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Studio light the storm can't give: bright rims on the bevels, mint at each letter's foot.
        // Glass tubes: brighter towards each stroke's edge, a little deeper at its spine.
        vec2 suv = vec2((uSpine.w + (vLP.x - uSpine.x) * uSpine.z) / uSpineSize.x, 1.0 - (uSpine.w + (uSpine.y - vLP.y) * uSpine.z) / uSpineSize.y);
        float body = smoothstep(0.1, 1.0, texture2D(uSpineMap, suv).r);
        vec3 V = normalize(vViewPosition);
        float ndv = clamp(dot(normal, V), 0.0, 1.0);
        float edge = 1.0 - smoothstep(0.86, 0.975, ndv);
        float rim = pow(1.0 - ndv, 1.6);
        vec3 R = reflect(-V, normal);
        float key = pow(max(dot(R, normalize(vec3(-0.3, 0.86, 0.55))), 0.0), 90.0) + 0.4 * pow(max(dot(R, normalize(vec3(0.45, 0.8, 0.5))), 0.0), 50.0);
        float under = smoothstep(0.15, 0.75, -normal.y);
        float sheen = pow(max(dot(R, normalize(vec3(-0.3, 0.86, 0.55))), 0.0), 8.0);
        float kick = pow(max(dot(R, normalize(vec3(0.25, -0.85, 0.5))), 0.0), 14.0);
        float foot = 1.0 - smoothstep(-0.83, -0.38, vLP.y);
        float lift = smoothstep(-0.2, 0.83, vLP.y);
        vec3 mint = vec3(0.3, 1.0, 0.72);
        float r = length((vLP.xy - uBolt) * vec2(1.0, 1.6));
        float sweep = exp(-pow((vLP.x + vLP.y * 0.4 - uSweep) * 2.4, 2.0));
        float charge = exp(-pow((r - uCharge) * 2.6, 2.0));
        float strike = uStrike * exp(-r * 0.5);
        totalEmissiveRadiance += (vec3(0.95 + 0.45 * lift) * (1.0 - foot * 0.3) * mix(1.12, 0.86, body) * (1.0 - under * 0.45) + edge * mix(vec3(0.95, 0.98, 1.0), mint, foot) * 0.4 * (1.0 - under * 0.5)
          + rim * 0.25 + vec3(1.0) * (key * 7.0 + sheen * 0.3) + mint * (kick * 1.8 + foot * 0.85)
          + vec3(1.0) * sweep * (0.1 + edge) * 0.6 + vec3(0.78, 1.0, 0.9) * (charge * 1.3 + strike * 0.7)) * uGlow;`,
      );
  };

  // The letters f, l, a, h, each scaled about its own foot so it pops up from the baseline.
  const FOOT = -VIEW_H * K * 0.5;
  const letters = (['f', 'l', 'a', 'h'] as const).map((id) => {
    const shape = shapes[id];
    const box = new THREE.Box2().setFromPoints(shape.getPoints());
    const mesh = new THREE.Mesh(solid(shape, 0.12, 0.085, 0.09, 6), pearl);
    mesh.name = 'letter';
    const pivot = new THREE.Group();
    pivot.position.set((box.min.x + box.max.x) / 2, FOOT, 0);
    mesh.position.set(-pivot.position.x, -FOOT, 0);
    pivot.add(mesh);
    inner.add(pivot);
    return pivot;
  });

  // The bolt, three deep: neon yellow in front, green behind it, pearl at the back.
  const boltGeo = solid(boltShape, 0.1, 0.06, 0.06, 6);
  const boltMat = new THREE.MeshPhysicalMaterial({ color: '#fff200', emissive: '#f7e400', emissiveIntensity: 0, roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.04 });
  // Neon: saturated yellow at the edges, white-hot along the spine of the bolt.
  const spine = spineMap([boltShape], 128, 0.14);
  const hotU = { value: 0 };
  boltMat.onBeforeCompile = (sh) => {
    sh.uniforms.uSpineMap = { value: spine.tex };
    sh.uniforms.uSpine = { value: spine.map };
    sh.uniforms.uSpineSize = { value: spine.size };
    sh.uniforms.uHot = hotU;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLP;\nuniform sampler2D uSpineMap;\nuniform vec4 uSpine;\nuniform vec2 uSpineSize;\nuniform float uHot;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float ndv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        float face = smoothstep(0.8, 0.97, ndv);
        vec2 suv = vec2((uSpine.w + (vLP.x - uSpine.x) * uSpine.z) / uSpineSize.x, 1.0 - (uSpine.w + (uSpine.y - vLP.y) * uSpine.z) / uSpineSize.y);
        float sp = texture2D(uSpineMap, suv).r;
        totalEmissiveRadiance *= mix(0.62, 1.0, face);
        totalEmissiveRadiance += vec3(1.0, 1.0, 0.8) * smoothstep(0.72, 0.97, sp) * face * uHot;`,
      );
  };
  const greenMat = new THREE.MeshPhysicalMaterial({ color: '#2fb648', emissive: '#16d443', emissiveIntensity: 0, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.06 });
  const bolt = new THREE.Group();
  const layer = (mat: THREE.Material, [dx, dy]: number[], z: number, name: string) => {
    const m = new THREE.Mesh(boltGeo, mat);
    m.position.set(dx * K, -dy * K, z);
    m.name = name;
    bolt.add(m);
    return m;
  };
  layer(pearl, BACK, -0.16, 'bolt-back');
  layer(greenMat, MID, -0.06, 'bolt-mid');
  layer(boltMat, [0, 0], 0.04, 'bolt');
  // Drop and scale the bolt about its own centre.
  const boltPivot = new THREE.Group();
  boltPivot.position.set(boltC.x, boltC.y, 0);
  bolt.position.set(-boltC.x, -boltC.y, 0);
  boltPivot.add(bolt);
  inner.add(boltPivot);

  // A four-point glint on the bolt's top corner, a yellow bloom behind it, a mint glow under the word.
  const glintU = { uOn: { value: 0 }, uTime: { value: 0 } };
  const glint = glowPlane(
    0.9,
    0.9,
    /* glsl */ `
    uniform float uOn; uniform float uTime; varying vec2 vUv;
    void main() {
      vec2 p = (vUv - 0.5) * 2.0;
      float star = exp(-abs(p.x) * 26.0) * exp(-abs(p.y) * 3.0) + exp(-abs(p.y) * 26.0) * exp(-abs(p.x) * 3.0);
      float core = exp(-dot(p, p) * 30.0);
      float tw = 0.65 + 0.35 * sin(uTime * 3.1);
      gl_FragColor = vec4(vec3(1.0, 1.0, 0.85) * (star * 0.9 + core * 1.6) * uOn * tw * 2.0, 1.0);
    }`,
    glintU,
  );
  const top = boltPts.filter((p) => p.y > boltBox.max.y - 0.06).reduce((a, p) => (p.x < a.x ? p : a));
  glint.position.set(top.x + 0.05, top.y - 0.03, 0.3);
  inner.add(glint);
  const boltGlowU = { uOn: { value: 0 } };
  const boltGlow = glowPlane(
    1.9,
    2.1,
    /* glsl */ `
    uniform float uOn; varying vec2 vUv;
    void main() {
      vec2 p = (vUv - 0.5) * 2.0;
      float g = exp(-dot(p, p) * 6.5) * (1.0 - smoothstep(0.6, 1.0, length(p)));
      gl_FragColor = vec4(vec3(1.0, 0.86, 0.08) * g * uOn * 0.85, 1.0);
    }`,
    boltGlowU,
  );
  boltGlow.position.set(boltC.x - 0.05, boltC.y - 0.03, -0.3);
  inner.add(boltGlow);
  const halo = glowPlane(
    WIDTH * 1.3,
    1.7,
    /* glsl */ `
    uniform float uGlow; varying vec2 vUv;
    void main() {
      vec2 p = (vUv - 0.5) * 2.0;
      float g = exp(-(p.x * p.x * 2.6 + p.y * p.y * 7.0)) * (1.0 - smoothstep(0.6, 1.0, abs(p.x))) * (1.0 - smoothstep(0.5, 1.0, abs(p.y)));
      gl_FragColor = vec4(vec3(0.3, 1.0, 0.7) * g * uGlow * 0.38, 1.0);
    }`,
    { uGlow: U.uGlow },
  );
  halo.position.set(0, -0.62, -0.5);
  inner.add(halo);

  group.visible = false;
  const BASE = 3.3;
  const STAGGER = [0, 0.06, 0.12, 0.2];

  return {
    group,
    update(c: number, time: number, camera: THREE.PerspectiveCamera, flash: number) {
      const appear = smooth(3.42, 3.9, c);
      const leave = smooth(4.6, 4.95, c);
      group.visible = appear > 0.001 && leave < 0.999;
      if (!group.visible) return;
      letters.forEach((p, i) => {
        const t = clamp01((c - 3.42 - STAGGER[i]) / 0.28);
        p.scale.setScalar(Math.max(backOut(t), 0.0001));
      });
      // The bolt arrives with the hero strike and catches like neon.
      const drop = smooth(3.5, 3.7, c);
      boltPivot.position.y = boltC.y + (1 - drop) * 7;
      boltPivot.scale.setScalar(Math.max(drop, 0.0001));
      const ignite = smooth(3.66, 3.76, c);
      const flick = ignite < 1 ? (Math.sin(time * 53) > -0.2 ? 1 : 0.2) * (Math.sin(time * 31) > -0.5 ? 1 : 0.4) : 1;
      const on = 1 - leave;
      boltMat.emissiveIntensity = (2.3 * ignite * flick + flash * 0.6) * on;
      greenMat.emissiveIntensity = 1.0 * ignite * flick * on;
      hotU.value = (0.75 * ignite * flick + flash * 0.3) * on;
      U.uGlow.value = appear * on;
      // A ring of charge runs out from the bolt through the letters as they land.
      U.uCharge.value = c < 4.02 ? -0.4 + smooth(3.6, 4.0, c) * 4.4 : -9;
      U.uStrike.value = flash;
      U.uSweep.value = ((time * 0.55) % 3.4) * 2.6 - 1.6;
      glintU.uOn.value = ignite * on;
      glintU.uTime.value = time;
      boltGlowU.uOn.value = ignite * flick * on;
      group.position.set(0, 9.6 + 0.16 * Math.sin(time * 0.8) + leave * 7, 0);
      group.lookAt(camera.position);
      group.rotateY(0.12 * Math.sin(time * 0.45));
      group.rotateX(0.04 * Math.sin(time * 0.37));
      const frac = camera.aspect < 1 ? 0.86 : 0.42;
      group.scale.setScalar(BASE * Math.min(1, fitScale(group, camera, BASE * WIDTH, frac)));
    },
  };
}
