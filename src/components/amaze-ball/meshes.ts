import * as THREE from "three";
import type { V3 } from "@/components/amaze-ball/vec";
import type { Arc } from "@/components/amaze-ball/maze";
import type { Course } from "@/components/amaze-ball/physics";
import { radii, SHELL_RADIUS } from "@/components/amaze-ball/physics";

export { SHELL_RADIUS };

/**
 * The toy's parts, built to the course's measurements.
 *
 * Lengths are in units of the clear shell's inner radius. The core is sized
 * so the gap between it and the shell is just wider than the ball, which is
 * what holds the ball to the sphere's surface, and each wall rises from the
 * core almost to the shell so the ball cannot pass over it. Walls are drawn
 * exactly where the physics puts them: a wall's half thickness is the
 * physics' angle at the ball's centre, and its rounded ends are posts of the
 * same radius, the capsule the ball actually collides with.
 */
export type Dimensions = {
  core: number;
  /** Radius of the sphere the ball's centre runs on. */
  mid: number;
  ball: number;
  wallHalf: number;
  wallBase: number;
  wallTop: number;
  shellInner: number;
  shellOuter: number;
};

export function dimensions(course: Course): Dimensions {
  const { core, mid } = radii(course);
  const ball = course.ball * mid;
  return {
    core,
    mid,
    ball,
    wallHalf: course.wall * mid,
    wallBase: core - 0.02,
    wallTop: 1 - ball * 0.06,
    shellInner: 1,
    shellOuter: SHELL_RADIUS,
  };
}

type ProfilePoint = { s: number; r: number; ns: number; nr: number };

/**
 * A wall's cross-section, from the foot of one side over the top to the foot
 * of the other: straight sides and a top whose corners are rounded, the way
 * a moulded rib comes out of the tool.
 */
function wallProfile(d: Dimensions): ProfilePoint[] {
  const w = d.wallHalf;
  const bevel = Math.min(w * 0.85, (d.wallTop - d.wallBase) * 0.3);
  const top = d.wallTop;
  const points: ProfilePoint[] = [
    { s: -w, r: d.wallBase, ns: -1, nr: 0 },
    { s: -w, r: top - bevel, ns: -1, nr: 0 },
  ];
  const steps = 5;
  for (let i = 1; i <= steps; i++) {
    const a = Math.PI - (i / steps) * (Math.PI / 2);
    points.push({ s: -w + bevel + bevel * Math.cos(a), r: top - bevel + bevel * Math.sin(a), ns: Math.cos(a), nr: Math.sin(a) });
  }
  for (let i = 0; i <= steps; i++) {
    const a = Math.PI / 2 - (i / steps) * (Math.PI / 2);
    points.push({ s: w - bevel + bevel * Math.cos(a), r: top - bevel + bevel * Math.sin(a), ns: Math.cos(a), nr: Math.sin(a) });
  }
  points.push({ s: w, r: d.wallBase, ns: 1, nr: 0 });
  return points;
}

/** Every wall as one mesh, swept along its arc. */
export function wallGeometry(arcs: Arc[], d: Dimensions): THREE.BufferGeometry {
  const profile = wallProfile(d);
  const P = profile.length;
  const segmentsOf = (arc: Arc) => Math.max(2, Math.ceil(arc.angle / 0.025));
  let vertexCount = 0;
  let indexCount = 0;
  for (const arc of arcs) {
    const segments = segmentsOf(arc);
    vertexCount += (segments + 1) * P;
    indexCount += segments * (P - 1) * 6;
  }
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const shade = profile.map((point) => footShade(point.r, d));
  const indices = new Uint32Array(indexCount);
  let v = 0;
  let x = 0;

  for (const arc of arcs) {
    const segments = segmentsOf(arc);
    const [nx, ny, nz] = arc.normal;
    const [fx, fy, fz] = arc.from;
    // normal x from: the direction the arc runs in at its start.
    const ax = ny * fz - nz * fy;
    const ay = nz * fx - nx * fz;
    const az = nx * fy - ny * fx;
    const base = v;
    for (let k = 0; k <= segments; k++) {
      const t = (arc.angle * k) / segments;
      const c = Math.cos(t);
      const s = Math.sin(t);
      const px = fx * c + ax * s;
      const py = fy * c + ay * s;
      const pz = fz * c + az * s;
      for (let q = 0; q < P; q++) {
        const point = profile[q];
        colors[v * 3] = colors[v * 3 + 1] = colors[v * 3 + 2] = shade[q];
        positions[v * 3] = px * point.r + nx * point.s;
        positions[v * 3 + 1] = py * point.r + ny * point.s;
        positions[v * 3 + 2] = pz * point.r + nz * point.s;
        normals[v * 3] = nx * point.ns + px * point.nr;
        normals[v * 3 + 1] = ny * point.ns + py * point.nr;
        normals[v * 3 + 2] = nz * point.ns + pz * point.nr;
        v++;
      }
    }
    for (let k = 0; k < segments; k++) {
      for (let p = 0; p < P - 1; p++) {
        const a = base + k * P + p;
        const b = a + P;
        indices[x++] = a;
        indices[x++] = b;
        indices[x++] = a + 1;
        indices[x++] = a + 1;
        indices[x++] = b;
        indices[x++] = b + 1;
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/** One post, standing up the y axis from the core, domed like the walls. */
export function postGeometry(d: Dimensions): THREE.BufferGeometry {
  const w = d.wallHalf;
  const bevel = Math.min(w * 0.85, (d.wallTop - d.wallBase) * 0.3);
  const points = [new THREE.Vector2(0, d.wallBase), new THREE.Vector2(w, d.wallBase), new THREE.Vector2(w, d.wallTop - bevel)];
  const steps = 6;
  for (let i = 1; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    points.push(new THREE.Vector2(w - bevel + bevel * Math.cos(a), d.wallTop - bevel + bevel * Math.sin(a)));
  }
  points.push(new THREE.Vector2(0, d.wallTop));
  const geometry = new THREE.LatheGeometry(points, 20);
  const heights = geometry.getAttribute("position");
  const colors = new Float32Array(heights.count * 3);
  for (let i = 0; i < heights.count; i++) colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = footShade(heights.getY(i), d);
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/**
 * Walls darken toward their foot, where the core and the next wall keep the
 * light off them: the walls' half of the occlusion baked into the core.
 */
function footShade(r: number, d: Dimensions): number {
  const t = THREE.MathUtils.clamp((r - d.core) / (d.wallTop - d.core), 0, 1);
  return 0.5 + 0.5 * THREE.MathUtils.smoothstep(t, 0, 0.75);
}

/** The core's occlusion map as a texture the core's shader can read. */
export function occlusionTexture(data: Uint8Array, width: number, height: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, width, height, THREE.RedFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** A physics vector (a plain tuple) as a three.js one. */
export function toVector3(v: V3): THREE.Vector3 {
  return new THREE.Vector3(v[0], v[1], v[2]);
}

const UP = new THREE.Vector3(0, 1, 0);

/** Turns something built up the y axis to stand along `dir` instead. */
export function alongY(dir: THREE.Vector3): THREE.Quaternion {
  return new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize());
}

/**
 * On a dark backdrop a shadow has nothing to fall on, so the sphere stands
 * in a soft pool of light instead, as a product shot on black does.
 */
export function lightPoolTexture(): THREE.Texture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  if (g) {
    const gradient = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, "rgba(255,255,255,0.16)");
    gradient.addColorStop(0.45, "rgba(255,255,255,0.07)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gradient;
    g.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * A soft round shadow for the floor under the sphere, as a texture: the
 * sphere is always round from above, so a blurred disc is its shadow.
 */
export function contactShadowTexture(): THREE.Texture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  if (g) {
    const gradient = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, "rgba(20,18,16,0.55)");
    gradient.addColorStop(0.35, "rgba(20,18,16,0.32)");
    gradient.addColorStop(0.7, "rgba(20,18,16,0.08)");
    gradient.addColorStop(1, "rgba(20,18,16,0)");
    g.fillStyle = gradient;
    g.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** The uniforms the core's shaders add: where the hole is, and the core's shading. */
type CoreUniforms = {
  holeDir: { value: THREE.Vector3 };
  holeCos: { value: number };
  coreOcclusion?: { value: THREE.Texture };
};

/**
 * Point a core material (or its shadow's) at another hole and shading,
 * without compiling anything: these are uniforms, so a level switch that
 * uses this costs no shader link.
 */
export function aimCore(material: THREE.Material, hole: THREE.Vector3, holeAngle: number, occlusion?: THREE.Texture): void {
  const uniforms = material.userData.core as CoreUniforms | undefined;
  if (!uniforms) throw new Error("not a core material");
  uniforms.holeDir.value.copy(hole).normalize();
  uniforms.holeCos.value = Math.cos(holeAngle);
  if (occlusion && uniforms.coreOcclusion) uniforms.coreOcclusion.value = occlusion;
}

/**
 * The core's plastic, with a round hole cut through it where the maze ends.
 * The hole is cut in the fragment shader, by direction from the centre, so
 * the sphere stays one smooth mesh.
 */
export function coreMaterial(
  color: THREE.Color,
  hole: THREE.Vector3,
  holeAngle: number,
  occlusion: THREE.Texture,
): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    ...PLASTIC,
    color,
  });
  const uniforms: Required<CoreUniforms> = {
    holeDir: { value: hole.clone().normalize() },
    holeCos: { value: Math.cos(holeAngle) },
    coreOcclusion: { value: occlusion },
  };
  material.userData.core = uniforms;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.holeDir = uniforms.holeDir;
    shader.uniforms.holeCos = uniforms.holeCos;
    shader.uniforms.coreOcclusion = uniforms.coreOcclusion;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vCoreDir;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCoreDir = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform vec3 holeDir;\nuniform float holeCos;\nuniform sampler2D coreOcclusion;\nvarying vec3 vCoreDir;",
      )
      .replace("void main() {", "void main() {\n  if (dot(normalize(vCoreDir), holeDir) > holeCos) discard;")
      .replace(
        "#include <map_fragment>",
        [
          "#include <map_fragment>",
          "vec3 coreDir = normalize(vCoreDir);",
          "vec2 coreUv = vec2(atan(coreDir.x, coreDir.z) / 6.28318530718 + 0.5, acos(clamp(coreDir.y, -1.0, 1.0)) / 3.14159265359);",
          "float coreLight = texture2D(coreOcclusion, coreUv).r;",
          "diffuseColor.rgb *= coreLight;",
        ].join("\n"),
      )
      .replace(
        "#include <aomap_fragment>",
        "#include <aomap_fragment>\nreflectedLight.indirectSpecular *= mix(0.35, 1.0, coreLight);",
      );
  };
  material.customProgramCacheKey = () => "amaze-ball-core";
  return material;
}

/**
 * What the core casts its shadow with: the same hole cut, so light still
 * falls into the hole and onto a ball resting in it.
 */
export function holeDepthMaterial(hole: THREE.Vector3, holeAngle: number): THREE.MeshDepthMaterial {
  const material = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  const uniforms: CoreUniforms = { holeDir: { value: hole.clone().normalize() }, holeCos: { value: Math.cos(holeAngle) } };
  material.userData.core = uniforms;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.holeDir = uniforms.holeDir;
    shader.uniforms.holeCos = uniforms.holeCos;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vCoreDir;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCoreDir = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 holeDir;\nuniform float holeCos;\nvarying vec3 vCoreDir;")
      .replace("void main() {", "void main() {\n  if (dot(normalize(vCoreDir), holeDir) > holeCos) discard;");
  };
  material.customProgramCacheKey = () => "amaze-ball-core-depth";
  return material;
}

/**
 * Moulded ABS: a satin body under a thin gloss, which is where the sharp
 * highlights on a toy like this come from.
 */
export const PLASTIC = {
  roughness: 0.4,
  metalness: 0,
  clearcoat: 0.7,
  clearcoatRoughness: 0.07,
  specularIntensity: 0.5,
  envMapIntensity: 1,
} as const;

/** The steel ball: polished, so almost all of what it shows is reflection. */
export function steelMaterial(roughness = 0.05): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#e9eaec"),
    metalness: 1,
    roughness,
  });
}

/**
 * The polished steel ball, for the game: a mirror of the cube map rendered
 * from where the ball sits, tinted a shade toward steel.
 *
 * Deliberately not a PBR material. three.js prefilters any cube map given to
 * one (PMREM, eighteen passes) every time it is rendered again, which for a
 * reflection rendered every frame cost 5 ms of a 12 ms frame; a ball this
 * polished needs no blur, so it samples the cube map as it is.
 */
export function mirrorMaterial(reflection: THREE.Texture): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color("#e4e5e8"),
    envMap: reflection,
    combine: THREE.MultiplyOperation,
    reflectivity: 1,
  });
}

/**
 * The clear acrylic shell.
 *
 * By default not refractive: a shell a millimetre thick bends nothing you
 * could see, and refraction makes three.js render the whole scene again
 * into a second, multisampled, mipmapped target every frame (4 ms and about
 * 240 MB at 2560 by 1600). Instead the shell draws only what it reflects,
 * added over the maze (black body, blended one to one-minus-alpha), which
 * keeps the bright rim and the softboxes. The project cover, rendered
 * offline, uses the refractive version.
 */
export function shellMaterial(refractive = false): THREE.MeshPhysicalMaterial {
  if (refractive) {
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#ffffff"),
      metalness: 0,
      roughness: 0,
      transmission: 1,
      thickness: 0.012,
      ior: 1.49,
      specularIntensity: 1,
      attenuationColor: new THREE.Color("#f4f8fb"),
      attenuationDistance: 4,
      // Nothing behind the shell needs hiding by it, and the x-ray marks
      // inside must still find the depth of what is really in front of them.
      depthWrite: false,
    });
  }
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#000000"),
    metalness: 0,
    roughness: 0,
    ior: 1.49,
    specularIntensity: 1,
    transparent: true,
    opacity: SHELL_HAZE,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    premultipliedAlpha: false,
    depthWrite: false,
  });
}

/** How much the shell dims what is behind it: the faint haze of real acrylic. */
const SHELL_HAZE = 0.05;

/** The seam where the shell's two halves were welded. */
export function seamMaterial(refractive = false): THREE.MeshPhysicalMaterial {
  if (refractive) {
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#ffffff"),
      roughness: 0.22,
      transmission: 0.55,
      thickness: 0.02,
      ior: 1.49,
    });
  }
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#ffffff"),
    roughness: 0.25,
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
  });
}

/**
 * Drawn only where something hides it: how the ball and the hole are found
 * when they are round the back, like seeing them through the plastic.
 */
export function xrayMaterial(color: string, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color(color),
    transparent: true,
    opacity,
    depthWrite: false,
    depthFunc: THREE.GreaterDepth,
  });
}
