import { useEffect, useMemo, useSyncExternalStore } from "react";
import * as THREE from "three/webgpu";
import {
  abs,
  atan,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cameraWorldMatrix,
  clamp,
  cos,
  Discard,
  dot,
  dFdx,
  dFdy,
  emissive,
  exp,
  float,
  floor,
  Fn,
  fract,
  hash,
  If,
  instancedArray,
  instanceIndex,
  length,
  Loop,
  luminance,
  max,
  min,
  mix,
  modelWorldMatrix,
  mrt,
  normalize,
  output,
  positionLocal,
  positionView,
  positionWorld,
  pow,
  screenUV,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  time,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
  vec4,
  int,
} from "three/tsl";
import {
  controlKey,
  defineControls,
  useControlValues,
  withDefaults,
  type ControlDef,
} from "../state/controls";
import { isWireOnly, quality } from "../state/quality";

// Hidden objects registry (excluded from reflection/PMREM probes)
const hiddenObjects = new Set<THREE.Object3D>();
export function registerProbeHidden(obj: THREE.Object3D) {
  hiddenObjects.add(obj);
  return () => {
    hiddenObjects.delete(obj);
  };
}
export function getProbeHiddenList() {
  return [...hiddenObjects];
}
export function withProbeHidden<T>(fn: () => T): T {
  const restored: THREE.Object3D[] = [];
  for (const obj of hiddenObjects) {
    if (obj.visible) {
      obj.visible = false;
      restored.push(obj);
    }
  }
  try {
    return fn();
  } finally {
    for (const obj of restored) obj.visible = true;
  }
}

export const atriumWorldBox = new THREE.Box3();
export const treeWorldBox = new THREE.Box3();
export const formWorldBounds = {
  center: new THREE.Vector3(),
  size: 0,
  extent: new THREE.Vector3(1, 1, 1),
};

// Shared noise texture for fog, reveal wave, light shafts, mist
function createNoiseTexture(size = 128, baseFreq = 8): THREE.DataTexture {
  const hash2 = (x: number, y: number, period: number) => {
    const px = ((x % period) + period) % period;
    const py = ((y % period) + period) % period;
    const s = Math.sin(px * 127.1 + py * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const vnoise = (x: number, y: number, period: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy, period);
    const b = hash2(ix + 1, iy, period);
    const c = hash2(ix, iy + 1, period);
    const d = hash2(ix + 1, iy + 1, period);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let val = 0;
      let amp = 0.5;
      let freq = baseFreq;
      for (let o = 0; o < 4; o++) {
        val += amp * vnoise((x / size) * freq, (y / size) * freq, freq);
        amp *= 0.5;
        freq *= 2;
      }
      const byte = Math.round((val / 0.9375) * 255);
      data.set([byte, byte, byte, 255], (y * size + x) * 4);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export const sharedNoiseTex = createNoiseTexture(quality.tier >= 2 ? 128 : 64, 8);

// Helper to define uniform-backed TSL materials
export function defineShaderMaterial<T extends Record<string, ControlDef>, R extends { material: any; extras?: any }>(spec: {
  id: string;
  name: string;
  uniforms: T;
  material: (u: any, arg?: any) => R;
}) {
  function use(arg?: any): R & { uniforms: any } {
    const bundle = useMemo(() => {
      const uniforms: Record<string, any> = {};
      for (const k in spec.uniforms) {
        const def = spec.uniforms[k];
        if (def.kind === "number") uniforms[k] = uniform(def.value);
        else if (def.kind === "color") uniforms[k] = uniform(new THREE.Color(def.value));
        else if (def.kind === "boolean") uniforms[k] = uniform(def.value);
      }
      return { uniforms, result: spec.material(uniforms, arg) };
    }, []);

    const allValues = useControlValues();
    useEffect(() => {
      for (const k in spec.uniforms) {
        const def = spec.uniforms[k];
        const val = allValues[controlKey(spec.id, k)];
        if (def.kind === "number" && typeof val === "number" && Number.isFinite(val)) {
          bundle.uniforms[k].value = val;
        } else if (def.kind === "boolean" && typeof val === "boolean") {
          bundle.uniforms[k].value = val;
        } else if (def.kind === "color" && typeof val === "string") {
          bundle.uniforms[k].value.set(val);
        }
      }
    }, [bundle, allValues]);

    return { ...bundle.result, uniforms: bundle.uniforms };
  }
  return { id: spec.id, name: spec.name, uniforms: spec.uniforms, use };
}

// 2D Eulerian Fluid Grid helper
export function createFluidGrid(nx: number, ny: number) {
  const cells = nx * ny;
  const cell = (idx: any) => {
    const f = float(idx);
    const y = floor(f.div(nx));
    return vec2(f.sub(y.mul(nx)), y);
  };
  const at = (coord: any) => int(clamp(coord.y, 0, ny - 1).mul(nx).add(clamp(coord.x, 0, nx - 1)));
  const offset = (coord: any, dx: number, dy: number) => at(coord.add(vec2(dx, dy)));
  const interp = (pos: any) => {
    const p = clamp(pos.sub(0.5), vec2(0, 0), vec2(nx - 1, ny - 1));
    const i = floor(p);
    return { f: p.sub(i), a: at(i), b: at(i.add(vec2(1, 0))), c: at(i.add(vec2(0, 1))), d: at(i.add(vec2(1, 1))) };
  };
  return {
    nx,
    ny,
    cells,
    cell,
    at,
    offset,
    vector: () => instancedArray(cells, "vec2"),
    scalar: () => instancedArray(cells, "float"),
    sample: (buf: any, pos: any) => {
      const { f, a, b, c, d } = interp(pos);
      return mix(mix(buf.element(a), buf.element(b), f.x), mix(buf.element(c), buf.element(d), f.x), f.y);
    },
    sampleScalar: (buf: any, pos: any) => {
      const { f, a, b, c, d } = interp(pos);
      return mix(mix(buf.element(a), buf.element(b), f.x), mix(buf.element(c), buf.element(d), f.x), f.y);
    },
  };
}

export const gaussPoint = (p: any, c: any, r: any) => {
  const d = p.sub(c);
  return exp(dot(d, d).div(r.mul(r)).negate());
};

export const gaussSegment = (p: any, a: any, b: any, r: any) => {
  const ab = b.sub(a);
  const t = clamp(dot(p.sub(a), ab).div(max(dot(ab, ab), 1e-6)), 0, 1);
  return gaussPoint(p, a.add(ab.mul(t)), r);
};

export function createFluidSolver(opts: {
  grid: ReturnType<typeof createFluidGrid>;
  velocity: any;
  h: any;
  delta: any;
  dissipation: any;
  vorticity: any;
  maxSpeed: number;
  stir: (vel: any, pos: any) => any;
}) {
  const { grid, velocity, h, delta, stir } = opts;
  const { cell, offset, sample } = grid;
  const tempVel = grid.vector();
  const pressA = grid.scalar();
  const pressB = grid.scalar();
  const div = grid.scalar();
  const curl = grid.scalar();

  const computeCurl = Fn(() => {
    const c = cell(instanceIndex);
    const r = velocity.element(offset(c, 1, 0));
    const l = velocity.element(offset(c, -1, 0));
    const t = velocity.element(offset(c, 0, 1));
    const b = velocity.element(offset(c, 0, -1));
    curl.element(instanceIndex).assign(r.y.sub(l.y).div(h.x.mul(2)).sub(t.x.sub(b.x).div(h.y.mul(2))));
  })().compute(grid.cells);

  const advect = Fn(() => {
    const c = cell(instanceIndex);
    const vel = velocity.element(instanceIndex);
    const back = c.add(0.5).sub(vel.mul(delta).div(h));
    const advected = sample(velocity, back);

    const gx = abs(curl.element(offset(c, 1, 0))).sub(abs(curl.element(offset(c, -1, 0))));
    const gy = abs(curl.element(offset(c, 0, 1))).sub(abs(curl.element(offset(c, 0, -1))));
    const grad = vec2(gx.div(h.x), gy.div(h.y));
    const nGrad = grad.div(max(length(grad), 1e-5));
    const w = curl.element(instanceIndex);
    const force = vec2(nGrad.y.mul(w), nGrad.x.mul(w).negate()).mul(opts.vorticity).mul(min(h.x, h.y));

    const pos = c.add(0.5).mul(h);
    const stirred = stir(advected.add(force.mul(delta)), pos);
    const damped = stirred.mul(exp(opts.dissipation.mul(delta).negate()));
    const spd = length(damped);
    tempVel.element(instanceIndex).assign(damped.mul(min(float(1), float(opts.maxSpeed).div(max(spd, 1e-5)))));
  })().compute(grid.cells);

  const computeDiv = Fn(() => {
    const c = cell(instanceIndex);
    const r = tempVel.element(offset(c, 1, 0));
    const l = tempVel.element(offset(c, -1, 0));
    const t = tempVel.element(offset(c, 0, 1));
    const b = tempVel.element(offset(c, 0, -1));
    div.element(instanceIndex).assign(r.x.sub(l.x).div(h.x.mul(2)).add(t.y.sub(b.y).div(h.y.mul(2))));
    pressA.element(instanceIndex).assign(pressA.element(instanceIndex).mul(0.8));
  })().compute(grid.cells);

  const makeJacobi = (src: any, dst: any) =>
    Fn(() => {
      const c = cell(instanceIndex);
      const ix = float(1).div(h.x.mul(h.x));
      const iy = float(1).div(h.y.mul(h.y));
      const sx = src.element(offset(c, 1, 0)).add(src.element(offset(c, -1, 0))).mul(ix);
      const sy = src.element(offset(c, 0, 1)).add(src.element(offset(c, 0, -1))).mul(iy);
      dst.element(instanceIndex).assign(sx.add(sy).sub(div.element(instanceIndex)).div(ix.add(iy).mul(2)));
    })().compute(grid.cells);

  const jacobiAB = makeJacobi(pressA, pressB);
  const jacobiBA = makeJacobi(pressB, pressA);

  const subtractGrad = Fn(() => {
    const c = cell(instanceIndex);
    const px = pressA.element(offset(c, 1, 0)).sub(pressA.element(offset(c, -1, 0))).div(h.x.mul(2));
    const py = pressA.element(offset(c, 0, 1)).sub(pressA.element(offset(c, 0, -1))).div(h.y.mul(2));
    velocity.element(instanceIndex).assign(tempVel.element(instanceIndex).sub(vec2(px, py)));
  })().compute(grid.cells);

  return {
    passes(iters: number) {
      const list = [computeCurl, advect, computeDiv];
      for (let i = 0; i < iters; i++) list.push(jacobiAB, jacobiBA);
      list.push(subtractGrad);
      return list;
    },
  };
}

// 3D Curl Noise (used by Curtain & Particles)
const CURL_OCTAVES = [
  { amplitude: 1, waves: [[0.82, 0.31, -0.48], [-0.27, 0.91, 0.36], [0.44, -0.39, 0.81]] as const, phase: [0, 1.7, 3.1] as const, speed: 1 },
  { amplitude: 0.5, waves: [[-1.52, 0.97, 0.63], [1.21, 0.48, -1.47], [0.39, -1.68, -0.92]] as const, phase: [2.3, 0.4, 5.2] as const, speed: 1.6 },
  { amplitude: 0.25, waves: [[2.9, -1.8, 1.1], [-0.9, -2.7, 2.2], [1.9, 2.4, 2.5]] as const, phase: [4.4, 2.9, 0.8] as const, speed: 2.3 },
];
const ACTIVE_CURL_OCTAVES = quality.tier >= 3 ? CURL_OCTAVES : CURL_OCTAVES.slice(0, 2);
const ACTIVE_CURL_SUM = ACTIVE_CURL_OCTAVES.reduce((s, o) => s + o.amplitude, 0);

export function sampleCurlNoise(p: any, t: any) {
  let acc: any = vec3(0, 0, 0);
  for (const oct of ACTIVE_CURL_OCTAVES) {
    const [w0, w1, w2] = oct.waves.map(([x, y, z]) => vec3(x, y, z));
    const [c0, c1, c2] = [w0, w1, w2].map((w, idx) => cos(dot(p, w).add(t.mul(oct.speed)).add(oct.phase[idx])));
    const curlVec = vec3(
      w2.y.mul(c2).sub(w1.z.mul(c1)),
      w0.z.mul(c0).sub(w2.x.mul(c2)),
      w1.x.mul(c1).sub(w0.y.mul(c0))
    );
    acc = acc.add(curlVec.mul(oct.amplitude));
  }
  return acc.div(ACTIVE_CURL_SUM);
}

// Fog Uniforms & Volumetric Fog Node
export const FOG_UNIFORMS = {
  enabled: uniform(1),
  color: uniform(new THREE.Color("#0D1618")),
  near: uniform(23.5),
  far: uniform(38),
  amount: uniform(0.32),
  heightTop: uniform(17.05),
  heightFade: uniform(19.55),
  heightDensity: uniform(0.025),
  noiseScale: uniform(0.155),
  noiseSpeed: uniform(0.12),
  noiseAmount: uniform(0.98),
  scatterColor: uniform(new THREE.Color("#4F5969")),
  scatter: uniform(2.23),
  scatterPower: uniform(6),
  shadow: uniform(0.35),
  shadowNear: uniform(6),
  shadowFar: uniform(30),
  sunDirection: uniform(new THREE.Vector3(0, 1, 0)),
  glowPosition: uniform(new THREE.Vector3()),
  glowColor: uniform(new THREE.Color()),
  glowIntensity: uniform(0),
  glowRadius: uniform(1.5),
  glowRange: uniform(12),
};

function fogNoise(pos: any) {
  const t = time.mul(FOG_UNIFORMS.noiseSpeed);
  const uv0 = vec2(pos.x, pos.z).mul(FOG_UNIFORMS.noiseScale);
  const n0 = texture(sharedNoiseTex, uv0.add(vec2(t, t.mul(0.6)))).r;
  if (!quality.fogFineSmoke) return mix(float(1), n0.mul(2), FOG_UNIFORMS.noiseAmount);
  const n1 = texture(sharedNoiseTex, uv0.mul(2.7).add(vec2(t.mul(-1.3), pos.y.mul(0.15)))).r;
  const combined = n0.mul(0.65).add(n1.mul(0.35));
  return mix(float(1), combined.mul(2), FOG_UNIFORMS.noiseAmount);
}

function evalFogFactors(pos: any) {
  const dist = length(pos.sub(cameraPosition));
  const distFactor = smoothstep(FOG_UNIFORMS.near, max(FOG_UNIFORMS.far, FOG_UNIFORMS.near.add(0.001)), dist).mul(FOG_UNIFORMS.amount);
  const heightRatio = clamp(FOG_UNIFORMS.heightTop.sub(pos.y).div(max(FOG_UNIFORMS.heightFade, 0.001)), 0, 1);
  const heightFog = exp(FOG_UNIFORMS.heightDensity.mul(dist).mul(heightRatio).mul(fogNoise(pos)).negate()).oneMinus();
  const factor = distFactor.oneMinus().mul(heightFog.oneMinus()).oneMinus().mul(FOG_UNIFORMS.enabled);
  const shade = smoothstep(FOG_UNIFORMS.shadowNear, max(FOG_UNIFORMS.shadowFar, FOG_UNIFORMS.shadowNear.add(0.001)), dist)
    .mul(FOG_UNIFORMS.shadow)
    .mul(FOG_UNIFORMS.enabled)
    .oneMinus();
  return { factor, shade };
}

export const fogTransmittance = (pos: any = positionWorld) => {
  const { factor, shade } = evalFogFactors(pos);
  return factor.oneMinus().mul(shade);
};

export const lampScatterDecay = (pos: any) => {
  const d2 = pos.sub(FOG_UNIFORMS.glowPosition).lengthSq();
  const r2 = FOG_UNIFORMS.glowRadius.mul(FOG_UNIFORMS.glowRadius);
  const edge = float(1).div(FOG_UNIFORMS.glowRange.mul(FOG_UNIFORMS.glowRange).add(r2));
  const peak = float(1).div(r2).sub(edge);
  return clamp(float(1).div(d2.add(r2)).sub(edge).div(peak), 0, 1);
};

export function createVolumetricFogNode() {
  return Fn(() => {
    const { factor, shade } = evalFogFactors(positionWorld);
    const scatter = pow(max(dot(normalize(positionWorld.sub(cameraPosition)), FOG_UNIFORMS.sunDirection), 0), FOG_UNIFORMS.scatterPower).mul(
      FOG_UNIFORMS.scatter
    );
    const fogCol = FOG_UNIFORMS.color.rgb.add(FOG_UNIFORMS.scatterColor.rgb.mul(scatter));
    const col = mix(output.rgb.mul(shade), fogCol, factor).toVar();

    If(FOG_UNIFORMS.glowIntensity.greaterThan(0), () => {
      const toFrag = positionWorld.sub(cameraPosition);
      const len = length(toFrag);
      const ray = toFrag.div(max(len, 1e-4));
      const toLamp = FOG_UNIFORMS.glowPosition.sub(cameraPosition);
      const proj = dot(toLamp, ray);
      const perp = length(toLamp.sub(ray.mul(proj)));
      const range2 = FOG_UNIFORMS.glowRange.mul(FOG_UNIFORMS.glowRange);
      const chord = sqrt(max(range2.sub(perp.mul(perp)), 0));
      const t0 = clamp(proj.sub(chord), 0, len);
      const t1 = clamp(proj.add(chord), 0, len);
      const rad = max(perp, FOG_UNIFORMS.glowRadius);
      const integral = max(atan(t1.sub(proj).div(rad)).sub(atan(t0.sub(proj).div(rad))).div(rad).sub(t1.sub(t0).div(range2)), 0);
      col.addAssign(FOG_UNIFORMS.glowColor.rgb.mul(integral).mul(FOG_UNIFORMS.glowIntensity).mul(FOG_UNIFORMS.enabled));
    });

    return vec4(col, output.a);
  })();
}

// Reveal Wave & About Sweep Uniforms
export const WAVE_UNIFORMS = {
  active: uniform(0),
  center: uniform(new THREE.Vector3()),
  descent: uniform(1),
  lines: uniform(1),
  surface: uniform(1),
  revealSurface: uniform(1),
  well: uniform(1),
  cage: uniform(1),
  foreground: uniform(0),
  wellRadius: uniform(7),
  wellBottom: uniform(0),
  wellTop: uniform(20),
  pulseFront: uniform(1),
  pulseFade: uniform(0),
  pulseTail: uniform(1),
  pulseShift: uniform(new THREE.Vector2()),
  pulseBand: uniform(4),
  pulseTrailLevel: uniform(1),
  pulseFalloff: uniform(1),
  pulseBreakup: uniform(0),
  room: uniform(40),
  noiseScale: uniform(0.12),
  noiseAmount: uniform(1.75),
  curve: uniform(2.2),
  lineColor: uniform(new THREE.Color("#ff6675")),
  lineOpacity: uniform(1.55),
  lineGlow: uniform(0.75),
  pulseSpeed: uniform(6),
  pulseAmount: uniform(0.6),
  trail: uniform(40),
  trailFloor: uniform(0.2),
  wireLevel: uniform(0.5),
  bandColor: uniform(new THREE.Color("#ff2a3c")),
  bandWidth: uniform(9.2),
  bandGlow: uniform(0.5),
  trailLength: uniform(12),
  trailGlow: uniform(2),
  dripDensity: uniform(2),
  scanSize: uniform(0.04),
  leafLag: uniform(3),
  leafFlash: uniform(3),
  barkFlash: uniform(2),
  plantFlashLength: uniform(12.1),
};

export const SWEEP_UNIFORMS = {
  front: uniform(0),
  width: uniform(3),
  fade: uniform(0),
  glow: uniform(0.5),
  flash: uniform(1),
  scanGap: uniform(1),
  clear: uniform(0),
  treeAt: uniform(new THREE.Vector2()),
  treeClear: uniform(0),
};

export function waveDistance(pos: any) {
  const n = texture(sharedNoiseTex, vec2(pos.x.add(pos.y.mul(0.7)), pos.z.sub(pos.y.mul(0.4))).mul(WAVE_UNIFORMS.noiseScale))
    .r.sub(0.5)
    .mul(2)
    .mul(WAVE_UNIFORMS.noiseAmount);
  const horiz = length(vec2(pos.x, pos.z).sub(vec2(WAVE_UNIFORMS.center.x, WAVE_UNIFORMS.center.z)));
  const vert = abs(pos.y.sub(WAVE_UNIFORMS.center.y)).mul(WAVE_UNIFORMS.descent);
  return horiz.add(vert).add(n);
}

export const waveReach = (lever: any, extra: any = 0) =>
  mix(WAVE_UNIFORMS.noiseAmount.negate(), WAVE_UNIFORMS.room.add(WAVE_UNIFORMS.noiseAmount).add(extra), pow(lever, WAVE_UNIFORMS.curve));

export function roomEdgeIntensity(pos: any, dist: any, seed: any, wireMode = false) {
  const edge = (lim: any, d: any) => smoothstep(lim, lim.sub(0.6), d);
  const lineLim = waveReach(WAVE_UNIFORMS.lines);
  const surfLim = waveReach(WAVE_UNIFORMS.surface);
  const trail = smoothstep(lineLim.sub(WAVE_UNIFORMS.trail), lineLim, dist);
  const base = wireMode
    ? edge(lineLim, dist).mul(mix(WAVE_UNIFORMS.wireLevel, 1, trail.mul(clamp(WAVE_UNIFORMS.lines.oneMinus().mul(4), 0, 1))))
    : edge(lineLim, dist).mul(mix(WAVE_UNIFORMS.trailFloor, 1, trail)).mul(smoothstep(surfLim.sub(1), surfLim.add(0.2), dist));

  const rel = vec2(pos.x, pos.z).sub(vec2(WAVE_UNIFORMS.center.x, WAVE_UNIFORMS.center.z));
  const shifted = dist.sub(length(rel)).add(length(rel.sub(WAVE_UNIFORMS.pulseShift)));
  const shiftLen = length(WAVE_UNIFORMS.pulseShift);
  const frontLim = waveReach(WAVE_UNIFORMS.pulseFront, shiftLen);
  const bandStart = frontLim.sub(WAVE_UNIFORMS.pulseBand);
  const head = smoothstep(bandStart, frontLim, shifted);
  const tailLim = min(waveReach(WAVE_UNIFORMS.pulseTail, shiftLen), bandStart.sub(0.01));
  const tail = smoothstep(tailLim, bandStart, shifted);
  const brk = seed.mul(WAVE_UNIFORMS.pulseBreakup);
  const tailMask = pow(tail, WAVE_UNIFORMS.pulseFalloff).mul(smoothstep(brk, brk.add(0.05), tail)).mul(WAVE_UNIFORMS.pulseTrailLevel);
  return max(base, edge(frontLim, shifted).mul(max(head, tailMask)).mul(WAVE_UNIFORMS.pulseFade));
}

export function chamberWellMask(pos: any, lever: any = WAVE_UNIFORMS.well) {
  const horiz = length(vec2(pos.x, pos.z).sub(vec2(WAVE_UNIFORMS.center.x, WAVE_UNIFORMS.center.z)));
  const span = WAVE_UNIFORMS.wellTop.sub(WAVE_UNIFORMS.wellBottom).add(WAVE_UNIFORMS.wellRadius.mul(0.5));
  return mix(WAVE_UNIFORMS.wellBottom, WAVE_UNIFORMS.wellBottom.add(span), lever).sub(pos.y.add(horiz.mul(0.5)));
}

export function chamberWellEdges(pos: any, dist: any, wireMode = false) {
  const rel = abs(vec2(pos.x, pos.z).sub(vec2(WAVE_UNIFORMS.center.x, WAVE_UNIFORMS.center.z)));
  const box = max(rel.x, rel.y);
  const well = chamberWellMask(pos);
  const surfLim = waveReach(WAVE_UNIFORMS.surface);
  const mask = smoothstep(WAVE_UNIFORMS.wellRadius, WAVE_UNIFORMS.wellRadius.sub(0.5), box).mul(smoothstep(0, 0.6, well)).mul(0.5);
  return wireMode ? mask : mask.mul(smoothstep(surfLim.sub(1), surfLim.add(0.2), dist));
}

export function revealSurfaceMask(pos: any, lever: any = WAVE_UNIFORMS.surface) {
  return Fn(() => {
    const out = vec2(1, 0).toVar();
    If(WAVE_UNIFORMS.active.greaterThan(0.5), () => {
      const d = waveDistance(pos);
      const lim = waveReach(lever);
      const mask = smoothstep(lim, lim.sub(0.08), d);
      const band = pow(smoothstep(lim.sub(WAVE_UNIFORMS.bandWidth), lim, d), 2).mul(mask);
      out.assign(vec2(mask, band));
    });
    return out;
  })();
}

function sweepBandProfile(dist: any) {
  const front = smoothstep(SWEEP_UNIFORMS.front, SWEEP_UNIFORMS.front.sub(0.08), dist);
  const back = smoothstep(SWEEP_UNIFORMS.front.sub(SWEEP_UNIFORMS.width.mul(2)), SWEEP_UNIFORMS.front.sub(SWEEP_UNIFORMS.width), dist);
  const glow = pow(smoothstep(SWEEP_UNIFORMS.front.sub(WAVE_UNIFORMS.bandWidth), SWEEP_UNIFORMS.front, dist), 2).mul(front);
  return { real: front.mul(back), glow };
}

function clearChamberMask(pos: any) {
  const r = length(vec2(pos.x, pos.z).sub(vec2(WAVE_UNIFORMS.center.x, WAVE_UNIFORMS.center.z)));
  return smoothstep(SWEEP_UNIFORMS.clear.mul(0.6), max(SWEEP_UNIFORMS.clear, 0.001), r);
}

export function aboutSweepSurface(pos: any) {
  return Fn(() => {
    const out = vec2(0, 0).toVar();
    If(SWEEP_UNIFORMS.fade.greaterThan(0), () => {
      const { real, glow } = sweepBandProfile(waveDistance(pos));
      const dither = smoothstep(
        0.3,
        0.7,
        texture(sharedNoiseTex, vec2(pos.x.add(pos.y.mul(0.7)), pos.z.sub(pos.y.mul(0.4))).mul(1.4)).r
      )
        .mul(0.98)
        .add(0.01);
      const treeDist = length(vec2(pos.x, pos.z).sub(SWEEP_UNIFORMS.treeAt));
      const clearMask = SWEEP_UNIFORMS.fade
        .mul(clearChamberMask(pos))
        .mul(smoothstep(SWEEP_UNIFORMS.treeClear.mul(0.6), max(SWEEP_UNIFORMS.treeClear, 0.001), treeDist));
      const kept = step(dither, real.mul(clearMask));
      out.assign(vec2(kept, glow.mul(clearMask).mul(SWEEP_UNIFORMS.glow).mul(WAVE_UNIFORMS.bandGlow)));
    });
    return out;
  })();
}

export function aboutPointScan(pos: any, applyClear: any = 1) {
  const dist = waveDistance(pos);
  const lim = waveReach(WAVE_UNIFORMS.surface).add(SWEEP_UNIFORMS.scanGap);
  const { real, glow } = sweepBandProfile(dist);
  return vec2(
    smoothstep(lim, lim.add(1), dist).mul(mix(float(1), clearChamberMask(pos), applyClear)),
    real.mul(0.5).add(glow).mul(SWEEP_UNIFORMS.fade).mul(SWEEP_UNIFORMS.flash)
  );
}

export function roomRevealCombined(pos: any) {
  return max(revealSurfaceMask(pos).x, aboutSweepSurface(pos).x);
}

export function applyRevealCutout(
  mat: any,
  opts: { band?: boolean; card?: any; flash?: boolean; sweep?: boolean } = {}
) {
  const { band = true, card, flash = false, sweep = true } = opts;
  if (isWireOnly) return { inside: float(1) };

  const node = Fn(() => {
    const res = vec4(0, 0, 0, 1).toVar();
    If(WAVE_UNIFORMS.active.greaterThan(0.5), () => {
      const dist = waveDistance(positionWorld);
      const lim = waveReach(WAVE_UNIFORMS.surface);
      const mask = smoothstep(lim, lim.sub(0.08), dist);
      const fadeSpan = (edge: any, span: any) =>
        edge.greaterThan(0).select(smoothstep(span, float(0), edge), float(0));

      if (card !== undefined) {
        const over = lim.sub(dist);
        const lag = card.mul(WAVE_UNIFORMS.leafLag);
        const lf = fadeSpan(over.sub(lag), max(WAVE_UNIFORMS.plantFlashLength, 0.01)).mul(WAVE_UNIFORMS.leafFlash);
        res.assign(vec4(WAVE_UNIFORMS.bandColor.mul(lf), over.greaterThan(lag).select(float(1), float(-1))));
        return;
      }

      const alpha = mask.greaterThan(0).select(mask, float(-1));
      if (flash) {
        const bf = fadeSpan(lim.sub(dist), max(WAVE_UNIFORMS.plantFlashLength, 0.01)).mul(WAVE_UNIFORMS.barkFlash).mul(mask);
        res.assign(vec4(WAVE_UNIFORMS.bandColor.mul(bf), alpha));
        return;
      }

      if (!band) {
        res.assign(vec4(0, 0, 0, alpha));
        return;
      }

      const b = pow(smoothstep(lim.sub(WAVE_UNIFORMS.bandWidth), lim, dist), 2).mul(WAVE_UNIFORMS.bandGlow);
      // Drip lines along surface
      const absN = abs(positionLocal);
      const uvProj = absN.y.greaterThan(max(absN.x, absN.z))
        ? vec2(positionWorld.x, positionWorld.z)
        : absN.x.greaterThan(absN.z)
        ? vec2(positionWorld.z, positionWorld.y)
        : vec2(positionWorld.x, positionWorld.y);
      const cellX = uvProj.x.mul(WAVE_UNIFORMS.dripDensity);
      const rnd = fract(sin(dot(vec2(floor(cellX), 3), vec2(127.1, 311.7))).mul(43758.5453));
      const fw = max(abs(dFdx(cellX)).add(abs(dFdy(cellX))), 1e-5);
      const lineDist = abs(fract(cellX).sub(0.5));
      const aa = max(float(0.04), fw.mul(0.5));
      const lineMask = smoothstep(aa.add(fw), aa.sub(fw), lineDist);
      const drip = lineMask
        .mul(fadeSpan(lim.sub(dist), max(WAVE_UNIFORMS.trailLength, 0.01).mul(mix(0.3, 1.2, rnd))))
        .mul(step(0.5, rnd))
        .mul(WAVE_UNIFORMS.trailGlow);

      res.assign(vec4(WAVE_UNIFORMS.bandColor.mul(b.add(drip).mul(mask)), alpha));
    });

    if (sweep) {
      If(SWEEP_UNIFORMS.fade.greaterThan(0), () => {
        const sw = aboutSweepSurface(positionWorld);
        res.assign(vec4(res.rgb.add(WAVE_UNIFORMS.bandColor.mul(sw.y)), sw.x.greaterThan(0.5).select(float(1), res.a)));
      });
    }
    return res;
  })();

  const inside = max(node.a, 0);
  const prevColor = mat.colorNode;
  mat.colorNode = Fn(() => {
    Discard(node.a.lessThan(-0.5));
    return vec4(prevColor.rgb.mul(inside), prevColor.a);
  })();

  if (band || flash || card !== undefined) {
    mat.emissiveNode = mat.emissiveNode ? mat.emissiveNode.add(node.rgb) : vec3(node.rgb);
  }
  return { inside };
}

// Pointer Fluid Trail Uniforms & Helpers
export const hasTrailGrid = quality.trailGrid > 0;
function getTrailDims(): [number, number] {
  const base = Math.max(quality.trailGrid, 8);
  const aspect = typeof window !== "undefined" ? window.innerWidth / Math.max(1, window.innerHeight) : 16 / 9;
  const minor = Math.max(8, Math.round(base / Math.max(aspect, 1 / aspect)));
  return aspect >= 1 ? [base, minor] : [minor, base];
}
export const [TRAIL_NX, TRAIL_NY] = getTrailDims();
export const trailVelGrid = createFluidGrid(TRAIL_NX, TRAIL_NY);
export const trailSmokeGrid = createFluidGrid(TRAIL_NX * 2, TRAIL_NY * 2);

export const TRAIL_UNIFORMS = {
  size: uniform(new THREE.Vector2(16 / 9, 1)),
  pointer: uniform(new THREE.Vector2(-10, -10)),
  pointerPrevious: uniform(new THREE.Vector2(-10, -10)),
  pointerVelocity: uniform(new THREE.Vector2()),
  delta: uniform(1 / 60),
  radius: uniform(0.05),
  dissipation: uniform(2),
  curl: uniform(1.5),
  edges: uniform(0),
  edgeGlow: uniform(0.5),
  points: uniform(0),
  pointsSwell: uniform(0),
  smoke: uniform(0),
  smokeFade: uniform(1.2),
  smokeGlow: uniform(0),
  mask: uniform(0.1),
  push: uniform(0),
  drift: uniform(0),
  treeWork: uniform(0),
  roomWork: uniform(0),
  lens: uniform(0.6),
  color: uniform(new THREE.Color("#ff384b")),
  awake: uniform(0),
};

export const isTrailEdgeActive = () => TRAIL_UNIFORMS.awake.value > 0.5 && TRAIL_UNIFORMS.edges.value > 0;
export const isTrailWorkActive = (u: { value: number }) => TRAIL_UNIFORMS.awake.value > 0.5 && u.value > 0;

const trailVelBuf = hasTrailGrid ? trailVelGrid.vector() : (null as any);
const trailSmokeBufA = hasTrailGrid ? trailSmokeGrid.scalar() : (null as any);
const trailSmokeBufB = hasTrailGrid ? trailSmokeGrid.scalar() : (null as any);
const trailH = TRAIL_UNIFORMS.size.div(vec2(TRAIL_NX, TRAIL_NY));
const trailSmokeH = trailH.div(2);

// Only allocate & compile the 12 fluid trail compute kernels when trailGrid > 0 (saves RAM + VRAM on 8GB/low-end PCs!)
const trailVelPasses = hasTrailGrid
  ? createFluidSolver({
      grid: trailVelGrid,
      velocity: trailVelBuf,
      h: trailH,
      delta: TRAIL_UNIFORMS.delta,
      dissipation: TRAIL_UNIFORMS.dissipation,
      vorticity: TRAIL_UNIFORMS.curl,
      maxSpeed: 6,
      stir: (v, p) =>
        mix(
          v,
          TRAIL_UNIFORMS.pointerVelocity,
          gaussSegment(p, TRAIL_UNIFORMS.pointerPrevious, TRAIL_UNIFORMS.pointer, TRAIL_UNIFORMS.radius)
            .mul(float(1).sub(exp(TRAIL_UNIFORMS.delta.mul(-12))))
            .mul(min(length(TRAIL_UNIFORMS.pointerVelocity).div(0.5), 1))
        ),
    }).passes(3)
  : [];

const smokeAdvectPass = hasTrailGrid
  ? Fn(() => {
      const c = trailSmokeGrid.cell(instanceIndex);
      const pos = c.add(0.5).mul(trailSmokeH);
      const vel = trailVelGrid.sample(trailVelBuf, pos.div(trailH));
      const prev = trailSmokeGrid.sampleScalar(trailSmokeBufA, c.add(0.5).sub(vel.mul(TRAIL_UNIFORMS.delta).div(trailSmokeH)));
      const src = gaussSegment(pos, TRAIL_UNIFORMS.pointerPrevious, TRAIL_UNIFORMS.pointer, TRAIL_UNIFORMS.radius)
        .mul(min(length(TRAIL_UNIFORMS.pointerVelocity).div(0.5), 1))
        .mul(30);
      trailSmokeBufB
        .element(instanceIndex)
        .assign(min(prev.add(src.mul(TRAIL_UNIFORMS.delta)).mul(exp(TRAIL_UNIFORMS.smokeFade.mul(TRAIL_UNIFORMS.delta).negate())), 3));
    })().compute(trailSmokeGrid.cells)
  : null;

const smokeCopyPass = hasTrailGrid
  ? Fn(() => {
      trailSmokeBufA.element(instanceIndex).assign(trailSmokeBufB.element(instanceIndex));
    })().compute(trailSmokeGrid.cells)
  : null;

export const TRAIL_COMPUTE_PASSES = hasTrailGrid ? [...trailVelPasses, smokeAdvectPass, smokeCopyPass] : [];

const sampleTrailDensity = (uvNode: any, active: any) =>
  Fn(() => {
    const out = float(0).toVar();
    If(TRAIL_UNIFORMS.awake.greaterThan(0.5).and(active.greaterThan(0)), () => {
      out.assign(trailSmokeGrid.sampleScalar(trailSmokeBufA, uvNode.mul(vec2(trailSmokeGrid.nx, trailSmokeGrid.ny))));
    });
    return out;
  })();

const sampleTrailEffect = (uvNode: any, active: any) =>
  Fn(() => {
    const density = smoothstep(TRAIL_UNIFORMS.mask, TRAIL_UNIFORMS.mask.mul(3), sampleTrailDensity(uvNode, active));
    const res = vec3(density, 0, 0).toVar();
    If(TRAIL_UNIFORMS.awake.greaterThan(0.5).and(active.greaterThan(0)).and(TRAIL_UNIFORMS.push.add(TRAIL_UNIFORMS.drift).greaterThan(0)), () => {
      const v = trailVelGrid.sample(trailVelBuf, uvNode.mul(vec2(trailVelGrid.nx, trailVelGrid.ny)));
      const speedPush = float(1).sub(exp(length(v).div(0.6).negate()));
      res.assign(vec3(max(res.x, speedPush.mul(TRAIL_UNIFORMS.push)), v));
    });
    return res;
  })();

export function trailEdgeGlow() {
  if (!hasTrailGrid) return { amount: float(0), light: vec3(0), glow: vec3(0) };
  const amount = sampleTrailEffect(screenUV, TRAIL_UNIFORMS.edges).x.mul(TRAIL_UNIFORMS.edges);
  const light = TRAIL_UNIFORMS.color.mul(amount);
  return { amount, light, glow: light.mul(TRAIL_UNIFORMS.edgeGlow) };
}

export function trailPointBoost(worldPos: any, workUniform: any) {
  const color = TRAIL_UNIFORMS.color.rgb;
  if (!hasTrailGrid) {
    return { boost: float(0), swell: float(0), reveal: float(0), drift: vec3(0), color };
  }
  const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(worldPos, 1));
  const ndc = clip.xy.div(max(clip.w, 1e-4));
  const eff = sampleTrailEffect(
    vec2(ndc.x.mul(0.5).add(0.5), ndc.y.mul(-0.5).add(0.5)),
    TRAIL_UNIFORMS.points.add(TRAIL_UNIFORMS.pointsSwell).add(workUniform).add(TRAIL_UNIFORMS.drift)
  );
  const amount = eff.x;
  const rawVel = eff.yz.mul(TRAIL_UNIFORMS.drift).mul(amount);
  const clampedVel = rawVel.div(sqrt(pow(length(rawVel).div(0.05), 2).add(1)));
  const scale = TRAIL_UNIFORMS.lens.mul(clip.w);
  const viewOffset = vec4(clampedVel.x.mul(scale), clampedVel.y.negate().mul(scale), 0, 0);
  return {
    boost: amount.mul(TRAIL_UNIFORMS.points),
    swell: amount.mul(TRAIL_UNIFORMS.pointsSwell),
    reveal: amount.mul(workUniform),
    drift: cameraWorldMatrix.mul(viewOffset).xyz,
    color,
  };
}

export function trailSmokeOverlay(strength: any) {
  if (!hasTrailGrid) return vec4(0);
  const dens = float(1).sub(exp(sampleTrailDensity(screenUV, strength).negate()));
  return vec4(TRAIL_UNIFORMS.color.rgb.mul(dens.mul(strength)), 0);
}

// Chamber runtime reveal uniforms
export const CHAMBER_LIVE_UNIFORMS = {
  wire: uniform(1),
  glass: uniform(1),
  lights: uniform(1),
  rain: uniform(1),
  cellFade: uniform(0.05),
};

// Puddle Ripples
const PUDDLE_RING_DATA = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, -1000, 0));
const puddleRingUniform = uniformArray(PUDDLE_RING_DATA, "vec4");
let puddleCursor = 0;
const queuedRipples: Array<{ at: number; x: number; z: number; strength: number }> = [];

export const PUDDLE_UNIFORMS = {
  origin: uniform(new THREE.Vector3()),
  span: uniform(10),
  now: uniform(0),
  speed: uniform(1.2),
  wavelength: uniform(0.35),
  trail: uniform(0.6),
  life: uniform(5),
  height: uniform(0.02),
  smallStrength: uniform(0.6),
  smallSize: uniform(0.5),
  bend: uniform(0.6),
  mirror: uniform(0.8),
  enabled: uniform(1),
  shimmer: uniform(0.2),
  glow: uniform(1.8),
};

export function emitPuddleRipple(x: number, z: number, strength: number) {
  PUDDLE_RING_DATA[puddleCursor].set(x, z, PUDDLE_UNIFORMS.now.value, strength);
  puddleCursor = (puddleCursor + 1) % 8;
}

export function queuePuddleRipple(delay: number, x: number, z: number, strength: number) {
  queuedRipples.push({ at: PUDDLE_UNIFORMS.now.value + delay, x, z, strength });
}

export function stepPuddleClock(dt: number) {
  PUDDLE_UNIFORMS.now.value += dt;
  for (let i = queuedRipples.length - 1; i >= 0; i--) {
    const r = queuedRipples[i];
    if (r.at <= PUDDLE_UNIFORMS.now.value) {
      emitPuddleRipple(r.x, r.z, r.strength);
      queuedRipples.splice(i, 1);
    }
  }
}

const AMBIENT_RIPPLES: [number, number, number, number][] = [
  [-2.3, 1.4, 2.3, 0],
  [1.8, 2.6, 3.1, 1.1],
  [2.9, -1.2, 2.7, 0.4],
  [-1.1, -2.7, 3.7, 2.2],
  [-3.1, -0.6, 2.9, 1.7],
  [0.7, -0.9, 4.3, 3],
];

const SHIMMER_WAVES: [number, number, number, number][] = [
  [0.31, 21.7, 3.1, 0],
  [1.47, 27.3, -2.6, 1.9],
  [2.39, 17.9, 3.7, 4.1],
  [3.68, 33.1, -4.2, 2.6],
  [4.91, 24.6, 2.3, 5.3],
  [5.77, 19.4, -3.4, 0.7],
];

const puddleMaskLocal = (xz: any) => {
  const n = xz.div(PUDDLE_UNIFORMS.span).add(0.5);
  return smoothstep(0, 0.15, min(min(n.x, n.y), min(n.x.oneMinus(), n.y.oneMinus()))).mul(PUDDLE_UNIFORMS.enabled);
};

function singleRingGrad(xz: any, center: any, age: any, strength: any, scale: any) {
  const wl = PUDDLE_UNIFORMS.wavelength.mul(scale);
  const tr = PUDDLE_UNIFORMS.trail.mul(scale);
  const k = float(Math.PI * 2).div(wl);
  const radius = age.mul(PUDDLE_UNIFORMS.speed).mul(scale);
  const diff = xz.sub(center);
  const dist = max(length(diff), 1e-4);
  const behind = radius.sub(dist);
  const front = smoothstep(wl.negate().mul(0.5), 0, behind);
  const tail = exp(max(behind, 0).div(tr).negate());
  const fade = clamp(float(1).sub(age.div(PUDDLE_UNIFORMS.life.mul(scale))), 0, 1);
  const amp = strength
    .mul(PUDDLE_UNIFORMS.height)
    .mul(fade.mul(fade))
    .div(sqrt(radius.add(1)))
    .mul(front)
    .mul(tail)
    .mul(k.mul(cos(k.mul(behind))).sub(sin(k.mul(behind)).div(tr)));
  return diff.div(dist).mul(amp);
}

export function evalPuddleGrad(xz: any) {
  return Fn(() => {
    const grad = vec2(0, 0).toVar();
    const mask = puddleMaskLocal(xz);
    Loop(8, ({ i }: { i: any }) => {
      const r = (puddleRingUniform as any).element(i);
      If(r.w.greaterThan(0).and(PUDDLE_UNIFORMS.now.sub(r.z).lessThan(PUDDLE_UNIFORMS.life)), () => {
        grad.subAssign(singleRingGrad(xz, r.xy, PUDDLE_UNIFORMS.now.sub(r.z), r.w, float(1)));
      });
    });
    if (quality.puddleDetail) {
      for (const [rx, rz, period, phase] of AMBIENT_RIPPLES) {
        const age = PUDDLE_UNIFORMS.now.add(phase).mod(period);
        grad.subAssign(singleRingGrad(xz, vec2(rx, rz), age, PUDDLE_UNIFORMS.smallStrength, PUDDLE_UNIFORMS.smallSize));
      }
      const shim = vec2(0, 0).toVar();
      for (const [ang, freq, spd, ph] of SHIMMER_WAVES) {
        const dir = vec2(Math.cos(ang), Math.sin(ang));
        shim.addAssign(dir.mul(cos(dot(xz, dir).mul(freq).add(PUDDLE_UNIFORMS.now.mul(spd)).add(ph))));
      }
      grad.addAssign(shim.mul(PUDDLE_UNIFORMS.shimmer.mul(0.012)));
    }
    return grad.mul(mask);
  })();
}

const puddleLocalXZ = (worldPos: any) => {
  const rel = worldPos.sub(PUDDLE_UNIFORMS.origin);
  return vec2(rel.x, rel.z);
};

export const puddleRippleBend = (worldPos: any) => evalPuddleGrad(puddleLocalXZ(worldPos)).mul(PUDDLE_UNIFORMS.bend);
export const puddleMirrorFactor = (worldPos: any) => puddleMaskLocal(puddleLocalXZ(worldPos)).mul(PUDDLE_UNIFORMS.mirror);

// Edge Line Overlay for Atrium geometry (wireframe reveal)
export function createEdgeOverlayGeometry(sourceGeo: THREE.BufferGeometry, angle = 30) {
  const geo = new THREE.EdgesGeometry(sourceGeo, angle);
  const pos = geo.getAttribute("position");
  const centroids = new Float32Array(pos.count * 3);
  const rand = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i += 2) {
    const r = Math.random();
    for (let c = 0; c < 3; c++) {
      const mid = (pos.getComponent(i, c) + pos.getComponent(i + 1, c)) / 2;
      centroids[i * 3 + c] = mid;
      centroids[(i + 1) * 3 + c] = mid;
    }
    rand[i] = r;
    rand[i + 1] = r;
  }
  geo.setAttribute("aCentroid", new THREE.BufferAttribute(centroids, 3));
  geo.setAttribute("aRandom", new THREE.BufferAttribute(rand, 1));
  return geo;
}

export function createEdgeOverlayMaterial(wireMode: boolean, foreground: boolean) {
  const worldCentroid = modelWorldMatrix.mul(vec4(attribute("aCentroid", "vec3"), 1)).xyz;
  const dist = waveDistance(worldCentroid);
  const lim = waveReach(WAVE_UNIFORMS.surface);
  const over = lim.sub(dist);
  const trailSpan = max(WAVE_UNIFORMS.trailLength, 0.01);
  const trailing = over.greaterThan(0).select(smoothstep(trailSpan, float(0), over), float(0)).mul(WAVE_UNIFORMS.active);
  const seed = attribute("aRandom", "float");
  const pulse = mix(float(1), sin(time.mul(WAVE_UNIFORMS.pulseSpeed).add(seed.mul(13))).mul(0.5).add(0.5), WAVE_UNIFORMS.pulseAmount);
  const combined = max(max(roomEdgeIntensity(worldCentroid, dist, seed, wireMode), chamberWellEdges(positionWorld, dist, wireMode)), trailing);
  const alpha = (foreground ? max(combined, WAVE_UNIFORMS.foreground) : combined).mul(pulse).mul(WAVE_UNIFORMS.lineOpacity);
  const color = WAVE_UNIFORMS.lineColor.mul(alpha);
  const trail = trailEdgeGlow();
  const totalAlpha = max(alpha, trail.amount);
  const totalColor = color.mul(alpha).add(trail.light);

  const mat = new THREE.LineBasicNodeMaterial({
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    transparent: true,
  });
  mat.colorNode = vec4(totalColor.div(max(totalAlpha, 1e-4)), totalAlpha);
  mat.mrtNode = mrt({ emissive: color.mul(WAVE_UNIFORMS.lineGlow).add(trail.glow) });
  return mat;
}

export const edgeOverlayMaterialBase = createEdgeOverlayMaterial(isWireOnly, false);
export const edgeOverlayMaterialForeground = quality.aboutForeground
  ? createEdgeOverlayMaterial(isWireOnly, true)
  : edgeOverlayMaterialBase;

export const waveControls = defineControls({
  id: "wave",
  name: "Reveal Wave",
  controls: withDefaults(
    {
      noiseScale: { kind: "number", min: 0.01, max: 1, step: 0.005, label: "Noise Scale" },
      noiseAmount: { kind: "number", min: 0, max: 10, step: 0.05, label: "Noise Amount" },
      curve: { kind: "number", min: 1, max: 5, step: 0.05, label: "Reach Curve" },
      descent: { kind: "number", min: 0, max: 3, step: 0.05, label: "Descent" },
      edgeAngle: { kind: "number", min: 1, max: 89, step: 1, label: "Edge Angle" },
      lineColor: { kind: "color", label: "Line Color" },
      lineOpacity: { kind: "number", min: 0, max: 2, step: 0.01, label: "Line Opacity" },
      lineGlow: { kind: "number", min: 0, max: 10, step: 0.05, label: "Line Glow" },
      pulseSpeed: { kind: "number", min: 0, max: 20, step: 0.1, label: "Pulse Speed" },
      pulseAmount: { kind: "number", min: 0, max: 1, step: 0.01, label: "Pulse Amount" },
      trail: { kind: "number", min: 0.5, max: 40, step: 0.5, label: "Trail" },
      trailFloor: { kind: "number", min: 0, max: 1, step: 0.01, label: "Trail Floor" },
      wireLevel: { kind: "number", min: 0, max: 1, step: 0.01, label: "Wire Level" },
      wellRadius: { kind: "number", min: 0.5, max: 30, step: 0.1, label: "Well Radius" },
      bandColor: { kind: "color", label: "Band Color" },
      bandWidth: { kind: "number", min: 0.05, max: 10, step: 0.05, label: "Band Width" },
      bandGlow: { kind: "number", min: 0, max: 20, step: 0.1, label: "Band Glow" },
      trailLength: { kind: "number", min: 0.2, max: 20, step: 0.1, label: "Trail Length" },
      trailGlow: { kind: "number", min: 0, max: 10, step: 0.05, label: "Trail Glow" },
      dripDensity: { kind: "number", min: 0.2, max: 12, step: 0.1, label: "Drip Density" },
      scanSize: { kind: "number", min: 0.005, max: 0.3, step: 0.005, label: "Tree Point Size" },
      leafLag: { kind: "number", min: 0, max: 15, step: 0.1, label: "Leaf Lag" },
      leafFlash: { kind: "number", min: 0, max: 20, step: 0.1, label: "Leaf Flash" },
      barkFlash: { kind: "number", min: 0, max: 20, step: 0.1, label: "Bark Flash" },
      plantFlashLength: { kind: "number", min: 0.2, max: 20, step: 0.1, label: "Flash Length" },
    },
    {
      noiseScale: 0.12,
      noiseAmount: 1.75,
      curve: 2.2,
      descent: 1,
      edgeAngle: 30,
      lineColor: "#38e8ff",
      lineOpacity: 1.85,
      lineGlow: 2.2,
      pulseSpeed: 6,
      pulseAmount: 0.6,
      trail: 40,
      trailFloor: 0.2,
      wireLevel: 0.5,
      wellRadius: 7,
      bandColor: "#38e8ff",
      bandWidth: 5.5,
      bandGlow: 4.5,
      trailLength: 12,
      trailGlow: 2,
      dripDensity: 2,
      scanSize: 0.04,
      leafLag: 3,
      leafFlash: 3,
      barkFlash: 2,
      plantFlashLength: 12.1,
    }
  ),
});

// Shared Grid Anti-Aliased line helper
export const aaLine = (dist: any, halfWidth: any, fw: any, power: any) => {
  const w = max(fw, 1e-5);
  const wEff = max(halfWidth, w.mul(0.5));
  return smoothstep(wEff.add(w), wEff.sub(w), dist).mul(pow(halfWidth.div(wEff), power));
};

// Shared 2D value noise for Glass & Grid zones
const hash2D = (p: any) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
function valueNoise2D(p: any) {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(f.mul(-2).add(3));
  return mix(
    mix(hash2D(i), hash2D(i.add(vec2(1, 0))), u.x),
    mix(hash2D(i.add(vec2(0, 1))), hash2D(i.add(vec2(1, 1))), u.x),
    u.y
  );
}

export function zoneNoiseNode(u: any, coord: any, scale: any) {
  return Fn(() => {
    const out = float(1).toVar();
    If(u.zoneEnabled, () => {
      const p = coord.mul(u.zoneScale).mul(scale);
      const t = float(time.mul(u.zoneSpeed));
      const a = valueNoise2D(p.add(vec2(t, t.mul(0.35))));
      const b = valueNoise2D(p.mul(2.7).add(vec2(t.mul(-0.6), t.mul(0.8))));
      const n = mix(a, a.mul(0.6).add(b.mul(0.4)), u.zoneDetail);
      const m = smoothstep(u.zoneThreshold.sub(u.zoneEdge), u.zoneThreshold.add(u.zoneEdge), n);
      out.assign(mix(u.zoneFloor, u.zonePeak, m));
    });
    return out;
  })();
}

// Dust / Mist soft volume box fade
export function softBoxVolumeMask(localPos: any, dims: { width: any; depth: any; length: any; softness: any; bottomFade: any; topFade: any }) {
  const edge = dims.softness.oneMinus();
  const xz = smoothstep(1, edge, abs(localPos.x).div(dims.width.mul(0.5))).mul(
    smoothstep(1, edge, abs(localPos.z).div(dims.depth.mul(0.5)))
  );
  const y = smoothstep(0, max(dims.bottomFade, 0.001), localPos.y).mul(
    smoothstep(dims.length, dims.length.sub(max(dims.topFade, 0.001)), localPos.y)
  );
  return xz.mul(y);
}

// ---------------------------------------------------------------------------
// Live MCP / AI Agent Multi-Shader Engine
// ---------------------------------------------------------------------------
export type ShaderPresetId = "core" | "mcpMesh" | "agentScan" | "crimsonPulse";

export const SHADER_PRESETS: { id: ShaderPresetId; code: string; label: string; desc: string }[] = [
  { id: "core", code: "01", label: "Silicon Core", desc: "Clean sculptural white + red interaction" },
  { id: "mcpMesh", code: "02", label: "MCP Graph", desc: "Synaptic MCP packet waves" },
  { id: "agentScan", code: "03", label: "Agent Scan", desc: "Diagonal laser tomography slices" },
  { id: "crimsonPulse", code: "04", label: "Neural Flux", desc: "Crimson plasma resonance core" },
];

export const PROJECT_MOOD_UNIFORMS = {
  accent: uniform(new THREE.Color("#38e8ff")),
  secondary: uniform(new THREE.Color("#6d7cff")),
  pulseSpeed: uniform(1.0),
};

export const SHADER_UNIFORMS = {
  /** Weights for [shoro, nearestLibrary, brainrot, strikes] — lerped smoothly per active project. */
  modeMix: uniform(new THREE.Vector4(1, 0, 0, 0)),
};

let activeShaderPreset: ShaderPresetId = "core";
const shaderListeners = new Set<() => void>();

export function getShaderPreset(): ShaderPresetId {
  return activeShaderPreset;
}

export function setShaderPreset(id: ShaderPresetId) {
  if (activeShaderPreset === id) return;
  activeShaderPreset = id;
  SHADER_UNIFORMS.modeMix.value.set(
    id === "core" ? 1 : 0,
    id === "mcpMesh" ? 1 : 0,
    id === "agentScan" ? 1 : 0,
    id === "crimsonPulse" ? 1 : 0
  );
  for (const l of shaderListeners) l();
}

export function useShaderPreset(): ShaderPresetId {
  return useSyncExternalStore(
    (cb) => {
      shaderListeners.add(cb);
      return () => shaderListeners.delete(cb);
    },
    getShaderPreset,
    getShaderPreset
  );
}
