import * as THREE from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import type { SphereParts } from "@/components/amaze-ball/sphere";
import { buildShell, buildSphere, createSphereMaterials } from "@/components/amaze-ball/sphere";
import { steelMaterial } from "@/components/amaze-ball/meshes";
import { studioEnvironment } from "@/components/amaze-ball/studio";
import { buildTracks, CAMERA_TILT, frameAt, FPS, FRAMES, RADIUS } from "@/cover/choreography";

/**
 * The cover's set: the four maze balls on a glossy black table in a black
 * studio, the middle of the table in a pool of light. `seek(frame)` draws
 * exactly that frame, whatever came before, so the renderer can step
 * through the film at its own pace and the loop is seamless.
 */
export type Stage = {
  fps: number;
  frames: number;
  duration: number;
  seek(frame: number): void;
};

/**
 * How far the ball is lifted above the middle of the frame, as a share of
 * the frame's height, to leave the table and the level's name below it; and
 * where the studio's light is brightest, as a share of the height down.
 */
const LIFT = 0.1;
const BACKDROP_LIGHT = 0.34;

/** A glossy black table: the reflection, faded out toward the edges of the light. */
const TABLE_SHADER = {
  name: "CoverTable",
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    strength: { value: 0.3 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorld;
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 world = modelMatrix * vec4(position, 1.0);
      vWorld = world.xyz;
      gl_Position = projectionMatrix * viewMatrix * world;
    }`,
  fragmentShader: /* glsl */ `
    #define NEAR_FADE_START 0.5
    #define NEAR_FADE_END 2.7
    uniform sampler2D tDiffuse;
    uniform float strength;
    varying vec4 vUv;
    varying vec3 vWorld;
    void main() {
      vec3 reflected = texture2DProj(tDiffuse, vUv).rgb;
      // Brightest under the lights, gone by the edges of the frame; and,
      // as on a polished table rather than a mirror, fading with distance
      // toward the viewer, so the reflection ends above the level's name.
      float fade = 1.0 - smoothstep(0.6, 3.4, length(vWorld.xz));
      fade *= 1.0 - smoothstep(NEAR_FADE_START, NEAR_FADE_END, vWorld.z);
      gl_FragColor = vec4(reflected * strength * fade, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

/** The studio behind the table, drawn in the frame's own shape so its light stays round. */
function backdrop(aspect: number): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  const w = 400;
  const h = Math.round(w / aspect);
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (g) {
    const gradient = g.createRadialGradient(w / 2, h * BACKDROP_LIGHT, 0, w / 2, h * BACKDROP_LIGHT + w * 0.1, w * 1.05);
    gradient.addColorStop(0, "#26262b");
    gradient.addColorStop(0.45, "#141417");
    gradient.addColorStop(1, "#060607");
    g.fillStyle = gradient;
    g.fillRect(0, 0, w, h);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** The pool of light in the middle of the table. */
function pool(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  if (g) {
    const gradient = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, "rgba(255,255,255,0.13)");
    gradient.addColorStop(0.35, "rgba(255,255,255,0.07)");
    gradient.addColorStop(0.7, "rgba(255,255,255,0.02)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gradient;
    g.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** What one ball on the table needs: its maze, its shell, and its own reflection. */
type OnTable = {
  holder: THREE.Group;
  parts: SphereParts;
  cube: THREE.CubeCamera;
};

export function createStage(canvas: HTMLCanvasElement, labels: HTMLElement[]): Stage {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(window.devicePixelRatio || 1);
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  scene.background = backdrop(canvas.clientWidth / canvas.clientHeight);
  const dark = studioEnvironment(renderer, true);
  const light = studioEnvironment(renderer, false);
  scene.environment = dark.texture;
  scene.environmentIntensity = 0.85;

  // A long lens, the way products are shot, and a little above the table.
  const camera = new THREE.PerspectiveCamera(24, canvas.clientWidth / canvas.clientHeight, 0.5, 60);
  const fovY = THREE.MathUtils.degToRad(camera.fov);
  const halfWidth = Math.tan(fovY / 2) * camera.aspect;
  const across = 0.27; // the resting ball's radius as a share of the frame's width
  const distance = RADIUS / Math.sin(Math.atan(across * 2 * halfWidth));
  const tilt = THREE.MathUtils.degToRad(CAMERA_TILT);
  camera.position.set(0, Math.sin(tilt) * distance, Math.cos(tilt) * distance);
  camera.lookAt(0, 0, 0);
  // Lift the ball above the middle of the frame, for the table and its name below.
  camera.setViewOffset(canvas.clientWidth, canvas.clientHeight, 0, canvas.clientHeight * LIFT, canvas.clientWidth, canvas.clientHeight);
  camera.updateProjectionMatrix();
  camera.layers.enable(1);
  camera.layers.enable(3);

  const key = new THREE.DirectionalLight(0xffffff, 1.9);
  key.position.set(-1.6, 4.2, 2.4);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 2048);
  key.shadow.camera.left = -4.6;
  key.shadow.camera.right = 4.6;
  key.shadow.camera.top = 2.3;
  key.shadow.camera.bottom = -2.3;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 12;
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = 0.012;
  scene.add(key);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x303034, 0.3));

  // The table: a mirror, faded, under a pool of light and the balls' shadows.
  const table = new Reflector(new THREE.PlaneGeometry(16, 16), {
    textureWidth: canvas.clientWidth * renderer.getPixelRatio(),
    textureHeight: canvas.clientHeight * renderer.getPixelRatio(),
    shader: TABLE_SHADER,
    clipBias: 0.002,
  });
  table.rotation.x = -Math.PI / 2;
  table.position.y = -RADIUS;
  // Added to the backdrop rather than painted over it, so the studio sweeps
  // on into the table with no edge where the table ends.
  const tableMaterial = table.material as THREE.ShaderMaterial;
  tableMaterial.transparent = true;
  tableMaterial.blending = THREE.AdditiveBlending;
  tableMaterial.depthWrite = false;
  table.renderOrder = -2;
  scene.add(table);
  // The reflection must not reflect the backdrop too, or the table would glow.
  const reflect = table.onBeforeRender;
  table.onBeforeRender = function (...args: Parameters<typeof reflect>) {
    const background = scene.background;
    scene.background = null;
    reflect.apply(this, args);
    scene.background = background;
  };

  const poolMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(7, 7),
    new THREE.MeshBasicMaterial({ map: pool(), transparent: true, depthWrite: false, toneMapped: false }),
  );
  poolMesh.rotation.x = -Math.PI / 2;
  poolMesh.position.y = -RADIUS + 0.002;
  poolMesh.layers.set(3);
  scene.add(poolMesh);
  const shadows = new THREE.Mesh(new THREE.PlaneGeometry(12, 6), new THREE.ShadowMaterial({ opacity: 0.34 }));
  shadows.rotation.x = -Math.PI / 2;
  shadows.position.y = -RADIUS + 0.004;
  shadows.receiveShadow = true;
  shadows.layers.set(3);
  scene.add(shadows);

  const tracks = buildTracks();
  const balls: OnTable[] = tracks.map((track) => {
    const reflection = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const cube = new THREE.CubeCamera(0.004, 8, reflection);
    scene.add(cube);
    const steel = steelMaterial();
    steel.envMap = reflection.texture;
    // Four balls on the table at once: a set of materials each.
    const parts = buildSphere(track.level, track.maze, createSphereMaterials(steel), { startRing: false });
    const holder = new THREE.Group();
    // Refractive: offline, the cost of refraction is only render time.
    holder.add(parts.group, buildShell(true));
    scene.add(holder);
    return { holder, parts, cube };
  });

  const seek = (frame: number) => {
    const now = frameAt(tracks, frame);
    now.forEach((state, i) => {
      const ball = balls[i];
      const onScreen = Math.abs(state.x) < 2.7;
      ball.holder.visible = onScreen;
      ball.holder.position.set(state.x, 0, 0);
      ball.holder.quaternion.set(state.q[0], state.q[1], state.q[2], state.q[3]);
      ball.parts.ballMesh.position.set(state.ball[0], state.ball[1], state.ball[2]);
      const label = labels[i];
      if (label) {
        label.style.opacity = String(state.label);
        label.style.transform = `translate3d(0, ${((1 - state.label) * 10).toFixed(3)}px, 0)`;
      }
    });
    scene.updateMatrixWorld(true);

    // Each steel ball's reflection of the maze round it, in the lit studio.
    table.visible = false;
    const background = scene.background;
    scene.background = light.texture;
    for (const ball of balls) {
      if (!ball.holder.visible) continue;
      ball.parts.ballMesh.visible = false;
      ball.cube.position.copy(ball.parts.ballMesh.position).applyMatrix4(ball.holder.matrixWorld);
      ball.cube.update(renderer, scene);
      ball.parts.ballMesh.visible = true;
    }
    scene.background = background;
    table.visible = true;

    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
  };

  return { fps: FPS, frames: FRAMES, duration: FRAMES / FPS, seek };
}
