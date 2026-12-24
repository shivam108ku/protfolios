import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { MeshSurfaceSampler } from "three/examples/jsm/math/MeshSurfaceSampler.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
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
  dFdx,
  dFdy,
  dot,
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
  int,
  length,
  luminance,
  max,
  min,
  mix,
  mod,
  modelViewMatrix,
  modelWorldMatrix,
  mrt,
  mx_noise_float,
  normalize,
  normalLocal,
  normalView,
  normalWorld,
  output,
  positionLocal,
  positionView,
  positionWorld,
  pow,
  sin,
  smoothstep,
  sqrt,
  step,
  time,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  Discard,
} from "three/tsl";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import { PROJECTS } from "../data/projects";

function createEventBus<T>() {
  const subs = new Set<(payload: T) => void>();
  return {
    subscribe(fn: (payload: T) => void) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    fire(payload: T) {
      for (const fn of subs) fn(payload);
    },
  };
}
import {
  chamberLayoutControls,
  chamberTrack,
  controlKey,
  defineControls,
  revealTrack,
  useControlValues,
  withDefaults,
} from "../state/controls";
import { isWireOnly, quality, warmup } from "../state/quality";
import { getProjectDirection, useProjectIndex } from "../state/navigation";
import {
  arrowMarkKey,
  CALLOUT_MARK_KEY,
  FORM_MARK_KEY,
  HOOK_SIZE,
  isFormInteractive,
  marksHudState,
  onArrowFlash,
  registerMarkSource,
} from "../state/marks";
import { gltfLoader, loadPointsCloud, svgLoader } from "./AtriumData";
import {
  aaLine,
  applyRevealCutout,
  chamberWellEdges,
  CHAMBER_LIVE_UNIFORMS,
  createFluidGrid,
  createFluidSolver,
  defineShaderMaterial,
  emitPuddleRipple,
  evalPuddleGrad,
  formWorldBounds,
  gaussPoint,
  gaussSegment,
  PUDDLE_UNIFORMS,
  PROJECT_MOOD_UNIFORMS,
  queuePuddleRipple,
  registerProbeHidden,
  revealSurfaceMask,
  sampleCurlNoise,
  SHADER_UNIFORMS,
  stepPuddleClock,
  WAVE_UNIFORMS,
  zoneNoiseNode,
} from "./nodes";

export const curtainTransitionBus = createEventBus<{ seconds: number; direction: number }>();

const WALL_MARGIN = 0.04;
const FORM_WALL_MARGIN = 0.05;
const RAY_SPEED_CLAMP = 25;
const ZERO_ORIGIN = new THREE.Vector3(0, 0, 0);

// ---------------------------------------------------------------------------
// Chamber Layout Geometry Helper
// ---------------------------------------------------------------------------
export function computeChamberDimensions(cfg: ReturnType<typeof chamberLayoutControls.use>) {
  const height = Math.max(0, cfg.ceilingY - cfg.floorY);
  const base = cfg.plinthsVisible ? cfg.baseHeight : 0;
  const cap = cfg.plinthsVisible ? cfg.capHeight : 0;
  const bottom = base;
  const top = height - cap;
  const glassHeight = Math.max(0, top - bottom);
  return {
    plinthSpan: cfg.size + cfg.overhang * 2,
    base,
    cap,
    bottom,
    top,
    paneWidth: cfg.size,
    paneHalf: cfg.size / 2,
    glassY: bottom + glassHeight / 2,
    glassHeight,
    height,
    lightsSpan: Math.max(0.01, cfg.size - cfg.lightsInset * 2),
    lightsY: top - cfg.lightsDrop,
    padSpan: Math.max(0.01, cfg.size - cfg.padInset * 2),
    padY: bottom + cfg.padRise,
  };
}

// ---------------------------------------------------------------------------
// 1. Chamber Plinths, Glass, LED Arrays & Wireframe Cage
// ---------------------------------------------------------------------------
const LED_UNIFORM_DEFS = {
  countX: { kind: "number" as const, min: 1, max: 80, step: 1, label: "Count X" },
  countY: { kind: "number" as const, min: 1, max: 80, step: 1, label: "Count Y" },
  cellSize: { kind: "number" as const, min: 0.01, max: 0.5, step: 0.005, label: "Cell Size" },
  outline: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Outline" },
  outlineWidth: { kind: "number" as const, min: 0.002, max: 0.25, step: 0.002, label: "Outline Width" },
  colorA: { kind: "color" as const, label: "Color A" },
  colorB: { kind: "color" as const, label: "Color B" },
  intensity: { kind: "number" as const, min: 0, max: 6, step: 0.01, label: "Intensity" },
  variation: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Variation" },
  pulseAmount: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Pulse Amount" },
  pulseSpeed: { kind: "number" as const, min: 0, max: 8, step: 0.01, label: "Pulse Speed" },
  waveAmount: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Wave Amount" },
  waveFrequency: { kind: "number" as const, min: 0, max: 4, step: 0.01, label: "Wave Frequency" },
  waveSpeed: { kind: "number" as const, min: -4, max: 4, step: 0.01, label: "Wave Speed" },
  waveAngle: { kind: "number" as const, min: 0, max: 1, step: 0.005, label: "Wave Angle" },
  waveSharpness: { kind: "number" as const, min: 1, max: 12, step: 0.1, label: "Wave Sharpness" },
  vignette: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Vignette" },
  backing: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Backing" },
  glow: { kind: "number" as const, min: 0, max: 6, step: 0.01, label: "Glow" },
};

const hashCell = (c: any) => fract(sin(dot(c, vec2(127.1, 311.7))).mul(43758.5453));

function makeLedShader(id: string, name: string, defaults: Record<string, any>) {
  return defineShaderMaterial({
    id,
    name,
    uniforms: withDefaults(LED_UNIFORM_DEFS, defaults),
    material(u) {
      const gridUv = uv().mul(vec2(u.countX, u.countY));
      const cellId = floor(gridUv);
      const cellFrac = fract(gridUv).sub(0.5);
      const dEdge = max(abs(cellFrac.x), abs(cellFrac.y));
      const fw = max(dFdx(gridUv.x), dFdy(gridUv.y));
      const outer = aaLine(dEdge, u.cellSize, fw, 2);
      const inner = aaLine(dEdge, max(u.cellSize.sub(u.outlineWidth), 0), fw, 2);
      const shape = mix(outer, max(outer.sub(inner), 0), u.outline);

      const rnd = hashCell(cellId);
      const vary = mix(u.variation.oneMinus(), float(1), rnd);
      const pulsePh = time.mul(u.pulseSpeed).add(rnd.mul(Math.PI * 2));
      const pulse = mix(u.pulseAmount.oneMinus(), float(1), sin(pulsePh).mul(0.5).add(0.5));
      const ang = u.waveAngle.mul(Math.PI * 2);
      const dir = vec2(cos(ang), sin(ang));
      const wWave = sin(dot(uv().sub(0.5), dir).mul(u.waveFrequency).mul(Math.PI * 2).sub(time.mul(u.waveSpeed))).mul(0.5).add(0.5);
      const wave = mix(float(1), pow(wWave, u.waveSharpness), u.waveAmount);
      const border = min(min(uv().x, uv().x.oneMinus()), min(uv().y, uv().y.oneMinus()));
      const vig = mix(float(1), clamp(border.mul(2), 0, 1), u.vignette);
      const cf = CHAMBER_LIVE_UNIFORMS.cellFade;
      const reveal = smoothstep(rnd, rnd.add(cf), CHAMBER_LIVE_UNIFORMS.lights.mul(cf.add(1)));
      const lum = shape.mul(vary).mul(pulse).mul(wave).mul(vig).mul(u.intensity).mul(reveal);
      const rgb = mix(u.colorA.rgb, u.colorB.rgb, rnd).mul(lum);

      const mat = new THREE.MeshBasicNodeMaterial({
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        depthWrite: false,
        side: THREE.DoubleSide,
        transparent: true,
      });
      mat.fog = false;
      mat.colorNode = vec4(rgb, u.backing.mul(CHAMBER_LIVE_UNIFORMS.lights));
      mat.mrtNode = mrt({ output: output, emissive: rgb.mul(u.glow) });
      return { material: mat };
    },
  });
}

const chamberCeilingShader = makeLedShader("chamberCeiling", "Chamber Ceiling Lights", {
  countX: 30,
  countY: 30,
  cellSize: 0.085,
  outline: 0.81,
  outlineWidth: 0.038,
  colorA: "#ffffff",
  colorB: "#c8daf0",
  intensity: 5.6,
  variation: 0.25,
  pulseAmount: 0.8,
  pulseSpeed: 4.37,
  waveAmount: 0.88,
  waveFrequency: 0.93,
  waveSpeed: 1.2,
  waveAngle: 0.59,
  waveSharpness: 2.6,
  vignette: 0.92,
  backing: 0.1,
  glow: 2.6,
});

const chamberPadShader = makeLedShader("chamberPad", "Chamber Floor Pad", {
  countX: 21,
  countY: 21,
  cellSize: 0.3,
  outline: 1,
  outlineWidth: 0.05,
  colorA: "#6e84a3",
  colorB: "#253040",
  intensity: 3.6,
  variation: 0.29,
  pulseAmount: 0.5,
  pulseSpeed: 0.7,
  waveAmount: 0.6,
  waveFrequency: 0.9,
  waveSpeed: 1.2,
  waveAngle: 0.125,
  waveSharpness: 3.2,
  vignette: 0.1,
  backing: 0.5,
  glow: 2.89,
});

// Anodized / brushed plinth shaders
const hash3 = (p: any) => fract(sin(dot(p, vec3(127.1, 311.7, 74.7))).mul(43758.5453));
function valueNoise3D(p: any) {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(f.mul(-2).add(3));
  return mix(
    mix(
      mix(hash3(i), hash3(i.add(vec3(1, 0, 0))), u.x),
      mix(hash3(i.add(vec3(0, 1, 0))), hash3(i.add(vec3(1, 1, 0))), u.x),
      u.y
    ),
    mix(
      mix(hash3(i.add(vec3(0, 0, 1))), hash3(i.add(vec3(1, 0, 1))), u.x),
      mix(hash3(i.add(vec3(0, 1, 1))), hash3(i.add(vec3(1, 1, 1))), u.x),
      u.y
    ),
    u.z
  );
}

const PLINTH_UNIFORM_DEFS = {
  baseColor: { kind: "color" as const, label: "Base Color" },
  edgeColor: { kind: "color" as const, label: "Edge Color" },
  metalness: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Metalness" },
  roughness: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Roughness" },
  clearcoat: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Clearcoat" },
  clearcoatRoughness: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Clearcoat Roughness" },
  grainScale: { kind: "number" as const, min: 0.02, max: 8, step: 0.02, label: "Grain Scale" },
  grainStrength: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Grain Strength" },
  brushStrength: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Brush Strength" },
  brushScale: { kind: "number" as const, min: 0.5, max: 120, step: 0.5, label: "Brush Scale" },
  brushStretch: { kind: "number" as const, min: 1, max: 80, step: 0.5, label: "Brush Stretch" },
  brushAngle: { kind: "number" as const, min: 0, max: 1, step: 0.005, label: "Brush Angle" },
  bumpScale: { kind: "number" as const, min: 0, max: 3, step: 0.01, label: "Bump Scale" },
  detailRoughness: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Detail Roughness" },
  detailTint: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Detail Tint" },
  wearWidth: { kind: "number" as const, min: 0, max: 0.5, step: 0.002, label: "Wear Width" },
  wearColor: { kind: "color" as const, label: "Wear Color" },
  wearStrength: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Wear Strength" },
  wearRoughness: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Wear Roughness" },
  rimColor: { kind: "color" as const, label: "Rim Color" },
  rimStrength: { kind: "number" as const, min: 0, max: 4, step: 0.01, label: "Rim Strength" },
  rimPower: { kind: "number" as const, min: 0.1, max: 8, step: 0.01, label: "Rim Power" },
  glow: { kind: "number" as const, min: 0, max: 4, step: 0.01, label: "Glow" },
};

const BASE_PLINTH_DEFAULTS = {
  baseColor: "#CBCBD2",
  edgeColor: "#161d27",
  metalness: 1,
  roughness: 0.84,
  clearcoat: 0.52,
  clearcoatRoughness: 0.19,
  grainScale: 4.7,
  grainStrength: 0.5,
  brushStrength: 0.75,
  brushScale: 0.5,
  brushStretch: 1,
  brushAngle: 0.23,
  bumpScale: 0.09,
  detailRoughness: 0.19,
  detailTint: 0.58,
  wearWidth: 0.5,
  wearColor: "#e8edf3",
  wearStrength: 0.95,
  wearRoughness: 0,
  rimColor: "#c8d6eb",
  rimStrength: 0.28,
  rimPower: 1.4,
  glow: 0.35,
};

function makePlinthShader(id: string, name: string, defaults: Record<string, any>) {
  return defineShaderMaterial({
    id,
    name,
    uniforms: withDefaults(PLINTH_UNIFORM_DEFS, defaults),
    material(u) {
      const p = positionWorld;
      const fbm = valueNoise3D(p.mul(u.grainScale))
        .mul(0.55)
        .add(valueNoise3D(p.mul(u.grainScale).mul(2.13)).mul(0.3))
        .add(valueNoise3D(p.mul(u.grainScale).mul(4.51)).mul(0.15))
        .sub(0.5)
        .mul(2)
        .mul(u.grainStrength);
      const bAng = u.brushAngle.mul(Math.PI * 2);
      const bDir = vec2(cos(bAng), sin(bAng));
      const xz = vec2(p.x, p.z);
      const brush = valueNoise3D(vec3(dot(xz, vec2(bDir.y.negate(), bDir.x)).mul(u.brushScale), dot(xz, bDir).mul(u.brushScale).div(u.brushStretch), p.y.mul(u.brushScale)))
        .sub(0.5)
        .mul(2)
        .mul(u.brushStrength);
      const detail = fbm.add(brush);

      const wearEdge = smoothstep(float(0.5).sub(u.wearWidth), float(0.5), max(abs(positionLocal.x), abs(positionLocal.z)));
      const ndv = clamp(dot(normalView, positionView.negate().normalize()), 0, 1);
      const rim = pow(float(1).sub(ndv), u.rimPower).mul(u.rimStrength);
      const hBlend = smoothstep(float(-0.5), float(0.5), positionLocal.y);
      const col = mix(mix(u.baseColor.rgb, u.edgeColor.rgb, hBlend).mul(max(detail.mul(u.detailTint).add(1), 0)), u.wearColor.rgb, wearEdge.mul(u.wearStrength));

      const mat = new THREE.MeshPhysicalNodeMaterial();
      mat.colorNode = vec4(col.add(u.rimColor.rgb.mul(rim)), 1);
      mat.metalnessNode = u.metalness;
      mat.roughnessNode = clamp(u.roughness.add(detail.mul(u.detailRoughness)).add(wearEdge.mul(u.wearRoughness)), float(0.02), float(1));
      mat.clearcoatNode = u.clearcoat;
      mat.clearcoatRoughnessNode = u.clearcoatRoughness;
      const dP = vec3(dFdx(detail), dFdy(detail), 0);
      void dP;
      mat.normalNode = normalView.add(vec3(dFdx(detail), dFdy(detail), 0).mul(u.bumpScale).negate()).normalize();
      mat.emissiveNode = u.rimColor.rgb.mul(rim).mul(u.glow);
      return { material: mat };
    },
  });
}

const chamberBaseShader = makePlinthShader("chamberBase", "Chamber Base", BASE_PLINTH_DEFAULTS);
const chamberCapShader = makePlinthShader("chamberCap", "Chamber Cap", {
  ...BASE_PLINTH_DEFAULTS,
  grainStrength: 1,
  brushStrength: 0.7,
  brushAngle: 0.495,
  detailRoughness: 0.32,
  rimColor: "#c8d6eb",
  rimStrength: 0.35,
  rimPower: 1.15,
  glow: 0.42,
});

// Shared glass touch intensity & fluid reference fed cleanly by Curtain
const GLASS_TOUCH_TRAIL = uniform(0.5);
const GLASS_TOUCH_SAMPLER = {
  read: null as ((worldPos: any) => any) | null,
};

const chamberGlassShader = defineShaderMaterial({
  id: "chamberGlass",
  name: "Chamber Glass",
  uniforms: withDefaults(
    {
      lineColor: { kind: "color", label: "Line Color" },
      squareColor: { kind: "color", label: "Square Color" },
      lineOpacity: { kind: "number", min: 0, max: 2, step: 0.01, label: "Line Opacity" },
      squareOpacity: { kind: "number", min: 0, max: 3, step: 0.01, label: "Square Opacity" },
      fill: { kind: "number", min: 0, max: 0.5, step: 0.005, label: "Fill" },
      fillColor: { kind: "color", label: "Fill Color" },
      lineDensity: { kind: "number", min: 0.05, max: 10, step: 0.05, label: "Line Density" },
      lineThickness: { kind: "number", min: 0.001, max: 0.2, step: 0.001, label: "Line Thickness" },
      squareDensity: { kind: "number", min: 0.05, max: 10, step: 0.05, label: "Square Density" },
      squareSize: { kind: "number", min: 0.001, max: 0.5, step: 0.001, label: "Square Size" },
      scanSpeed: { kind: "number", min: 0, max: 3, step: 0.01, label: "Scan Speed" },
      scanFrequency: { kind: "number", min: 0.005, max: 1, step: 0.005, label: "Scan Frequency" },
      scanSharpness: { kind: "number", min: 1, max: 12, step: 0.1, label: "Scan Sharpness" },
      scanFloor: { kind: "number", min: 0, max: 1, step: 0.01, label: "Scan Floor" },
      scanPeak: { kind: "number", min: 0, max: 3, step: 0.01, label: "Scan Peak" },
      fresnelColor: { kind: "color", label: "Fresnel Color" },
      fresnelStrength: { kind: "number", min: 0, max: 4, step: 0.01, label: "Fresnel Strength" },
      fresnelPower: { kind: "number", min: 0.1, max: 8, step: 0.05, label: "Fresnel Power" },
      frameWidth: { kind: "number", min: 0, max: 0.2, step: 0.001, label: "Frame Width" },
      frameOpacity: { kind: "number", min: 0, max: 3, step: 0.01, label: "Frame Opacity" },
      fadeTop: { kind: "number", min: 0, max: 0.5, step: 0.005, label: "Fade Top" },
      fadeBottom: { kind: "number", min: 0, max: 0.5, step: 0.005, label: "Fade Bottom" },
      glow: { kind: "number", min: 0, max: 4, step: 0.01, label: "Glow" },
      zoneEnabled: { kind: "boolean", label: "Zone Enabled" },
      zoneScale: { kind: "number", min: 0.005, max: 0.5, step: 0.005, label: "Zone Scale" },
      zoneSpeed: { kind: "number", min: 0, max: 1, step: 0.01, label: "Zone Speed" },
      zoneDetail: { kind: "number", min: 0, max: 1, step: 0.01, label: "Zone Detail" },
      zoneThreshold: { kind: "number", min: 0, max: 1, step: 0.01, label: "Zone Threshold" },
      zoneEdge: { kind: "number", min: 0.01, max: 0.5, step: 0.01, label: "Zone Edge" },
      zoneFloor: { kind: "number", min: 0, max: 1, step: 0.01, label: "Zone Floor" },
      zonePeak: { kind: "number", min: 0, max: 3, step: 0.01, label: "Zone Peak" },
      touchStrength: { kind: "number", min: 0, max: 10, step: 0.01, label: "Touch Strength" },
      touchMin: { kind: "number", min: 0, max: 5, step: 0.01, label: "Touch Min" },
      touchMax: { kind: "number", min: 0.01, max: 10, step: 0.01, label: "Touch Max" },
      touchTrail: { kind: "number", min: 0.05, max: 4, step: 0.01, label: "Touch Trail" },
      touchStagger: { kind: "number", min: 0, max: 1, step: 0.01, label: "Touch Stagger" },
    },
    {
      lineColor: "#788aa3",
      squareColor: "#d0e2f7",
      lineOpacity: 0.62,
      squareOpacity: 0.48,
      fill: 0,
      fillColor: "#141d29",
      lineDensity: 0.05,
      lineThickness: 0.001,
      squareDensity: 5.2,
      squareSize: 0.055,
      scanSpeed: 0.18,
      scanFrequency: 0.04,
      scanSharpness: 8.9,
      scanFloor: 0.22,
      scanPeak: 0.58,
      fresnelColor: "#9eb8d9",
      fresnelStrength: 0.24,
      fresnelPower: 1.8,
      frameWidth: 0.006,
      frameOpacity: 0.35,
      fadeTop: 0.01,
      fadeBottom: 0.025,
      glow: 0.85,
      zoneEnabled: true,
      zoneScale: 0.275,
      zoneSpeed: 0.71,
      zoneDetail: 0.72,
      zoneThreshold: 0.9,
      zoneEdge: 0.34,
      zoneFloor: 0.25,
      zonePeak: 3,
      touchStrength: 3,
      touchMin: 3.47,
      touchMax: 8.67,
      touchTrail: 0.2,
      touchStagger: 1,
    }
  ),
  material(u) {
    const paneSize = uniform(new THREE.Vector2(6, 8));
    const paneXY = vec2(positionLocal.x, positionLocal.y).mul(paneSize);
    const sqUv = paneXY.mul(u.squareDensity);
    const sqFw = max(dFdx(sqUv.x).abs().add(dFdy(sqUv.x).abs()), dFdx(sqUv.y).abs().add(dFdy(sqUv.y).abs()));
    const sqFrac = fract(sqUv).sub(0.5);
    const sq = aaLine(max(abs(sqFrac.x), abs(sqFrac.y)), u.squareSize, sqFw, 2);

    const lnUv = paneXY.mul(u.lineDensity);
    const lnFw = dFdx(lnUv).abs().add(dFdy(lnUv).abs());
    const lnFrac = fract(lnUv).sub(0.5);
    const ln = max(aaLine(abs(lnFrac.x), u.lineThickness, lnFw.x, 1), aaLine(abs(lnFrac.y), u.lineThickness, lnFw.y, 1));

    const scan = sin(paneXY.y.mul(u.scanFrequency).sub(time.mul(u.scanSpeed)).mul(Math.PI * 2)).mul(0.5).add(0.5);
    const scanGain = mix(u.scanFloor, u.scanPeak, pow(scan, u.scanSharpness));
    const zn = zoneNoiseNode(u, paneXY, float(1));
    const edgeFade = smoothstep(float(0), u.fadeBottom, uv().y).mul(smoothstep(float(0), u.fadeTop, uv().y.oneMinus()));
    const lnInt = ln.mul(u.lineOpacity).mul(clamp(scanGain, 0.4, 1.6)).mul(clamp(zn, 0.4, 1.6));

    const cellIdx = floor(sqUv);
    const cellCenter = cellIdx.add(0.5).div(u.squareDensity).div(paneSize);
    const cellWorld = modelWorldMatrix.mul(vec4(cellCenter, 0, 1)).xyz;
    const cellRnd = fract(sin(dot(cellIdx, vec2(12.9898, 78.233))).mul(43758.5453));
    const touchThresh = u.touchMin.mul(cellRnd.mul(u.touchStagger).add(1));
    const touchSample = GLASS_TOUCH_SAMPLER.read ? GLASS_TOUCH_SAMPLER.read(cellWorld) : float(0);
    const touchInt = smoothstep(touchThresh, u.touchMax, touchSample).mul(u.touchStrength).mul(max(CHAMBER_LIVE_UNIFORMS.rain, 0));
    const sqInt = sq.mul(u.squareOpacity).mul(scanGain.mul(zn).add(touchInt));

    const ndv = clamp(dot(normalView, positionView.negate().normalize()), 0, 1);
    const fresnel = pow(float(1).sub(ndv), u.fresnelPower).mul(u.fresnelStrength);
    const frameDist = min(min(uv().x, uv().x.oneMinus()), min(uv().y, uv().y.oneMinus()));
    const frame = smoothstep(u.frameWidth, u.frameWidth.mul(0.4), frameDist).mul(u.frameOpacity);

    const glassCol = u.lineColor.rgb.mul(lnInt).add(u.squareColor.rgb.mul(sqInt)).add(u.fillColor.rgb.mul(u.fill)).mul(edgeFade).add(u.fresnelColor.rgb.mul(fresnel)).add(u.fresnelColor.rgb.mul(frame));
    const glassAlpha = max(lnInt, sqInt).mul(edgeFade).add(u.fill).add(fresnel).add(frame);

    const rev = revealSurfaceMask(positionWorld, WAVE_UNIFORMS.revealSurface);
    const vis = CHAMBER_LIVE_UNIFORMS.glass.mul(rev.x);
    const bandGlow = WAVE_UNIFORMS.bandColor.rgb.mul(rev.y).mul(WAVE_UNIFORMS.bandGlow);

    const mat = new THREE.MeshBasicNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, transparent: true });
    mat.colorNode = vec4(glassCol.mul(vis).add(bandGlow), clamp(clamp(glassAlpha, 0, 1).mul(vis).add(rev.y), 0, 1));
    mat.mrtNode = mrt({ output: output, emissive: glassCol.mul(u.glow).mul(vis).add(bandGlow) });

    return { material: mat, extras: { paneSize } };
  },
});

const chamberWireShader = defineShaderMaterial({
  id: "chamberWire",
  name: "Chamber Wire",
  uniforms: withDefaults(
    {
      lineColor: { kind: "color", label: "Line Color" },
      lineOpacity: { kind: "number", min: 0, max: 3, step: 0.01, label: "Line Opacity" },
      glow: { kind: "number", min: 0, max: 5, step: 0.01, label: "Glow" },
      sweepAmount: { kind: "number", min: 0, max: 1, step: 0.01, label: "Sweep Amount" },
      sweepSpeed: { kind: "number", min: -3, max: 3, step: 0.01, label: "Sweep Speed" },
      sweepFrequency: { kind: "number", min: 0, max: 8, step: 0.05, label: "Sweep Frequency" },
      sweepSharpness: { kind: "number", min: 1, max: 12, step: 0.1, label: "Sweep Sharpness" },
      baseFade: { kind: "number", min: 0, max: 0.5, step: 0.005, label: "Base Fade" },
      topFade: { kind: "number", min: 0, max: 0.5, step: 0.005, label: "Top Fade" },
      fadeNear: { kind: "number", min: 0, max: 40, step: 0.1, label: "Fade Near" },
      fadeFar: { kind: "number", min: 10, max: 400, step: 1, label: "Fade Far" },
    },
    {
      lineColor: "#b8c8dc",
      lineOpacity: 0.56,
      glow: 0.62,
      sweepAmount: 0.71,
      sweepSpeed: 0.35,
      sweepFrequency: 1.4,
      sweepSharpness: 3,
      baseFade: 0.245,
      topFade: 0.225,
      fadeNear: 20.8,
      fadeFar: 160,
    }
  ),
  material(u) {
    const h = attribute("aHeight", "float");
    const wave = sin(h.mul(u.sweepFrequency).sub(time.mul(u.sweepSpeed)).mul(Math.PI * 2)).mul(0.5).add(0.5);
    const sweep = mix(float(1).sub(u.sweepAmount), float(1), pow(wave, u.sweepSharpness));
    const vFade = smoothstep(float(0), u.baseFade, h).mul(smoothstep(float(0), u.topFade, h.oneMinus()));
    const d = length(positionView);
    const dFade = smoothstep(float(0), max(u.fadeNear, float(0.001)), d).mul(smoothstep(u.fadeFar.mul(0.5), u.fadeFar, d).oneMinus());
    const wireLim = CHAMBER_LIVE_UNIFORMS.wire.mul(1.1);
    const hCut = smoothstep(wireLim, wireLim.sub(0.04), h);
    const leadFlash = smoothstep(0.1, 0, abs(wireLim.sub(h))).mul(clamp(CHAMBER_LIVE_UNIFORMS.wire.oneMinus().mul(8), 0, 1)).mul(2);
    const well = smoothstep(0, 0.4, chamberWellEdges(positionWorld, float(0), true));
    const alpha = clamp(u.lineOpacity.mul(sweep).mul(vFade).mul(dFade).mul(hCut).mul(well).mul(leadFlash.add(1)), 0, 1);
    const col = u.lineColor.rgb.mul(alpha).add(WAVE_UNIFORMS.bandColor.rgb.mul(revealSurfaceMask(positionWorld).y).mul(WAVE_UNIFORMS.bandGlow));

    const mat = new THREE.LineBasicNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true });
    mat.colorNode = vec4(col, alpha);
    mat.mrtNode = mrt({ output: output, emissive: col.mul(u.glow) });
    return { material: mat };
  },
});

function createWireCageGeometry(subdivisions: number, verticals: boolean) {
  const verts: number[] = [];
  const seg = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => verts.push(x0, y0, z0, x1, y1, z1);
  for (const x of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) seg(x, -0.5, z, x, 0.5, z);
  for (const y of [-0.5, 0.5]) {
    for (const x of [-0.5, 0.5]) seg(x, y, -0.5, x, y, 0.5);
    for (const z of [-0.5, 0.5]) seg(-0.5, y, z, 0.5, y, z);
  }
  const n = Math.round(subdivisions);
  if (n >= 1) {
    const step = 1 / n;
    for (let i = 0; i <= n; i++) {
      const t = -0.5 + i * step;
      for (const s of [-0.5, 0.5]) {
        seg(-0.5, t, s, 0.5, t, s);
        seg(s, t, -0.5, s, t, 0.5);
        if (verticals) {
          seg(t, -0.5, s, t, 0.5, s);
          seg(s, -0.5, t, s, 0.5, t);
        }
      }
    }
  }
  const h = new Float32Array(verts.length / 3);
  for (let i = 0; i < h.length; i++) h[i] = verts[i * 3 + 1] + 0.5;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute("aHeight", new THREE.Float32BufferAttribute(h, 1));
  return geo;
}

const SHARED_PLANE = new THREE.PlaneGeometry(1, 1);
const SHARED_BOX = new THREE.BoxGeometry(1, 1, 1);
const aboutChamberMask = (v: number) => (quality.aboutForeground ? 1 : v);

export function Chamber() {
  const cfg = chamberLayoutControls.use();
  const dims = useMemo(() => computeChamberDimensions(cfg), [cfg]);

  useEffect(() => {
    chamberTrack.publish(cfg);
  }, [cfg]);

  useFrame(() => {
    const r = revealTrack.live;
    CHAMBER_LIVE_UNIFORMS.wire.value = r.chamberWire * aboutChamberMask(r.aboutChamber);
    CHAMBER_LIVE_UNIFORMS.glass.value = r.chamberGlass * r.aboutChamber;
    CHAMBER_LIVE_UNIFORMS.lights.value = r.chamberLights * aboutChamberMask(r.aboutChamber) * r.viewCeiling;
    CHAMBER_LIVE_UNIFORMS.rain.value = r.rain * Math.min(r.viewRain, r.aboutRain);
    CHAMBER_LIVE_UNIFORMS.cellFade.value = chamberTrack.live.cellFade;
  });

  const plinthsBase = chamberBaseShader.use();
  const plinthsCap = chamberCapShader.use();
  const glass = chamberGlassShader.use();
  const ceilingLed = chamberCeilingShader.use();
  const padLed = chamberPadShader.use();
  const wire = chamberWireShader.use();
  const wireGeo = useMemo(() => createWireCageGeometry(cfg.wireSubdivisions, cfg.wireVerticals), [cfg.wireSubdivisions, cfg.wireVerticals]);
  useEffect(() => () => wireGeo.dispose(), [wireGeo]);

  useFrame(() => {
    GLASS_TOUCH_TRAIL.value = glass.uniforms.touchTrail.value;
  });

  useEffect(() => {
    glass.extras.paneSize.value.set(dims.paneWidth, dims.glassHeight);
  }, [glass.extras, dims.paneWidth, dims.glassHeight]);

  const ceilingRef = useRef<THREE.Mesh | null>(null);
  const padRef = useRef<THREE.Mesh | null>(null);
  useFrame(() => {
    const vis = revealTrack.live.viewCeiling * aboutChamberMask(revealTrack.live.aboutChamber) > 0;
    if (ceilingRef.current) ceilingRef.current.visible = vis;
    if (padRef.current) padRef.current.visible = vis;
  });

  const panes = useMemo(
    () => [
      { key: "front", pos: [0, dims.glassY, dims.paneHalf] as [number, number, number], rot: [0, 0, 0] as [number, number, number] },
      { key: "back", pos: [0, dims.glassY, -dims.paneHalf] as [number, number, number], rot: [0, Math.PI, 0] as [number, number, number] },
      { key: "right", pos: [dims.paneHalf, dims.glassY, 0] as [number, number, number], rot: [0, Math.PI / 2, 0] as [number, number, number] },
      { key: "left", pos: [-dims.paneHalf, dims.glassY, 0] as [number, number, number], rot: [0, -Math.PI / 2, 0] as [number, number, number] },
    ],
    [dims.glassY, dims.paneHalf]
  );

  const wireSpan = dims.paneWidth + cfg.wireInflate * 2;

  return (
    <group position={[cfg.centerX, cfg.floorY, cfg.centerZ]}>
      {!isWireOnly && cfg.plinthsVisible && (
        <>
          <mesh geometry={SHARED_BOX} material={plinthsBase.material} position={[0, dims.base / 2, 0]} scale={[dims.plinthSpan, dims.base, dims.plinthSpan]} />
          <mesh geometry={SHARED_BOX} material={plinthsCap.material} position={[0, dims.height - dims.cap / 2, 0]} scale={[dims.plinthSpan, dims.cap, dims.plinthSpan]} />
        </>
      )}
      {!isWireOnly && cfg.glassVisible && dims.glassHeight > 0 && panes.map((p) => (
        <mesh key={p.key} geometry={SHARED_PLANE} material={glass.material} position={p.pos} rotation={p.rot} scale={[dims.paneWidth, dims.glassHeight, 1]} />
      ))}
      {!isWireOnly && cfg.lightsVisible && (
        <mesh ref={ceilingRef} geometry={SHARED_PLANE} material={ceilingLed.material} position={[0, dims.lightsY, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[dims.lightsSpan, dims.lightsSpan, 1]} />
      )}
      {!isWireOnly && cfg.padVisible && (
        <mesh ref={padRef} geometry={SHARED_PLANE} material={padLed.material} position={[0, dims.padY, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[dims.padSpan, dims.padSpan, 1]} />
      )}
      {cfg.wireVisible && dims.glassHeight > 0 && (
        <lineSegments geometry={wireGeo} material={wire.material} position={[0, dims.glassY, 0]} scale={[wireSpan, dims.glassHeight, wireSpan]} />
      )}
    </group>
  );
}

// ---------------------------------------------------------------------------
// 2. Curtain: Morphing Particle Matter + Rain Streaks + 2D Fluid Simulation + Puddle Ripples
// ---------------------------------------------------------------------------
interface MatterShapeDef {
  id: string;
  label: string;
  source:
    | { kind: "helix"; turns: number; strands: number }
    | { kind: "meridians"; count: number; width: number; poleGap: number }
    | { kind: "shoroAgentChip" }
    | { kind: "librarySeatMap" }
    | { kind: "brainrotStopScroll" }
    | { kind: "strikesCodeBolt" }
    | { kind: "svg"; url: string; depth: number }
    | { kind: "points"; url: string }
    | { kind: "glb"; url: string };
  scale?: number;
  rotation?: [number, number, number];
  shading: Record<string, number>;
}

const MATTER_SHAPES: MatterShapeDef[] = [
  { id: "shoro", label: "Shoro AI", source: { kind: "shoroAgentChip" }, scale: 1.02, rotation: [0.18, -0.2, 0], shading: { shadow: 0.42, shadowSoftness: 0.55, shadowFrom: 0.08, grain: 0.18, breathe: 0.05, glints: 1 } },
  { id: "nearestLibrary", label: "Nearest Library", source: { kind: "librarySeatMap" }, scale: 1.04, rotation: [0.38, -0.3, 0], shading: { shadow: 0.34, shadowSoftness: 0.58, shadowFrom: 0.12, grain: 0.14, breathe: 0.04, glints: 0.9 } },
  { id: "brainrot", label: "BrainRot", source: { kind: "brainrotStopScroll" }, scale: 1.0, rotation: [0.06, -0.18, 0], shading: { shadow: 0.34, shadowSoftness: 0.56, shadowFrom: 0.1, grain: 0.15, breathe: 0.04, glints: 1 } },
  { id: "strikes", label: "Strike", source: { kind: "strikesCodeBolt" }, scale: 1.04, rotation: [0.06, -0.14, 0], shading: { shadow: 0.34, shadowSoftness: 0.56, shadowFrom: 0.1, grain: 0.15, breathe: 0.04, glints: 1 } },
];

const CURTAIN_SHOW_DEFAULTS = {
  showForm: true,
  transition: 1.2,
  condense: 1,
  condenseTime: 1.6,
  condenseSpan: 0.15,
  condenseEdge: 0.6,
  condenseReach: 0.45,
  condenseSwirl: 0,
  condenseFlash: 2,
  morph: true,
  morphTime: 0.85,
  pairing: 0,
  fluidIterations: 2,
  showFluid: false,
  showMist: true,
};

export const curtainShowControls = defineControls({
  id: "curtainShow",
  name: "Curtain Show",
  controls: withDefaults(
    {
      showForm: { kind: "boolean", label: "Show Form" },
      transition: { kind: "number", min: 0.2, max: 8, step: 0.1, label: "Transition" },
      condense: { kind: "number", min: 0, max: 3, step: 1, label: "Condense" },
      condenseTime: { kind: "number", min: 0, max: 8, step: 0.1, label: "Condense Time" },
      condenseSpan: { kind: "number", min: 0.02, max: 1, step: 0.01, label: "Condense Window" },
      condenseEdge: { kind: "number", min: 0, max: 2, step: 0.01, label: "Condense Edge" },
      condenseReach: { kind: "number", min: 0, max: 4, step: 0.01, label: "Condense Reach" },
      condenseSwirl: { kind: "number", min: -1.5, max: 1.5, step: 0.01, label: "Condense Swirl" },
      condenseFlash: { kind: "number", min: 0, max: 6, step: 0.01, label: "Condense Flash" },
      morph: { kind: "boolean", label: "Morph" },
      morphTime: { kind: "number", min: 0.2, max: 6, step: 0.05, label: "Morph Time" },
      pairing: { kind: "number", min: 0, max: 2, step: 1, label: "Pairing" },
      fluidIterations: { kind: "number", min: 1, max: 40, step: 1, label: "Fluid Iterations" },
      showFluid: { kind: "boolean", label: "Show Fluid" },
      showMist: { kind: "boolean", label: "Show Mist" },
    },
    CURTAIN_SHOW_DEFAULTS
  ),
});

export const puddleControls = defineControls({
  id: "puddle",
  name: "Puddle",
  controls: withDefaults(
    {
      enabled: { kind: "boolean", label: "Puddle" },
      size: { kind: "number", min: 0.5, max: 4, step: 0.01, label: "Puddle Size" },
      mirror: { kind: "number", min: 0, max: 1, step: 0.01, label: "Puddle Mirror" },
      bend: { kind: "number", min: 0, max: 3, step: 0.01, label: "Reflection Bend" },
      glow: { kind: "number", min: 0, max: 10, step: 0.01, label: "Crest Glow" },
      shimmer: { kind: "number", min: 0, max: 2, step: 0.01, label: "Shimmer" },
      speed: { kind: "number", min: 0.1, max: 6, step: 0.01, label: "Ring Speed" },
      wavelength: { kind: "number", min: 0.05, max: 2, step: 0.01, label: "Ring Wavelength" },
      trail: { kind: "number", min: 0.05, max: 4, step: 0.01, label: "Ring Trail" },
      life: { kind: "number", min: 0.5, max: 15, step: 0.1, label: "Ring Life" },
      height: { kind: "number", min: 0, max: 0.2, step: 0.001, label: "Ring Height" },
      smallStrength: { kind: "number", min: 0, max: 3, step: 0.01, label: "Small Rings" },
      smallSize: { kind: "number", min: 0.1, max: 1, step: 0.01, label: "Small Ring Size" },
      pulse: { kind: "boolean", label: "Pulse" },
      pulseSync: { kind: "boolean", label: "Sync To Array" },
      pulseInterval: { kind: "number", min: 0.5, max: 20, step: 0.1, label: "Pulse Interval" },
      pulseStrength: { kind: "number", min: 0, max: 5, step: 0.01, label: "Pulse Strength" },
      dissolveStrength: { kind: "number", min: 0, max: 8, step: 0.01, label: "Dissolve Rings" },
      gustStrength: { kind: "number", min: 0, max: 5, step: 0.01, label: "Gust Rings" },
      gustThreshold: { kind: "number", min: 0, max: 20, step: 0.1, label: "Gust Threshold" },
    },
    {
      enabled: true,
      size: 1.704,
      mirror: 0.7,
      bend: 1.43,
      glow: 1.6,
      shimmer: 0.22,
      speed: 1.2,
      wavelength: 0.35,
      trail: 0.6,
      life: 5,
      height: 0.02,
      smallStrength: 0.6,
      smallSize: 0.5,
      pulse: true,
      pulseSync: true,
      pulseInterval: 1.2,
      pulseStrength: 1,
      dissolveStrength: 2.5,
      gustStrength: 1,
      gustThreshold: 2,
    }
  ),
});

// Shape sampling & preloading cache
function sampleHelixShape(src: { turns: number; strands: number }, count: number) {
  const points = new Float32Array(count * 4);
  const normals = new Float32Array(count * 4);
  const nVec = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const t = Math.random();
    const strand = i % src.strands;
    const ang = t * src.turns * Math.PI * 2 + (strand / src.strands) * Math.PI * 2;
    const r = 0.16 + 0.1 * Math.sin(t * Math.PI * 3.1 + 0.6);
    const spread = 0.035 + 0.05 * Math.sin(t * Math.PI);
    const jitter = () => (Math.random() + Math.random() + Math.random() - 1.5) * spread;
    const jx = jitter();
    const jy = jitter() * 0.5;
    const jz = jitter();
    points.set([Math.cos(ang) * r + jx, t - 0.5 + jy, Math.sin(ang) * r + jz, Math.random()], i * 4);
    nVec.set(jx, jy, jz);
    if (nVec.lengthSq() < 1e-8) nVec.set(Math.cos(ang), 0, Math.sin(ang));
    nVec.normalize();
    normals.set([nVec.x, nVec.y, nVec.z, 0], i * 4);
  }
  return { points, normals };
}

function sampleMeridiansShape(src: { count: number; width: number; poleGap: number }, count: number) {
  const points = new Float32Array(count * 4);
  const normals = new Float32Array(count * 4);
  const halfW = Math.max(0.0025, src.width / 2);
  const poleLim = Math.cos(src.poleGap);
  const planes = Array.from({ length: Math.max(1, src.count) }, (_, idx) => {
    const a = (Math.PI * idx) / Math.max(1, src.count);
    return [Math.sin(a), Math.cos(a)];
  });
  let filled = 0;
  while (filled < count) {
    const y = Math.random() * 2 - 1;
    const phi = Math.random() * Math.PI * 2;
    const rad = Math.sqrt(1 - y * y);
    const x = Math.cos(phi) * rad;
    const z = Math.sin(phi) * rad;
    const planeIdx = planes.findIndex(([nx, nz]) => Math.abs(x * nx + z * nz) * 0.5 <= halfW);
    if (planeIdx < 0 || (planeIdx > 0 && Math.abs(y) > poleLim)) continue;
    const s = 0.5 * (1 + (Math.random() - 0.5) * 0.06);
    points.set([x * s, y * s, z * s, Math.random()], filled * 4);
    normals.set([x, y, z, 0], filled * 4);
    filled++;
  }
  return { points, normals };
}

async function sampleSvgOrGlb(src: { kind: "svg"; url: string; depth: number } | { kind: "glb"; url: string }, count: number) {
  let geo: THREE.BufferGeometry;
  if (src.kind === "svg") {
    const data = await warmup.track(svgLoader.loadAsync(encodeURI(src.url)));
    const shapes = data.paths.flatMap((p) => SVGLoader.createShapes(p));
    const box = new THREE.Box2();
    for (const sh of shapes) for (const pt of sh.getPoints()) box.expandByPoint(pt);
    const sz = box.getSize(new THREE.Vector2());
    geo = new THREE.ExtrudeGeometry(shapes, { depth: src.depth * Math.max(sz.x, sz.y), curveSegments: 6, bevelEnabled: false }).rotateX(Math.PI);
  } else {
    const gltf = await warmup.track(gltfLoader.loadAsync(encodeURI(src.url)));
    gltf.scene.updateMatrixWorld(true);
    const parts: THREE.BufferGeometry[] = [];
    gltf.scene.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      const g = new THREE.BufferGeometry();
      const srcG = (o as THREE.Mesh).geometry;
      g.setAttribute("position", srcG.getAttribute("position").clone());
      if (srcG.index) g.setIndex(srcG.index.clone());
      g.applyMatrix4(o.matrixWorld);
      parts.push(g.index ? g.toNonIndexed() : g);
    });
    geo = mergeGeometries(parts)!;
    for (const p of parts) p.dispose();
    geo.computeVertexNormals();
  }

  const sampler = new MeshSurfaceSampler(new THREE.Mesh(geo)).build();
  const points = new Float32Array(count * 4);
  const normals = new Float32Array(count * 4);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    sampler.sample(p, n);
    points.set([p.x, p.y, p.z, Math.random()], i * 4);
    normals.set([n.x, n.y, n.z, 0], i * 4);
  }
  geo.dispose();
  return { points, normals };
}

function normalizeShapePoints(data: { points: Float32Array; normals: Float32Array }, euler: THREE.Euler) {
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (let i = 0; i < data.points.length; i += 4) {
    v.set(data.points[i], data.points[i + 1], data.points[i + 2]).applyEuler(euler);
    data.points[i] = v.x;
    data.points[i + 1] = v.y;
    data.points[i + 2] = v.z;
    box.expandByPoint(v);
  }
  for (let i = 0; i < data.normals.length; i += 4) {
    v.set(data.normals[i], data.normals[i + 1], data.normals[i + 2]).applyEuler(euler);
    data.normals[i] = v.x;
    data.normals[i + 1] = v.y;
    data.normals[i + 2] = v.z;
  }
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const scale = 1 / Math.max(size.x, size.y, size.z, 1e-6);
  for (let i = 0; i < data.points.length; i += 4) {
    data.points[i] = (data.points[i] - center.x) * scale;
    data.points[i + 1] = (data.points[i + 1] - center.y) * scale;
    data.points[i + 2] = (data.points[i + 2] - center.z) * scale;
  }
}

function buildShapeHeightfield(data: { points: Float32Array; normals: Float32Array }) {
  const N = 48;
  const cell = (x: number) => Math.min(47, Math.max(0, Math.floor((x + 0.5) * N)));
  const heights = new Float32Array(N * N).fill(-Infinity);
  for (let i = 0; i < data.points.length; i += 4) {
    const idx = cell(data.points[i + 2]) * N + cell(data.points[i]);
    if (data.points[i + 1] > heights[idx]) heights[idx] = data.points[i + 1];
  }
  const dilated = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let best = -Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const sx = x + dx;
          const sy = y + dy;
          if (sx >= 0 && sx < N && sy >= 0 && sy < N) {
            best = Math.max(best, heights[sy * N + sx]);
          }
        }
      }
      dilated[y * N + x] = Number.isFinite(best) ? best : -1;
    }
  }
  const outHeights = heights.map((v) => (Number.isFinite(v) ? v : -1));
  const thickness = 2 / N;
  for (let i = 0; i < data.points.length; i += 4) {
    const ny = data.normals[i + 1];
    const up = Math.min(1, Math.max(0, ny / 0.15));
    const slope = ny > 0 ? Math.min(0.15, (thickness * Math.sqrt(1 - ny * ny)) / ny) : 0;
    const depth = dilated[cell(data.points[i + 2]) * N + cell(data.points[i])] - data.points[i + 1] - slope * up;
    data.normals[i + 3] = Math.max(0, depth);
  }
  return outHeights;
}

const permCache = new Map<number, Uint32Array>();
function deterministicPerm(n: number) {
  let perm = permCache.get(n);
  if (!perm) {
    perm = Uint32Array.from({ length: n }, (_, i) => i);
    let seed = 2654435769;
    for (let i = n - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = seed % (i + 1);
      const tmp = perm[i];
      perm[i] = perm[j];
      perm[j] = tmp;
    }
    permCache.set(n, perm);
  }
  return perm;
}

function pairShapePoints(data: { points: Float32Array; normals: Float32Array; heights: Float32Array }, pairing: number) {
  if (pairing === 0) return data;
  const axis = pairing === 1 ? 1 : 0;
  const n = data.points.length / 4;
  const order = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => data.points[a * 4 + axis] - data.points[b * 4 + axis]);
  const perm = deterministicPerm(n);
  const points = new Float32Array(n * 4);
  const normals = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const srcOff = order[i] * 4;
    const dstOff = perm[i] * 4;
    for (let c = 0; c < 4; c++) {
      points[dstOff + c] = data.points[srcOff + c];
      normals[dstOff + c] = data.normals[srcOff + c];
    }
  }
  return { points, normals, heights: data.heights };
}

/** Merge arbitrary Three.js BufferGeometries and sample crisp area-weighted surface points + vertex normals. */
function sampleSolidParts(parts: THREE.BufferGeometry[], count: number) {
  const clean = parts.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(ni.attributes)) {
      if (k !== "position") ni.deleteAttribute(k);
    }
    ni.computeVertexNormals();
    if (ni !== g) g.dispose();
    return ni;
  });
  const merged = mergeGeometries(clean, false);
  for (const g of clean) g.dispose();
  if (!merged) throw new Error("Failed to merge procedural sculpture geometry");
  merged.computeVertexNormals();

  const sampler = new MeshSurfaceSampler(new THREE.Mesh(merged)).build();
  const points = new Float32Array(count * 4);
  const normals = new Float32Array(count * 4);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    sampler.sample(p, n);
    points.set([p.x, p.y, p.z, Math.random()], i * 4);
    normals.set([n.x, n.y, n.z, 0], i * 4);
  }
  merged.dispose();
  return { points, normals };
}

/** Helper: build a crisp centered rounded rectangle THREE.Shape. */
function makeRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const cr = Math.min(r, hw * 0.9, hh * 0.9);
  const sh = new THREE.Shape();
  sh.moveTo(-hw + cr, -hh);
  sh.lineTo(hw - cr, -hh);
  sh.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  sh.lineTo(hw, hh - cr);
  sh.quadraticCurveTo(hw, hh, hw - cr, hh);
  sh.lineTo(-hw + cr, hh);
  sh.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  sh.lineTo(-hw, -hh + cr);
  sh.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  return sh;
}

/** Helper: extrude a shape centered in Z with crisp beveled edges (lean segment counts for fast startup). */
function extrudeCentered(shape: THREE.Shape, depth: number, bevel = 0.018, curveSegments = 10): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: bevel > 0 ? 1 : 0,
    curveSegments: Math.min(curveSegments, 10),
  });
  geo.translate(0, 0, -depth * 0.5);
  return geo;
}

/** Helper: build a centered regular polygon shape (e.g., hexagon/octagon). */
function makePolygonShape(radius: number, sides: number, rotOffset = 0): THREE.Shape {
  const sh = new THREE.Shape();
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + rotOffset;
    const x = Math.cos(a) * radius;
    const y = Math.sin(a) * radius;
    if (i === 0) sh.moveTo(x, y);
    else sh.lineTo(x, y);
  }
  sh.closePath();
  return sh;
}

/**
 * 01 — Shoro AI: Machined Hexagonal MCP AI Processor Chip & Tool-Calling Node Array.
 * Replaces the old knot/orb silhouette with razor-sharp silicon hardware architecture.
 */
function sampleShoroAgentChipMesh(count: number) {
  const parts: THREE.BufferGeometry[] = [];

  // Outer machined hexagonal carrier ring (hollow bezel so depth reads cleanly)
  const hexOuter = makePolygonShape(0.76, 6, Math.PI / 6);
  const hexHole = new THREE.Path();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const x = Math.cos(a) * 0.57;
    const y = Math.sin(a) * 0.57;
    if (i === 0) hexHole.moveTo(x, y);
    else hexHole.lineTo(x, y);
  }
  hexHole.closePath();
  hexOuter.holes.push(hexHole);
  parts.push(extrudeCentered(hexOuter, 0.14, 0.022, 1));

  // Stepped inner silicon wafer plate
  const wafer = extrudeCentered(makeRoundedRectShape(0.68, 0.68, 0.08), 0.1, 0.02, 10);
  wafer.translate(0, 0, -0.04);
  parts.push(wafer);

  // Raised recessed neural diamond prism core
  const diamondOuter = makePolygonShape(0.32, 4, 0);
  const diamondDie = extrudeCentered(diamondOuter, 0.14, 0.022, 1);
  diamondDie.translate(0, 0, 0.08);
  parts.push(diamondDie);

  const coreShard = new THREE.OctahedronGeometry(0.16, 0);
  coreShard.scale(1, 1, 1.45);
  coreShard.translate(0, 0, 0.19);
  parts.push(coreShard);

  // 4 floating MCP tool satellite nodes + beveled circuit bus bridges connecting them to the core
  const nodeDirs: [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (const [dx, dy] of nodeDirs) {
    const bridge = new THREE.BoxGeometry(dx !== 0 ? 0.44 : 0.065, dy !== 0 ? 0.44 : 0.065, 0.065);
    bridge.translate(dx * 0.46, dy * 0.46, 0.03);
    parts.push(bridge);

    const sat = extrudeCentered(makeRoundedRectShape(0.2, 0.2, 0.035), 0.12, 0.016, 8);
    sat.translate(dx * 0.84, dy * 0.84, 0.08);
    parts.push(sat);
  }

  // Precision edge contact pins flanking top/bottom/sides of the wafer
  for (const p of [-0.22, 0, 0.22]) {
    for (const s of [-1, 1]) {
      const pinH = new THREE.BoxGeometry(0.055, 0.12, 0.045);
      pinH.translate(p, s * 0.42, -0.02);
      const pinV = new THREE.BoxGeometry(0.12, 0.055, 0.045);
      pinV.translate(s * 0.42, p, -0.02);
      parts.push(pinH, pinV);
    }
  }

  // Twin recessed rear heatsink fin plates for strong 3/4 side silhouette
  for (let i = -2; i <= 2; i++) {
    const fin = new THREE.BoxGeometry(0.05, 0.62, 0.14);
    fin.translate(i * 0.16, 0, -0.19);
    parts.push(fin);
  }

  return sampleSolidParts(parts, count);
}

/**
 * 02 — Nearest Library: Perfectly Centered Isometric Reading Pavilion & Hovering Landmark Pin.
 */
function sampleLibrarySeatMapMesh(count: number) {
  const parts: THREE.BufferGeometry[] = [];

  // Symmetric chamfered architectural floorplan slab centered at (0, -0.44, 0)
  const slabShape = makeRoundedRectShape(1.56, 1.18, 0.09);
  const slab = extrudeCentered(slabShape, 0.09, 0.016, 8);
  slab.rotateX(-Math.PI * 0.5);
  slab.translate(0, -0.44, 0);
  parts.push(slab);

  // Symmetric rear architectural bookshelf wall + low flanking cheek walls
  const backWall = new THREE.BoxGeometry(1.54, 0.34, 0.065);
  backWall.translate(0, -0.24, -0.55);
  parts.push(backWall);

  for (const side of [-1, 1] as const) {
    const cheek = new THREE.BoxGeometry(0.06, 0.24, 0.96);
    cheek.translate(side * 0.74, -0.29, -0.07);
    parts.push(cheek);
  }

  for (let b = 0; b < 5; b++) {
    const fin = new THREE.BoxGeometry(0.04, 0.3, 0.14);
    fin.translate(-0.56 + b * 0.28, -0.25, -0.45);
    parts.push(fin);
  }

  // Symmetric 4 × 3 Study Desk Grid centered around (0, 0)
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      const x = -0.495 + c * 0.33;
      const z = -0.24 + r * 0.28;
      const isCenterPair = r === 1 && (c === 1 || c === 2);
      const deskH = isCenterPair ? 0.115 : 0.088;
      const desk = new THREE.BoxGeometry(0.21, deskH, 0.13);
      desk.translate(x, -0.39 + deskH * 0.5, z);
      parts.push(desk);

      const seat = new THREE.BoxGeometry(0.11, 0.075, 0.06);
      seat.translate(x, -0.352, z + 0.105);
      parts.push(seat);
    }
  }

  // Bold beveled teardrop 3D Location Pin DEAD-CENTER at x = 0, z = 0
  const pinShape = new THREE.Shape();
  pinShape.moveTo(0, -0.34);
  pinShape.bezierCurveTo(0.17, -0.1, 0.27, 0.08, 0.27, 0.21);
  pinShape.absarc(0, 0.21, 0.27, 0, Math.PI, false);
  pinShape.bezierCurveTo(-0.27, 0.08, -0.17, -0.1, 0, -0.34);
  const pinHole = new THREE.Path();
  pinHole.absarc(0, 0.21, 0.115, 0, Math.PI * 2, true);
  pinShape.holes.push(pinHole);

  const pin = extrudeCentered(pinShape, 0.14, 0.022, 10);
  pin.translate(0, 0.3, 0);
  parts.push(pin);

  // Subtle circular radar beacon ring dead-center beneath the pin
  const beacon = new THREE.TorusGeometry(0.22, 0.02, 10, 28);
  beacon.rotateX(Math.PI * 0.5);
  beacon.translate(0, -0.37, 0);
  parts.push(beacon);

  return sampleSolidParts(parts, count);
}

/**
 * 03 — BrainRot: Ultra-clean iconic Stop/Pause Octagonal Medallion (||) with wide negative space.
 * Zero overlapping planes so every angle reads unmistakably as "Stop Doomscrolling".
 */
function sampleBrainrotStopScrollMesh(count: number) {
  const parts: THREE.BufferGeometry[] = [];

  // Thick machined hollow octagonal STOP frame with generous dark negative space inside
  const octOuter = makePolygonShape(0.84, 8, Math.PI / 8);
  const octHole = new THREE.Path();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const x = Math.cos(a) * 0.62;
    const y = Math.sin(a) * 0.62;
    if (i === 0) octHole.moveTo(x, y);
    else octHole.lineTo(x, y);
  }
  octHole.closePath();
  octOuter.holes.push(octHole);

  const ring = extrudeCentered(octOuter, 0.17, 0.03, 1);
  parts.push(ring);

  // Subtle recessed inner bevel accent ring offset slightly back in Z for crisp 3D depth
  const backRingOuter = makePolygonShape(0.92, 8, Math.PI / 8);
  const backRingHole = new THREE.Path();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const x = Math.cos(a) * 0.86;
    const y = Math.sin(a) * 0.86;
    if (i === 0) backRingHole.moveTo(x, y);
    else backRingHole.lineTo(x, y);
  }
  backRingHole.closePath();
  backRingOuter.holes.push(backRingHole);
  const backRim = extrudeCentered(backRingOuter, 0.055, 0.012, 1);
  backRim.translate(0, 0, -0.22);
  parts.push(backRim);

  // Bold sculpted twin || PAUSE monolith pillars dead-center with wide clean center air gap
  for (const s of [-1, 1] as const) {
    const bar = extrudeCentered(makeRoundedRectShape(0.18, 0.68, 0.045), 0.22, 0.032, 8);
    bar.translate(s * 0.19, 0, 0.08);
    parts.push(bar);
  }

  return sampleSolidParts(parts, count);
}

/**
 * 04 — Strike (Coder Army): Razor-clean iconic < > Code Brackets framing a bold extruded Lightning Strike Bolt.
 * Top/bottom bars removed so the < ⚡ > silhouette never merges into a boxy outline.
 */
function sampleStrikesCodeBoltMesh(count: number) {
  const parts: THREE.BufferGeometry[] = [];

  // Bold sculpted left '<' and right '>' code brackets cleanly separated from the bolt
  for (const side of [-1, 1] as const) {
    const brk = new THREE.Shape();
    brk.moveTo(side * 0.36, 0.54);
    brk.lineTo(side * 0.56, 0.54);
    brk.lineTo(side * 0.94, 0);
    brk.lineTo(side * 0.56, -0.54);
    brk.lineTo(side * 0.36, -0.54);
    brk.lineTo(side * 0.72, 0);
    brk.closePath();

    const brkGeo = extrudeCentered(brk, 0.16, 0.024, 1);
    brkGeo.translate(side * 0.06, 0, -0.02);
    parts.push(brkGeo);
  }

  // Heroic thick multi-faceted Lightning Strike Bolt pushed cleanly forward in Z
  const boltShape = new THREE.Shape();
  boltShape.moveTo(0.18, 0.86);
  boltShape.lineTo(-0.34, 0.05);
  boltShape.lineTo(0.04, 0.05);
  boltShape.lineTo(-0.2, -0.86);
  boltShape.lineTo(0.36, -0.03);
  boltShape.lineTo(-0.02, -0.03);
  boltShape.closePath();

  const bolt = extrudeCentered(boltShape, 0.2, 0.038, 1);
  bolt.translate(0, 0, 0.18);
  parts.push(bolt);

  // Subtle recessed diagonal slash accents flanking top-left / bottom-right behind bolt for depth
  const backBarTop = new THREE.BoxGeometry(0.42, 0.045, 0.05);
  backBarTop.translate(0, 0.66, -0.26);
  const backBarBot = new THREE.BoxGeometry(0.42, 0.045, 0.05);
  backBarBot.translate(0, -0.66, -0.26);
  parts.push(backBarTop, backBarBot);

  return sampleSolidParts(parts, count);
}

const shapeCache = new Map<string, Promise<{ points: Float32Array; normals: Float32Array; heights: Float32Array }>>();
function loadCurtainShape(idx: number, count: number, pairing: number) {
  const def = MATTER_SHAPES[idx];
  const key = `${def.id}:${count}:${pairing}`;
  let p = shapeCache.get(key);
  if (!p) {
    p = (async () => {
      let raw: { points: Float32Array; normals: Float32Array; shade?: Float32Array };
      if (def.source.kind === "helix") raw = sampleHelixShape(def.source, count);
      else if (def.source.kind === "meridians") raw = sampleMeridiansShape(def.source, count);
      else if (def.source.kind === "shoroAgentChip") raw = sampleShoroAgentChipMesh(count);
      else if (def.source.kind === "librarySeatMap") raw = sampleLibrarySeatMapMesh(count);
      else if (def.source.kind === "brainrotStopScroll") raw = sampleBrainrotStopScrollMesh(count);
      else if (def.source.kind === "strikesCodeBolt") raw = sampleStrikesCodeBoltMesh(count);
      else if (def.source.kind === "points") {
        const res = await warmup.track(loadPointsCloud(def.source.url, count));
        raw = { points: res.points, normals: res.normals, shade: res.shade };
      } else {
        raw = await sampleSvgOrGlb(def.source, count);
      }
      normalizeShapePoints(raw, new THREE.Euler(...(def.rotation ?? [0, 0, 0])));
      const heights = buildShapeHeightfield(raw);
      if (raw.shade) {
        for (let i = 0; i < raw.shade.length; i++) raw.normals[i * 4 + 3] = raw.shade[i];
      }
      return pairShapePoints({ points: raw.points, normals: raw.normals, heights }, pairing);
    })();
    shapeCache.set(key, p);
  }
  return p;
}

// Triangle grain geometry for solid-feeling soft particle disks
const GRAIN_TRI_GEO = new THREE.BufferGeometry();
{
  const h = Math.sqrt(3) / 2;
  GRAIN_TRI_GEO.setAttribute("position", new THREE.Float32BufferAttribute([0, 1, 0, -h, -0.5, 0, h, -0.5, 0], 3));
  GRAIN_TRI_GEO.setAttribute("uv", new THREE.Float32BufferAttribute([0.5, 1.5, 0.5 - h, 0, 0.5 + h, 0], 2));
  GRAIN_TRI_GEO.setIndex([0, 1, 2]);
}

const FLUID_NX = quality.tier >= 3 ? 64 : quality.tier >= 2 ? 48 : 32;
const FLUID_NY = quality.tier >= 3 ? 84 : quality.tier >= 2 ? 64 : 42;

const CURTAIN_DEFAULTS = {
  color: "#EBECFF",
  headColor: "#FFFFFF",
  opacity: 0.2,
  glow: 3.6,
  width: 0.006,
  minPixels: 2.8,
  minLength: 0.006,
  stretch: 0.012,
  tail: 0.05,
  headFlash: 2.5,
  flashLength: 0.5,
  strandVariation: 0.8,
  dropVariation: 0.22,
  density: 0.7,
  splashFlash: 7.5,
  fadeTop: 0.05,
  fadeBottom: 0.6,
  fallSpeed: 0.8,
  gravity: 3,
  terminalSpeed: 4,
  speedVariation: 0.5,
  jitter: 0.13,
  swayAmount: 0,
  swaySpeed: 0.5,
  stiffness: 60,
  collide: true,
  splashSpeed: 3.5,
  splashUp: 3,
  splashLife: 1.2,
  impactDecay: 3,
  particleSize: 0.036,
  sizeVariation: 0.18,
  lightColor: "#ffffff",
  darkColor: "#05070c",
  fastColor: "#38e8ff",
  matterOpacity: 1,
  matterGlow: 0.16,
  wrap: 0.08,
  sphereShading: 0.65,
  topColor: "#FFFFFF",
  topIntensity: 1.55,
  rainFill: 0.08,
  bounce: 0.06,
  warmColor: "#FFE2D8",
  warmIntensity: 0.72,
  warmAzimuth: 0.615,
  warmElevation: -14,
  coolColor: "#A9C0E4",
  coolIntensity: 0.14,
  coolAzimuth: 0.83,
  coolElevation: -12,
  impactGlow: 0,
  sparkle: 0.2,
  fastMin: 2.2,
  fastMax: 5.5,
  fastVariation: 0.65,
  fastShading: 0.12,
  blurFade: 0.35,
  contrast: 1.72,
  facingShade: 0.85,
  heightShade: 0.2,
  grain: 0.09,
  grainLight: 0.88,
  solidGrains: false,
  flightShade: 0.45,
  flightScale: 0.8,
  flightCover: 0.55,
  flightEdge: 0.45,
  flightHot: 1,
  idleGlint: 0.65,
  idleGlintFrom: 0.22,
  formSize: 5.68,
  formHeight: 5.25,
  facing: 0.125,
  spin: 0,
  swing: 0.14,
  swingSpeed: 0.42,
  breathe: 0.032,
  breatheSpeed: 1.2,
  breatheScale: 3.0,
  stagger: 0.7,
  sweep: 0.7,
  sweepFrom: 1,
  formStiffness: 58.8,
  returnSnap: 12,
  returnVariation: 0.1,
  formDamping: 0.43,
  assemblyDamping: 0.95,
  morphStagger: 0.6,
  morphLead: 0.8,
  morphEase: 3.5,
  arcLift: 0.2,
  arcSide: 1.2,
  arcBurst: 1,
  arcSwirl: 0,
  arcScatter: 0.6,
  morphNoise: 1.57,
  morphNoiseScale: 2.29,
  morphWarp: 2,
  warp: 0.44,
  warpScale: 1.2,
  warpSpeed: 1.72,
  warpCover: 0.35,
  dissipation: 1.5,
  vorticity: 0.05,
  fluidWidth: 1.42,
  pointerStrength: 2.42,
  pointerRadius: 0.5,
  ambientStrength: 0.18,
  ambientSpeed: 1.31,
  ambientRadius: 0.66,
  rainInfluence: 0.42,
  formInfluence: 1,
  depthFalloff: 8.42,
  pointerMist: 2.93,
  floorMist: 0.25,
  floorBand: 0.8,
  mistDecay: 0.5,
  mistRise: 0.25,
  mistIntensity: 0.32,
  mistColor: "#b84d5e",
  mistRainTint: 0,
  mistBreakup: 0.7,
  mistScale: 0.9,
  mistDrift: 0.2,
  mistGlow: 0.4,
  formNoise: 1.49,
  rainNoise: 0.08,
  noiseScale: 1.74,
  noiseSpeed: 3,
  release: 0.8,
  releaseThreshold: 0.5,
  driftVariation: 0,
  driftTangent: 0.85,
  gustPush: 15,
};

const CURTAIN_UNIFORM_DEFS = Object.fromEntries(
  Object.entries(CURTAIN_DEFAULTS).map(([k, v]) => {
    if (typeof v === "boolean") return [k, { kind: "boolean" as const, value: v, label: k }];
    if (typeof v === "string") return [k, { kind: "color" as const, value: v, label: k }];
    return [k, { kind: "number" as const, value: v, min: -100, max: 100, step: 0.01, label: k }];
  })
);

function createCurtainSystem(u: Record<string, any>, rainCount: number, formCount: number) {
  const grid = createFluidGrid(FLUID_NX, FLUID_NY);
  const velocity = grid.vector();
  const velStrength = grid.scalar();
  const mistA = grid.scalar();
  const mistB = grid.scalar();

  const drive = {
    size: uniform(new THREE.Vector2(10, 11)),
    right: uniform(new THREE.Vector2(1, 0)),
    pointer: uniform(new THREE.Vector2(-100, -100)),
    pointerPrevious: uniform(new THREE.Vector2(-100, -100)),
    pointerVelocity: uniform(new THREE.Vector2()),
    ambient: uniform(new THREE.Vector2(-100, -100)),
    ambientVelocity: uniform(new THREE.Vector2()),
    delta: uniform(1 / 60),
    origin: uniform(new THREE.Vector3()),
    bottom: uniform(0),
    wall: uniform(3),
  };

  const h = drive.size.div(vec2(FLUID_NX, FLUID_NY));
  const stirRise = float(1).sub(exp(drive.delta.mul(-8)));
  const solver = createFluidSolver({
    grid,
    velocity,
    h,
    delta: drive.delta,
    dissipation: u.dissipation,
    vorticity: u.vorticity,
    maxSpeed: 12,
    stir: (v, pos) => {
      const pStir = mix(
        v,
        drive.pointerVelocity.mul(u.pointerStrength),
        gaussSegment(pos, drive.pointerPrevious, drive.pointer, u.pointerRadius).mul(stirRise).mul(min(length(drive.pointerVelocity), 1))
      );
      return mix(
        pStir,
        drive.ambientVelocity.mul(u.ambientStrength),
        gaussPoint(pos, drive.ambient, u.ambientRadius).mul(stirRise).mul(min(u.ambientStrength, 1))
      );
    },
  });

  const mistAdvect = Fn(() => {
    const c = grid.cell(instanceIndex);
    const vel = velocity.element(instanceIndex).add(vec2(0, u.mistRise));
    const prev = grid.sampleScalar(mistA, c.add(0.5).sub(vel.mul(drive.delta).div(h)));
    const pos = c.add(0.5).mul(h);
    const pSrc = gaussSegment(pos, drive.pointerPrevious, drive.pointer, u.pointerRadius).mul(min(length(drive.pointerVelocity), 6)).mul(u.pointerMist);
    const fSrc = smoothstep(u.floorBand, 0, pos.y).mul(u.floorMist);
    mistB.element(instanceIndex).assign(min(prev.add(pSrc.add(fSrc).mul(drive.delta)).mul(exp(u.mistDecay.mul(drive.delta).negate())), 4));
  })().compute(grid.cells);

  const mistCopy = Fn(() => {
    mistA.element(instanceIndex).assign(mistB.element(instanceIndex));
  })().compute(grid.cells);

  const updateVelPeak = Fn(() => {
    velStrength.element(instanceIndex).assign(max(velStrength.element(instanceIndex).mul(exp(drive.delta.div(max(GLASS_TOUCH_TRAIL, 0.01)).negate())), length(velocity.element(instanceIndex))));
  })().compute(grid.cells);

  GLASS_TOUCH_SAMPLER.read = (worldPos: any) => {
    const rel = worldPos.sub(drive.origin);
    const coords = vec2(dot(vec2(rel.x, rel.z), drive.right).add(drive.size.x.mul(0.5)), rel.y.sub(drive.bottom));
    const inside = coords.x.greaterThanEqual(0).and(coords.x.lessThanEqual(drive.size.x)).and(coords.y.greaterThanEqual(0)).and(coords.y.lessThanEqual(drive.size.y));
    return inside.select(grid.sampleScalar(velStrength, coords.div(h)), float(0));
  };

  const flowAt = (pos: any, bottom: any) => {
    const xz = vec2(pos.x, pos.z);
    const coords = vec2(dot(xz, drive.right).add(drive.size.x.mul(0.5)), pos.y.sub(bottom));
    const inside = coords.x.greaterThanEqual(0).and(coords.x.lessThanEqual(drive.size.x)).and(coords.y.greaterThanEqual(0)).and(coords.y.lessThanEqual(drive.size.y));
    const v = grid.sample(velocity, coords.div(h));
    const depth = dot(xz, vec2(drive.right.y.negate(), drive.right.x)).div(u.depthFalloff);
    const falloff = exp(depth.mul(depth).negate());
    const fv = v.mul(falloff).mul(inside.select(float(1), float(0)));
    return vec3(drive.right.x.mul(fv.x), fv.y, drive.right.y.mul(fv.x));
  };

  // Particle Simulation Buffers
  const totalCount = rainCount + formCount;
  const positions = instancedArray(totalCount, "vec4");
  const velocities = instancedArray(totalCount, "vec4");
  const landings = instancedArray(totalCount, "vec4");
  const targets = instancedArray(Math.max(1, formCount), "vec4");
  const normals = instancedArray(Math.max(1, formCount), "vec4");
  const prevTargets = instancedArray(Math.max(1, formCount), "vec4");
  const prevNormals = instancedArray(Math.max(1, formCount), "vec4");
  const heights = instancedArray(48 * 48, "float");
  const impacts = instancedArray(48 * 48, "float");

  const layout = {
    span: uniform(6),
    countX: uniform(30),
    countY: uniform(30),
    top: uniform(10),
    bottom: uniform(0),
    delta: uniform(1 / 60),
  };

  const formDrive = {
    amount: uniform(0),
    scale: uniform(1),
    grain: uniform(1),
    breathe: uniform(1),
    glints: uniform(1),
    settled: uniform(0),
    condense: {
      mode: uniform(0),
      span: uniform(1),
      edge: uniform(0),
      reach: uniform(0),
      swirl: uniform(0),
      flash: uniform(0),
      before: uniform(0),
      rising: false,
    },
  };

  const morph = {
    prevTargets,
    prevNormals,
    progress: uniform(1),
    direction: uniform(1),
    fromScale: uniform(1),
    fromGrain: uniform(1),
    fromBreathe: uniform(1),
    fromGlints: uniform(1),
    shading: uniform(new THREE.Vector3(1, 0.15, 0)),
    fromShading: uniform(new THREE.Vector3(1, 0.15, 0)),
    right: drive.right,
  };

  const yawAngle = u.facing.add(time.mul(u.spin)).mul(Math.PI * 2).add(sin(time.mul(u.swingSpeed)).mul(u.swing));
  const rotateY = (v: any, a: any) => {
    const c = cos(a);
    const s = sin(a);
    return vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
  };

  const formAnchor = (tNode: any, scaleNode = formDrive.scale, breatheNode = formDrive.breathe) => {
    const sc = u.formSize.mul(scaleNode);
    const bt = time.mul(u.breatheSpeed);
    const fp = tNode.xyz.mul(u.breatheScale);
    const bp = tNode.w.mul(6.283);
    const br = vec3(sin(bt.add(fp.y).add(bp)), sin(bt.mul(1.3).add(fp.z).add(bp.mul(1.7))), sin(bt.mul(0.7).add(fp.x).add(bp.mul(0.6)))).mul(
      u.breathe.mul(breatheNode)
    );
    return rotateY(tNode.xyz.mul(sc), yawAngle).add(br).add(vec3(0, layout.bottom.add(u.formHeight), 0));
  };

  const staggerRamp = (orderVal: any, win: any, prog: any) => clamp(prog.sub(orderVal.mul(win.oneMinus())).div(win), 0, 1);

  const condenseOrder = (tNode: any) => {
    const invY = float(0.5).sub(tNode.y);
    const base = formDrive.condense.mode.equal(2).select(invY.oneMinus(), invY);
    const pat = formDrive.condense.mode.equal(1).select(mx_noise_float(tNode.xyz.mul(3)), tNode.w.mul(2).sub(1));
    const halfE = formDrive.condense.edge.mul(0.5);
    return clamp(base.add(pat.mul(halfE)).add(halfE).div(formDrive.condense.edge.add(1)), 0, 1);
  };

  const particleOrder = (tNode: any) => {
    const vert = float(0.5).sub(tNode.y.mul(dot(vec2(1, 0), vec2(u.sweepFrom, 0)))); // signed vertical sweep
    void vert;
    const yOrder = float(0.5).sub(tNode.y.mul(u.sweepFrom.sign()));
    const rOrder = min(length(tNode.xyz).mul(1.15), 1);
    return mix(tNode.w, mix(rOrder, yOrder, abs(u.sweepFrom)), u.sweep);
  };

  const evalBind = (tNode: any) => {
    const ord = particleOrder(tNode).toVar();
    const span = max(float(1).sub(u.stagger), 0.02).toVar();
    If(formDrive.condense.mode.greaterThan(0.5).and(formDrive.amount.greaterThan(0)).and(formDrive.amount.lessThan(1)), () => {
      ord.assign(condenseOrder(tNode));
      span.assign(formDrive.condense.span);
    });
    return smoothstep(0, 1, staggerRamp(ord, span, formDrive.amount));
  };

  const morphT = (pt: any) => {
    const rot = rotateY(pt.xyz, yawAngle);
    const side = clamp(float(0.5).sub(dot(vec2(rot.x, rot.z), morph.right).mul(morph.direction)), 0, 1);
    const ord = mix(particleOrder(pt), side, u.morphLead);
    const span = max(float(1).sub(u.morphStagger), 0.02);
    return clamp(morph.progress.sub(ord.mul(span.oneMinus())).div(span), 0, 1);
  };

  const morphEased = (pt: any) => {
    const t = morphT(pt);
    return t.lessThan(0.5).select(pow(t.mul(2), u.morphEase).mul(0.5), float(1).sub(pow(float(2).sub(t.mul(2)), u.morphEase).mul(0.5)));
  };

  const warpVec = (p: any) => {
    const wt = time.mul(u.warpSpeed);
    const n = mx_noise_float(p.mul(u.warpScale.mul(0.4)).add(vec3(wt.mul(0.3), wt.mul(-0.2), 0)));
    const thresh = mix(float(0.4), float(-0.6), u.warpCover);
    const gate = smoothstep(thresh, thresh.add(0.25), n);
    // Compute curl noise once and reuse for both vector and amplitude (2x faster!)
    const rawCurl = sampleCurlNoise(p.mul(u.warpScale), wt);
    const scaled = u.warp.mul(gate);
    return { curl: rawCurl.mul(scaled), amp: length(rawCurl).mul(scaled) };
  };

  const strandOf = (idx: any) => floor(hash(idx.add(7919)).mul(layout.countX.mul(layout.countY)));

  const particleHome = (idx: any) => {
    const seed = (k: number) => hash(idx.add(k * 7919));
    const nStrands = layout.countX.mul(layout.countY);
    const strand = floor(seed(1).mul(nStrands));
    const sx = mod(strand, layout.countX);
    const sy = floor(strand.div(layout.countX));
    const cellSz = vec2(layout.span.div(layout.countX), layout.span.div(layout.countY));
    const baseXZ = vec2(sx.add(0.5).div(layout.countX), sy.add(0.5).div(layout.countY)).sub(0.5).mul(layout.span);
    const jitter = vec2(seed(2), seed(3)).sub(0.5).mul(cellSz).mul(u.jitter);
    const swPh = hash(strand.add(17)).mul(Math.PI * 2);
    return {
      seed,
      strand,
      homeXZ: (yNode: any) => {
        const w = time.mul(u.swaySpeed).add(swPh).add(yNode.mul(0.35));
        return baseXZ.add(jitter).add(vec2(sin(w), sin(w.mul(0.83).add(1.7))).mul(u.swayAmount));
      },
      launchSpd: u.fallSpeed.mul(mix(u.speedVariation.oneMinus(), float(1), seed(4))),
    };
  };

  const initCompute = Fn(() => {
    const idx = instanceIndex;
    const pInfo = particleHome(idx);
    const y0 = mix(layout.bottom, layout.top, pInfo.seed(5));
    const dropDist = layout.top.sub(y0);
    const v0 = min(sqrt(pInfo.launchSpd.mul(pInfo.launchSpd).add(u.gravity.mul(2).mul(dropDist))), u.terminalSpeed);
    const xz = pInfo.homeXZ(y0);
    positions.element(idx).assign(vec4(xz.x, y0, xz.y, 0));
    velocities.element(idx).assign(vec4(0, v0.negate(), 0, 0));
  })().compute(totalCount);

  const fadeImpactsCompute = Fn(() => {
    impacts.element(instanceIndex).assign(min(impacts.element(instanceIndex).mul(exp(u.impactDecay.mul(layout.delta).negate())), 1));
  })().compute(48 * 48);

  const updateCompute = Fn(() => {
    const idx = instanceIndex;
    const pInfo = particleHome(idx);
    const isForm = idx.greaterThanEqual(int(rainCount));
    const fIdx = isForm.select(idx.sub(int(rainCount)), int(0));
    const tgt = targets.element(fIdx);
    const bind = isForm.select(evalBind(tgt), float(0));
    const pos = positions.element(idx).toVar();
    const vel = velocities.element(idx).toVar();
    const dt = layout.delta;
    const splashT = vel.w;
    const splashing = splashT.greaterThan(0);

    const fluid = flowAt(pos.xyz, layout.bottom);
    const phBoost = mix(float(0.7), float(1), hash(idx.add(562249)));
    const spdVar = float(1).add(u.driftVariation.mul(hash(idx.add(578087))));
    const curl = sampleCurlNoise(pos.xyz.mul(u.noiseScale), time.mul(u.noiseSpeed).mul(spdVar)).mul(mix(u.rainNoise, u.formNoise, bind)).mul(phBoost);
    const extWind = fluid.mul(u.rainInfluence).add(curl);
    const rel = clamp(float(1).sub(max(length(fluid).sub(u.releaseThreshold), 0).mul(u.release)), 0.1, 1);

    // Rain spring kinematics
    const vyRain = max(vel.y.sub(u.gravity.mul(dt)), u.terminalSpeed.negate());
    const xzVel = vec2(vel.x, vel.z);
    const xzHome = pInfo.homeXZ(pos.y);
    const xzAccel = xzHome.sub(vec2(pos.x, pos.z)).mul(u.stiffness.mul(rel)).sub(xzVel.sub(vec2(extWind.x, extWind.z)).mul(sqrt(u.stiffness).mul(2)));
    const nextXZVel = xzVel.add(xzAccel.mul(dt));
    const rainNextVel = vec3(nextXZVel.x, vyRain, nextXZVel.y);
    const rainWindStep = vec3(0, extWind.y, 0);

    // Form morph target kinematics
    const prevTgt = prevTargets.element(fIdx);
    const me = morphEased(prevTgt);
    const fromPt = formAnchor(prevTgt, morph.fromScale, morph.fromBreathe);
    const toPt = formAnchor(tgt);
    const lerpPt = mix(fromPt, toPt, me);
    const bell = sin(me.mul(Math.PI)).mul(mix(u.arcScatter.oneMinus(), float(1), pInfo.seed(12)));
    const pivot = vec3(0, layout.bottom.add(u.formHeight), 0);
    const arm = lerpPt.sub(pivot);
    const arcPt = pivot
      .add(rotateY(arm, u.arcSwirl.mul(Math.PI * 2).mul(bell)))
      .add(
        vec3(morph.right.x, 0, morph.right.y)
          .mul(morph.direction.mul(u.arcSide))
          .add(normalize(arm.add(vec3(0, 1e-4, 0))).mul(u.arcBurst))
          .add(vec3(0, u.arcLift, 0))
          .mul(bell)
      );
    const mNoiseBell = sqrt(max(sin(morphT(prevTgt).mul(Math.PI)), 0));
    const mCurl = sampleCurlNoise(lerpPt.mul(u.morphNoiseScale), time.mul(1.5)).mul(u.morphNoise.mul(mNoiseBell));
    const warpScaleMul = float(1).add(u.morphWarp.mul(sin(morph.progress.mul(Math.PI))));
    const desiredPos = arcPt.add(mCurl).add(warpVec(lerpPt).curl.mul(warpScaleMul));

    const wNrm = rotateY(normals.element(fIdx).xyz, yawAngle);
    const tangDrift = curl.sub(wNrm.mul(dot(curl, wNrm)).mul(u.driftTangent));
    const springVar = mix(u.returnVariation.oneMinus(), float(1), pInfo.seed(11));
    const toTarget = desiredPos.sub(pos.xyz);
    const toLen = length(toTarget);
    const snap = toTarget.div(max(toLen, 1e-4)).mul(min(toLen.mul(8), 1)).mul(u.returnSnap);
    const damp = mix(u.assemblyDamping, u.formDamping, formDrive.settled);
    const formAcc = toTarget.mul(u.formStiffness).add(snap).mul(springVar.mul(rel)).sub(vel.xyz.sub(tangDrift).mul(sqrt(u.formStiffness).mul(2).mul(damp))).add(fluid.mul(u.formInfluence).mul(u.gustPush));
    const formNextVel = vel.xyz.add(formAcc.mul(dt));

    // Splash velocity update
    const splashVel = vec3(vel.x.mul(0.97), vel.y.sub(u.gravity.add(6).mul(dt)), vel.z.mul(0.97)).add(extWind.mul(dt));
    const nextVel3 = splashing.select(splashVel, mix(rainNextVel, formNextVel, bind));
    const nextW = max(splashT.sub(dt), 0);
    const driftStep = splashing.select(vec3(0), rainWindStep.mul(bind.oneMinus()));

    vel.assign(vec4(nextVel3, nextW));
    pos.assign(vec4(pos.xyz.add(nextVel3.add(driftStep).mul(dt)), bind));

    // Bounce off chamber walls
    const wallLim = drive.wall.sub(WALL_MARGIN);
    const cx = clamp(pos.x, wallLim.negate(), wallLim).toVar();
    const cz = clamp(pos.z, wallLim.negate(), wallLim).toVar();
    vel.assign(vec4(cx.equal(pos.x).select(vel.x, float(0)), vel.y, cz.equal(pos.z).select(vel.z, float(0)), vel.w));
    pos.assign(vec4(cx, pos.y, cz, pos.w));

    // Collision with form heightfield
    const landing = vec4(0, 0, 0, 0).toVar();
    const fSc = u.formSize.mul(formDrive.scale);
    const fOrig = vec3(0, layout.bottom.add(u.formHeight), 0);
    const fLocal = rotateY(pos.xyz.sub(fOrig), yawAngle.negate()).div(fSc);
    const hfCell = floor(vec2(fLocal.x, fLocal.z).add(0.5).mul(48));
    const inHf = hfCell.x.greaterThanEqual(0).and(hfCell.y.greaterThanEqual(0)).and(hfCell.x.lessThan(48)).and(hfCell.y.lessThan(48));
    const hfIdx = int(clamp(hfCell.y, 0, 47).mul(48).add(clamp(hfCell.x, 0, 47)));
    const hfHeight = heights.element(hfIdx);
    const stepThick = abs(nextVel3.y).mul(dt).mul(3).div(fSc).add(0.01);

    If(
      u.collide
        .and(formDrive.amount.greaterThan(0.5))
        .and(bind.lessThan(0.5))
        .and(splashing.not())
        .and(inHf)
        .and(hfHeight.greaterThan(-0.9))
        .and(fLocal.y.lessThan(hfHeight))
        .and(fLocal.y.greaterThan(hfHeight.sub(stepThick))),
      () => {
        const sAng = pInfo.seed(6).mul(Math.PI * 2).add(time.mul(7.13));
        const sAmp = mix(float(0.25), float(1), pInfo.seed(7));
        const sHoriz = vec2(cos(sAng), sin(sAng)).mul(u.splashSpeed).mul(sAmp);
        const sUp = u.splashUp.mul(mix(float(0.3), float(1), pInfo.seed(8)));
        vel.assign(vec4(sHoriz.x, sUp, sHoriz.y, u.splashLife.mul(mix(float(0.5), float(1), pInfo.seed(9)))));
        landing.assign(vec4(float(hfIdx), 0.3, 0, 0));
      }
    );

    const splashExpired = splashing.and(nextW.lessThanEqual(0));
    If(pos.y.lessThan(layout.bottom).or(pos.y.greaterThan(layout.top.add(0.5))).or(splashExpired).and(bind.lessThan(0.5)), () => {
      const topXZ = pInfo.homeXZ(layout.top);
      pos.assign(vec4(topXZ.x, layout.top, topXZ.y, bind));
      vel.assign(vec4(0, pInfo.launchSpd.negate(), 0, 0));
    });

    positions.element(idx).assign(pos);
    velocities.element(idx).assign(vel);
    landings.element(idx).assign(landing);
  })().compute(totalCount);

  const scatterCompute = Fn(() => {
    const v = landings.element(instanceIndex);
    If(v.y.greaterThan(0), () => {
      impacts.element(int(v.x)).addAssign(v.y);
    });
  })().compute(totalCount);

  const condenseSnapCompute = Fn(() => {
    const idx = instanceIndex;
    const isForm = idx.greaterThanEqual(int(rainCount));
    const fIdx = isForm.select(idx.sub(int(rainCount)), int(0));
    const tgt = targets.element(fIdx);
    const cOrder = condenseOrder(tgt).toVar();
    const prog = staggerRamp(cOrder, formDrive.condense.span, formDrive.amount);
    const pos = positions.element(idx).toVar();
    const vel = velocities.element(idx).toVar();

    const evalStage = (pNode: any) => {
      const rem = max(float(1).sub(pNode.div(0.7)), 0);
      const anchor = formAnchor(tgt);
      const offset = vec3(0, formDrive.condense.reach.mul(pow(rem, 3)), 0).toVar();
      If(formDrive.condense.mode.equal(2), () => {
        offset.assign(vec3(0, formDrive.condense.reach.mul(rem), 0));
      }).ElseIf(formDrive.condense.mode.equal(3), () => {
        const piv = vec3(0, layout.bottom.add(u.formHeight), 0);
        const rel = anchor.sub(piv);
        const radial = normalize(vec2(rel.x, rel.z).add(vec2(cos(hash(idx.add(340517)).mul(Math.PI * 2)), sin(hash(idx.add(340517)).mul(Math.PI * 2))).mul(0.001)));
        const curve = smoothstep(0, 1, rem);
        const expanded = rel.add(vec3(radial.x, 0.5, radial.y).mul(formDrive.condense.reach.mul(curve)));
        offset.assign(piv.add(rotateY(expanded, formDrive.condense.swirl.mul(Math.PI * 2).mul(curve))).sub(anchor));
      });
      const wp = anchor.add(offset);
      const wl = drive.wall.sub(FORM_WALL_MARGIN);
      return vec3(clamp(wp.x, wl.negate(), wl), min(wp.y, layout.top), clamp(wp.z, wl.negate(), wl));
    };

    If(isForm.and(formDrive.condense.mode.greaterThan(0.5)).and(prog.greaterThan(0)).and(prog.lessThan(1)), () => {
      const pCur = evalStage(prog);
      const pPrev = evalStage(staggerRamp(cOrder, formDrive.condense.span, formDrive.condense.before));
      pos.assign(vec4(pCur, pos.w));
      vel.assign(vec4(pCur.sub(pPrev).div(max(layout.delta, 0.001)), 0));
    });

    positions.element(idx).assign(pos);
    velocities.element(idx).assign(vel);
  })().compute(totalCount);

  // Per-frame grain lighting buffers (matches original 3-pass grain lighting kernel)
  const grainBufA = instancedArray(Math.max(1, formCount), "vec4");
  const grainBufB = instancedArray(Math.max(1, formCount), "vec4");
  const grainBufC = instancedArray(Math.max(1, formCount), "vec4");
  const eyeLocal = uniform(new THREE.Vector3());

  const dirVec = (az: any, el: any) => {
    const rEl = el.mul(Math.PI / 180);
    const rAz = az.mul(Math.PI * 2);
    return vec3(cos(rEl).mul(sin(rAz)), sin(rEl), cos(rEl).mul(cos(rAz)));
  };

  const grainLightCompute = Fn(() => {
    const i = instanceIndex;
    const pIdx = i.add(int(rainCount));
    const pPos = positions.element(pIdx);
    const pVel = velocities.element(pIdx);
    const prevTgt = prevTargets.element(i);
    const me = morphEased(prevTgt);
    const morphedN = mix(prevNormals.element(i), normals.element(i), me);
    const unitN = vec4(normalize(morphedN.xyz.add(vec3(0, 1e-4, 0))), morphedN.w);
    const bind = pPos.w;
    const sizeVar = mix(u.sizeVariation.oneMinus(), float(1), hash(i.add(451383)));
    const size = u.particleSize.mul(quality.curtainGrain).mul(sizeVar).mul(smoothstep(0.001, 0.02, bind)).mul(mix(morph.fromScale, formDrive.scale, me)); // proportional scale
    const grainGlint = mix(vec2(morph.fromGrain, morph.fromGlints), vec2(formDrive.grain, formDrive.glints), me);
    const worldN = rotateY(unitN.xyz, yawAngle);
    const sh = mix(morph.fromShading, morph.shading, me);
    const occ = smoothstep(sh.z, sh.z.add(sh.y), unitN.w).mul(sh.x);
    const wrapLight = (c: any) => max(c.add(u.wrap).div(u.wrap.add(1)), 0);
    const topBias = mix(wrapLight(worldN.y), worldN.y.mul(0.5).add(0.5), u.grainLight);
    const topL = u.topColor.rgb.mul(u.topIntensity).mul(topBias).mul(occ.oneMinus());
    const skyFill = u.color.rgb.mul(u.rainFill).mul(float(1).sub(worldN.y.mul(worldN.y).mul(0.5))).mul(float(1).sub(occ.mul(0.5)));
    const warmL = u.warmColor.rgb.mul(u.warmIntensity).mul(wrapLight(dot(worldN, dirVec(u.warmAzimuth, u.warmElevation))));
    const coolL = u.coolColor.rgb.mul(u.coolIntensity).mul(wrapLight(dot(worldN, dirVec(u.coolAzimuth, u.coolElevation))));
    const bounceL = u.color.rgb.mul(u.bounce).mul(max(worldN.y.negate(), 0));

    const tgt = targets.element(i);
    const ndv = dot(normalize(worldN), normalize(eyeLocal.sub(pPos.xyz)));
    const core = mix(float(1), smoothstep(-0.35, 0.85, ndv), u.facingShade);
    const hShade = mix(float(1), clamp(tgt.y.add(0.5), 0, 1), u.heightShade);
    const grainRng = float(1).add(hash(i.add(182137)).sub(0.5).mul(2).mul(u.grain));
    const shade = core.mul(hShade).mul(grainRng);

    const flight = sin(morphT(prevTgt).mul(Math.PI));
    const flNoise = mx_noise_float(pPos.xyz.mul(u.flightScale).add(vec3(0, time.mul(0.5), time.mul(0.3))));
    const flCov = mix(float(-0.35), float(0.35), u.flightCover);
    const flEdge = mix(float(0.35), float(0.02), u.flightEdge);
    const flMask = smoothstep(flCov.sub(flEdge), flCov.add(flEdge), flNoise);
    const spd = length(pVel.xyz).mul(mix(float(1), hash(i.add(720629)), u.fastVariation));
    const fast = smoothstep(u.fastMin, u.fastMax, spd).mul(mix(float(1), flMask, u.flightHot.mul(flight)));
    const pushAmt = warpVec(pPos.xyz).amp.mul(grainGlint.y);
    const idleGlint = smoothstep(u.idleGlintFrom, u.idleGlintFrom.add(0.15), pushAmt.mul(mix(float(1), hash(i.add(483059).add(13)), u.fastVariation)))
      .mul(u.idleGlint)
      .mul(flight.oneMinus());

    const pPlane = vec2(dot(pPos.xz, drive.right).add(drive.size.x.mul(0.5)), pPos.y.sub(layout.bottom));
    const hoverDist = length(pPlane.sub(drive.pointer));
    const hoverProx = smoothstep(1.45, 0.12, hoverDist);
    const flowReact = clamp(length(flowAt(pPos.xyz, layout.bottom)).mul(0.5), 0, 1);
    const scrollMorphRed = smoothstep(0.05, 0.35, flight).mul(mix(float(0.6), float(1), flMask));

    // Live MCP / AI Agent shader modes selectable from the HUD switcher
    const mMode = SHADER_UNIFORMS.modeMix;
    const mcpPacket = pow(sin(tgt.y.mul(16).sub(time.mul(3.6)).add(flNoise.mul(2.8))).mul(0.5).add(0.5), 14);
    const agentSlice = pow(sin(tgt.y.mul(12).add(tgt.x.mul(9)).sub(time.mul(3.2))).mul(0.5).add(0.5), 18);
    const fluxCore = pow(sin(length(tgt.xyz).mul(14).sub(time.mul(3.4))).mul(0.5).add(0.5), 10);
    const shaderPulseRed = mMode.y.mul(mcpPacket.mul(0.55)).add(mMode.z.mul(agentSlice.mul(0.42))).add(mMode.w.mul(fluxCore.mul(0.5)));

    const eventRed = clamp(max(max(max(fast, scrollMorphRed), shaderPulseRed), max(idleGlint, max(hoverProx, flowReact))), 0, 1);

    const cellC = clamp(floor(vec2(tgt.x, tgt.z).add(0.5).mul(48)), 0, 47);
    const imp = min(impacts.element(int(cellC.y.mul(48).add(cellC.x))), 1);
    const tw = step(hash(float(i).add(floor(time.mul(12)).mul(7919))), u.sparkle);
    const eventGlow = PROJECT_MOOD_UNIFORMS.accent.rgb.mul(eventRed).mul(0.18);
    const wet = u.color.rgb.mul(u.impactGlow).mul(imp).mul(occ.oneMinus().mul(smoothstep(0, 0.6, worldN.y))).mul(tw.mul(grainGlint.y).add(0.06)).add(eventGlow);

    grainBufA.element(i).assign(vec4(topL.mul(shade), size));
    grainBufB.element(i).assign(vec4(skyFill.add(warmL).add(coolL).add(bounceL).mul(shade), eventRed));
    grainBufC.element(i).assign(vec4(wet, mix(float(1), flMask, u.flightShade.mul(flight))));
  })().compute(Math.max(1, formCount));

  // Rain Material
  const pixelScale = uniform(0.001);
  const rainMat = (() => {
    const pAttr = positions.toAttribute();
    const vAttr = velocities.toAttribute();
    const bind = pAttr.w;
    const spTime = max(vAttr.w, 0);
    const isFormIdx = instanceIndex.greaterThanEqual(int(rainCount));
    const fIdx = isFormIdx.select(instanceIndex.sub(int(rainCount)), int(0));
    const cOrder = condenseOrder(targets.element(fIdx));
    const cProg = staggerRamp(cOrder, formDrive.condense.span, formDrive.amount);
    const condFlash = Fn(() => {
      const out = float(0).toVar();
      If(formDrive.condense.flash.greaterThan(0).and(formDrive.condense.mode.greaterThan(0.5)), () => {
        out.assign(smoothstep(0.45, 0.7, cProg).mul(smoothstep(1, 0.7, cProg)).mul(formDrive.condense.flash));
      });
      return out;
    })();
    const flash = isFormIdx.select(condFlash, float(0)).toVarying();

    const vView = (cameraViewMatrix as any).mul(vec4(vAttr.xyz, 0)).xy;
    const vLen = length(vView);
    const vDir = vView.div(max(vLen, 1e-4));
    const rot = atan(vDir.x.negate(), vDir.y);

    const dropKeep = step(hash(instanceIndex.add(71271)), u.density).mul(max(step(bind, 0.98), step(0.001, flash)));
    const w = u.width;
    const pxW = max(w, (cameraViewMatrix as any).mul(vec4(pAttr.xyz, 1)).z.negate().mul(pixelScale).mul(u.minPixels));
    const len = max(u.minLength, w).add(vLen.mul(u.stretch));
    const aaBoost = w.div(pxW).toVarying();

    const distFromTop = max(layout.top.sub(pAttr.y), 0);
    const distFromBot = max(pAttr.y.sub(layout.bottom), 0);
    const strandVar = mix(u.strandVariation.oneMinus(), float(1), hash(strandOf(instanceIndex).add(31)));
    const dropVar = mix(u.dropVariation.oneMinus(), float(1), hash(instanceIndex.add(245489)));
    const headFlash = smoothstep(u.flashLength, 0, distFromTop).mul(bind.oneMinus());
    const edgeFade = mix(smoothstep(0, u.fadeTop, distFromTop).mul(smoothstep(0, u.fadeBottom, distFromBot)), float(1), bind);
    const rainCutoff = CHAMBER_LIVE_UNIFORMS.rain.mul(layout.top.sub(layout.bottom).add(1)).sub(hash(strandOf(instanceIndex).add(77)).mul(0.8));
    const rainVis = smoothstep(rainCutoff, rainCutoff.sub(0.4), distFromTop);

    const xFade = smoothstep(0.5, 0, abs(uv().x.sub(0.5)));
    const yFade = smoothstep(0, 0.2, uv().y).mul(smoothstep(1, 0.8, uv().y)).mul(mix(u.tail, float(1), uv().y));
    const isSplashing = spTime.greaterThan(0).select(float(1), float(0));
    const spAlpha = spTime.greaterThan(0).select(smoothstep(0, 0.12, spTime), float(1));
    const alpha = xFade.mul(yFade).mul(edgeFade).mul(aaBoost).mul(u.opacity).mul(max(bind.oneMinus(), min(flash, 1))).mul(spAlpha).mul(rainVis);
    const lum = strandVar.mul(dropVar).mul(max(headFlash, flash).mul(u.headFlash).add(1)).mul(isSplashing.mul(u.splashFlash).add(1));
    const col = mix(u.color.rgb, u.headColor.rgb, headFlash).mul(lum);

    const m = new THREE.SpriteNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    m.fog = false;
    m.positionNode = pAttr.xyz;
    m.rotationNode = rot;
    m.scaleNode = vec2(pxW, max(len, pxW)).mul(dropKeep);
    m.colorNode = vec4(col, 1);
    m.opacityNode = alpha;
    m.mrtNode = mrt({ output: output, emissive: col.mul(alpha).mul(u.glow) });
    return m;
  })();

  // Matter Grains Material
  const matterMat = (() => {
    const pAttr = positions.element(instanceIndex.add(int(rainCount)));
    const bind = pAttr.w;
    const gA = grainBufA.element(instanceIndex);
    const gB = grainBufB.element(instanceIndex);
    const gC = grainBufC.element(instanceIndex);
    const camUp = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz.normalize();

    const gLightA = gA.xyz.toVarying();
    const gLightB = gB.xyz.toVarying();
    const gFast = gB.w.toVarying();
    const gWet = gC.xyz.toVarying();
    const gFlightMask = gC.w.toVarying();
    const grainAlpha = bind.mul(u.matterOpacity).toVarying();

    const frag = Fn(() => {
      const q = uv().mul(2).sub(1);
      const r2 = dot(q, q);
      If(r2.greaterThan(1), () => {
        Discard();
      });
      const n = vec3(q, sqrt(max(float(1).sub(r2), 0)));
      const upDot = mix(float(1), max(dot(n, camUp), 0), u.sphereShading);
      const zDot = mix(float(1), n.z.mul(0.5).add(0.5), u.sphereShading);
      const rawL = gLightA.mul(upDot).add(gLightB.mul(zDot));
      const luma = max(luminance(rawL), 1e-4);
      const gradedL = rawL.mul(pow(luma.div(0.5), u.contrast.sub(1)));
      const base = u.darkColor.rgb.add(u.lightColor.rgb.mul(gradedL));
      const fastTint = PROJECT_MOOD_UNIFORMS.accent.rgb.mul(mix(float(1), min(luminance(gradedL).mul(1.5), 1), u.fastShading));
      const finalCol = clamp(mix(base, fastTint, clamp(gFast, 0, 1)), 0, 1);
      const al = grainAlpha.mul(mix(float(1), u.blurFade.oneMinus(), gFast));
      return vec4(u.solidGrains.select(finalCol, mix(vec3(1), finalCol, al)).mul(gFlightMask), al);
    })();

    const m = new THREE.SpriteNodeMaterial({
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      depthWrite: true,
      depthTest: true,
      transparent: true,
    });
    m.fog = false;
    m.positionNode = pAttr.xyz;
    const sc = gA.w.mul(smoothstep(0.001, 0.02, bind));
    m.scaleNode = vec2(sc, sc);
    m.colorNode = frag;
    m.mrtNode = mrt({ output: output, emissive: frag.rgb.mul(frag.a).mul(u.matterGlow).add(gWet.mul(grainAlpha)) });
    return m;
  })();

  // Mist Curtain Material
  const mistMat = (() => {
    const sampleMist = (c: any) => mistA.element(int(clamp(c.y, 0, FLUID_NY - 1).mul(FLUID_NX).add(clamp(c.x, 0, FLUID_NX - 1))));
    const gUv = uv().mul(vec2(FLUID_NX, FLUID_NY)).sub(0.5);
    const gi = floor(gUv);
    const gf = gUv.sub(gi);
    const mDens = mix(mix(sampleMist(gi), sampleMist(gi.add(vec2(1, 0))), gf.x), mix(sampleMist(gi.add(vec2(0, 1))), sampleMist(gi.add(vec2(1, 1))), gf.x), gf.y);
    const nUv = uv().mul(drive.size);
    const br = mix(float(1), smoothstep(0.25, 0.85, mx_noise_float(vec3(nUv.x, nUv.y.sub(time.mul(u.mistDrift)), time.mul(0.15)).mul(u.mistScale)).mul(0.5).add(0.5)), u.mistBreakup);
    const edgeFade = smoothstep(0, 0.25, uv().x).mul(smoothstep(0, 0.25, uv().x.oneMinus())).mul(smoothstep(0, 0.02, uv().y)).mul(smoothstep(0, 0.12, uv().y.oneMinus()));
    const col = mix(PROJECT_MOOD_UNIFORMS.accent.rgb.mul(0.75), u.color.rgb, u.mistRainTint);
    const horiz = uv().x.sub(0.5).mul(drive.size.x);
    const wallFade = smoothstep(0, 0.3, drive.wall.sub(max(abs(drive.right.x.mul(horiz)), abs(drive.right.y.mul(horiz)))));
    const outCol = col.mul(mDens.mul(br).mul(edgeFade).mul(wallFade).mul(u.mistIntensity)).mul(CHAMBER_LIVE_UNIFORMS.rain);

    const m = new THREE.MeshBasicNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, transparent: true });
    m.fog = false;
    m.colorNode = vec4(outCol, 1);
    m.mrtNode = mrt({ output: output, emissive: outCol.mul(u.mistGlow) });
    return m;
  })();

  return {
    count: totalCount,
    layout,
    drive,
    formDrive,
    morph,
    positions,
    velocities,
    landings,
    targets,
    normals,
    heights,
    impacts,
    fluid: {
      drive,
      velocity,
      mist: mistA,
      grid: { x: FLUID_NX, y: FLUID_NY },
      step: (iters: number, withMist: boolean) => {
        const list = [...solver.passes(iters), updateVelPeak];
        if (withMist) list.push(mistAdvect, mistCopy);
        return list;
      },
    },
    rainMat,
    matterMat,
    mistMat,
    pixelScale,
    eyeLocal,
    kernels: {
      init: initCompute,
      fadeImpacts: fadeImpactsCompute,
      update: updateCompute,
      scatter: scatterCompute,
      condenseSnap: condenseSnapCompute,
      grainLight: grainLightCompute,
    },
  };
}

const curtainShader = defineShaderMaterial({
  id: "curtain",
  name: "Curtain",
  uniforms: CURTAIN_UNIFORM_DEFS as any,
  material(u, { rainCount, formCount }: { rainCount: number; formCount: number }) {
    const sys = createCurtainSystem(u, rainCount, formCount);
    return { material: sys.rainMat, extras: sys };
  },
});

const shapeShadeShaders = MATTER_SHAPES.map((s) =>
  defineShaderMaterial({
    id: `shade${s.id.charAt(0).toUpperCase()}${s.id.slice(1)}`,
    name: `${s.label} Shadow`,
    uniforms: withDefaults(
      {
        shadow: { kind: "number", min: 0, max: 1, step: 0.01, label: "Shadow" },
        shadowSoftness: { kind: "number", min: 0.01, max: 1, step: 0.01, label: "Shadow Softness" },
        shadowFrom: { kind: "number", min: 0, max: 0.5, step: 0.01, label: "Shadow From" },
        grain: { kind: "number", min: 0.1, max: 2, step: 0.01, label: "Grain" },
        breathe: { kind: "number", min: 0, max: 2, step: 0.01, label: "Breathe" },
        glints: { kind: "number", min: 0, max: 1, step: 0.01, label: "Glints" },
      },
      { shadow: 1, shadowSoftness: 0.15, shadowFrom: 0, grain: 1, breathe: 1, glints: 1, ...s.shading }
    ),
    material: () => ({ material: null }),
  })
);

function MistPlane({ fluid, bottom, material, renderOrder }: { fluid: any; bottom: number; material: any; renderOrder: number }) {
  const ref = useRef<THREE.Mesh | null>(null);
  useFrame(() => {
    if (!ref.current) return;
    const sz = fluid.drive.size.value;
    const right = fluid.drive.right.value;
    ref.current.position.set(0, bottom + sz.y / 2, 0);
    ref.current.rotation.set(0, Math.atan2(-right.y, right.x), 0);
    ref.current.scale.set(sz.x, sz.y, 1);
  });
  return <mesh ref={ref} geometry={SHARED_PLANE} material={material} renderOrder={renderOrder} />;
}

function RippleCrestGlow({ color, span, floorY }: { color: any; span: number; floorY: number }) {
  const mat = useMemo(() => {
    const rel = positionWorld.sub(PUDDLE_UNIFORMS.origin);
    const amp = smoothstep(0.002, 0.04, length(evalPuddleGrad(vec2(rel.x, rel.z)))).mul(PUDDLE_UNIFORMS.glow);
    const col = color.mul(amp);
    const m = new THREE.MeshBasicNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    m.fog = false;
    m.colorNode = vec4(col, 1);
    m.mrtNode = mrt({ output: output, emissive: col.mul(0.5) });
    return m;
  }, [color]);
  return <mesh geometry={SHARED_PLANE} material={mat} position={[0, floorY + 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[span, span, 1]} renderOrder={1} />;
}

function CurtainSimulation({
  rainCount = quality.curtainRain,
  formCount = quality.curtainForm,
}: {
  rainCount?: number;
  formCount?: number;
}) {
  const { material: rainMat, extras: sys, uniforms: u } = curtainShader.use({ rainCount, formCount });
  const show = curtainShowControls.use();
  const puddle = puddleControls.use();
  const chamber = chamberLayoutControls.use();
  const dims = useMemo(() => computeChamberDimensions(chamber), [chamber]);
  const allControls = useControlValues();
  const gl = useThree((s) => s.gl);

  const groupRef = useRef<THREE.Group | null>(null);
  const matterRef = useRef<THREE.Sprite | null>(null);
  const rainRef = useRef<THREE.Sprite | null>(null);
  const initializedRef = useRef(false);

  const countXVal = (allControls[controlKey("chamberCeiling", "countX")] as number | undefined) ?? 30;
  const countYVal = (allControls[controlKey("chamberCeiling", "countY")] as number | undefined) ?? 30;
  const ceWaveSpeed = (allControls[controlKey("chamberCeiling", "waveSpeed")] as number | undefined) ?? 1.2;

  useEffect(() => {
    sys.layout.span.value = dims.lightsSpan;
    sys.layout.top.value = dims.lightsY;
    sys.layout.bottom.value = dims.padY;
    sys.layout.countX.value = Math.max(1, Math.round(countXVal));
    sys.layout.countY.value = Math.max(1, Math.round(countYVal));
  }, [sys, dims, countXVal, countYVal]);

  // Puddle ripples synchronization & dissolve/gust hooks
  const puddleSpan = chamber.size * puddle.size;
  useEffect(() => {
    PUDDLE_UNIFORMS.span.value = puddleSpan;
    PUDDLE_UNIFORMS.speed.value = puddle.speed;
    PUDDLE_UNIFORMS.wavelength.value = puddle.wavelength;
    PUDDLE_UNIFORMS.trail.value = puddle.trail;
    PUDDLE_UNIFORMS.life.value = puddle.life;
    PUDDLE_UNIFORMS.height.value = puddle.height;
    PUDDLE_UNIFORMS.shimmer.value = puddle.shimmer;
    PUDDLE_UNIFORMS.smallStrength.value = puddle.smallStrength;
    PUDDLE_UNIFORMS.smallSize.value = puddle.smallSize;
    PUDDLE_UNIFORMS.bend.value = puddle.bend;
    PUDDLE_UNIFORMS.mirror.value = puddle.mirror;
    PUDDLE_UNIFORMS.enabled.value = +!!puddle.enabled;
    PUDDLE_UNIFORMS.glow.value = puddle.glow;
  }, [puddleSpan, puddle]);

  const nextPulseAtRef = useRef(0);
  const lastGustAtRef = useRef(-Infinity);
  const tmpWorldPos = useMemo(() => new THREE.Vector3(), []);
  const moodTargetRef = useMemo(
    () => ({
      accent: new THREE.Color(PROJECTS[0].accent),
      secondary: new THREE.Color(PROJECTS[0].accentSecondary),
      mode: new THREE.Vector4(...PROJECTS[0].accentMode),
    }),
    []
  );

  // Register GPU kernels for warmup
  const showMist = show.showMist && quality.curtainMist;
  useEffect(() => {
    const k = sys.kernels;
    warmup.addKernels([
      k.init,
      ...sys.fluid.step(quality.fluidIterations, showMist),
      k.fadeImpacts,
      k.update,
      k.scatter,
      k.condenseSnap,
      k.grainLight,
    ]);
  }, [sys]);

  useEffect(() => {
    if (!groupRef.current) return;
    return registerProbeHidden(groupRef.current);
  }, []);

  // Pointer interaction on dynamic billboard curtain plane inside chamber (rect cached to avoid per-frame reflow)
  const pointerState = useRef({ x: 0, y: 0, moved: false, inside: false });
  const domRectRef = useRef({ left: 0, top: 0, width: 1, height: 1 });
  useEffect(() => {
    const el = (gl as any).domElement as HTMLElement | undefined;
    const syncRect = () => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      domRectRef.current = { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height) };
    };
    syncRect();
    const ro = el ? new ResizeObserver(syncRect) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener("resize", syncRect, { passive: true });
    const onMove = (e: PointerEvent) => {
      pointerState.current.x = e.clientX;
      pointerState.current.y = e.clientY;
      pointerState.current.moved = true;
      pointerState.current.inside = true;
    };
    const onLeave = () => (pointerState.current.inside = false);
    const onUp = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") pointerState.current.inside = false;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", onUp, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", syncRect);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, [gl]);

  const rayHelper = useMemo(
    () => ({
      raycaster: new THREE.Raycaster(),
      ndc: new THREE.Vector2(),
      invMat: new THREE.Matrix4(),
      camLocal: new THREE.Vector3(),
      normal: new THREE.Vector3(),
      hit: new THREE.Vector3(),
      plane: new THREE.Plane(),
      prevPointer: new THREE.Vector2(),
      hasPrev: false,
    }),
    []
  );

  // Project shape loader & morphing state machine
  const projIdx = useProjectIndex();
  const activeProj = PROJECTS[projIdx];
  const shapeId = activeProj.shape;
  const shapeIdx = Math.max(0, MATTER_SHAPES.findIndex((s) => s.id === shapeId));

  // Sync project-wise color & shader mood targets + CSS accent variable
  useEffect(() => {
    moodTargetRef.accent.set(activeProj.accent);
    moodTargetRef.secondary.set(activeProj.accentSecondary);
    moodTargetRef.mode.set(...activeProj.accentMode);
    if (typeof document !== "undefined") {
      document.documentElement.style.setProperty("--brand-accent", activeProj.accent);
    }
  }, [activeProj, moodTargetRef]);
  const pairing = Math.round(show.pairing);
  const loadedShapes = useRef(new Map<number, { points: Float32Array; normals: Float32Array; heights: Float32Array }>());
  const activeShapeRef = useRef<number | null>(null);
  const formPresenceRef = useRef(0);
  const morphProgRef = useRef(1);
  const settledRef = useRef(0);
  const showFlagRef = useRef(0);
  const [preloadRest, setPreloadRest] = useState(false);
  const passesBufRef = useRef<any[]>([]);

  useEffect(() => {
    let cancelled = false;
    loadCurtainShape(shapeIdx, formCount, pairing)
      .then((res) => {
        if (!cancelled) loadedShapes.current.set(shapeIdx, res);
      })
      .catch((e) => console.error("Curtain shape load failed", MATTER_SHAPES[shapeIdx].id, e));
    return () => {
      cancelled = true;
    };
  }, [shapeIdx, formCount, pairing]);

  useEffect(() => {
    // Skip eager preload of all 4 particle clouds on <= 8GB RAM / low-end PCs to keep memory footprint lean
    if (!preloadRest || quality.tier <= 2) return;
    let cancelled = false;
    const indices = [...new Set(PROJECTS.map((p) => p.shape))].map((id) => MATTER_SHAPES.findIndex((m) => m.id === id)).filter((i) => i >= 0);
    const step = (k: number) => {
      if (cancelled || k >= indices.length) return;
      loadCurtainShape(indices[k], formCount, pairing).finally(() => {
        if (!cancelled) setTimeout(() => step(k + 1), 450);
      });
    };
    step(0);
    return () => {
      cancelled = true;
    };
  }, [preloadRest, formCount, pairing]);

  useFrame(({ camera, clock, size, viewport }, dt) => {
    if (typeof document !== "undefined" && document.hidden) return;
    const safeDt = Math.max(dt, 0.001);
    const g = groupRef.current;

    // Smoothly interpolate project-wise 3D accent palette, shader weights, and wave glow
    const moodRate = 1 - Math.exp(-3.6 * Math.min(dt, 0.05));
    PROJECT_MOOD_UNIFORMS.accent.value.lerp(moodTargetRef.accent, moodRate);
    PROJECT_MOOD_UNIFORMS.secondary.value.lerp(moodTargetRef.secondary, moodRate);
    SHADER_UNIFORMS.modeMix.value.lerp(moodTargetRef.mode, moodRate);
    WAVE_UNIFORMS.lineColor.value.copy(PROJECT_MOOD_UNIFORMS.accent.value);
    WAVE_UNIFORMS.bandColor.value.copy(PROJECT_MOOD_UNIFORMS.accent.value);

    // Step puddle ripples & pulse sync
    stepPuddleClock(Math.min(dt, 1 / 15));
    if (puddle.enabled && puddle.pulse) {
      const interval = puddle.pulseSync && Math.abs(ceWaveSpeed) > 0.01 ? (Math.PI * 2) / Math.abs(ceWaveSpeed) : puddle.pulseInterval;
      if (PUDDLE_UNIFORMS.now.value >= nextPulseAtRef.current) {
        emitPuddleRipple(0, 0, puddle.pulseStrength);
        nextPulseAtRef.current = PUDDLE_UNIFORMS.now.value + interval;
      }
    }
    if (g) g.getWorldPosition(PUDDLE_UNIFORMS.origin.value);

    // Update fluid drive plane Facing Camera
    if (g) {
      const spanW = chamber.size * u.fluidWidth.value;
      const spanH = Math.max(0.1, dims.lightsY - dims.padY);
      sys.drive.size.value.set(spanW, spanH);
      rayHelper.invMat.copy(g.matrixWorld).invert();
      rayHelper.camLocal.copy(camera.position).applyMatrix4(rayHelper.invMat);
      rayHelper.normal.set(rayHelper.camLocal.x, 0, rayHelper.camLocal.z);
      if (rayHelper.normal.lengthSq() < 1e-6) rayHelper.normal.set(0, 0, 1);
      rayHelper.normal.normalize();
      sys.drive.right.value.set(rayHelper.normal.z, -rayHelper.normal.x);

      const pState = pointerState.current;
      let hitPlane = false;
      const rev = revealTrack.live;
      if (pState.inside && rev.rain * Math.min(rev.viewRain, rev.aboutRain) >= 1) {
        const rect = domRectRef.current;
        rayHelper.ndc.set(((pState.x - rect.left) / rect.width) * 2 - 1, -(((pState.y - rect.top) / rect.height) * 2 - 1));
        rayHelper.raycaster.setFromCamera(rayHelper.ndc, camera);
        rayHelper.raycaster.ray.applyMatrix4(rayHelper.invMat);
        rayHelper.plane.setFromNormalAndCoplanarPoint(rayHelper.normal, ZERO_ORIGIN);
        hitPlane = rayHelper.raycaster.ray.intersectPlane(rayHelper.plane, rayHelper.hit) !== null;
      }
      if (hitPlane) {
        const px = rayHelper.hit.x * sys.drive.right.value.x + rayHelper.hit.z * sys.drive.right.value.y + spanW / 2;
        const py = rayHelper.hit.y - dims.padY;
        sys.drive.pointer.value.set(px, py);
        sys.drive.pointerPrevious.value.copy(rayHelper.hasPrev ? rayHelper.prevPointer : sys.drive.pointer.value);
        if (rayHelper.hasPrev && pState.moved) {
          sys.drive.pointerVelocity.value.set(px - rayHelper.prevPointer.x, py - rayHelper.prevPointer.y).divideScalar(safeDt).clampLength(0, RAY_SPEED_CLAMP);
        } else {
          sys.drive.pointerVelocity.value.set(0, 0);
        }
        rayHelper.prevPointer.set(px, py);
        rayHelper.hasPrev = true;

        const speed = sys.drive.pointerVelocity.value.length();
        if (pState.moved && puddle.enabled && puddle.gustStrength > 0 && py <= 1.5 && speed >= puddle.gustThreshold) {
          const now = PUDDLE_UNIFORMS.now.value;
          if (now - lastGustAtRef.current >= 0.35) {
            lastGustAtRef.current = now;
            emitPuddleRipple(rayHelper.hit.x, rayHelper.hit.z, puddle.gustStrength * Math.min(2, speed / Math.max(0.1, puddle.gustThreshold)));
          }
        }
      } else {
        sys.drive.pointerVelocity.value.set(0, 0);
        rayHelper.hasPrev = false;
      }
      pState.moved = false;

      const t = clock.elapsedTime;
      const amb = u.ambientSpeed.value;
      const amb2 = amb * 1.37;
      sys.drive.ambient.value.set(spanW * (0.5 + 0.32 * Math.sin(amb * t)), spanH * (0.5 + 0.38 * Math.sin(amb2 * t + 1.3)));
      sys.drive.ambientVelocity.value.set(spanW * 0.32 * amb * Math.cos(amb * t), spanH * 0.38 * amb2 * Math.cos(amb2 * t + 1.3));
      sys.drive.delta.value = Math.min(dt, 1 / 30);
      g.getWorldPosition(sys.drive.origin.value);
      sys.drive.bottom.value = dims.padY;
      sys.drive.wall.value = dims.paneHalf;

      g.localToWorld(formWorldBounds.center.set(0, dims.padY + u.formHeight.value, 0));
      formWorldBounds.size = u.formSize.value * sys.formDrive.scale.value;
    }

    // Morph / Condense state transitions
    const sData = loadedShapes.current.get(shapeIdx);
    const canMorph = show.morph && show.showForm && activeShapeRef.current !== null && formPresenceRef.current > 0;
    if (canMorph && formPresenceRef.current >= 1 && morphProgRef.current >= 1 && activeShapeRef.current !== shapeIdx && sData) {
      sys.morph.prevTargets.value.array.set(sys.targets.value.array);
      sys.morph.prevTargets.value.needsUpdate = true;
      sys.morph.prevNormals.value.array.set(sys.normals.value.array);
      sys.morph.prevNormals.value.needsUpdate = true;
      sys.morph.fromScale.value = sys.formDrive.scale.value;
      sys.morph.fromGrain.value = sys.formDrive.grain.value;
      sys.morph.fromBreathe.value = sys.formDrive.breathe.value;
      sys.morph.fromGlints.value = sys.formDrive.glints.value;
      sys.morph.fromShading.value.copy(sys.morph.shading.value);
      sys.morph.direction.value = getProjectDirection();
      morphProgRef.current = 0;
      curtainTransitionBus.fire({ seconds: show.morphTime, direction: getProjectDirection() });
    }
    if ((formPresenceRef.current === 0 || morphProgRef.current === 0) && activeShapeRef.current !== shapeIdx && sData) {
      sys.targets.value.array.set(sData.points);
      sys.targets.value.needsUpdate = true;
      sys.normals.value.array.set(sData.normals);
      sys.normals.value.needsUpdate = true;
      sys.heights.value.array.set(sData.heights);
      sys.heights.value.needsUpdate = true;
      sys.formDrive.scale.value = MATTER_SHAPES[shapeIdx].scale ?? 1;
      const b = new THREE.Box3();
      for (let i = 0; i < sData.points.length; i += 4) {
        b.expandByPoint(tmpWorldPos.set(sData.points[i], sData.points[i + 1], sData.points[i + 2]));
      }
      b.getSize(formWorldBounds.extent);
      activeShapeRef.current = shapeIdx;
    }
    if (activeShapeRef.current !== null) {
      const shCtrl = shapeShadeShaders[activeShapeRef.current];
      const spShading = shCtrl.uniforms;
      const readNum = (k: string, def: number) => (typeof allControls[controlKey(shCtrl.id, k)] === "number" ? (allControls[controlKey(shCtrl.id, k)] as number) : def);
      sys.morph.shading.value.set(
        readNum("shadow", spShading.shadow.value),
        readNum("shadowSoftness", spShading.shadowSoftness.value),
        readNum("shadowFrom", spShading.shadowFrom.value)
      );
      sys.formDrive.grain.value = readNum("grain", spShading.grain.value);
      sys.formDrive.breathe.value = readNum("breathe", spShading.breathe.value);
      sys.formDrive.glints.value = readNum("glints", spShading.glints.value);
    }

    morphProgRef.current = Math.min(1, morphProgRef.current + dt / Math.max(0.05, show.morphTime));
    sys.morph.progress.value = morphProgRef.current;

    const wantForm = show.showForm && (activeShapeRef.current === shapeIdx || canMorph) ? 1 : 0;
    if (wantForm === 0 && showFlagRef.current === 1 && formPresenceRef.current > 0.5 && puddle.enabled && puddle.dissolveStrength > 0) {
      const sz = u.formSize.value * sys.formDrive.scale.value;
      queuePuddleRipple(1.1, 0, 0, puddle.dissolveStrength);
      for (let i = 0; i < 4; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = sz * (0.15 + Math.random() * 0.25);
        queuePuddleRipple(1.25 + Math.random() * 0.5, Math.cos(a) * r, Math.sin(a) * r, puddle.dissolveStrength * 0.5);
      }
    }
    showFlagRef.current = wantForm;
    const stepForm = dt / Math.max(0.05, show.transition);
    formPresenceRef.current = wantForm > formPresenceRef.current ? Math.min(wantForm, formPresenceRef.current + stepForm) : Math.max(wantForm, formPresenceRef.current - stepForm);

    const rev = revealTrack.live;
    const targetAmt = formPresenceRef.current * rev.form * Math.min(rev.viewForm, rev.aboutForm);
    const cd = sys.formDrive.condense;
    const prevAmt = sys.formDrive.amount.value;
    const nextAmt = targetAmt > prevAmt && show.condenseTime > 0 ? Math.min(targetAmt, prevAmt + dt / show.condenseTime) : targetAmt;
    const modeNum = Math.round(show.condense);
    sys.formDrive.amount.value = nextAmt;
    cd.before.value = prevAmt;
    cd.rising = nextAmt > prevAmt && modeNum !== 0;
    cd.mode.value = modeNum;
    cd.span.value = Math.max(0.02, show.condenseSpan);
    cd.edge.value = show.condenseEdge;
    cd.reach.value = show.condenseReach;
    cd.swirl.value = show.condenseSwirl;
    cd.flash.value = cd.rising ? show.condenseFlash : 0;

    const settledNow = sys.formDrive.amount.value >= 1 && morphProgRef.current >= 1;
    settledRef.current = settledNow ? Math.min(1, settledRef.current + dt / 1.5) : 0;
    sys.formDrive.settled.value = settledRef.current * settledRef.current;
    if (settledNow && !preloadRest) setPreloadRest(true);

    // Run Compute Passes
    if (!warmup.ready) return;
    if (!initializedRef.current) {
      initializedRef.current = true;
      (gl as any).compute([sys.kernels.init]);
    }

    // Freeze heavy GPU compute while curtain & rain are hidden behind /work or /about overlays (or background tab)
    const rainVis = rev.rain * Math.min(rev.viewRain, rev.aboutRain);
    const amt = sys.formDrive.amount.value;
    if ((typeof document !== "undefined" && document.hidden) || (amt <= 0.001 && rainVis <= 0.001)) {
      if (rainRef.current) rainRef.current.visible = false;
      if (matterRef.current) matterRef.current.visible = false;
      return;
    }
    if (rainRef.current) rainRef.current.visible = true;
    if (matterRef.current) matterRef.current.visible = amt > 0.001;

    const pxH = size.height * viewport.dpr;
    sys.pixelScale.value = 2 / (camera.projectionMatrix.elements[5] * pxH);
    sys.layout.delta.value = Math.min(dt, 1 / 30);
    const iters = Math.max(1, Math.min(quality.fluidIterations, Math.round(show.fluidIterations)));
    if (rainRef.current) (rainRef.current as any).count = amt >= 1 ? rainCount : sys.count;
    if (matterRef.current) (matterRef.current as any).count = amt <= 0 ? 2 : formCount;

    if (groupRef.current) {
      groupRef.current.worldToLocal(sys.eyeLocal.value.copy(camera.position));
    }

    const passes = passesBufRef.current;
    passes.length = 0;
    const fluidSteps = sys.fluid.step(iters, showMist);
    for (let i = 0; i < fluidSteps.length; i++) passes.push(fluidSteps[i]);
    passes.push(sys.kernels.fadeImpacts, sys.kernels.update, sys.kernels.scatter);
    if (cd.rising) passes.push(sys.kernels.condenseSnap);
    if (amt > 0) passes.push(sys.kernels.grainLight);
    (gl as any).compute(passes);
  });

  return (
    <group ref={groupRef} position={[chamber.centerX, chamber.floorY, chamber.centerZ]}>
      <sprite ref={matterRef} count={formCount} frustumCulled={false} geometry={GRAIN_TRI_GEO} material={sys.matterMat} renderOrder={1} />
      <sprite ref={rainRef} count={sys.count} frustumCulled={false} material={rainMat} renderOrder={2} />
      {showMist && <MistPlane bottom={dims.padY} fluid={sys.fluid} material={sys.mistMat} renderOrder={3} />}
      {puddle.enabled && puddle.glow > 0 && <RippleCrestGlow color={PROJECT_MOOD_UNIFORMS.accent.rgb} floorY={dims.padY} span={puddleSpan} />}
    </group>
  );
}

// Low-cost wireframe fallback for Potato tier
const wireframeCurtainMat = (() => {
  const m = new THREE.LineBasicNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true });
  const h = attribute("aHeight", "float");
  const r = attribute("aRandom", "float");
  const trace = uniform(1);
  const pres = uniform(1);
  const pulse = mix(float(1), sin(time.mul(WAVE_UNIFORMS.pulseSpeed).add(r.mul(13))).mul(0.5).add(0.5), WAVE_UNIFORMS.pulseAmount);
  const alpha = clamp(smoothstep(trace.mul(1.1), trace.mul(1.1).sub(0.05), h).mul(pulse).mul(WAVE_UNIFORMS.lineOpacity).mul(pres), 0, 1);
  m.colorNode = vec4(WAVE_UNIFORMS.lineColor.rgb.mul(alpha), alpha);
  m.mrtNode = mrt({ output: output, emissive: WAVE_UNIFORMS.lineColor.rgb.mul(alpha).mul(WAVE_UNIFORMS.lineGlow) });
  return { mat: m, trace, pres };
})();

function WireframeCurtain() {
  const cfg = chamberLayoutControls.use();
  const dims = useMemo(() => computeChamberDimensions(cfg), [cfg]);
  const projIdx = useProjectIndex();
  const shapeIdx = Math.max(0, MATTER_SHAPES.findIndex((s) => s.id === PROJECTS[projIdx].shape));
  const [geo, setGeo] = useState<THREE.BufferGeometry | null>(null);
  const traceRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    loadCurtainShape(shapeIdx, 5000, 0).then((data) => {
      if (cancelled) return;
      const g = new THREE.BufferGeometry();
      const pos = new Float32Array((data.points.length / 4) * 3);
      const r = new Float32Array(data.points.length / 4);
      const h = new Float32Array(data.points.length / 4);
      for (let i = 0; i < r.length; i++) {
        pos[i * 3] = data.points[i * 4];
        pos[i * 3 + 1] = data.points[i * 4 + 1];
        pos[i * 3 + 2] = data.points[i * 4 + 2];
        r[i] = i % 2 === 0 ? Math.random() : r[i - 1];
        h[i] = pos[i * 3 + 1] + 0.5;
      }
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("aRandom", new THREE.BufferAttribute(r, 1));
      g.setAttribute("aHeight", new THREE.BufferAttribute(h, 1));
      setGeo(g);
    });
    return () => {
      cancelled = true;
    };
  }, [shapeIdx]);

  useFrame((_, dt) => {
    const rev = revealTrack.live;
    const p = rev.form * Math.min(rev.viewForm, rev.aboutForm);
    traceRef.current = p > 0 ? Math.min(1, traceRef.current + dt / 1.2) : 0;
    wireframeCurtainMat.trace.value = traceRef.current;
    wireframeCurtainMat.pres.value = p;
  });

  if (!geo) return null;
  const sc = 6.5 * (MATTER_SHAPES[shapeIdx].scale ?? 1);
  return (
    <group position={[cfg.centerX, cfg.floorY, cfg.centerZ]}>
      <lineSegments geometry={geo} material={wireframeCurtainMat.mat} position={[0, dims.padY + 5.4, 0]} scale={sc} />
    </group>
  );
}

export function Curtain() {
  return isWireOnly ? <WireframeCurtain /> : <CurtainSimulation />;
}

// ---------------------------------------------------------------------------
// 3. 3D Chevrons, Callout Leader & HUD Screen-Space Projection (Marks3D)
// ---------------------------------------------------------------------------
export const marksLayoutControls = defineControls({
  id: "marks",
  name: "Marks Layout",
  controls: withDefaults(
    {
      arrowHeight: { kind: "number", min: 0, max: 12, step: 0.01, label: "Arrow Height" },
      arrowGap: { kind: "number", min: 0, max: 4, step: 0.01, label: "Arrow Gap" },
      arrowLength: { kind: "number", min: 0.1, max: 6, step: 0.01, label: "Arrow Length" },
      hookRight: { kind: "number", min: -0.5, max: 0.5, step: 0.005, label: "Hook Right" },
      hookUp: { kind: "number", min: -0.5, max: 0.5, step: 0.005, label: "Hook Up" },
      labelOut: { kind: "number", min: 0, max: 6, step: 0.01, label: "Label Out" },
      labelHeight: { kind: "number", min: 0, max: 12, step: 0.01, label: "Label Height" },
    },
    { arrowHeight: 6, arrowGap: 0, arrowLength: 1.6, hookRight: 0.1, hookUp: 0.15, labelOut: 1.3, labelHeight: 9.3 }
  ),
});

const CALLOUT_GEO = (() => {
  const halfHook = HOOK_SIZE / 2;
  const segs = [
    { from: 0, to: 0, fb: [-halfHook, 0], tb: [halfHook, 0], half: halfHook, seg: -1 },
    { from: 0, to: 1, fb: [0, 0], tb: [0, 0], half: 0.5, seg: 0 },
    { from: 1, to: 2, fb: [0, 0], tb: [0, 0], half: 0.5, seg: 1 },
  ];
  const aFrom: number[] = [];
  const aTo: number[] = [];
  const aFromBias: number[] = [];
  const aToBias: number[] = [];
  const aT: number[] = [];
  const aAcross: number[] = [];
  const aSeg: number[] = [];
  for (const s of segs) {
    for (const [t, ac] of [
      [0, -1],
      [1, -1],
      [1, 1],
      [0, -1],
      [1, 1],
      [0, 1],
    ]) {
      aFrom.push(s.from);
      aTo.push(s.to);
      aFromBias.push(...s.fb);
      aToBias.push(...s.tb);
      aT.push(t);
      aAcross.push(ac * s.half);
      aSeg.push(s.seg);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(aT.length * 3), 3));
  geo.setAttribute("aFromBias", new THREE.BufferAttribute(new Float32Array(aFromBias), 2));
  geo.setAttribute("aToBias", new THREE.BufferAttribute(new Float32Array(aToBias), 2));
  geo.setAttribute("aFrom", new THREE.BufferAttribute(new Float32Array(aFrom), 1));
  geo.setAttribute("aTo", new THREE.BufferAttribute(new Float32Array(aTo), 1));
  geo.setAttribute("aT", new THREE.BufferAttribute(new Float32Array(aT), 1));
  geo.setAttribute("aAcross", new THREE.BufferAttribute(new Float32Array(aAcross), 1));
  geo.setAttribute("aSeg", new THREE.BufferAttribute(new Float32Array(aSeg), 1));
  return geo;
})();

const marksShader = defineShaderMaterial({
  id: "marks",
  name: "Marks",
  uniforms: withDefaults(
    {
      color: { kind: "color", label: "Color" },
      opacity: { kind: "number", min: 0, max: 2, step: 0.01, label: "Arrow Opacity" },
      trail: { kind: "number", min: 0, max: 1, step: 0.01, label: "Arrow Trail" },
      lean: { kind: "number", min: 0, max: 0.3, step: 0.005, label: "Hover Lean" },
      hookOpacity: { kind: "number", min: 0, max: 2, step: 0.01, label: "Hook Opacity" },
      leaderOpacity: { kind: "number", min: 0, max: 2, step: 0.01, label: "Leader Opacity" },
      glow: { kind: "number", min: 0, max: 5, step: 0.01, label: "Glow" },
      flashes: { kind: "number", min: 1, max: 6, step: 1, label: "Flashes" },
      presence: { kind: "number", min: 0, max: 1, step: 0.01, label: "Presence" },
      flashLeft: { kind: "number", min: 0, max: 1, step: 0.01, label: "Flash Left" },
      flashRight: { kind: "number", min: 0, max: 1, step: 0.01, label: "Flash Right" },
      hoverLeft: { kind: "number", min: 0, max: 1, step: 0.01, label: "Hover Left" },
      hoverRight: { kind: "number", min: 0, max: 1, step: 0.01, label: "Hover Right" },
      draw: { kind: "number", min: 0, max: 1, step: 0.01, label: "Leader Draw" },
    },
    {
      color: "#e8ecef",
      opacity: 0.6,
      trail: 0.4,
      lean: 0.05,
      hookOpacity: 1,
      leaderOpacity: 0.6,
      glow: 0.3,
      flashes: 3,
      presence: 0,
      flashLeft: 1,
      flashRight: 1,
      hoverLeft: 0,
      hoverRight: 0,
      draw: 1,
    }
  ),
  material(u) {
    const flashGate = (v: any) => v.greaterThanEqual(1).select(float(1), floor(mod(v.mul(u.flashes).mul(2), 2)));
    const vis = flashGate(u.presence);

    const sideA = attribute("aSide", "float");
    const weightA = attribute("aWeight", "float");
    const axisA = attribute("aAxis", "vec3");
    const hov = mix(u.hoverLeft, u.hoverRight, sideA);
    const arrowAlpha = u.opacity.mul(mix(u.trail, float(1), weightA)).mul(vis).mul(flashGate(mix(u.flashLeft, u.flashRight, sideA)));

    const arrowMat = new THREE.MeshBasicNodeMaterial({ blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, fog: false, side: THREE.DoubleSide, transparent: true });
    arrowMat.positionNode = positionLocal.add(axisA.mul(u.lean.mul(hov).mul(mix(float(2), float(1), weightA))));
    arrowMat.colorNode = vec4(u.color.rgb, arrowAlpha);
    arrowMat.mrtNode = mrt({ emissive: u.color.rgb.mul(arrowAlpha).mul(u.glow) });

    // Screen-aligned Callout material
    const hookU = uniform(new THREE.Vector3());
    const labelU = uniform(new THREE.Vector3());
    const viewportU = uniform(new THREE.Vector2(1, 1));
    const hookView = cameraViewMatrix.mul(vec4(hookU, 1));
    const toScreen = (vNode: any) => {
      const clip = cameraProjectionMatrix.mul(vNode);
      return clip.xy.div(clip.w).mul(viewportU).mul(0.5);
    };
    const deltaPx = toScreen(cameraViewMatrix.mul(vec4(labelU, 1))).sub(toScreen(hookView));
    const elbowPx = deltaPx.sign().mul(min(abs(deltaPx.x), abs(deltaPx.y)));
    const resolvePt = (idxNode: any) => idxNode.lessThan(0.5).select(vec2(0, 0), idxNode.lessThan(1.5).select(elbowPx, deltaPx));

    const p0 = resolvePt(attribute("aFrom", "float")).add(attribute("aFromBias", "vec2"));
    const p1 = resolvePt(attribute("aTo", "float")).add(attribute("aToBias", "vec2"));
    const segT = clamp(u.draw.mul(2).sub(attribute("aSeg", "float")), 0, 1);
    const dir = p1.sub(p0);
    const unitDir = dir.div(max(length(dir), 1e-4));
    const px = mix(p0, p1, attribute("aT", "float").mul(segT)).add(vec2(unitDir.y.negate(), unitDir.x).mul(attribute("aAcross", "float")));
    const pxToWorld = hookView.z.negate().mul(2).div(cameraProjectionMatrix.mul(vec4(0, 1, 0, 0)).y.mul(viewportU.y));
    const worldOffset = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz.mul(px.x).add(cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz.mul(px.y)).mul(pxToWorld);

    const calloutMat = new THREE.MeshBasicNodeMaterial({ blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, fog: false, side: THREE.DoubleSide, transparent: true });
    calloutMat.positionNode = modelWorldMatrix.inverse().mul(vec4(hookU.add(worldOffset), 1)).xyz;
    const cAlpha = attribute("aSeg", "float").lessThan(0).select(u.hookOpacity, u.leaderOpacity).mul(vis);
    calloutMat.colorNode = vec4(u.color.rgb, cAlpha);
    calloutMat.mrtNode = mrt({ emissive: u.color.rgb.mul(cAlpha).mul(u.glow) });

    return { material: arrowMat, extras: { calloutMat, hook: hookU, label: labelU, viewport: viewportU } };
  },
});

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const tmpPt = new THREE.Vector3();

export function Marks3D() {
  const { material: arrowMat, extras, uniforms } = marksShader.use();
  const camValues = useControlValues();
  const chamber = chamberLayoutControls.use();
  const layout = marksLayoutControls.use();
  const size = useThree((s) => s.size);

  const posX = (camValues[controlKey("camera", "positionX")] as number | undefined) ?? 7.372;
  const posZ = (camValues[controlKey("camera", "positionZ")] as number | undefined) ?? 8.605;
  const tgtX = (camValues[controlKey("camera", "targetX")] as number | undefined) ?? 0.379;
  const tgtZ = (camValues[controlKey("camera", "targetZ")] as number | undefined) ?? 1.457;

  const anchors = useMemo(() => {
    const right = new THREE.Vector3(tgtX - posX, 0, tgtZ - posZ).cross(WORLD_UP).normalize();
    const half = chamber.size / 2;
    const corners = [-1, 1].flatMap((sx) => [-1, 1].map((sz) => [chamber.centerX + sx * half, chamber.centerZ + sz * half]));
    corners.sort((a, b) => (a[0] - chamber.centerX) * right.x + (a[1] - chamber.centerZ) * right.z - ((b[0] - chamber.centerX) * right.x + (b[1] - chamber.centerZ) * right.z));
    const leftC = corners[0];
    const rightC = corners[3];
    const pt = (side: -1 | 1, out: number, y: number): [number, number, number] => {
      const [cx, cz] = side < 0 ? leftC : rightC;
      return [cx + right.x * side * out, y, cz + right.z * side * out];
    };
    return {
      right,
      arrows: [
        { side: -1 as const, tail: pt(-1, layout.arrowGap, layout.arrowHeight), head: pt(-1, layout.arrowGap + layout.arrowLength, layout.arrowHeight) },
        { side: 1 as const, tail: pt(1, layout.arrowGap, layout.arrowHeight), head: pt(1, layout.arrowGap + layout.arrowLength, layout.arrowHeight) },
      ],
      label: pt(1, layout.labelOut, layout.labelHeight),
    };
  }, [chamber.centerX, chamber.centerZ, chamber.size, layout, posX, posZ, tgtX, tgtZ]);

  const arrowGeo = useMemo(() => {
    const verts: number[] = [];
    const sides: number[] = [];
    const weights: number[] = [];
    const axes: number[] = [];
    const chevronRows = [0, 1, 2, 3, 4, 3, 2, 1, 0];
    const heads = [
      { tip: 80, weight: 1 },
      { tip: 91, weight: 0 },
    ];
    for (const a of anchors.arrows) {
      const dir = [0, 1, 2].map((i) => (a.head[i] - a.tail[i]) / 96);
      const stepLen = Math.hypot(...dir);
      const q = (u: number, v: number): [number, number, number] => [a.tail[0] + dir[0] * u, a.tail[1] + (12 - v) * stepLen, a.tail[2] + dir[2] * u];
      for (const h of heads) {
        chevronRows.forEach((row, idx) => {
          const u = h.tip - (4 - row) * 2.6;
          const v = 2.2 + idx * 2.4;
          const [p0, p1, p2, p3] = [q(u, v), q(u + 1.6, v), q(u + 1.6, v + 1.6), q(u, v + 1.6)];
          verts.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
          for (let k = 0; k < 6; k++) {
            sides.push(a.side < 0 ? 0 : 1);
            weights.push(h.weight);
            axes.push(a.head[0] - a.tail[0], a.head[1] - a.tail[1], a.head[2] - a.tail[2]);
          }
        });
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(verts), 3));
    g.setAttribute("aSide", new THREE.BufferAttribute(new Float32Array(sides), 1));
    g.setAttribute("aWeight", new THREE.BufferAttribute(new Float32Array(weights), 1));
    g.setAttribute("aAxis", new THREE.BufferAttribute(new Float32Array(axes), 3));
    return g;
  }, [anchors]);
  useEffect(() => () => arrowGeo.dispose(), [arrowGeo]);

  const markPts = useMemo(
    () => ({
      arrows: [[[0, 0, 0], [0, 0, 0]] as [number, number, number][], [[0, 0, 0], [0, 0, 0]] as [number, number, number][]],
      label: [[0, 0, 0]] as [number, number, number][],
      form: [[0, 0, 0], [0, 0, 0], [0, 0, 0]] as [number, number, number][],
    }),
    []
  );

  useEffect(() => {
    const unsubs = [
      registerMarkSource(arrowMarkKey(-1), markPts.arrows[0]),
      registerMarkSource(arrowMarkKey(1), markPts.arrows[1]),
      registerMarkSource(CALLOUT_MARK_KEY, markPts.label),
      registerMarkSource(FORM_MARK_KEY, markPts.form),
    ];
    return () => unsubs.forEach((fn) => fn());
  }, [markPts]);

  const stateRef = useRef({
    flash: { [-1]: -Infinity, [1]: -Infinity } as Record<-1 | 1, number>,
    drawAt: -Infinity,
    drawnFrom: 0,
    retractMs: 0,
    entered: false,
  });

  useEffect(() => onArrowFlash((side) => (stateRef.current.flash[side] = performance.now())), []);

  const projIdx = useProjectIndex();
  const prevProjRef = useRef(projIdx);
  useEffect(() => {
    if (prevProjRef.current === projIdx) return;
    prevProjRef.current = projIdx;
    const now = performance.now();
    stateRef.current.flash[getProjectDirection() < 0 ? -1 : 1] = now;
    stateRef.current.drawnFrom = uniforms.draw.value;
    stateRef.current.retractMs = 280;
    stateRef.current.drawAt = now;
  }, [projIdx, uniforms]);

  const groupRef = useRef<THREE.Group | null>(null);
  const arrowRef = useRef<THREE.Mesh | null>(null);
  const calloutRef = useRef<THREE.Mesh | null>(null);

  useLayoutEffect(() => {
    const u1 = arrowRef.current ? registerProbeHidden(arrowRef.current) : undefined;
    const u2 = calloutRef.current ? registerProbeHidden(calloutRef.current) : undefined;
    return () => {
      u1?.();
      u2?.();
    };
  }, []);

  useFrame((_, dt) => {
    const now = performance.now();
    const st = stateRef.current;
    const pres = isFormInteractive();
    if ((pres > 0) !== st.entered) {
      st.entered = pres > 0;
      st.drawnFrom = 0;
      st.retractMs = 0;
      st.drawAt = now;
    }

    uniforms.presence.value = size.width >= 768 ? pres : 0;
    const flashRamp = (at: number) => Math.min(1, Math.max(0, (now - at) / 200));
    uniforms.flashLeft.value = flashRamp(st.flash[-1]);
    uniforms.flashRight.value = flashRamp(st.flash[1]);

    const elapsed = now - st.drawAt;
    if (elapsed < st.retractMs) {
      uniforms.draw.value = st.drawnFrom * (1 - (elapsed / st.retractMs) ** 2);
    } else {
      const t = Math.min(1, Math.max(0, (elapsed - st.retractMs) / 750));
      uniforms.draw.value = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
    }

    const lerpRate = 1 - Math.exp(-16 * dt);
    uniforms.hoverLeft.value += ((marksHudState.hovered === -1 ? 1 : 0) - uniforms.hoverLeft.value) * lerpRate;
    uniforms.hoverRight.value += ((marksHudState.hovered === 1 ? 1 : 0) - uniforms.hoverRight.value) * lerpRate;
    extras.viewport.value.set(size.width, size.height);

    const { center, size: fSize, extent } = formWorldBounds;
    extras.hook.value.copy(center).addScaledVector(anchors.right, layout.hookRight * fSize).addScaledVector(WORLD_UP, layout.hookUp * fSize);

    const writePt = (dst: [number, number, number]) => {
      dst[0] = tmpPt.x;
      dst[1] = tmpPt.y;
      dst[2] = tmpPt.z;
    };
    tmpPt.copy(center);
    writePt(markPts.form[0]);
    tmpPt.copy(center).addScaledVector(anchors.right, (Math.max(extent.x, extent.z) * fSize) / 2);
    writePt(markPts.form[1]);
    tmpPt.copy(center).addScaledVector(WORLD_UP, (extent.y * fSize) / 2);
    writePt(markPts.form[2]);

    const matWorld = groupRef.current?.matrixWorld;
    if (!matWorld) return;
    const toWorld = (src: [number, number, number], dst: [number, number, number]) => {
      tmpPt.set(...src).applyMatrix4(matWorld);
      writePt(dst);
    };
    anchors.arrows.forEach((a, i) => {
      toWorld(a.tail, markPts.arrows[i][0]);
      toWorld(a.head, markPts.arrows[i][1]);
    });
    toWorld(anchors.label, markPts.label[0]);
    extras.label.value.set(...markPts.label[0]);
  });

  return (
    <group ref={groupRef}>
      <mesh ref={arrowRef} geometry={arrowGeo} material={arrowMat} renderOrder={10} />
      <mesh ref={calloutRef} frustumCulled={false} geometry={CALLOUT_GEO} material={extras.calloutMat} renderOrder={10} />
    </group>
  );
}
