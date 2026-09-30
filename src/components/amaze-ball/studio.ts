import * as THREE from "three";

/**
 * The light the sphere is photographed in, as an environment map: what the
 * clear shell, the gloss on the plastic and the steel ball all reflect.
 *
 * A product photographer's studio rather than a room: a seamless grey
 * surround, one large softbox overhead, two tall strip lights raking in
 * from either side, and a pale floor. Every light has a feathered edge,
 * because a hard-edged rectangle reflects as a sharp white tile, and a
 * scatter of small tiles on a glossy sphere is what gives a render away.
 * three.js's stock RoomEnvironment lights a room with small ceiling boxes,
 * which is exactly that, and it was what the first version reflected.
 *
 * Values are linear light; the softboxes are brighter than white, which the
 * PMREM keeps.
 */

/** A soft-edged panel's texture: white fading to nothing toward its edges. */
function feather(width: number, height: number, softness: number): THREE.CanvasTexture {
  const w = 256;
  const h = Math.max(8, Math.round((256 * height) / width));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (g) {
    const image = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Distance in from the nearest edge, as a fraction of the short side.
        const dx = Math.min(x + 0.5, w - x - 0.5) / Math.min(w, h);
        const dy = Math.min(y + 0.5, h - y - 0.5) / Math.min(w, h);
        const t = Math.min(1, Math.min(dx, dy) / softness);
        const v = Math.round(255 * t * t * (3 - 2 * t));
        const i = (y * w + x) * 4;
        // An alpha map is read from its green channel, not its alpha: with
        // the fade only in alpha, every panel came out hard-edged.
        image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
        image.data[i + 3] = 255;
      }
    }
    g.putImageData(image, 0, 0);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  return texture;
}

type Panel = { size: [number, number]; at: [number, number, number]; power: number; soft: number };

const PANELS: Panel[] = [
  // The key: a large softbox above and a little in front, to the left, where
  // the shadow-casting light is.
  { size: [7.5, 5.5], at: [-3, 8.5, 3.5], power: 8.5, soft: 0.28 },
  // Two strips raking from the sides and a little behind: the long bright
  // edges down the shell that say "clear and round".
  { size: [1.6, 8], at: [-8.5, 1.2, -2], power: 8, soft: 0.35 },
  { size: [1.6, 8], at: [8.5, 1.8, -3], power: 5.5, soft: 0.35 },
];

/**
 * The same lights either way; what changes is the studio round them. In
 * dark it is a black seamless, the way a product is shot on black, so the
 * shell reflects the lights and nothing else rather than a grey veil.
 */
const SURROUND = {
  light: { top: [0.1, 0.1, 0.105], horizon: [0.3, 0.295, 0.285], floor: [0.55, 0.54, 0.52] },
  dark: { top: [0.012, 0.012, 0.014], horizon: [0.03, 0.03, 0.033], floor: [0.07, 0.07, 0.075] },
} as const;

/**
 * Render the studio into an environment map. Pass one PMREMGenerator for
 * every studio a page makes: each new generator compiles its shaders again.
 */
export function studioEnvironment(renderer: THREE.WebGLRenderer, dark = false, generator?: THREE.PMREMGenerator): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene();
  const disposables: { dispose(): void }[] = [];

  // The seamless surround: darker overhead and behind, pale floor below.
  const surround = new THREE.SphereGeometry(20, 64, 32);
  const colors: number[] = [];
  const position = surround.getAttribute("position");
  const tones = SURROUND[dark ? "dark" : "light"];
  const top = new THREE.Color(...tones.top);
  const horizon = new THREE.Color(...tones.horizon);
  const floor = new THREE.Color(...tones.floor);
  const c = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i) / 20;
    if (y >= 0) c.copy(horizon).lerp(top, Math.pow(y, 0.7));
    else c.copy(horizon).lerp(floor, Math.min(1, -y * 2.2));
    colors.push(c.r, c.g, c.b);
  }
  surround.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const surroundMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, toneMapped: false });
  scene.add(new THREE.Mesh(surround, surroundMaterial));
  disposables.push(surround, surroundMaterial);

  for (const panel of PANELS) {
    const texture = feather(panel.size[0], panel.size[1], panel.soft);
    const geometry = new THREE.PlaneGeometry(panel.size[0], panel.size[1]);
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(panel.power, panel.power, panel.power),
      alphaMap: texture,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...panel.at);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
    disposables.push(texture, geometry, material);
  }

  const pmrem = generator ?? new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, 0, 0.1, 40);
  if (!generator) pmrem.dispose();
  for (const d of disposables) d.dispose();
  return target;
}
