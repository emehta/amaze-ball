import * as THREE from "three";
import type { Theme } from "@/components/amaze-ball/theme";
import type { SphereMaterials, SphereParts } from "@/components/amaze-ball/sphere";
import { contactShadowTexture, lightPoolTexture, mirrorMaterial, SHELL_RADIUS } from "@/components/amaze-ball/meshes";
import { buildShell, createSphereMaterials } from "@/components/amaze-ball/sphere";
import { studioEnvironment } from "@/components/amaze-ball/studio";

/**
 * The game's set: the renderer, the studio light, the camera fitted between
 * the page's controls, the floor under the sphere, the sphere itself (the
 * shell, and whichever maze is in it), and the probe that renders the steel
 * ball's reflection. It draws; what moves, and when, is the game's.
 *
 * Lit like a product photograph, by a studio reflected in everything and
 * one key light from above casting real shadows, so the walls shade the
 * core and the ball shades the maze under it.
 */
export type Stage = {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  /** Everything that turns with the sphere. */
  readonly sphere: THREE.Group;
  /** The materials every maze is drawn with (see sphere.ts). */
  readonly materials: SphereMaterials;
  /** A touch screen: smaller maps, the reflection every other frame. */
  readonly phone: boolean;
  /** Fit the renderer and camera to the canvas, and the sphere to its room, as they are now. */
  fit(): void;
  /** The sphere's centre and radius on screen, in CSS pixels. */
  onScreen(): { x: number; y: number; r: number };
  setTheme(theme: Theme): void;
  /** Compile every shader the scene needs, in parallel where the browser can. */
  compile(): Promise<void>;
  /** Draw a frame. `ballHidden` while the ball is down the hole. */
  draw(parts: SphereParts, ballHidden: boolean): void;
  /** After the browser gives the GPU back: render again what it cannot keep. */
  restore(): void;
  dispose(): void;
};

/** How far above the sphere's middle the camera looks from. */
export const CAMERA_TILT = THREE.MathUtils.degToRad(12);
/** The smallest room the sphere is fitted to, in CSS pixels, however little the page leaves it. */
const MIN_ROOM = 160;

/**
 * The stage draws on `canvas`, which fills the page, and fits the sphere
 * into `room`: an empty box the page's stylesheet places between its
 * controls, wherever the layout puts them (below the sphere, or beside it
 * on a phone turned sideways).
 */
export function createStage(canvas: HTMLCanvasElement, room: HTMLElement): Stage {
  const phone = window.matchMedia("(pointer: coarse)").matches;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  // One generator for every studio, and the dark one made only when first
  // shown: each is a 6 MB target, and each generator compiles its shaders.
  const generator = new THREE.PMREMGenerator(renderer);
  let studios: Partial<Record<Theme, THREE.WebGLRenderTarget>> = {};
  const studio = (which: Theme) => (studios[which] ??= studioEnvironment(renderer, which === "dark", generator));
  let theme: Theme = "light";
  scene.environment = studio("light").texture;
  scene.environmentIntensity = 0.85;

  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
  camera.layers.enable(1);
  camera.layers.enable(2);
  const towardCamera = new THREE.Vector3();

  const key = new THREE.DirectionalLight(0xffffff, 1.9);
  key.position.set(-1.6, 4.2, 2.4);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(phone ? 1024 : 2048);
  key.shadow.camera.left = -1.15;
  key.shadow.camera.right = 1.15;
  key.shadow.camera.top = 1.15;
  key.shadow.camera.bottom = -1.15;
  key.shadow.camera.near = 2;
  key.shadow.camera.far = 8;
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = 0.012;
  scene.add(key);
  const fill = new THREE.HemisphereLight(0xffffff, 0xd8d4cc, 0.15);
  scene.add(fill);

  // Under the sphere, which stays put while the sphere turns above it: a
  // shadow on the light backdrop, a pool of light on the dark one.
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 3.4),
    new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, depthWrite: false, toneMapped: false }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.2;
  floor.renderOrder = -1;
  scene.add(floor);
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 4.6),
    new THREE.MeshBasicMaterial({ map: lightPoolTexture(), transparent: true, depthWrite: false, toneMapped: false }),
  );
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = -1.21;
  pool.renderOrder = -2;
  pool.visible = false;
  scene.add(pool);

  const sphere = new THREE.Group();
  sphere.add(buildShell());
  scene.add(sphere);

  // The ball's reflection of its surroundings: a small cube map rendered
  // from the ball's centre, the shell hidden from it.
  const reflection = new THREE.WebGLCubeRenderTarget(phone ? 96 : 160, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const probe = new THREE.CubeCamera(0.004, 6, reflection);
  scene.add(probe);
  const steel = mirrorMaterial(reflection.texture);
  const materials = createSphereMaterials(steel);

  const fit = () => {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    // The ratio changes when the window moves to another screen.
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // The sphere in its room, with air round it: 82% of the room's height,
    // 40px clear of its sides, and never more than 600px across.
    const page = canvas.getBoundingClientRect();
    const box = room.getBoundingClientRect();
    const tall = Math.max(MIN_ROOM, box.height);
    const radius = Math.min(tall * 0.41, (Math.max(MIN_ROOM, box.width) - 80) / 2, 300);
    const fovY = THREE.MathUtils.degToRad(camera.fov);
    const spread = (radius / (height / 2)) * Math.tan(fovY / 2);
    const distance = SHELL_RADIUS / Math.sin(Math.atan(spread));
    camera.position.set(0, Math.sin(CAMERA_TILT) * distance, Math.cos(CAMERA_TILT) * distance);
    camera.lookAt(0, 0, 0);
    towardCamera.copy(camera.position).normalize();
    // Then move the picture so its middle is the middle of the room.
    const x = box.left - page.left + box.width / 2;
    const y = box.top - page.top + box.height / 2;
    camera.setViewOffset(width, height, width / 2 - x, height / 2 - y, width, height);
    camera.updateProjectionMatrix();
  };

  const centre = new THREE.Vector3();
  const onScreen = () => {
    const rect = canvas.getBoundingClientRect();
    centre.set(0, 0, 0).project(camera);
    const fovY = THREE.MathUtils.degToRad(camera.fov);
    const r = (Math.tan(Math.asin(SHELL_RADIUS / camera.position.length())) / Math.tan(fovY / 2)) * (rect.height / 2);
    return {
      x: rect.left + ((centre.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - centre.y) / 2) * rect.height,
      r,
    };
  };

  const facing = new THREE.Vector3();
  const hole = new THREE.Vector3();
  /**
   * The see-through marks, only for what is round the back of the core: in
   * front, walls may hide the ball for a moment, and that is the maze.
   */
  const showIfBehind = (local: THREE.Vector3, mesh: THREE.Mesh) => {
    facing.copy(local).applyQuaternion(sphere.quaternion).normalize();
    const away = THREE.MathUtils.smoothstep(-facing.dot(towardCamera), -0.1, 0.15);
    (mesh.material as THREE.MeshBasicMaterial).opacity = away * mesh.userData.opacity;
    mesh.visible = away > 0.01;
  };

  let drawn = 0;
  const draw = (parts: SphereParts, ballHidden: boolean) => {
    parts.ghost.position.copy(parts.ballMesh.position);
    showIfBehind(parts.ballMesh.position, parts.ghost);
    if (ballHidden) parts.ghost.visible = false;
    const [hx, hy, hz] = parts.course.hole;
    showIfBehind(hole.set(hx, hy, hz), parts.holeGhost);

    // The ball's reflection is rendered with the ball hidden, from the last
    // shadows (the ball must shade the maze in the main frame, so it cannot
    // be in the map yet). The very first draw makes a shadow map first, or
    // the reflection would read a texture that is not there yet; after that,
    // on a phone, the reflection keeps up every other drawn frame.
    drawn++;
    if (drawn === 1) {
      renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);
    }
    if (drawn === 1 || !phone || drawn % 2 === 0) {
      parts.ballMesh.visible = false;
      // The ball reflects the lit studio in either theme: in the black one a
      // mirror sees almost nothing, and the ball read as a black marble.
      const background = scene.background;
      scene.background = studio("light").texture;
      sphere.updateMatrixWorld();
      probe.position.copy(parts.ballMesh.position).applyMatrix4(sphere.matrixWorld);
      probe.update(renderer, scene);
      scene.background = background;
      parts.ballMesh.visible = true;
    }
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
  };

  return {
    renderer,
    camera,
    sphere,
    materials,
    phone,
    fit,
    onScreen,
    setTheme(value) {
      theme = value;
      const dark = value === "dark";
      scene.environment = studio(value).texture;
      pool.visible = dark;
      (floor.material as THREE.MeshBasicMaterial).opacity = dark ? 0.85 : 1;
      fill.intensity = dark ? 0.3 : 0.15;
    },
    compile: () => renderer.compileAsync(scene, camera).then(() => undefined),
    draw,
    restore() {
      for (const target of Object.values(studios)) target?.dispose();
      studios = {};
      scene.environment = studio(theme).texture;
      drawn = 0;
    },
    dispose() {
      materials.dispose();
      scene.traverse((child) => {
        const mesh = child as THREE.Mesh;
        mesh.geometry?.dispose();
        const material = mesh.material as THREE.MeshBasicMaterial | THREE.MeshBasicMaterial[] | undefined;
        for (const m of Array.isArray(material) ? material : material ? [material] : []) {
          m.map?.dispose();
          m.dispose();
        }
      });
      steel.dispose();
      reflection.dispose();
      for (const target of Object.values(studios)) target?.dispose();
      generator.dispose();
      renderer.dispose();
    },
  };
}
