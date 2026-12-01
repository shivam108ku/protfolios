import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import {
  abs,
  acos,
  atan,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  cameraWorldMatrix,
  clamp,
  convertToTexture,
  cos,
  dFdx,
  dFdy,
  dot,
  emissive,
  equirectUV,
  exp,
  float,
  floor,
  Fn,
  fract,
  frontFacing,
  hash,
  If,
  instancedBufferAttribute,
  instanceIndex,
  interleavedGradientNoise,
  length,
  lights,
  Loop,
  luminance,
  max,
  min,
  mix,
  modelWorldMatrix,
  mrt,
  normalMap,
  normalView,
  normalWorld,
  output,
  pmremTexture,
  positionLocal,
  positionView,
  positionViewDirection,
  positionWorld,
  positionWorldDirection,
  pow,
  reflector,
  roughness,
  screenCoordinate,
  screenUV,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  textureBicubicLevel,
  time,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  vertexIndex,
  viewZToPerspectiveDepth,
  viewportDepthTexture,
} from "three/tsl";
import { MeshSurfaceSampler } from "three/examples/jsm/math/MeshSurfaceSampler.js";
import {
  defineControls,
  environmentControls,
  revealTrack,
  skyTrack,
  useControlValues,
  withDefaults,
} from "../state/controls";
import { isWireOnly, quality, warmup } from "../state/quality";
import {
  ATRIUM_BASE_URL,
  ATRIUM_CONFIG,
  disposeTexture,
  gltfLoader,
  loadAtriumPointCloud,
  loadBitmapTexture,
  loadLtcTables,
} from "./AtriumData";
import {
  aaLine,
  aboutPointScan,
  aboutSweepSurface,
  applyRevealCutout,
  atriumWorldBox,
  createEdgeOverlayGeometry,
  defineShaderMaterial,
  edgeOverlayMaterialBase,
  edgeOverlayMaterialForeground,
  fogTransmittance,
  FOG_UNIFORMS,
  formWorldBounds,
  isTrailWorkActive,
  lampScatterDecay,
  puddleMirrorFactor,
  puddleRippleBend,
  registerProbeHidden,
  roomRevealCombined,
  sharedNoiseTex,
  SWEEP_UNIFORMS,
  trailPointBoost,
  TRAIL_UNIFORMS,
  treeWorldBox,
  WAVE_UNIFORMS,
  withProbeHidden,
  zoneNoiseNode,
  softBoxVolumeMask,
} from "./nodes";

// Initialize LTC Area Light lookup tables once for physically-based area highlights
THREE.RectAreaLightNode.setLTC(loadLtcTables() as any);

// ---------------------------------------------------------------------------
// 1. Procedural Sky + Sun + Environment Lighting
// ---------------------------------------------------------------------------
function sunDirection(elevationDeg: number, azimuthDeg: number) {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  return new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
}

const RIDGE_OCTAVES = [
  { freq: 2, amp: 1 },
  { freq: 5, amp: 0.42 },
  { freq: 11, amp: 0.2 },
  { freq: 23, amp: 0.08 },
];
const RIDGE_AMP_SUM = RIDGE_OCTAVES.reduce((s, o) => s + o.amp, 0);

function evalRidge(theta: number, phase: number) {
  let v = 0;
  for (const o of RIDGE_OCTAVES) v += Math.sin(o.freq * theta + phase * o.freq) * o.amp;
  return v / RIDGE_AMP_SUM * 0.5 + 0.5;
}

const smooth01 = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

function createSkyTexture(cfg: ReturnType<typeof environmentControls.use>) {
  const W = 512;
  const H = 256;
  const zenith = new THREE.Color(cfg.zenithColor);
  const horizon = new THREE.Color(cfg.horizonColor);
  const ground = new THREE.Color(cfg.groundColor);
  const ridgeCol = new THREE.Color(cfg.ridgeColor);
  const ridgeFar = new THREE.Color(cfg.ridgeColor).lerp(horizon, 0.4);

  const nearH = new Float32Array(W);
  const farH = new Float32Array(W);
  for (let i = 0; i < W; i++) {
    const theta = ((i + 0.5) / W - 0.5) * Math.PI * 2;
    nearH[i] = cfg.ridgeHeight * evalRidge(theta, 0);
    farH[i] = cfg.ridgeHeight * 0.62 * evalRidge(theta, 2.4);
  }

  const data = new Float32Array(W * H * 4);
  const col = new THREE.Color();
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    const deg = (v - 0.5) * 180;
    const sinEl = Math.sin((v - 0.5) * Math.PI);
    for (let x = 0; x < W; x++) {
      if (sinEl >= 0) {
        col.copy(horizon).lerp(zenith, Math.pow(sinEl, +cfg.skyFalloff));
      } else {
        col.copy(horizon).lerp(ground, Math.pow(-sinEl, +cfg.groundFalloff));
      }
      let occ = 0;
      if (cfg.ridgeVisible && cfg.ridgeHeight > 0) {
        const tFar = smooth01((farH[x] - deg) / cfg.ridgeSoftness);
        const tNear = smooth01((nearH[x] - deg) / cfg.ridgeSoftness);
        if (tFar > 0) col.lerp(ridgeFar, tFar * 0.85);
        if (tNear > 0) col.lerp(ridgeCol, tNear);
        occ = Math.max(tFar * 0.85, tNear);
      }
      const idx = (y * W + x) * 4;
      data[idx] = col.r;
      data[idx + 1] = col.g;
      data[idx + 2] = col.b;
      data[idx + 3] = 1 - occ * 0.85;
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function SkyDome() {
  const scene = useThree((s) => s.scene);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const cfg = environmentControls.use();

  const envTex = useMemo(
    () => createSkyTexture(cfg),
    [
      cfg.zenithColor,
      cfg.horizonColor,
      cfg.groundColor,
      cfg.skyFalloff,
      cfg.groundFalloff,
      cfg.ridgeVisible,
      cfg.ridgeColor,
      cfg.ridgeHeight,
      cfg.ridgeSoftness,
    ]
  );

  useEffect(() => () => envTex.dispose(), [envTex]);

  const bgRig = useMemo(() => {
    const u = {
      sunColor: uniform(new THREE.Color()),
      sunDirection: uniform(new THREE.Vector3(0, 1, 0)),
      sunRadius: uniform(0.1),
      sunIntensity: uniform(0),
    };
    const sky = texture(envTex, equirectUV());
    const ang = acos(clamp(dot(positionWorldDirection, u.sunDirection), -1, 1));
    const core = exp(pow(ang.div(u.sunRadius), 2).negate());
    const halo = exp(pow(ang.div(u.sunRadius.mul(7)), 2).negate()).mul(0.08);
    const glow = core.add(halo).mul(u.sunIntensity).mul(sky.a);
    return {
      node: sky.rgb.add(u.sunColor.mul(glow)),
      uniforms: u,
    };
  }, [envTex]);

  useEffect(() => {
    bgRig.uniforms.sunColor.value.set(cfg.sunColor);
    bgRig.uniforms.sunDirection.value.copy(sunDirection(cfg.sunElevation, cfg.sunAzimuth));
    bgRig.uniforms.sunRadius.value = (cfg.sunSize * Math.PI) / 180;
  }, [bgRig, cfg.sunColor, cfg.sunElevation, cfg.sunAzimuth, cfg.sunSize]);

  useEffect(() => {
    skyTrack.publish(cfg);
  }, [cfg]);

  useFrame(() => {
    const s = skyTrack.live;
    const vis = revealTrack.live.viewSky * revealTrack.live.aboutSky;
    bgRig.uniforms.sunIntensity.value = s.sunIntensity * vis;
    (scene as any).environmentIntensity = s.envIntensity * vis;
    if (sunLightRef.current) {
      sunLightRef.current.intensity = s.lightIntensity * vis;
    }
    if (cfg.skyVisible) {
      (scene as any).backgroundIntensity = s.backgroundIntensity * vis;
    }
  });

  useEffect(() => {
    scene.environment = envTex;
    (scene as any).backgroundNode = cfg.skyVisible ? bgRig.node : null;
    scene.background = cfg.skyVisible ? null : new THREE.Color(cfg.zenithColor);
    if (!cfg.skyVisible) (scene as any).backgroundIntensity = 1;
    return () => {
      scene.environment = null;
      (scene as any).environmentIntensity = 1;
      (scene as any).backgroundNode = null;
      scene.background = null;
      (scene as any).backgroundIntensity = 1;
    };
  }, [scene, envTex, bgRig, cfg.skyVisible, cfg.zenithColor]);

  const sunPos = useMemo(() => sunDirection(cfg.sunElevation, cfg.sunAzimuth).multiplyScalar(60), [cfg.sunElevation, cfg.sunAzimuth]);

  return (
    <>
      <directionalLight ref={sunLightRef} color={cfg.sunColor} position={sunPos} />
      <ambientLight color={cfg.horizonColor} intensity={cfg.ambientIntensity} />
    </>
  );
}

// ---------------------------------------------------------------------------
// 2. Volumetric Fog
// ---------------------------------------------------------------------------
export const fogControls = defineControls({
  id: "fog",
  name: "Fog",
  controls: withDefaults(
    {
      enabled: { kind: "boolean", label: "Enabled" },
      color: { kind: "color", label: "Color" },
      near: { kind: "number", min: 0, max: 100, step: 0.5, label: "Near" },
      far: { kind: "number", min: 1, max: 300, step: 0.5, label: "Far" },
      amount: { kind: "number", min: 0, max: 1, step: 0.01, label: "Amount" },
      heightTop: { kind: "number", min: -2, max: 20, step: 0.05, label: "Height Top" },
      heightFade: { kind: "number", min: 0.1, max: 20, step: 0.05, label: "Height Fade" },
      heightDensity: { kind: "number", min: 0, max: 1, step: 0.005, label: "Height Density" },
      noiseScale: { kind: "number", min: 0.005, max: 1, step: 0.005, label: "Noise Scale" },
      noiseSpeed: { kind: "number", min: 0, max: 0.5, step: 0.005, label: "Noise Speed" },
      noiseAmount: { kind: "number", min: 0, max: 1, step: 0.01, label: "Noise Amount" },
      scatterColor: { kind: "color", label: "Scatter Color" },
      scatter: { kind: "number", min: 0, max: 5, step: 0.01, label: "Scatter" },
      scatterPower: { kind: "number", min: 1, max: 64, step: 0.5, label: "Scatter Power" },
      shadow: { kind: "number", min: 0, max: 1, step: 0.01, label: "Shadow" },
      shadowNear: { kind: "number", min: 0, max: 100, step: 0.5, label: "Shadow Near" },
      shadowFar: { kind: "number", min: 1, max: 200, step: 0.5, label: "Shadow Far" },
    },
    {
      enabled: true,
      color: "#0D1618",
      near: 23.5,
      far: 38,
      amount: 0.32,
      heightTop: 17.05,
      heightFade: 19.55,
      heightDensity: 0.025,
      noiseScale: 0.155,
      noiseSpeed: 0.12,
      noiseAmount: 0.98,
      scatterColor: "#4F5969",
      scatter: 2.23,
      scatterPower: 6,
      shadow: 0.35,
      shadowNear: 6,
      shadowFar: 30,
    }
  ),
});

function createFogNode() {
  return Fn(() => {
    const dist = length(positionWorld.sub(cameraPosition));
    const distFactor = smoothstep(FOG_UNIFORMS.near, max(FOG_UNIFORMS.far, FOG_UNIFORMS.near.add(0.001)), dist).mul(
      FOG_UNIFORMS.amount
    );
    const ht = clamp(FOG_UNIFORMS.heightTop.sub(positionWorld.y).div(max(FOG_UNIFORMS.heightFade, 0.001)), 0, 1);
    const t = time.mul(FOG_UNIFORMS.noiseSpeed);
    const uvBase = vec2(positionWorld.x, positionWorld.z).mul(FOG_UNIFORMS.noiseScale);
    const nLow = texture(sharedNoiseTex, uvBase.add(vec2(t, t.mul(0.6)))).r;
    let noiseVal: any = mix(float(1), nLow.mul(2), FOG_UNIFORMS.noiseAmount);
    if (quality.fogFineSmoke) {
      const nHigh = texture(sharedNoiseTex, uvBase.mul(2.7).add(vec2(t.mul(-1.3), positionWorld.y.mul(0.15)))).r;
      noiseVal = mix(float(1), nLow.mul(0.65).add(nHigh.mul(0.35)).mul(2), FOG_UNIFORMS.noiseAmount);
    }
    const heightFog = float(1).sub(exp(FOG_UNIFORMS.heightDensity.mul(dist).mul(ht).mul(noiseVal).negate()));
    const factor = float(1).sub(distFactor.oneMinus().mul(heightFog.oneMinus())).mul(FOG_UNIFORMS.enabled);
    const shade = float(1).sub(
      smoothstep(FOG_UNIFORMS.shadowNear, max(FOG_UNIFORMS.shadowFar, FOG_UNIFORMS.shadowNear.add(0.001)), dist)
        .mul(FOG_UNIFORMS.shadow)
        .mul(FOG_UNIFORMS.enabled)
    );

    const scatterTerm = pow(max(dot(positionWorld.sub(cameraPosition).normalize(), FOG_UNIFORMS.sunDirection), 0), FOG_UNIFORMS.scatterPower).mul(
      FOG_UNIFORMS.scatter
    );
    const fogColor = FOG_UNIFORMS.color.rgb.add(FOG_UNIFORMS.scatterColor.rgb.mul(scatterTerm));
    const outCol = mix(output.rgb.mul(shade), fogColor, factor).toVar();

    If(FOG_UNIFORMS.glowIntensity.greaterThan(0), () => {
      const toPt = positionWorld.sub(cameraPosition);
      const len = length(toPt);
      const dir = toPt.div(max(len, 1e-4));
      const toLamp = FOG_UNIFORMS.glowPosition.sub(cameraPosition);
      const proj = dot(toLamp, dir);
      const perp = length(toLamp.sub(dir.mul(proj)));
      const r2 = FOG_UNIFORMS.glowRange.mul(FOG_UNIFORMS.glowRange);
      const chord = sqrt(max(r2.sub(perp.mul(perp)), 0));
      const t0 = clamp(proj.sub(chord), 0, len);
      const t1 = clamp(proj.add(chord), 0, len);
      const b = max(perp, FOG_UNIFORMS.glowRadius);
      const integ = max(
        atan(t1.sub(proj).div(b)).sub(atan(t0.sub(proj).div(b))).div(b).sub(t1.sub(t0).div(r2)),
        0
      );
      outCol.addAssign(FOG_UNIFORMS.glowColor.rgb.mul(integ).mul(FOG_UNIFORMS.glowIntensity).mul(FOG_UNIFORMS.enabled));
    });

    return vec4(outCol, output.a);
  })();
}

export function VolumetricFog() {
  const scene = useThree((s) => s.scene);
  const cfg = fogControls.use();
  const { sunAzimuth, sunElevation } = environmentControls.use();
  const fogNode = useMemo(() => createFogNode(), []);

  useEffect(() => {
    (scene as any).fogNode = fogNode;
    return () => {
      (scene as any).fogNode = null;
    };
  }, [scene, fogNode]);

  useEffect(() => {
    FOG_UNIFORMS.enabled.value = +!!cfg.enabled;
    FOG_UNIFORMS.near.value = cfg.near;
    FOG_UNIFORMS.far.value = cfg.far;
    FOG_UNIFORMS.amount.value = cfg.amount;
    FOG_UNIFORMS.heightTop.value = cfg.heightTop;
    FOG_UNIFORMS.heightFade.value = cfg.heightFade;
    FOG_UNIFORMS.heightDensity.value = cfg.heightDensity;
    FOG_UNIFORMS.noiseScale.value = cfg.noiseScale;
    FOG_UNIFORMS.noiseSpeed.value = cfg.noiseSpeed;
    FOG_UNIFORMS.noiseAmount.value = cfg.noiseAmount;
    FOG_UNIFORMS.scatter.value = cfg.scatter;
    FOG_UNIFORMS.scatterPower.value = cfg.scatterPower;
    FOG_UNIFORMS.shadow.value = cfg.shadow;
    FOG_UNIFORMS.shadowNear.value = cfg.shadowNear;
    FOG_UNIFORMS.shadowFar.value = cfg.shadowFar;
  }, [cfg]);

  useFrame(() => {
    const vis = revealTrack.live.viewSky * revealTrack.live.aboutSky;
    FOG_UNIFORMS.color.value.set(cfg.color).multiplyScalar(vis);
    FOG_UNIFORMS.scatterColor.value.set(cfg.scatterColor).multiplyScalar(vis);
  });

  useEffect(() => {
    FOG_UNIFORMS.sunDirection.value.copy(sunDirection(sunElevation, sunAzimuth));
  }, [sunElevation, sunAzimuth]);

  return null;
}

// ---------------------------------------------------------------------------
// 3. Atrium Baked Architecture & Wet Puddle Floor
// ---------------------------------------------------------------------------
const globalVegetationLight = uniform(1);

const roomLightMultiplier = () => revealTrack.live.roomLight * revealTrack.live.viewRoom * revealTrack.live.aboutRoom;
const isReflectorSettled = () => {
  const { waveSurface, roomLight, viewRoom, aboutRoom } = revealTrack.live;
  return waveSurface >= 1 && roomLight >= 1 && viewRoom >= 1 && aboutRoom >= 1;
};

// Hash-ring blur for smooth dynamic floor reflections
function hashBlurNode(texNode: any, radiusNode: any, repeats = 45) {
  const tex = convertToTexture(texNode);
  const uv0 = tex.uvNode || screenUV;
  const sum = vec4(0).toVar();
  Loop({ start: 0, end: repeats, type: "float" }, ({ i }: { i: any }) => {
    const angle = i.div(float(repeats)).mul(Math.PI * 2);
    const offset = vec2(cos(angle), sin(angle)).mul(
      interleavedGradientNoise(vec2(i, uv0.x.add(uv0.y))).add(radiusNode)
    );
    sum.addAssign(tex.sample(vec2(uv0.add(offset.mul(radiusNode)))));
  });
  return sum.div(float(repeats));
}

function deriveNormalFromHeightTex(tex: THREE.Texture, tileSize: number) {
  const st = uv(0).div(tileSize);
  const w = (tex.image as { width?: number })?.width ?? 512;
  const e = 1 / w;
  const h = (dx: number, dy: number) => luminance(texture(tex, st.add(vec2(dx, dy))).rgb);
  const dX = h(e, 0).sub(h(-e, 0));
  const dY = h(0, e).sub(h(0, -e));
  return vec4(vec3(dX.mul(-8), dY.mul(-8), 1).normalize().mul(0.5).add(0.5), 1);
}

interface SurfaceTextures {
  albedo: THREE.Texture;
  roughness: THREE.Texture;
  normal?: THREE.Texture;
  lightMap: THREE.Texture;
  direction: THREE.Texture;
}

function buildAtriumSurfaceMaterial(
  u: Record<string, any>,
  maps: SurfaceTextures,
  spec: { tileSize: number; roughnessTileSize: number; lightMapRange: number; directionalRange: number; normals?: "flat" | "derived" },
  mat: THREE.MeshStandardNodeMaterial = new THREE.MeshStandardNodeMaterial()
) {
  const st = uv(0).div(spec.tileSize);
  const nSample = spec.normals === "derived" ? deriveNormalFromHeightTex(maps.albedo, spec.tileSize) : vec4(0.5, 0.5, 1, 1);
  const rough = texture(maps.roughness, uv(0).div(spec.roughnessTileSize)).r.mul(u.roughness).clamp(0.02, 1);
  const tangentN = nSample.rgb.mul(2).sub(1);
  const pertN = vec3(tangentN.xy.mul(u.normal), tangentN.z).normalize();
  const dirSample = texture(maps.direction, uv(1)).rgb.mul(2).sub(1).mul(spec.directionalRange);
  const relief = dirSample.dot(pertN.sub(vec3(0, 0, 1))).mul(u.relief).add(1).max(0);
  const tinted = texture(maps.albedo, st).rgb.mul(u.tint.rgb).mul(u.brightness);

  mat.colorNode = vec4(mix(vec3(luminance(tinted)), tinted, u.saturation).mul(relief), 1);
  mat.metalnessNode = float(0);
  mat.roughnessNode = rough;
  mat.normalNode = normalMap(nSample, vec2(u.normal, u.normal));

  const lightMapScale = Math.PI * spec.lightMapRange;
  mat.lightMap = maps.lightMap;
  mat.lightMapIntensity = lightMapScale;
  mat.lightsNode = lights([]);

  const { inside } = applyRevealCutout(mat);
  return { material: mat, lightMapScale, roughness: rough, normalSample: nSample, inside };
}

const SURFACE_UNIFORM_DEFS = {
  lightMap: { kind: "number" as const, min: 0, max: 4, step: 0.01, label: "Baked Light" },
  environment: { kind: "number" as const, min: 0, max: 2, step: 0.01, label: "Environment" },
  tint: { kind: "color" as const, label: "Tint" },
  brightness: { kind: "number" as const, min: 0, max: 3, step: 0.01, label: "Brightness" },
  saturation: { kind: "number" as const, min: 0, max: 2, step: 0.01, label: "Saturation" },
  roughness: { kind: "number" as const, min: 0, max: 2, step: 0.01, label: "Roughness x" },
  normal: { kind: "number" as const, min: 0, max: 3, step: 0.01, label: "Normal Strength" },
  relief: { kind: "number" as const, min: 0, max: 3, step: 0.01, label: "Relief" },
};

const FLOOR_UNIFORM_DEFS = {
  ...SURFACE_UNIFORM_DEFS,
  reflection: { kind: "number" as const, min: 0, max: 3, step: 0.01, label: "Reflection" },
  wetMin: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Wet Min" },
  wetMax: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Wet Max" },
  reflectionBlur: { kind: "number" as const, min: 0, max: 8, step: 0.1, label: "Reflection Blur" },
  reflectionDistortion: { kind: "number" as const, min: 0, max: 0.1, step: 0.001, label: "Reflection Distortion" },
  reflectionBicubic: { kind: "boolean" as const, label: "Bicubic Reflection" },
  blurSoftness: { kind: "number" as const, min: 0, max: 6, step: 0.1, label: "Blur Softness" },
};

const holdFadeUniform = uniform(0);

function wrapReflector(reflNode: any, mat: THREE.Material) {
  const refl = reflNode.reflector;
  const origUpdateBefore = refl.updateBefore.bind(refl);
  refl.updateBefore = () => undefined;
  const origGetRT = refl.getRenderTarget.bind(refl);
  refl.getRenderTarget = (arg: any) => {
    const rt = origGetRT(arg);
    rt.texture.name = "output";
    return rt;
  };
  warmup.addReflector(reflNode, "frame");

  let frameCount = 0;
  let avgFrameMs = 1000 / 60;
  let lastT = -1;
  const lastCamMat = new THREE.Matrix4();
  const curSize = new THREE.Vector2();
  const lastSize = new THREE.Vector2();
  let stillFrames = 0;
  let settledAt = -1;

  const renderOnce = (renderer: any, scene: THREE.Scene, camera: THREE.Camera) => {
    withProbeHidden(() => origUpdateBefore({ renderer, scene, camera, material: mat }));
  };

  if (quality.reflectionHold) {
    warmup.addPrimer((r: any, s: any, c: any) => {
      renderOnce(r, s, c);
      r.getDrawingBufferSize(lastSize);
      settledAt = performance.now() - 1200;
    });
  }

  return (renderer: any, scene: THREE.Scene, camera: THREE.Camera, ready: boolean, roomVis: number) => {
    const now = performance.now();
    if (lastT >= 0) avgFrameMs += (Math.min(100, now - lastT) - avgFrameMs) * 0.05;
    lastT = now;
    const rate = Math.max(1, quality.reflectionRate);
    const every = Math.max(1, Math.ceil(1000 / avgFrameMs / rate));
    const hit = frameCount++ % every === 0;

    if (quality.reflectionHold) {
      renderer.getDrawingBufferSize(curSize);
      holdFadeUniform.value = (settledAt < 0 ? 0 : Math.min(1, (now - settledAt) / 1200)) * roomVis;
      if ((settledAt >= 0 && curSize.equals(lastSize)) || !hit) return;
      camera.updateMatrixWorld();
      const unchanged = ready && lastCamMat.elements.every((v, idx) => Math.abs(v - camera.matrixWorld.elements[idx]) < 1e-4);
      stillFrames = unchanged ? stillFrames + 1 : 0;
      lastCamMat.copy(camera.matrixWorld);
      if (stillFrames >= 3) {
        renderOnce(renderer, scene, camera);
        renderer.getDrawingBufferSize(lastSize);
        if (settledAt < 0) settledAt = now;
      }
    } else if (hit) {
      renderOnce(renderer, scene, camera);
    }
  };
}

const FLOOR_CFG = ATRIUM_CONFIG.surfaces.floor;
const atriumFloorShader = defineShaderMaterial({
  id: "atriumFloor",
  name: "Atrium Floor",
  uniforms: withDefaults(FLOOR_UNIFORM_DEFS, {
    lightMap: 1,
    environment: 0,
    tint: "#ffffff",
    brightness: 0,
    saturation: 1.25,
    roughness: 1.87,
    normal: 2,
    relief: 2.8,
    reflection: 1.5,
    wetMin: 1,
    wetMax: 1,
    reflectionBlur: 8,
    reflectionDistortion: 0.1,
    reflectionBicubic: false,
    blurSoftness: 0,
  }),
  material(u, maps: SurfaceTextures) {
    const { material, lightMapScale, roughness: roughNode, normalSample, inside } = buildAtriumSurfaceMaterial(u, maps, {
      tileSize: FLOOR_CFG.tileSize,
      roughnessTileSize: FLOOR_CFG.roughnessTileSize,
      lightMapRange: FLOOR_CFG.lightMapRange,
      directionalRange: FLOOR_CFG.directional.range,
      normals: "flat",
    });

    if (!quality.reflection) {
      return { material, extras: { lightMapScale, target: undefined, reflect: undefined } };
    }

    const refl = reflector({
      bounces: false,
      generateMipmaps: true,
      resolutionScale: quality.reflectionResolution,
      samples: 4,
    });
    refl.target.rotateX(-Math.PI / 2);
    const reflectFn = wrapReflector(refl, material);

    const hold = quality.reflectionHold;
    const ripples = quality.floorRipples;
    const nPerturb = normalSample.rgb.mul(2).sub(1).xy.mul(u.normal).mul(u.reflectionDistortion);
    const distort = ripples ? nPerturb.add(puddleRippleBend(positionWorld)) : nPerturb;
    const rawRough = hold
      ? roughNode
      : texture(maps.roughness, uv(0).div(FLOOR_CFG.roughnessTileSize)).bias(u.blurSoftness).r.mul(u.roughness).clamp(0.02, 1);
    const blurAmt = ripples ? rawRough.mul(u.reflectionBlur).mul(puddleMirrorFactor(positionWorld).oneMinus()) : rawRough.mul(u.reflectionBlur);
    const sampleRefl = refl.sample(screenUV.flipX().add(distort));
    const sampled = hold
      ? sampleRefl.level(blurAmt)
      : u.reflectionBicubic.select(textureBicubicLevel(sampleRefl, blurAmt), sampleRefl.level(blurAmt));
    const ndv = clamp(dot(normalWorld, cameraPosition.sub(positionWorld).normalize()), 0, 1);
    const fresnel = float(0.04).add(pow(ndv.oneMinus(), 5).mul(0.96));
    const wetMask = smoothstep(u.wetMin, u.wetMax, roughNode).oneMinus();
    const specCol = sampled.rgb.mul(fresnel).mul(wetMask).mul(u.reflection).mul(fogTransmittance()).mul(inside).mul(hold ? holdFadeUniform : 1);
    material.outputNode = vec4(output.rgb.add(specCol), output.a);

    return { material, extras: { lightMapScale, target: refl.target, reflect: reflectFn } };
  },
});

// Probe Lighting Model & Environment Lookup for Atrium Pillar
class HighlightOnlyLightingModel extends THREE.PhysicalLightingModel {
  highlights: any;
  constructor(highlights: any) {
    super();
    this.highlights = highlights;
  }
  direct(data: any, builder: any) {
    super.direct(
      {
        ...data,
        lightColor: data.lightColor.mul(this.highlights),
        reflectedLight: { ...data.reflectedLight, directDiffuse: vec3(0).toVar() },
      },
      builder
    );
  }
  directRectArea(data: any, builder: any) {
    super.directRectArea(
      {
        ...data,
        lightColor: data.lightColor.mul(this.highlights),
        reflectedLight: { ...data.reflectedLight, directDiffuse: vec3(0).toVar() },
      },
      builder
    );
  }
}

const probeRT = new THREE.CubeRenderTarget(256, { type: THREE.HalfFloatType });
probeRT.texture.name = "output";
const probeCamera = new THREE.CubeCamera(0.1, 1000, probeRT);
if (!isWireOnly) {
  warmup.add({
    depth: "frame",
    hidden: () => [],
    renderTarget: () => probeRT,
  });
}

const PROBE_UNIFORMS = {
  position: uniform(new THREE.Vector3()),
  boxMin: uniform(new THREE.Vector3(-1, -1, -1)),
  boxMax: uniform(new THREE.Vector3(1, 1, 1)),
};

class BoxProjectedEnvironment extends (THREE.EnvironmentNode as any) {
  constructor() {
    super(null);
  }
  setup(builder: any) {
    const refl = positionViewDirection.negate().reflect(normalView);
    const dir = mix(refl, normalView, roughness).normalize().transformDirection(cameraWorldMatrix);
    const t0 = PROBE_UNIFORMS.boxMax.sub(positionWorld).div(dir);
    const t1 = PROBE_UNIFORMS.boxMin.sub(positionWorld).div(dir);
    const tMax = max(t0, t1);
    const dist = min(min(tMax.x, tMax.y), tMax.z);
    const hit = positionWorld.add(dir.mul(dist)).sub(PROBE_UNIFORMS.position);
    const rad = pmremTexture(probeRT.texture, hit, roughness).mul(1);
    builder.context.radiance.addAssign(rad);
    return null;
  }
}

function buildBakedAreaLightsNode() {
  const rectLights: THREE.RectAreaLight[] = [];
  for (const l of ATRIUM_CONFIG.lights) {
    if (l.type !== "AREA") continue;
    const rl = new THREE.RectAreaLight(new THREE.Color(...l.color), l.radiance, l.size?.[0] ?? 1, l.size?.[1] ?? 1);
    rl.position.set(...l.position);
    const forward = new THREE.Vector3(...l.direction).normalize();
    const up = new THREE.Vector3(...l.up).normalize();
    const right = new THREE.Vector3().crossVectors(up, forward).normalize();
    const orthoUp = new THREE.Vector3().crossVectors(forward, right).normalize();
    rl.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, orthoUp, forward));
    rl.updateMatrixWorld();
    rectLights.push(rl);
  }
  return lights(rectLights);
}

const sharedAreaLightsNode = buildBakedAreaLightsNode();

const CONCRETE_DEFAULTS = { lightMap: 1, environment: 0.15, tint: "#ffffff", brightness: 1, saturation: 1, roughness: 1, normal: 1, relief: 1 };
const PILLAR_DEFAULTS = { ...CONCRETE_DEFAULTS, environment: 0, roughness: 2, highlights: 0.15 };

function makeSurfaceShader(key: string, spec: (typeof ATRIUM_CONFIG.surfaces)[keyof typeof ATRIUM_CONFIG.surfaces]) {
  const isPillar = key === "pillar";
  const isStained = key === "stained";
  const id = `atrium${key.charAt(0).toUpperCase()}${key.slice(1)}`;
  const name = isPillar ? "Atrium Pillar" : isStained ? "Atrium Stained Concrete" : "Atrium Concrete";

  if (isPillar) {
    return defineShaderMaterial({
      id,
      name,
      uniforms: withDefaults(
        {
          ...SURFACE_UNIFORM_DEFS,
          highlights: { kind: "number" as const, min: 0, max: 4, step: 0.01, label: "Lamp Highlights" },
        },
        PILLAR_DEFAULTS
      ),
      material(u, maps: SurfaceTextures) {
        const model = new HighlightOnlyLightingModel(u.highlights);
        const env = new BoxProjectedEnvironment();
        class PillarMat extends THREE.MeshStandardNodeMaterial {
          setupLightingModel() {
            return model as any;
          }
          setupEnvironment() {
            return env as any;
          }
        }
        const { material, lightMapScale } = buildAtriumSurfaceMaterial(
          u,
          maps,
          {
            tileSize: spec.tileSize,
            roughnessTileSize: spec.roughnessTileSize,
            lightMapRange: spec.lightMapRange,
            directionalRange: spec.directional.range,
            normals: "derived",
          },
          new PillarMat()
        );
        material.lightsNode = sharedAreaLightsNode;
        return { material, extras: { lightMapScale } };
      },
    });
  }

  return defineShaderMaterial({
    id,
    name,
    uniforms: withDefaults(SURFACE_UNIFORM_DEFS, CONCRETE_DEFAULTS),
    material(u, maps: SurfaceTextures) {
      const { material, lightMapScale } = buildAtriumSurfaceMaterial(u, maps, {
        tileSize: spec.tileSize,
        roughnessTileSize: spec.roughnessTileSize,
        lightMapRange: spec.lightMapRange,
        directionalRange: spec.directional.range,
        normals: isStained ? "flat" : "derived",
      });
      return { material, extras: { lightMapScale } };
    },
  });
}

const SURFACE_SHADERS: Record<string, ReturnType<typeof makeSurfaceShader>> = Object.fromEntries(
  Object.entries(ATRIUM_CONFIG.surfaces)
    .filter(([k]) => k !== "floor")
    .map(([k, spec]) => [k, makeSurfaceShader(k, spec)])
);

const RAILING_SPEC = ATRIUM_CONFIG.unlit.railings;

class BakedIrradianceMaterial extends THREE.MeshStandardNodeMaterial {
  bakedIrradiance: any = null;
  setupLightMap(builder: any) {
    return this.bakedIrradiance ? new THREE.IrradianceNode(this.bakedIrradiance) : super.setupLightMap(builder);
  }
}

const railingsShader = defineShaderMaterial({
  id: "atriumRailings",
  name: "Atrium Railings",
  uniforms: withDefaults(
    {
      light: { kind: "number", min: 0, max: 4, step: 0.01, label: "Baked Light" },
      environment: { kind: "number", min: 0, max: 2, step: 0.01, label: "Environment" },
      brightness: { kind: "number", min: 0, max: 3, step: 0.01, label: "Brightness" },
      roughness: { kind: "number", min: 0, max: 1, step: 0.01, label: "Roughness" },
      metalness: { kind: "number", min: 0, max: 1, step: 0.01, label: "Metalness" },
    },
    {
      light: 2.13,
      environment: 0.3,
      brightness: 1,
      roughness: RAILING_SPEC.roughness,
      metalness: RAILING_SPEC.metalness,
    }
  ),
  material(u) {
    const [r, g, b] = RAILING_SPEC.color;
    const mat = new BakedIrradianceMaterial();
    if (RAILING_SPEC.lightRange !== undefined) {
      mat.bakedIrradiance = attribute("color").rgb.mul(Math.PI * RAILING_SPEC.lightRange).mul(u.light).mul(globalVegetationLight);
    }
    mat.lightsNode = lights([]);
    mat.colorNode = vec4(vec3(r, g, b).mul(u.brightness), 1);
    mat.metalnessNode = u.metalness;
    mat.roughnessNode = u.roughness;
    applyRevealCutout(mat);
    return { material: mat };
  },
});

function EdgeOverlayMesh({ geometry, foreground = false }: { geometry: THREE.BufferGeometry; foreground?: boolean }) {
  const { edgeAngle } = useControlValues();
  const angle = typeof edgeAngle === "number" ? edgeAngle : 30;
  const edgeGeo = useMemo(() => createEdgeOverlayGeometry(geometry, angle), [geometry, angle]);
  useEffect(() => () => edgeGeo.dispose(), [edgeGeo]);

  const ref = useRef<THREE.LineSegments | null>(null);
  useLayoutEffect(() => (ref.current ? registerProbeHidden(ref.current) : undefined), []);

  useFrame(() => {
    if (ref.current) {
      ref.current.visible =
        isWireOnly ||
        WAVE_UNIFORMS.active.value > 0.5 ||
        WAVE_UNIFORMS.pulseFade.value > 0 ||
        (TRAIL_UNIFORMS.awake.value > 0.5 && TRAIL_UNIFORMS.edges.value > 0);
    }
  });

  return <lineSegments ref={ref} geometry={edgeGeo} material={foreground ? edgeOverlayMaterialForeground : edgeOverlayMaterialBase} />;
}

interface AtriumLoadedAssets {
  geometry: Record<string, THREE.BufferGeometry>;
  maps: Record<string, SurfaceTextures>;
  railings?: THREE.BufferGeometry;
}

function useAtriumAssets() {
  const [assets, setAssets] = useState<AtriumLoadedAssets | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<AtriumLoadedAssets> => {
      const gltf = await warmup.track(gltfLoader.loadAsync(`${ATRIUM_BASE_URL}${ATRIUM_CONFIG.glb}`));
      const meshes = new Map<string, THREE.Mesh>();
      gltf.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) meshes.set(obj.name, obj as THREE.Mesh);
      });

      const loadColor = async (file: string, srgb: boolean) => {
        const tex = await loadBitmapTexture(`${ATRIUM_BASE_URL}${file}`);
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = quality.anisotropy;
        return tex;
      };

      const geometry: Record<string, THREE.BufferGeometry> = {};
      const maps: Record<string, SurfaceTextures> = {};

      const toColorWebp = (file: string) => file.replace(/\.webp$/, ".q50.webp");
      const toRoughnessWebp = (file: string) => file.replace(/\.webp$/, ".512.webp");

      await Promise.all(
        Object.entries(ATRIUM_CONFIG.surfaces).map(async ([key, spec]) => {
          const mesh = meshes.get(spec.mesh);
          if (!mesh) return;
          geometry[key] = mesh.geometry;
          const roughFile = key === "floor" || key === "pillar" ? toRoughnessWebp(spec.maps.roughness) : spec.maps.roughness;
          const [albedo, roughnessTex, lightMap, direction] = await Promise.all([
            loadColor(toColorWebp(spec.maps.albedo), true),
            loadColor(roughFile, false),
            loadColor(toColorWebp(`lm_${key}.webp`), true),
            loadColor(spec.directional.file, false),
          ]);
          lightMap.channel = 1;
          maps[key] = { albedo, roughness: roughnessTex, lightMap, direction };
        })
      );

      const railingsMesh = meshes.get(RAILING_SPEC.mesh);
      if (cancelled) return { geometry: {}, maps: {} };
      return { geometry, maps, railings: railingsMesh?.geometry };
    };

    warmup.track(load()).then((res) => {
      if (!cancelled && Object.keys(res.geometry).length > 0) setAssets(res);
    });

    return () => {
      cancelled = true;
    };
  }, []);
  return assets;
}

function useSurfaceLightingSync(mat: THREE.MeshStandardNodeMaterial, lightMapScale: number, uniforms: Record<string, any>) {
  useFrame(({ scene }) => {
    const mult = roomLightMultiplier();
    mat.lightMapIntensity = lightMapScale * uniforms.lightMap.value * mult;
    if (mat.envMap !== scene.environment) {
      mat.envMap = scene.environment;
      mat.needsUpdate = true;
    }
    mat.envMapIntensity = uniforms.environment.value * mult;
  });
}

function AtriumFloorMesh({ geometry, maps, meshRef }: { geometry: THREE.BufferGeometry; maps: SurfaceTextures; meshRef: (m: THREE.Mesh | null) => void }) {
  const floor = atriumFloorShader.use(maps);
  useSurfaceLightingSync(floor.material, floor.extras.lightMapScale, floor.uniforms);
  const gl = useThree((s) => s.gl);
  const { reflect, target } = floor.extras;

  useFrame(({ scene, camera }) => {
    if (reflect && warmup.ready) {
      reflect(gl, scene, camera, isReflectorSettled(), roomLightMultiplier());
    }
  }, 1);

  return (
    <>
      {target && <primitive object={target} />}
      <mesh ref={meshRef} geometry={geometry} material={floor.material} />
      <EdgeOverlayMesh geometry={geometry} />
    </>
  );
}

function AtriumWallMesh({
  geometry,
  maps,
  shader,
  meshRef,
  foreground,
}: {
  geometry: THREE.BufferGeometry;
  maps: SurfaceTextures;
  shader: ReturnType<typeof makeSurfaceShader>;
  meshRef: (m: THREE.Mesh | null) => void;
  foreground?: boolean;
}) {
  const res = shader.use(maps);
  useSurfaceLightingSync(res.material, res.extras.lightMapScale, res.uniforms);
  return (
    <>
      <mesh ref={meshRef} geometry={geometry} material={res.material} />
      <EdgeOverlayMesh geometry={geometry} foreground={foreground} />
    </>
  );
}

function AtriumRailingsMesh({ geometry }: { geometry: THREE.BufferGeometry }) {
  const { material, uniforms } = railingsShader.use();
  useFrame(({ scene }) => {
    if (material.envMap !== scene.environment) {
      material.envMap = scene.environment;
      material.needsUpdate = true;
    }
    material.envMapIntensity = uniforms.environment.value * roomLightMultiplier();
  });
  return <mesh geometry={geometry} material={material} />;
}

const PROBE_FRAMES = [30, 240];

export function AtriumGeometry() {
  const assets = useAtriumAssets();
  const groupRef = useRef<THREE.Group | null>(null);
  const wallsRef = useRef<THREE.Mesh[]>([]);
  const pillarRef = useRef<THREE.Mesh | null>(null);
  const frameRef = useRef(0);
  const probeBox = useMemo(() => new THREE.Box3(), []);
  const probeCenter = useMemo(() => new THREE.Vector3(), []);

  const assignMesh = (name: string) => (mesh: THREE.Mesh | null) => {
    wallsRef.current = wallsRef.current.filter((m) => m.name !== name);
    if (mesh) {
      mesh.name = name;
      if (name === "pillar") pillarRef.current = mesh;
      else wallsRef.current.push(mesh);
    }
  };

  useFrame(({ gl, scene }) => {
    globalVegetationLight.value = roomLightMultiplier();
    if (!warmup.ready) return;
    frameRef.current++;
    if (!PROBE_FRAMES.includes(frameRef.current) || !pillarRef.current || wallsRef.current.length === 0) return;
    probeBox.makeEmpty();
    for (const m of wallsRef.current) probeBox.expandByObject(m);
    PROBE_UNIFORMS.boxMin.value.copy(probeBox.min);
    PROBE_UNIFORMS.boxMax.value.copy(probeBox.max);
    new THREE.Box3().setFromObject(pillarRef.current).getCenter(probeCenter);
    PROBE_UNIFORMS.position.value.copy(probeCenter);
    probeCamera.position.copy(probeCenter);
    const prevActive = WAVE_UNIFORMS.active.value;
    WAVE_UNIFORMS.active.value = 0;
    pillarRef.current.visible = false;
    withProbeHidden(() => probeCamera.update(gl as any, scene));
    pillarRef.current.visible = true;
    WAVE_UNIFORMS.active.value = prevActive;
    probeRT.texture.needsPMREMUpdate = true;
  });

  useEffect(() => {
    if (assets && groupRef.current) {
      groupRef.current.updateWorldMatrix(true, true);
      atriumWorldBox.setFromObject(groupRef.current);
    }
  }, [assets]);

  if (!assets) return null;

  if (isWireOnly) {
    return (
      <group ref={groupRef}>
        {Object.entries(assets.geometry).map(([k, geo]) => (
          <EdgeOverlayMesh key={k} geometry={geo} foreground={k === "concrete"} />
        ))}
      </group>
    );
  }

  return (
    <group ref={groupRef}>
      {assets.geometry.floor && <AtriumFloorMesh geometry={assets.geometry.floor} maps={assets.maps.floor} meshRef={assignMesh("floor")} />}
      {Object.entries(SURFACE_SHADERS).map(([k, sh]) =>
        assets.geometry[k] ? (
          <AtriumWallMesh
            key={k}
            geometry={assets.geometry[k]}
            maps={assets.maps[k]}
            shader={sh}
            meshRef={assignMesh(k)}
            foreground={k === "concrete"}
          />
        ) : null
      )}
      {assets.railings && <AtriumRailingsMesh geometry={assets.railings} />}
    </group>
  );
}

// ---------------------------------------------------------------------------
// 4. Atrium Points Cloud
// ---------------------------------------------------------------------------
const atriumPointsShader = defineShaderMaterial({
  id: "atriumPoints",
  name: "Atrium Points",
  uniforms: withDefaults(
    {
      color: { kind: "color", label: "Color" },
      opacity: { kind: "number", min: 0, max: 1, step: 0.01, label: "Opacity" },
      glow: { kind: "number", min: 0, max: 3, step: 0.01, label: "Glow" },
      size: { kind: "number", min: 0.005, max: 0.3, step: 0.005, unit: "m", label: "Size" },
      perspective: { kind: "number", min: 0, max: 1, step: 0.01, label: "Perspective" },
      sizeRef: { kind: "number", min: 1, max: 100, step: 1, unit: "m", label: "Size Distance" },
      variation: { kind: "number", min: 0, max: 1, step: 0.01, label: "Variation" },
      twinkle: { kind: "number", min: 0, max: 1, step: 0.01, label: "Twinkle" },
      twinkleSpeed: { kind: "number", min: 0, max: 4, step: 0.01, label: "Twinkle Speed" },
      density: { kind: "number", min: 0, max: 1, step: 0.01, label: "Density" },
      fadeNear: { kind: "number", min: 0, max: 20, step: 0.1, unit: "m", label: "Fade Near" },
      fadeFar: { kind: "number", min: 10, max: 300, step: 1, unit: "m", label: "Fade Far" },
      nearLevel: { kind: "number", min: 0, max: 1, step: 0.01, label: "Near Level" },
      nearReach: { kind: "number", min: 1, max: 60, step: 0.5, unit: "m", label: "Near Reach" },
      floorKeep: { kind: "number", min: 0, max: 1, step: 0.01, label: "Floor Keep" },
      floorBand: { kind: "number", min: 0, max: 2, step: 0.05, unit: "m", label: "Floor Band" },
      lift: { kind: "number", min: 0, max: 1, step: 0.01, unit: "m", label: "Lift" },
      presence: { kind: "number", min: 0, max: 1, step: 0.01, label: "Presence" },
    },
    {
      color: "#A7B2D6",
      opacity: 0.35,
      glow: 3,
      size: 0.03,
      perspective: 0.6,
      sizeRef: 12,
      variation: 0.6,
      twinkle: 0.1,
      twinkleSpeed: 0.5,
      density: 1,
      fadeNear: 0,
      fadeFar: 300,
      nearLevel: 0,
      nearReach: 1,
      floorKeep: 0,
      floorBand: 0.3,
      lift: 0.1,
      presence: 0,
    }
  ),
  material(u, { points }: { points: Float32Array }) {
    const ptAttr = instancedBufferAttribute(new THREE.InstancedBufferAttribute(points, 3), "vec3");
    const floorY = uniform(0);
    const wPos = modelWorldMatrix.mul(vec4(ptAttr, 1)).xyz;
    const dist = length(wPos.sub(cameraPosition));
    const q = uv().sub(0.5);
    const shape = smoothstep(0.5, 0.4, max(abs(q.x), abs(q.y)));
    const bright = mix(float(1).sub(u.variation), float(1), hash(instanceIndex.add(131)));
    const twSpd = hash(instanceIndex.add(211)).mul(0.8).add(0.6);
    const twPh = hash(instanceIndex.add(223)).mul(6.2832);
    const twinkle = mix(float(1), sin(time.mul(u.twinkleSpeed).mul(twSpd).add(twPh)).mul(0.5).add(0.5), u.twinkle);
    const distFade = smoothstep(0, max(u.fadeNear, 0.001), dist)
      .mul(smoothstep(u.fadeFar, u.fadeFar.mul(0.55), dist))
      .mul(mix(u.nearLevel, float(1), smoothstep(u.fadeNear, max(u.nearReach, u.fadeNear.add(0.01)), dist)));
    const floorDist = smoothstep(max(u.floorBand, 0.001), 0, abs(wPos.y.sub(floorY)));
    const floorMask = mix(float(1), step(hash(instanceIndex.add(307)), u.floorKeep), floorDist);
    const baseVis = bright.mul(twinkle).mul(distFade).mul(floorMask);

    const scan = aboutPointScan(wPos);
    const vis = baseVis.mul(scan.x).mul(scan.y.add(1)).mul(u.presence).toVarying();
    const lifted = wPos.add(cameraPosition.sub(wPos).normalize().mul(u.lift));
    const tr = trailPointBoost(lifted, TRAIL_UNIFORMS.roomWork);
    const trailVis = vis.mul(tr.boost.toVarying()).add(baseVis.mul(tr.reveal.toVarying()));
    const col = mix(u.color.rgb, tr.color, trailVis.div(max(vis.add(trailVis), 1e-4)));
    const alpha = shape.mul(vis.add(trailVis)).mul(fogTransmittance(wPos).toVarying()).mul(u.opacity);

    const mat = new THREE.SpriteNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    mat.fog = false;
    mat.sizeAttenuation = true;
    mat.positionNode = modelWorldMatrix.inverse().mul(vec4(lifted.add(tr.drift), 1)).xyz;
    mat.scaleNode = u.size.mul(mix(dist.div(u.sizeRef), float(1), u.perspective)).mul(tr.swell.add(1));
    mat.colorNode = vec4(col, 1);
    mat.opacityNode = alpha;
    mat.mrtNode = mrt({ emissive: col.mul(u.glow).mul(alpha) });
    return { material: mat, extras: { floorY } };
  },
});

export function AtriumPoints() {
  const [points, setPoints] = useState<Float32Array | null>(null);
  useEffect(() => {
    let cancelled = false;
    warmup
      .decor(() => loadAtriumPointCloud(quality.moteScale))
      .then((res: Float32Array) => {
        if (!cancelled) setPoints(res);
      })
      .catch((e: unknown) => console.error("AtriumPoints failed", e));
    return () => {
      cancelled = true;
    };
  }, []);

  if (!points) return null;
  return <AtriumPointsInner points={points} />;
}

function AtriumPointsInner({ points }: { points: Float32Array }) {
  const { material, uniforms, extras } = atriumPointsShader.use({ points });
  const total = points.length / 3;
  const spriteRef = useRef<THREE.Sprite | null>(null);

  useEffect(() => {
    extras.floorY.value = -0.01;
  }, [extras]);

  useLayoutEffect(() => (spriteRef.current ? registerProbeHidden(spriteRef.current) : undefined), []);

  useFrame(() => {
    const spr = spriteRef.current;
    if (!spr) return;
    uniforms.presence.value = revealTrack.live.aboutScan;
    spr.visible = uniforms.presence.value > 0 || isTrailWorkActive(TRAIL_UNIFORMS.roomWork);
    (spr as any).count = Math.max(2, Math.round(total * uniforms.density.value));
  });

  return <sprite ref={spriteRef} count={total} frustumCulled={false} material={material} renderOrder={1} />;
}

// ---------------------------------------------------------------------------
// 5. Vegetation + Tree Scan Points
// ---------------------------------------------------------------------------
const windShader = defineShaderMaterial({
  id: "wind",
  name: "Wind",
  uniforms: withDefaults(
    {
      strength: { kind: "number", min: 0, max: 3, step: 0.01, label: "Strength" },
      direction: { kind: "number", min: 0, max: 360, step: 1, label: "Direction" },
      speed: { kind: "number", min: 0, max: 4, step: 0.01, label: "Speed" },
      gust: { kind: "number", min: 0, max: 1, step: 0.01, label: "Gustiness" },
      trunkBend: { kind: "number", min: 0, max: 1, step: 0.005, label: "Trunk Bend" },
      branchSway: { kind: "number", min: 0, max: 0.5, step: 0.005, label: "Branch Sway" },
      leafFlutter: { kind: "number", min: 0, max: 0.1, step: 0.001, label: "Leaf Flutter" },
      flutterSpeed: { kind: "number", min: 0, max: 30, step: 0.1, label: "Flutter Speed" },
    },
    { strength: 2, direction: 30, speed: 1, gust: 0.5, trunkBend: 0, branchSway: 0, leafFlutter: 0.03, flutterSpeed: 7 }
  ),
  material: () => ({ material: null }),
});

function windOffsetNode(wind: Record<string, any>, heightNode: any) {
  const wAttr = attribute("_wind", "vec4");
  const leafPhase = wAttr.x;
  const t = time.mul(wind.speed).add(hash(instanceIndex).mul(100));
  const ang = wind.direction.mul(Math.PI / 180);
  const fwd = vec3(cos(ang), 0, sin(ang));
  const side = vec3(sin(ang).negate(), 0, cos(ang));
  const gustWave = sin(t.mul(0.37).add(sin(t.mul(0.11)).mul(2))).mul(0.5).add(0.5);
  const gustAmt = mix(float(1).sub(wind.gust), float(1), gustWave);
  const hNorm = clamp(positionLocal.y.div(heightNode), 0, 1);
  const trunk = hNorm.mul(hNorm).mul(wind.trunkBend).mul(sin(t.mul(0.9)).mul(0.35).add(0.65));
  const branchPhase = wAttr.w.mul(Math.PI * 2);
  const bWave = sin(t.mul(1.9).add(branchPhase)).mul(0.6).add(sin(t.mul(3.1).add(branchPhase.mul(1.7))).mul(0.4));
  const bMag = wAttr.y.mul(wind.branchSway);
  const bCross = bMag.mul(0.35).mul(cos(t.mul(1.3).add(branchPhase.mul(2.3))));
  const leafMag = wAttr.z.mul(wind.leafFlutter).mul(sin(time.mul(wind.flutterSpeed).add(leafPhase.mul(Math.PI * 2))));
  return fwd.mul(trunk.add(bMag.mul(bWave))).add(side.mul(bCross)).mul(gustAmt).add(normalView.mul(leafMag)).mul(wind.strength);
}

const VEG_PART_UNIFORMS = {
  light: { kind: "number" as const, min: 0, max: 4, step: 0.01, label: "Baked Light" },
  translucency: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Translucency" },
  environment: { kind: "number" as const, min: 0, max: 2, step: 0.01, label: "Environment" },
  saturation: { kind: "number" as const, min: 0, max: 2, step: 0.01, label: "Saturation" },
  brightness: { kind: "number" as const, min: 0, max: 3, step: 0.01, label: "Brightness" },
  roughness: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Roughness" },
  alphaCut: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Alpha Cut" },
};

const VEG_PRESETS: Record<string, { name: string; bark: Record<string, number>; leaves: Record<string, number> }> = {
  juniperus: {
    name: "Juniper",
    bark: { light: 1, translucency: 0, environment: 0, saturation: 1, brightness: 1.5, alphaCut: 0.5, roughness: 0.8 },
    leaves: { light: 1, translucency: 0.5, environment: 0.15, saturation: 1.21, brightness: 1.18, roughness: 0.66, alphaCut: 0.5 },
  },
  taxus: {
    name: "Yew",
    bark: { light: 1, translucency: 0, environment: 0, saturation: 1, brightness: 1.5, alphaCut: 0.5, roughness: 0.64 },
    leaves: { light: 1, translucency: 0.5, environment: 0.15, saturation: 1, brightness: 1, roughness: 0.35, alphaCut: 0.5 },
  },
  ivy: {
    name: "Ivy",
    bark: { light: 1, translucency: 0, environment: 0, saturation: 1, brightness: 1.5, alphaCut: 0.5, roughness: 0.64 },
    leaves: { light: 1, translucency: 0.5, environment: 0.15, saturation: 1, brightness: 1, roughness: 0.35, alphaCut: 0.5 },
  },
};

function makePlantPartShader(cfg: {
  id: string;
  name: string;
  values: Record<string, number>;
  leaves: boolean;
  lightRange: number;
  layout: { width: number; rows: number; sides: number; perCard: boolean };
}) {
  return defineShaderMaterial({
    id: cfg.id,
    name: cfg.name,
    uniforms: withDefaults(VEG_PART_UNIFORMS, cfg.values),
    material(u, { maps, light, plant }: any) {
      const sampleLightMap = (sideIdx: number) => {
        const vId = cfg.layout.perCard ? vertexIndex.div(4) : vertexIndex;
        const row = instanceIndex.mul(cfg.layout.sides).add(sideIdx).mul(cfg.layout.rows).add(vId.div(cfg.layout.width));
        return texture(light, vec2(vId.mod(cfg.layout.width), row)).rgb.pow(2).mul(cfg.lightRange).toVarying();
      };
      const alb = texture(maps.albedo, uv());
      const col = mix(vec3(luminance(alb.rgb)), alb.rgb, u.saturation).mul(u.brightness);
      let irr = sampleLightMap(0);
      if (cfg.leaves) {
        const back = sampleLightMap(1);
        irr = frontFacing.select(irr, back).add(frontFacing.select(back, irr).mul(u.translucency));
      }
      const mat = new BakedIrradianceMaterial();
      mat.bakedIrradiance = irr.mul(Math.PI).mul(u.light).mul(globalVegetationLight);
      mat.lightsNode = lights([]);
      if (quality.vegetationWind) mat.positionNode = positionLocal.add(windOffsetNode(plant.wind, plant.height));
      mat.colorNode = vec4(col, 1);
      mat.metalnessNode = float(0);
      mat.roughnessNode = clamp(u.roughness.mul(u.roughness).add(min(dot(dFdx(normalView), dFdx(normalView)).add(dot(dFdy(normalView), dFdy(normalView))).mul(1), 0.18)), 0, 1).sqrt();
      if (cfg.leaves) {
        mat.side = THREE.DoubleSide;
        mat.alphaToCoverage = true;
        mat.opacityNode = clamp(alb.a.sub(u.alphaCut).div(max(dFdx(alb.a).abs().add(dFdy(alb.a).abs()), 1e-4)).add(0.5), 0, 1);
        mat.alphaTestNode = float(0.5);
      }
      applyRevealCutout(mat, {
        band: false,
        card: cfg.leaves ? hash(float(instanceIndex).mul(7919).add(vertexIndex.div(4))).toVarying() : undefined,
        flash: !cfg.leaves,
        sweep: false,
      });
      return { material: mat };
    },
  });
}

const VEG_SHADERS = Object.fromEntries(
  Object.entries(ATRIUM_CONFIG.vegetation).map(([key, spec]) => {
    const p = VEG_PRESETS[key];
    const display = p?.name ?? key.charAt(0).toUpperCase() + key.slice(1);
    const def = { light: 1, translucency: 0.5, environment: 0.15, saturation: 1, brightness: 1, roughness: 0.35, alphaCut: 0.5 };
    return [
      key,
      {
        bark: makePlantPartShader({
          id: `${key}Bark`,
          name: `${display} Bark`,
          values: p?.bark ?? { ...def, roughness: 0.64 },
          leaves: false,
          lightRange: spec.lightRange,
          layout: spec.parts.bark.light,
        }),
        leaves: makePlantPartShader({
          id: `${key}Leaves`,
          name: `${display} Leaves`,
          values: p?.leaves ?? def,
          leaves: true,
          lightRange: spec.lightRange,
          layout: spec.parts.leaves.light,
        }),
      },
    ];
  })
);

function buildTreeScanMaterial(pointBuffer: Float32Array) {
  const ptAttr = instancedBufferAttribute(new THREE.InstancedBufferAttribute(pointBuffer, 4), "vec4");
  const wPos = modelWorldMatrix.mul(vec4(ptAttr.xyz, 1)).xyz;
  const dist = length(wPos.sub(cameraPosition));
  const q = uv().sub(0.5);
  const shape = smoothstep(0.5, 0.42, max(abs(q.x), abs(q.y)));
  const scan = aboutPointScan(wPos);
  const pulse = mix(float(1), sin(time.mul(WAVE_UNIFORMS.pulseSpeed).add(ptAttr.w.mul(13))).mul(0.5).add(0.5), WAVE_UNIFORMS.pulseAmount);
  const alpha = shape.mul(scan.x).mul(pulse).mul(WAVE_UNIFORMS.lineOpacity);
  const tr = trailPointBoost(wPos, float(0));
  const boost = tr.boost.toVarying();
  const col = mix(WAVE_UNIFORMS.lineColor.rgb, tr.color, boost.div(boost.add(1))).mul(alpha).mul(boost.add(1));

  const mat = new THREE.SpriteNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  mat.fog = false;
  mat.positionNode = ptAttr.xyz;
  mat.scaleNode = WAVE_UNIFORMS.scanSize.mul(tr.swell.add(1));
  mat.colorNode = vec4(col, alpha);
  mat.mrtNode = mrt({ emissive: col.mul(WAVE_UNIFORMS.lineGlow) });
  return mat;
}

const TREE_IDLE_UNIFORMS = {
  presence: uniform(0),
  color: uniform(new THREE.Color("#A7B2D6")),
  opacity: uniform(0.35),
  glow: uniform(0),
  size: uniform(0.03),
  perspective: uniform(0.6),
  sizeRef: uniform(12),
  lift: uniform(0.1),
  variation: uniform(0.6),
  twinkle: uniform(0.1),
  twinkleSpeed: uniform(0.5),
  level: uniform(1),
  scale: uniform(1),
  clear: uniform(0),
  motion: uniform(0.03),
  motionSpeed: uniform(0.8),
  breathe: uniform(0.25),
};

function buildTreeIdleMaterial(pointBuffer: Float32Array) {
  const ptAttr = instancedBufferAttribute(new THREE.InstancedBufferAttribute(pointBuffer, 4), "vec4");
  const mt = time.mul(TREE_IDLE_UNIFORMS.motionSpeed);
  const fp = ptAttr.xyz.mul(1.5);
  const ph = ptAttr.w.mul(6.283);
  const sway = vec3(sin(mt.add(fp.y).add(ph)), sin(mt.mul(1.3).add(fp.z).add(ph.mul(1.7))), sin(mt.mul(0.7).add(fp.x).add(ph.mul(0.6)))).mul(
    TREE_IDLE_UNIFORMS.motion
  );
  const wPos = modelWorldMatrix.mul(vec4(ptAttr.xyz.add(sway), 1)).xyz;
  const dist = length(wPos.sub(cameraPosition));
  const q = uv().sub(0.5);
  const shape = smoothstep(0.5, 0.4, max(abs(q.x), abs(q.y)));
  const bright = mix(float(1).sub(TREE_IDLE_UNIFORMS.variation), float(1), hash(ptAttr.w.mul(977)));
  const twSpd = hash(ptAttr.w.mul(613)).mul(0.8).add(0.6);
  const twinkle = mix(float(1), sin(time.mul(TREE_IDLE_UNIFORMS.twinkleSpeed).mul(twSpd).add(ptAttr.w.mul(6.2832))).mul(0.5).add(0.5), TREE_IDLE_UNIFORMS.twinkle);
  const breathe = mix(float(1), sin(mt.mul(0.5).sub(fp.y.mul(0.4))).mul(0.5).add(0.5), TREE_IDLE_UNIFORMS.breathe);
  const visBase = bright.mul(twinkle).mul(breathe).mul(smoothstep(0.3, 1.2, dist));
  const scan = aboutPointScan(wPos, TREE_IDLE_UNIFORMS.clear);
  const vis = visBase.mul(scan.x).mul(scan.y.add(1)).mul(TREE_IDLE_UNIFORMS.presence).mul(TREE_IDLE_UNIFORMS.level).toVarying();
  const lifted = wPos.add(cameraPosition.sub(wPos).normalize().mul(TREE_IDLE_UNIFORMS.lift));
  const tr = trailPointBoost(lifted, TRAIL_UNIFORMS.treeWork);
  const trailVis = vis.mul(tr.boost.toVarying()).add(visBase.mul(tr.reveal.toVarying()));
  const col = mix(TREE_IDLE_UNIFORMS.color.rgb, tr.color, trailVis.div(max(vis.add(trailVis), 1e-4)));
  const alpha = shape.mul(vis.add(trailVis)).mul(fogTransmittance(wPos).toVarying()).mul(TREE_IDLE_UNIFORMS.opacity);

  const mat = new THREE.SpriteNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  mat.fog = false;
  mat.sizeAttenuation = true;
  mat.positionNode = modelWorldMatrix.inverse().mul(vec4(lifted.add(tr.drift), 1)).xyz;
  mat.scaleNode = TREE_IDLE_UNIFORMS.size.mul(TREE_IDLE_UNIFORMS.scale).mul(mix(dist.div(TREE_IDLE_UNIFORMS.sizeRef), float(1), TREE_IDLE_UNIFORMS.perspective)).mul(tr.swell.add(1));
  mat.colorNode = vec4(col, 1);
  mat.opacityNode = alpha;
  mat.mrtNode = mrt({ emissive: col.mul(TREE_IDLE_UNIFORMS.glow).mul(alpha) });
  return mat;
}

const TREE_MOTE_COUNT = Math.round(3000 * quality.moteScale);

function TreePoints({ geometry, instances }: { geometry: THREE.BufferGeometry; instances: THREE.Matrix4[] }) {
  const samplePoints = useMemo(() => {
    const sampler = new MeshSurfaceSampler(new THREE.Mesh(geometry)).build();
    const arr = new Float32Array(TREE_MOTE_COUNT * 4);
    const p = new THREE.Vector3();
    for (let i = 0; i < TREE_MOTE_COUNT; i++) {
      sampler.sample(p);
      p.applyMatrix4(instances[i % instances.length]);
      arr.set([p.x, p.y, p.z, Math.random()], i * 4);
    }
    return arr;
  }, [geometry, instances]);

  const scanMat = useMemo(() => buildTreeScanMaterial(samplePoints), [samplePoints]);
  const idleMat = useMemo(() => buildTreeIdleMaterial(samplePoints), [samplePoints]);
  const scanRef = useRef<THREE.Sprite | null>(null);
  const idleRef = useRef<THREE.Sprite | null>(null);
  const lastSampleRef = useRef<Float32Array | null>(null);
  const tmp = useMemo(() => new THREE.Vector3(), []);

  useLayoutEffect(() => {
    const u1 = scanRef.current ? registerProbeHidden(scanRef.current) : undefined;
    const u2 = idleRef.current ? registerProbeHidden(idleRef.current) : undefined;
    return () => {
      u1?.();
      u2?.();
    };
  }, []);

  const { treeLevel, treeSize, treeClear, treeMotion, treeMotionSpeed, treeBreathe } = useControlValues();

  useEffect(() => {
    if (typeof treeLevel === "number") TREE_IDLE_UNIFORMS.level.value = treeLevel;
    if (typeof treeSize === "number") TREE_IDLE_UNIFORMS.scale.value = treeSize;
    if (typeof treeClear === "number") TREE_IDLE_UNIFORMS.clear.value = treeClear;
    if (typeof treeMotion === "number") TREE_IDLE_UNIFORMS.motion.value = treeMotion;
    if (typeof treeMotionSpeed === "number") TREE_IDLE_UNIFORMS.motionSpeed.value = treeMotionSpeed;
    if (typeof treeBreathe === "number") TREE_IDLE_UNIFORMS.breathe.value = treeBreathe;
  }, [treeLevel, treeSize, treeClear, treeMotion, treeMotionSpeed, treeBreathe]);

  useFrame(() => {
    if (scanRef.current) {
      scanRef.current.visible = WAVE_UNIFORMS.active.value > 0.5 || WAVE_UNIFORMS.pulseFade.value > 0;
    }
    if (idleRef.current) {
      TREE_IDLE_UNIFORMS.presence.value = revealTrack.live.aboutTree;
      idleRef.current.visible = TREE_IDLE_UNIFORMS.presence.value > 0 || isTrailWorkActive(TRAIL_UNIFORMS.treeWork);
      if (lastSampleRef.current !== samplePoints) {
        lastSampleRef.current = samplePoints;
        idleRef.current.updateWorldMatrix(true, false);
        treeWorldBox.makeEmpty();
        for (let i = 0; i < samplePoints.length; i += 4) {
          treeWorldBox.expandByPoint(tmp.set(samplePoints[i], samplePoints[i + 1], samplePoints[i + 2]).applyMatrix4(idleRef.current.matrixWorld));
        }
      }
    }
  });

  return (
    <>
      <sprite ref={scanRef} count={TREE_MOTE_COUNT} frustumCulled={false} material={scanMat} />
      <sprite ref={idleRef} count={TREE_MOTE_COUNT} frustumCulled={false} material={idleMat} renderOrder={1} />
    </>
  );
}

interface PlantPartAsset {
  geometry: THREE.BufferGeometry;
  maps: { albedo: THREE.Texture };
  light: THREE.Texture;
}

interface LoadedPlant {
  instances: THREE.Matrix4[];
  height: number;
  parts: { bark: PlantPartAsset; leaves: PlantPartAsset };
}

function usePlantAsset(plantKey: string) {
  const [plant, setPlant] = useState<LoadedPlant | null>(null);
  useEffect(() => {
    let cancelled = false;
    const spec = ATRIUM_CONFIG.vegetation[plantKey as keyof typeof ATRIUM_CONFIG.vegetation];
    const loadPart = async (partKey: "bark" | "leaves") => {
      const part = spec.parts[partKey];
      const [albedo, lightTex] = await Promise.all([
        (async () => {
          const t = await loadBitmapTexture(`${ATRIUM_BASE_URL}${part.maps.albedo.replace(/\.webp$/, ".q50.webp")}`);
          t.colorSpace = THREE.SRGBColorSpace;
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.anisotropy = quality.anisotropy;
          return t;
        })(),
        (async () => {
          const t = await loadBitmapTexture(`${ATRIUM_BASE_URL}${part.light.file}`);
          t.colorSpace = THREE.NoColorSpace;
          t.minFilter = t.magFilter = THREE.NearestFilter;
          t.generateMipmaps = false;
          return t;
        })(),
      ]);
      return { albedo, lightTex };
    };

    warmup
      .decor(async () => {
        const [glb, barkMaps, leavesMaps] = await Promise.all([
          warmup.track(gltfLoader.loadAsync(`${ATRIUM_BASE_URL}${spec.glb}`)),
          loadPart("bark"),
          loadPart("leaves"),
        ]);
        const meshes = new Map<string, THREE.Mesh>();
        glb.scene.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) meshes.set(o.name, o as THREE.Mesh);
        });
        const barkMesh = meshes.get(spec.parts.bark.mesh);
        const leavesMesh = meshes.get(spec.parts.leaves.mesh);
        if (!barkMesh || !leavesMesh) throw new Error(`Missing meshes in ${spec.glb}`);
        const instances = spec.instances.map((i) =>
          new THREE.Matrix4().compose(
            new THREE.Vector3(...i.position),
            new THREE.Quaternion(...i.quaternion),
            new THREE.Vector3(...i.scale)
          )
        );
        return {
          instances,
          height: spec.height,
          parts: {
            bark: { geometry: barkMesh.geometry, maps: { albedo: barkMaps.albedo }, light: barkMaps.lightTex },
            leaves: { geometry: leavesMesh.geometry, maps: { albedo: leavesMaps.albedo }, light: leavesMaps.lightTex },
          },
        };
      })
      .then((res: LoadedPlant) => {
        if (!cancelled) setPlant(res);
        else {
          res.parts.bark.geometry.dispose();
          res.parts.leaves.geometry.dispose();
          disposeTexture(res.parts.bark.maps.albedo);
          disposeTexture(res.parts.bark.light);
          disposeTexture(res.parts.leaves.maps.albedo);
          disposeTexture(res.parts.leaves.light);
        }
      })
      .catch((e: unknown) => console.error(`Vegetation ${plantKey} failed`, e));

    return () => {
      cancelled = true;
    };
  }, [plantKey]);

  return plant;
}

function PlantInstancedPart({
  assets,
  instances,
  plantCtx,
  shader,
}: {
  assets: PlantPartAsset;
  instances: THREE.Matrix4[];
  plantCtx: { wind: Record<string, any>; height: any };
  shader: ReturnType<typeof makePlantPartShader>;
}) {
  const { material, uniforms } = shader.use({ maps: assets.maps, light: assets.light, plant: plantCtx });
  const mesh = useMemo(() => {
    const inst = new THREE.InstancedMesh(assets.geometry, material, instances.length);
    instances.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.frustumCulled = false;
    return inst;
  }, [assets.geometry, material, instances]);

  useEffect(() => () => mesh.dispose(), [mesh]);
  useFrame(({ scene }) => {
    if (material.envMap !== scene.environment) {
      material.envMap = scene.environment;
      material.needsUpdate = true;
    }
    material.envMapIntensity = uniforms.environment.value;
  });

  return <primitive object={mesh} />;
}

function PlantSpecies({ plantKey, windUniforms }: { plantKey: string; windUniforms: Record<string, any> }) {
  const plant = usePlantAsset(plantKey);
  const heightU = useMemo(() => uniform(1), []);
  if (!plant) return null;
  heightU.value = plant.height;
  const ctx = { wind: windUniforms, height: heightU };
  const sh = VEG_SHADERS[plantKey];
  return (
    <>
      <PlantInstancedPart assets={plant.parts.bark} instances={plant.instances} plantCtx={ctx} shader={sh.bark} />
      <PlantInstancedPart assets={plant.parts.leaves} instances={plant.instances} plantCtx={ctx} shader={sh.leaves} />
      {plantKey === "juniperus" && <TreePoints geometry={plant.parts.bark.geometry} instances={plant.instances} />}
    </>
  );
}

const VEG_SPECIES_KEYS = Object.keys(VEG_SHADERS).filter((k) => !quality.treeOnly || k === "juniperus");

export function Vegetation() {
  const { uniforms: windUniforms } = windShader.use();
  return (
    <>
      {VEG_SPECIES_KEYS.map((k) => (
        <PlantSpecies key={k} plantKey={k} windUniforms={windUniforms} />
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// 6. Volumetric Dust, Fog Lamp, Light Shafts, Mist, Lattice, Floor/Ceiling Grids
// ---------------------------------------------------------------------------
const MOTE_UNIFORM_DEFS = {
  moteIntensity: { kind: "number" as const, min: 0, max: 10, step: 0.01, label: "Mote Intensity" },
  moteGlow: { kind: "number" as const, min: 0, max: 5, step: 0.01, label: "Mote Glow" },
  moteSizeMin: { kind: "number" as const, min: 0.002, max: 0.1, step: 0.001, label: "Mote Size Min" },
  moteSizeMax: { kind: "number" as const, min: 0.002, max: 0.2, step: 0.001, label: "Mote Size Max" },
  moteFall: { kind: "number" as const, min: 0, max: 0.5, step: 0.005, label: "Mote Fall" },
  moteWander: { kind: "number" as const, min: 0, max: 2, step: 0.01, label: "Mote Wander" },
  moteWanderSpeed: { kind: "number" as const, min: 0, max: 2, step: 0.01, label: "Mote Wander Speed" },
  moteSparkle: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Mote Sparkle" },
  moteNearFade: { kind: "number" as const, min: 0, max: 20, step: 0.1, label: "Mote Near Fade" },
};

function createMoteFieldMaterial(count: number, u: Record<string, any>, maskFn: (localPos: any, worldPos: any) => any) {
  const seeds = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) seeds.set([Math.random() - 0.5, Math.random(), Math.random() - 0.5], i * 3);
  const seedAttr = instancedBufferAttribute(new THREE.InstancedBufferAttribute(seeds, 3), "vec3");
  const spd = hash(instanceIndex.add(5)).mul(0.6).add(0.7);
  const ph = hash(instanceIndex.add(17)).mul(6.283);
  const t = time.mul(u.moteWanderSpeed).mul(spd).add(ph);
  const fall = time.mul(u.moteFall).mul(spd).div(u.length);
  const localPos = vec3(
    seedAttr.x.mul(u.width).add(sin(t).mul(u.moteWander)),
    fract(seedAttr.y.sub(fall)).mul(u.length).add(sin(t.mul(0.37)).mul(u.moteWander).mul(0.5)),
    seedAttr.z.mul(u.depth).add(cos(t.mul(0.71)).mul(u.moteWander))
  );
  const wPos = modelWorldMatrix.mul(vec4(localPos, 1)).xyz;
  const spark = mix(float(1), pow(sin(time.mul(spd.mul(2.3)).add(ph.mul(3))).mul(0.5).add(0.5), 4).mul(2.5), u.moteSparkle);
  const fwd = pow(max(dot(wPos.sub(cameraPosition).normalize(), FOG_UNIFORMS.sunDirection), 0), 4);
  const scatter = mix(float(1), float(0.3).add(fwd.mul(3)), u.forward);
  const nearFade = smoothstep(u.moteNearFade.mul(0.3), max(u.moteNearFade, 0.001), length(wPos.sub(cameraPosition)));
  const disc = smoothstep(0.5, 0.1, length(uv().sub(0.5)));
  const vis = maskFn(localPos, wPos).mul(spark).mul(scatter).mul(nearFade).mul(u.moteIntensity).toVarying();
  const alpha = disc.mul(vis);

  const mat = new THREE.SpriteNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  mat.sizeAttenuation = true;
  mat.positionNode = localPos;
  mat.scaleNode = mix(u.moteSizeMin, u.moteSizeMax, hash(instanceIndex.add(29)));
  mat.colorNode = vec4(u.color.rgb.mul(alpha), 1);
  mat.mrtNode = mrt({ emissive: u.color.rgb.mul(alpha).mul(u.moteGlow) });
  return mat;
}

const dustShader = defineShaderMaterial({
  id: "dust",
  name: "Dust Field",
  uniforms: withDefaults(
    {
      color: { kind: "color", label: "Color" },
      ambient: { kind: "number", min: 0, max: 2, step: 0.01, label: "Ambient" },
      forward: { kind: "number", min: 0, max: 1, step: 0.01, label: "Forward Scatter" },
      width: { kind: "number", min: 1, max: 150, step: 0.5, label: "Width" },
      depth: { kind: "number", min: 1, max: 150, step: 0.5, label: "Depth" },
      height: { kind: "number", min: 0.5, max: 40, step: 0.1, label: "Height" },
      softness: { kind: "number", min: 0.01, max: 1, step: 0.01, label: "Edge Softness" },
      bottomFade: { kind: "number", min: 0, max: 10, step: 0.05, label: "Bottom Fade" },
      topFade: { kind: "number", min: 0, max: 20, step: 0.1, label: "Top Fade" },
      ...MOTE_UNIFORM_DEFS,
      reveal: { kind: "number", min: 0, max: 1, step: 0.01, label: "Reveal" },
    },
    {
      color: "#cfdcf0",
      ambient: 0.35,
      forward: 0.4,
      width: 40,
      depth: 40,
      height: 6,
      softness: 0.5,
      bottomFade: 0.3,
      topFade: 4,
      moteIntensity: 1,
      moteGlow: 0.5,
      moteSizeMin: 0.01,
      moteSizeMax: 0.03,
      moteFall: 0.02,
      moteWander: 0.25,
      moteWanderSpeed: 0.2,
      moteSparkle: 0.3,
      moteNearFade: 3,
      reveal: 1,
    }
  ),
  material(u, { count }: { count: number }) {
    const dims = { width: u.width, depth: u.depth, length: u.height, softness: u.softness, bottomFade: u.bottomFade, topFade: u.topFade };
    return {
      material: createMoteFieldMaterial(count, { ...u, length: u.height }, (lp, wp) => softBoxVolumeMask(lp, dims).mul(u.ambient).mul(u.reveal).mul(fogTransmittance(wp))),
    };
  },
});

export function DustField() {
  const count = Math.round(4000 * quality.moteScale);
  const { material, uniforms } = dustShader.use({ count });
  const ref = useRef<THREE.Sprite | null>(null);
  useLayoutEffect(() => (ref.current ? registerProbeHidden(ref.current) : undefined), []);
  useFrame(() => {
    uniforms.reveal.value = revealTrack.live.dust;
  });
  return <sprite ref={ref} count={count} frustumCulled={false} material={material} renderOrder={1} />;
}

const fogLampShader = defineShaderMaterial({
  id: "fogLamp",
  name: "Fog Lamp",
  uniforms: withDefaults(
    {
      color: { kind: "color", label: "Color" },
      intensity: { kind: "number", min: 0, max: 5, step: 0.01, label: "Intensity" },
      radius: { kind: "number", min: 0.1, max: 20, step: 0.1, label: "Core Radius" },
      range: { kind: "number", min: 1, max: 60, step: 0.5, label: "Range" },
      forward: { kind: "number", min: 0, max: 1, step: 0.01, label: "Dust Forward Scatter" },
      ...MOTE_UNIFORM_DEFS,
    },
    {
      color: "#cad6e8",
      intensity: 0.45,
      radius: 2.6,
      range: 8.5,
      forward: 0.8,
      moteIntensity: 7,
      moteGlow: 2.6,
      moteSizeMin: 0.068,
      moteSizeMax: 0.03,
      moteFall: 0.02,
      moteWander: 0.3,
      moteWanderSpeed: 0.2,
      moteSparkle: 0.5,
      moteNearFade: 3,
    }
  ),
  material(u, { moteCount }: { moteCount: number }) {
    const span = u.range.mul(2);
    return {
      material: createMoteFieldMaterial(moteCount, { ...u, width: span, depth: span, length: span }, (_lp, wp) =>
        lampScatterDecay(wp).mul(u.intensity).mul(fogTransmittance(wp))
      ),
    };
  },
});

function isHierarchyVisible(obj: THREE.Object3D | null) {
  for (let p = obj; p !== null; p = p.parent) if (!p.visible) return false;
  return true;
}

export function FogLamp() {
  const moteCount = Math.round(800 * quality.moteScale);
  const { material, uniforms } = fogLampShader.use({ moteCount });
  const groupRef = useRef<THREE.Group | null>(null);
  const spriteRef = useRef<THREE.Sprite | null>(null);

  useLayoutEffect(() => (spriteRef.current ? registerProbeHidden(spriteRef.current) : undefined), []);
  useEffect(() => () => {
    FOG_UNIFORMS.glowIntensity.value = 0;
  }, []);

  useFrame(() => {
    const g = groupRef.current;
    if (!g) return;
    g.getWorldPosition(FOG_UNIFORMS.glowPosition.value);
    FOG_UNIFORMS.glowColor.value.copy(uniforms.color.value);
    FOG_UNIFORMS.glowIntensity.value = isHierarchyVisible(g) ? uniforms.intensity.value : 0;
    FOG_UNIFORMS.glowRadius.value = uniforms.radius.value;
    FOG_UNIFORMS.glowRange.value = uniforms.range.value;
    if (spriteRef.current) spriteRef.current.position.y = -uniforms.range.value;
  });

  return (
    <group ref={groupRef}>
      <sprite ref={spriteRef} count={moteCount} frustumCulled={false} material={material} renderOrder={4} />
    </group>
  );
}

const SHAFT_STEPS = quality.shaftSteps;
const lightShaftShader = defineShaderMaterial({
  id: "lightShaft",
  name: "Light Shafts",
  uniforms: withDefaults(
    {
      color: { kind: "color", label: "Color" },
      intensity: { kind: "number", min: 0, max: 10, step: 0.01, label: "Intensity" },
      density: { kind: "number", min: 0, max: 1, step: 0.001, label: "Density" },
      glow: { kind: "number", min: 0, max: 3, step: 0.01, label: "Glow" },
      forward: { kind: "number", min: 0, max: 1, step: 0.01, label: "Forward Scatter" },
      width: { kind: "number", min: 0.1, max: 40, step: 0.1, label: "Width" },
      depth: { kind: "number", min: 0.1, max: 40, step: 0.1, label: "Depth" },
      length: { kind: "number", min: 1, max: 120, step: 0.5, label: "Length" },
      softness: { kind: "number", min: 0.01, max: 1, step: 0.01, label: "Edge Softness" },
      bottomFade: { kind: "number", min: 0, max: 20, step: 0.1, label: "Bottom Fade" },
      topFade: { kind: "number", min: 0, max: 60, step: 0.5, label: "Top Fade" },
      noiseScale: { kind: "number", min: 0.01, max: 3, step: 0.01, label: "Streak Scale" },
      noiseStretch: { kind: "number", min: 1, max: 60, step: 0.5, label: "Streak Stretch" },
      noiseSpeed: { kind: "number", min: 0, max: 0.5, step: 0.005, label: "Streak Speed" },
      noiseAmount: { kind: "number", min: 0, max: 1, step: 0.01, label: "Streak Amount" },
      ...MOTE_UNIFORM_DEFS,
      reveal: { kind: "number", min: 0, max: 1, step: 0.01, label: "Reveal" },
    },
    {
      color: "#9fb6d9",
      intensity: 0.34,
      density: 0.036,
      glow: 0.35,
      forward: 0,
      width: 4,
      depth: 19.8,
      length: 45,
      softness: 0.6,
      bottomFade: 9.5,
      topFade: 15,
      noiseScale: 0.35,
      noiseStretch: 12,
      noiseSpeed: 0.04,
      noiseAmount: 0.75,
      moteIntensity: 1.5,
      moteGlow: 0.6,
      moteSizeMin: 0.01,
      moteSizeMax: 0.035,
      moteFall: 0.04,
      moteWander: 0.35,
      moteWanderSpeed: 0.15,
      moteSparkle: 0.6,
      moteNearFade: 2,
      reveal: 1,
    }
  ),
  material(u, { moteCount }: { moteCount: number }) {
    const halfDims = vec3(u.width.mul(0.5), u.length, u.depth.mul(0.5));
    const scaledPos = vec3(positionLocal.x.mul(u.width), positionLocal.y.mul(u.length), positionLocal.z.mul(u.depth));
    const farVary = scaledPos.toVarying();

    const shaftCol = Fn(() => {
      const eyeLocal = modelWorldMatrix.inverse().mul(vec4(cameraPosition, 1)).xyz.toVar();
      const ray = farVary.sub(eyeLocal).normalize().toVar();
      const invRay = vec3(1).div(ray.add(vec3(1e-6)));
      const tA = vec3(halfDims.x.negate(), 0, halfDims.z.negate()).sub(eyeLocal).mul(invRay);
      const tB = halfDims.sub(eyeLocal).mul(invRay);
      const tMinV = min(tA, tB);
      const tMaxV = max(tA, tB);
      const tEnter = max(max(tMinV.x, tMinV.y), max(tMinV.z, 0));
      const stepLen = max(min(min(tMaxV.x, tMaxV.y), tMaxV.z).sub(tEnter), 0).div(SHAFT_STEPS);
      const zStart = (cameraViewMatrix as any).mul(vec4(eyeLocal.add(ray.mul(tEnter)), 1)).z;
      const zStep = (cameraViewMatrix as any).mul(vec4(ray, 0)).z.mul(stepLen);
      const sceneZ = positionView.z; // Fallback depth comparison without separate lowres pass
      const depthTex = viewportDepthTexture().x;
      void depthTex;
      const jitter = interleavedGradientNoise(screenCoordinate.xy);
      const tScroll = time.mul(u.noiseSpeed);
      const accum = float(0).toVar();

      Loop(SHAFT_STEPS, ({ i }: { i: any }) => {
        const fi = float(i).add(jitter);
        const pt = eyeLocal.add(ray.mul(tEnter.add(stepLen.mul(fi))));
        const sUV = vec2(pt.x, pt.z).mul(u.noiseScale).add(vec2(pt.y.mul(u.noiseScale).div(u.noiseStretch), tScroll));
        const streak = mix(float(1), texture(sharedNoiseTex, sUV).level(float(0)).r.mul(2), u.noiseAmount);
        const occ = step(zStart.add(zStep.mul(fi)), sceneZ);
        accum.addAssign(softBoxVolumeMask(pt, u).mul(streak).mul(mix(float(1), occ, 0.35)));
      });

      const worldStep = length(modelWorldMatrix.mul(vec4(ray, 0)).xyz).mul(stepLen);
      const alpha = float(1).sub(exp(accum.mul(worldStep).mul(u.density).negate()));
      const upAlign = pow(max(ray.y, 0), 6);
      const fwdScatter = mix(float(1), float(0.25).add(upAlign.mul(3)), u.forward);
      return vec4(u.color.rgb.mul(u.intensity).mul(fwdScatter), alpha);
    })().mul(u.reveal);

    const mat = new THREE.MeshBasicNodeMaterial({
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      fog: false,
      side: THREE.BackSide,
      transparent: true,
    });
    mat.positionNode = scaledPos;
    mat.colorNode = shaftCol;
    mat.mrtNode = mrt({ emissive: shaftCol.rgb.mul(shaftCol.a).mul(u.glow) });

    return {
      material: mat,
      extras: {
        motes: createMoteFieldMaterial(moteCount, u, (lp) => softBoxVolumeMask(lp, u).mul(u.reveal)),
      },
    };
  },
});

const UP_AXIS = new THREE.Vector3(0, 1, 0);

export function LightShafts() {
  if (!quality.shafts) return null;
  return <LightShaftsInner />;
}

function LightShaftsInner() {
  const moteCount = Math.round(1500 * quality.moteScale);
  const { material, extras, uniforms } = lightShaftShader.use({ moteCount });
  const { sunAzimuth, sunElevation } = environmentControls.use();
  const groupRef = useRef<THREE.Group | null>(null);
  const geo = useMemo(() => new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), []);
  useEffect(() => () => geo.dispose(), [geo]);
  useLayoutEffect(() => (groupRef.current ? registerProbeHidden(groupRef.current) : undefined), []);

  const quat = useMemo(() => new THREE.Quaternion().setFromUnitVectors(UP_AXIS, sunDirection(sunElevation, sunAzimuth)), [sunAzimuth, sunElevation]);

  useFrame(() => {
    const r = revealTrack.live;
    uniforms.reveal.value = r.shafts * r.viewShafts * r.aboutShafts;
  });

  return (
    <group ref={groupRef} quaternion={quat}>
      <mesh geometry={geo} material={material} frustumCulled={false} renderOrder={3} />
      <sprite count={moteCount} frustumCulled={false} material={extras.motes} renderOrder={4} />
    </group>
  );
}

const mistShader = defineShaderMaterial({
  id: "mist",
  name: "Mist",
  uniforms: withDefaults(
    {
      color: { kind: "color", label: "Color" },
      ambient: { kind: "number", min: 0, max: 4, step: 0.01, label: "Ambient" },
      opacity: { kind: "number", min: 0, max: 1, step: 0.005, label: "Opacity" },
      lampResponse: { kind: "number", min: 0, max: 10, step: 0.01, label: "Lamp Response" },
      width: { kind: "number", min: 1, max: 150, step: 0.5, label: "Width" },
      depth: { kind: "number", min: 1, max: 150, step: 0.5, label: "Depth" },
      height: { kind: "number", min: 0.1, max: 20, step: 0.1, label: "Height" },
      softness: { kind: "number", min: 0.01, max: 1, step: 0.01, label: "Edge Softness" },
      sizeMin: { kind: "number", min: 0.2, max: 20, step: 0.1, label: "Size Min" },
      sizeMax: { kind: "number", min: 0.2, max: 30, step: 0.1, label: "Size Max" },
      driftDirection: { kind: "number", min: 0, max: 360, step: 1, label: "Drift Direction" },
      driftSpeed: { kind: "number", min: 0, max: 2, step: 0.005, label: "Drift Speed" },
      spin: { kind: "number", min: 0, max: 0.5, step: 0.001, label: "Spin" },
      evolve: { kind: "number", min: 0, max: 0.3, step: 0.001, label: "Evolve" },
      coverage: { kind: "number", min: 0, max: 1, step: 0.01, label: "Coverage" },
      billowSoftness: { kind: "number", min: 0.01, max: 1, step: 0.01, label: "Billow Softness" },
      softDepth: { kind: "number", min: 0.05, max: 10, step: 0.05, label: "Soft Depth" },
      nearFade: { kind: "number", min: 0, max: 30, step: 0.1, label: "Near Fade" },
    },
    {
      color: "#5a6b80",
      ambient: 1,
      opacity: 0.12,
      lampResponse: 1.5,
      width: 30,
      depth: 30,
      height: 3,
      softness: 0.4,
      sizeMin: 3,
      sizeMax: 7,
      driftDirection: 30,
      driftSpeed: 0.15,
      spin: 0.03,
      evolve: 0.02,
      coverage: 0.55,
      billowSoftness: 0.35,
      softDepth: 1.5,
      nearFade: 4,
    }
  ),
  material(u, { count, revealUniform }: { count: number; revealUniform: any }) {
    const seeds = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) seeds.set([Math.random() - 0.5, Math.random(), Math.random() - 0.5], i * 3);
    const seedAttr = instancedBufferAttribute(new THREE.InstancedBufferAttribute(seeds, 3), "vec3");
    const spd = hash(instanceIndex.add(3)).mul(0.6).add(0.7);
    const ang = u.driftDirection.mul(Math.PI / 180);
    const drift = time.mul(u.driftSpeed).mul(spd);
    const lx = fract(seedAttr.x.add(0.5).add(cos(ang).mul(drift).div(u.width))).sub(0.5);
    const lz = fract(seedAttr.z.add(0.5).add(sin(ang).mul(drift).div(u.depth))).sub(0.5);
    const lPos = vec3(lx.mul(u.width), seedAttr.y.mul(seedAttr.y).mul(u.height), lz.mul(u.depth));
    const wPos = modelWorldMatrix.mul(vec4(lPos, 1)).xyz;
    const uvShift = vec2(hash(instanceIndex.add(7)), hash(instanceIndex.add(11))).mul(10);
    const ev = time.mul(u.evolve);
    const q = uv().sub(0.5);
    const n1 = texture(sharedNoiseTex, q.mul(0.9).add(uvShift).add(vec2(ev, ev.mul(0.7)))).r;
    const n2 = texture(sharedNoiseTex, q.mul(2.1).sub(uvShift.mul(1.3)).sub(vec2(ev.mul(1.4), 0))).r;
    const billow = smoothstep(u.coverage.oneMinus(), u.coverage.oneMinus().add(u.billowSoftness), n1.mul(0.65).add(n2.mul(0.35)));
    const disc = pow(smoothstep(0.5, 0.05, length(q)), 1.5);
    const nearFade = smoothstep(u.nearFade.mul(0.4), max(u.nearFade, 0.001), positionView.z.negate());
    const boxMask = softBoxVolumeMask(lPos, {
      width: u.width,
      depth: u.depth,
      length: u.height,
      softness: u.softness,
      bottomFade: float(0),
      topFade: u.height.mul(0.5),
    })
      .mul(fogTransmittance(wPos))
      .toVarying();

    const alpha = disc.mul(billow).mul(nearFade).mul(boxMask).mul(u.opacity).mul(revealUniform);
    const lamp = lampScatterDecay(wPos).mul(FOG_UNIFORMS.glowIntensity).mul(u.lampResponse);
    const col = u.color.rgb.mul(u.ambient).add(FOG_UNIFORMS.glowColor.rgb.mul(lamp));

    const mat = new THREE.SpriteNodeMaterial({ blending: THREE.NormalBlending, depthWrite: false, transparent: true });
    mat.sizeAttenuation = true;
    mat.positionNode = lPos;
    mat.scaleNode = mix(u.sizeMin, u.sizeMax, hash(instanceIndex.add(19)));
    mat.rotationNode = hash(instanceIndex.add(23)).mul(6.283).add(time.mul(u.spin).mul(6.283).mul(hash(instanceIndex.add(29)).sub(0.5).mul(2)));
    mat.colorNode = vec4(col, alpha);
    return { material: mat };
  },
});

export function MistField() {
  const count = Math.round(70 * quality.moteScale * quality.mistScale);
  const mistReveal = useMemo(() => uniform(1), []);
  const { material } = mistShader.use({ count, revealUniform: mistReveal });
  const ref = useRef<THREE.Sprite | null>(null);
  useLayoutEffect(() => (ref.current ? registerProbeHidden(ref.current) : undefined), []);

  useFrame(() => {
    const a = revealTrack.live.aboutMist;
    mistReveal.value = a;
    if (ref.current) ref.current.visible = a > 0;
  });

  return <sprite ref={ref} count={count} frustumCulled={false} material={material} renderOrder={2} />;
}

const ZONE_UNIFORM_DEFS = {
  zoneEnabled: { kind: "boolean" as const, label: "Zone Enabled" },
  zoneScale: { kind: "number" as const, min: 0.005, max: 0.5, step: 0.005, label: "Zone Scale" },
  zoneSpeed: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Zone Speed" },
  zoneDetail: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Zone Detail" },
  zoneThreshold: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Zone Threshold" },
  zoneEdge: { kind: "number" as const, min: 0.01, max: 0.5, step: 0.01, label: "Zone Edge" },
  zoneFloor: { kind: "number" as const, min: 0, max: 1, step: 0.01, label: "Zone Floor" },
  zonePeak: { kind: "number" as const, min: 0, max: 3, step: 0.01, label: "Zone Peak" },
};

const latticeShader = defineShaderMaterial({
  id: "lattice",
  name: "Lattice",
  uniforms: withDefaults(
    {
      lineColor: { kind: "color", label: "Line Color" },
      lineOpacity: { kind: "number", min: 0, max: 2, step: 0.01, label: "Line Opacity" },
      glow: { kind: "number", min: 0, max: 5, step: 0.01, label: "Glow" },
      density: { kind: "number", min: 0, max: 1, step: 0.01, label: "Density" },
      variation: { kind: "number", min: 0, max: 1, step: 0.01, label: "Variation" },
      twinkleAmount: { kind: "number", min: 0, max: 1, step: 0.01, label: "Twinkle Amount" },
      twinkleSpeed: { kind: "number", min: 0, max: 5, step: 0.01, label: "Twinkle Speed" },
      fadeNear: { kind: "number", min: 0, max: 60, step: 0.5, label: "Fade Near" },
      fadeFar: { kind: "number", min: 10, max: 400, step: 1, label: "Fade Far" },
      ...ZONE_UNIFORM_DEFS,
      reveal: { kind: "number", min: 0, max: 1, step: 0.01, label: "Reveal" },
    },
    {
      lineColor: "#c8d6de",
      lineOpacity: 1.35,
      glow: 0.93,
      density: 0.86,
      variation: 0.7,
      twinkleAmount: 0.45,
      twinkleSpeed: 1.68,
      fadeNear: 38,
      fadeFar: 385,
      zoneEnabled: true,
      zoneScale: 0.055,
      zoneSpeed: 0.2,
      zoneDetail: 0.5,
      zoneThreshold: 0.45,
      zoneEdge: 0.3,
      zoneFloor: 0.35,
      zonePeak: 0,
      reveal: 1,
    }
  ),
  material(u) {
    const rAttr = attribute("aRandom", "float");
    const keep = step(rAttr, u.density);
    const bright = mix(u.variation.oneMinus(), float(1), rAttr);
    const tw = mix(u.twinkleAmount.oneMinus(), float(1), sin(time.mul(u.twinkleSpeed).add(rAttr.mul(Math.PI * 2))).mul(0.5).add(0.5));
    const vDist = length(positionView);
    const fade = smoothstep(0, max(u.fadeNear, float(0.001)), vDist).mul(smoothstep(u.fadeFar.mul(0.5), u.fadeFar, vDist).oneMinus());
    const zn = zoneNoiseNode(u, vec2(positionLocal.x, positionLocal.z), float(1));
    const alpha = clamp(u.lineOpacity.mul(keep).mul(bright).mul(tw).mul(fade).mul(zn).mul(u.reveal).mul(fogTransmittance()), 0, 1);

    const mat = new THREE.LineBasicNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true });
    mat.colorNode = vec4(u.lineColor.rgb.mul(alpha), alpha);
    mat.mrtNode = mrt({ emissive: u.lineColor.rgb.mul(alpha).mul(u.glow) });
    return { material: mat };
  },
});

export function Lattice() {
  const { material, uniforms } = latticeShader.use();
  const ref = useRef<THREE.LineSegments | null>(null);
  useLayoutEffect(() => (ref.current ? registerProbeHidden(ref.current) : undefined), []);

  const geo = useMemo(() => {
    const size: [number, number, number] = [260, 40, 260];
    const cell = typeof quality.latticeCell === "number" ? [quality.latticeCell, quality.latticeCell, quality.latticeCell] : quality.latticeCell;
    const counts = size.map((s, idx) => Math.max(1, Math.round(s / cell[idx])));
    const half = size.map((s) => s / 2);
    const verts: number[] = [];
    const rands: number[] = [];
    const rng = (i: number) => {
      const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
      return s - Math.floor(s);
    };
    const coord = (axis: number, k: number) => -half[axis] + (size[axis] * k) / counts[axis];
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3;
      const c = (a + 2) % 3;
      for (let i = 0; i <= counts[b]; i++) {
        for (let j = 0; j <= counts[c]; j++) {
          const p0 = [0, 0, 0];
          p0[b] = coord(b, i);
          p0[c] = coord(c, j);
          const p1 = [...p0];
          p0[a] = -half[a];
          p1[a] = half[a];
          verts.push(...p0, ...p1);
          const r = rng(verts.length);
          rands.push(r, r);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(verts), 3));
    g.setAttribute("aRandom", new THREE.BufferAttribute(new Float32Array(rands), 1));
    return g;
  }, []);

  useEffect(() => () => geo.dispose(), [geo]);
  useFrame(() => {
    uniforms.reveal.value = revealTrack.live.lattice * revealTrack.live.aboutLattice;
  });

  return <lineSegments ref={ref} geometry={geo} material={material} position={[0, 20, 10]} />;
}

export const roomControls = defineControls({
  id: "room",
  name: "Room",
  controls: withDefaults(
    {
      ceilingHeight: { kind: "number", min: 2, max: 80, step: 0.1, label: "Ceiling Height" },
      floorY: { kind: "number", min: -2, max: 2, step: 0.01, label: "Floor Y" },
      planeSize: { kind: "number", min: 50, max: 1500, step: 10, label: "Plane Size" },
    },
    { ceilingHeight: 25.9, floorY: -0.01, planeSize: 400 }
  ),
});

function createGridShader(id: string, name: string, defaults: Record<string, any>, reflective: boolean) {
  return defineShaderMaterial({
    id,
    name,
    uniforms: withDefaults(
      {
        groundColor: { kind: "color", label: "Ground Color" },
        lineColor: { kind: "color", label: "Line Color" },
        squareColor: { kind: "color", label: "Square Color" },
        groundOpacity: { kind: "number", min: 0, max: 1, step: 0.01, label: "Ground Opacity" },
        lineOpacity: { kind: "number", min: 0, max: 1, step: 0.01, label: "Line Opacity" },
        squareOpacity: { kind: "number", min: 0, max: 3, step: 0.01, label: "Square Opacity" },
        scale: { kind: "number", min: 0.1, max: 10, step: 0.1, label: "Scale" },
        lineDensity: { kind: "number", min: 0.1, max: 20, step: 0.1, label: "Line Density" },
        lineThickness: { kind: "number", min: 0.001, max: 0.2, step: 0.001, label: "Line Thickness" },
        squareDensity: { kind: "number", min: 0.1, max: 20, step: 0.1, label: "Square Density" },
        squareSize: { kind: "number", min: 0.001, max: 0.5, step: 0.001, label: "Square Size" },
        scanSpeed: { kind: "number", min: 0, max: 2, step: 0.01, label: "Scan Speed" },
        scanFrequency: { kind: "number", min: 0.005, max: 0.5, step: 0.005, label: "Scan Frequency" },
        scanSharpness: { kind: "number", min: 1, max: 12, step: 0.1, label: "Scan Sharpness" },
        scanFloor: { kind: "number", min: 0, max: 1, step: 0.01, label: "Scan Floor" },
        scanPeak: { kind: "number", min: 0, max: 3, step: 0.01, label: "Scan Peak" },
        ...ZONE_UNIFORM_DEFS,
        reflection: { kind: "number", min: 0, max: 4, step: 0.01, label: "Reflection" },
        reflectionOpacity: { kind: "number", min: 0, max: 1, step: 0.01, label: "Reflection Opacity" },
        reflectionDepth: { kind: "number", min: 0.9, max: 1, step: 0.001, label: "Reflection Depth" },
        patternGlow: { kind: "number", min: 0, max: 5, step: 0.01, label: "Pattern Glow" },
        reveal: { kind: "number", min: 0, max: 1, step: 0.01, label: "Reveal" },
      },
      defaults
    ),
    material(u) {
      let refl: any;
      if (reflective) {
        refl = reflector({ bounces: false, depth: true, resolutionScale: quality.reflectionResolution });
        refl.target.rotateX(-Math.PI / 2);
        const rNode = refl.reflector;
        const origGet = rNode.getRenderTarget.bind(rNode);
        rNode.getRenderTarget = (arg: any) => {
          const rt = origGet(arg);
          rt.texture.name = "output";
          return rt;
        };
        warmup.addReflector(refl, "frame");
      }

      const p = vec2(positionLocal.x, positionLocal.z);
      const sqUv = p.mul(u.squareDensity).mul(u.scale);
      const sqFw = max(dFdx(sqUv.x).abs().add(dFdy(sqUv.x).abs()), dFdx(sqUv.y).abs().add(dFdy(sqUv.y).abs()));
      const sqCell = fract(sqUv).sub(0.5);
      const sq = aaLine(max(abs(sqCell.x), abs(sqCell.y)), u.squareSize, sqFw, 2);

      const lnUv = p.mul(u.lineDensity).mul(u.scale);
      const lnFw = dFdx(lnUv).abs().add(dFdy(lnUv).abs());
      const lnCell = fract(lnUv).sub(0.5);
      const ln = max(aaLine(abs(lnCell.x), u.lineThickness, lnFw.x, 1), aaLine(abs(lnCell.y), u.lineThickness, lnFw.y, 1));

      const scan = sin(p.y.mul(u.scanFrequency).sub(time.mul(u.scanSpeed)).mul(Math.PI * 2)).mul(0.5).add(0.5);
      const scanMul = mix(u.scanFloor, u.scanPeak, pow(scan, u.scanSharpness));
      const zn = zoneNoiseNode(u, p, u.scale);
      const lineInt = ln.mul(u.lineOpacity).mul(clamp(scanMul, 0.5, 1.5)).mul(clamp(zn, 0.5, 1.5));
      const sqInt = sq.mul(u.squareOpacity).mul(scanMul).mul(zn);

      let bgCol: any = u.groundColor.rgb;
      let bgAlpha: any = undefined;
      if (refl) {
        const depth = refl.getDepthNode().r;
        const blurred = hashBlurNode(refl, 0.005, 45);
        const mask = clamp(blurred.a.mul(depth), 0, 0.1);
        bgCol = mix(refl.rgb, blurred.rgb, mask).mul(u.reflection).add(u.groundColor);
        bgAlpha = smoothstep(u.reflectionDepth, float(1), depth).oneMinus().mul(u.reflectionOpacity);
      }

      const rgb = mix(mix(bgCol, u.lineColor, clamp(lineInt, 0, 1)), u.squareColor, clamp(sqInt, 0, 1));
      const patternVis = max(lineInt, sqInt);
      const baseAlpha = bgAlpha ? max(u.groundOpacity, bgAlpha) : u.groundOpacity;
      const revealCut = roomRevealCombined(positionWorld).oneMinus().mul(u.reveal);
      const finalAlpha = clamp(max(baseAlpha, patternVis), 0, 1).mul(revealCut);

      const mat = new THREE.MeshBasicNodeMaterial({ blending: THREE.NormalBlending, depthWrite: false, side: THREE.DoubleSide, transparent: true });
      mat.colorNode = vec4(rgb, finalAlpha);
      mat.mrtNode = mrt({ emissive: u.lineColor.mul(lineInt).add(u.squareColor.mul(sqInt)).mul(u.patternGlow).mul(revealCut) });

      let reflectFn: any;
      if (refl) {
        const origBefore = refl.reflector.updateBefore.bind(refl.reflector);
        refl.reflector.updateBefore = () => undefined;
        reflectFn = (renderer: any, scene: THREE.Scene, camera: THREE.Camera) => {
          withProbeHidden(() => origBefore({ renderer, scene, camera, material: mat }));
        };
      }
      return { material: mat, extras: { target: refl?.target, reflect: reflectFn } };
    },
  });
}

const floorGridShader = createGridShader(
  "grid",
  "Grid (floor)",
  {
    groundColor: "#ACA8CC",
    lineColor: "#BBC4D3",
    squareColor: "#d6e2f2",
    groundOpacity: 0,
    lineOpacity: 0.22,
    squareOpacity: 1.2,
    scale: 0.8,
    lineDensity: 0.1,
    lineThickness: 0.004,
    squareDensity: 6,
    squareSize: 0.1,
    scanSpeed: 0.02,
    scanFrequency: 0.025,
    scanSharpness: 6.9,
    scanFloor: 0.45,
    scanPeak: 1.14,
    zoneEnabled: true,
    zoneScale: 0.225,
    zoneSpeed: 0.5,
    zoneDetail: 0.79,
    zoneThreshold: 0.71,
    zoneEdge: 0.4,
    zoneFloor: 0.02,
    zonePeak: 2.6,
    reflection: 4,
    reflectionOpacity: 0.01,
    reflectionDepth: 0.9,
    patternGlow: 3,
    reveal: 1,
  },
  Boolean(quality.reflection && !quality.reflectionHold)
);

const ceilingGridShader = createGridShader(
  "ceiling",
  "Grid (ceiling)",
  {
    groundColor: "#ACA8CC",
    lineColor: "#BBC4D3",
    squareColor: "#d6e2f2",
    groundOpacity: 0,
    lineOpacity: 0.4,
    squareOpacity: 0.8,
    scale: 0.8,
    lineDensity: 0.4,
    lineThickness: 0.004,
    squareDensity: 4,
    squareSize: 0.1,
    scanSpeed: 0.11,
    scanFrequency: 0.01,
    scanSharpness: 1,
    scanFloor: 0.46,
    scanPeak: 2.23,
    zoneEnabled: true,
    zoneScale: 0.17,
    zoneSpeed: 0.32,
    zoneDetail: 0.79,
    zoneThreshold: 0.84,
    zoneEdge: 0.5,
    zoneFloor: 0.07,
    zonePeak: 3,
    reflection: 0,
    reflectionOpacity: 0,
    reflectionDepth: 0.999,
    patternGlow: 1.6,
    reveal: 1,
  },
  false
);

export function BlueprintGrid({ ceiling = false }: { ceiling?: boolean }) {
  const { material, extras, uniforms } = (ceiling ? ceilingGridShader : floorGridShader).use();
  const room = roomControls.use();
  const gl = useThree((s) => s.gl);
  const meshRef = useRef<THREE.Mesh | null>(null);
  useLayoutEffect(() => (meshRef.current ? registerProbeHidden(meshRef.current) : undefined), []);

  useFrame(() => {
    const r = revealTrack.live;
    const fg = quality.aboutForeground ? r.aboutSurface : 1;
    uniforms.reveal.value = r.grid * r.aboutGrid * fg;
    if (meshRef.current) meshRef.current.visible = r.waveSurface * r.aboutSurface < 1 && fg > 0;
  });

  useFrame(({ scene, camera }) => {
    if (extras.reflect && warmup.ready && meshRef.current?.visible) {
      extras.reflect(gl, scene, camera);
    }
  }, 1);

  const geo = useMemo(() => new THREE.PlaneGeometry(room.planeSize, room.planeSize, 1, 1).rotateX(-Math.PI / 2), [room.planeSize]);
  useEffect(() => () => geo.dispose(), [geo]);
  const pos: [number, number, number] = [0, ceiling ? room.ceilingHeight : room.floorY, 0];

  return (
    <>
      {extras.target && <primitive object={extras.target} position={pos} />}
      <mesh ref={meshRef} geometry={geo} material={material} position={pos} renderOrder={-1} />
    </>
  );
}
