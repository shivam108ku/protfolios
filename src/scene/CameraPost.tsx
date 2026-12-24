import { useCallback, useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import {
  add,
  bitXor,
  clamp,
  emissive,
  float,
  floor,
  Fn,
  fract,
  hash,
  If,
  length,
  log2,
  luminance,
  max,
  min,
  mix,
  mrt,
  output,
  pow,
  screenCoordinate,
  screenSize,
  screenUV,
  smoothstep,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  time,
  toneMapping,
  uint,
  uniformArray,
  vec2,
  vec3,
  vec4,
  velocity,
} from "three/tsl";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { traa } from "three/examples/jsm/tsl/display/TRAANode.js";
import { fxaa } from "three/examples/jsm/tsl/display/FXAANode.js";
import {
  createTimeline,
  EASE,
  prefersReducedMotion,
  trackTimeline,
  useSceneTimeline,
  type GripChannel,
} from "../motion/ui";
import {
  aboutViewControls,
  cameraControls,
  cameraTrack,
  chamberLayoutControls,
  chamberTrack,
  defineControls,
  diffTrackProps,
  environmentControls,
  getOpenLandingMs,
  projectOpenControls,
  revealControls,
  revealTrack,
  sceneTracks,
  skyTrack,
  useControlValues,
  withDefaults,
} from "../state/controls";
import { releaseHomeReturn, scheduleOnHomeReady } from "../state/marks";
import { useCurrentView, useIsOpen, selectProjectIndex, useProjectIndex } from "../state/navigation";
import { isWireOnly, quality, runtimeStore, useQualityValue, warmup } from "../state/quality";
import { computeChamberDimensions, curtainTransitionBus } from "./Chamber";
import {
  atriumWorldBox,
  defineShaderMaterial,
  hasTrailGrid,
  PROJECT_MOOD_UNIFORMS,
  SWEEP_UNIFORMS,
  TRAIL_COMPUTE_PASSES,
  TRAIL_UNIFORMS,
  trailSmokeOverlay,
  treeWorldBox,
  waveControls,
  WAVE_UNIFORMS,
} from "./nodes";

// ---------------------------------------------------------------------------
// 1. Camera Rig + Camera Magnet (Pointer Parallax)
// ---------------------------------------------------------------------------
const WIDE_ASPECT = 16 / 9;
const MIN_ASPECT = 9 / 19.5;
function evalAdaptiveFov(baseFov: number, aspect: number, narrowLens: number) {
  if (aspect >= WIDE_ASPECT || narrowLens <= 0) return baseFov;
  const halfTan = Math.tan((baseFov * Math.PI) / 360) * Math.pow(WIDE_ASPECT / Math.max(aspect, MIN_ASPECT), narrowLens);
  return (Math.atan(halfTan) * 360) / Math.PI;
}

const MAGNET_AXIS_UP = new THREE.Vector3(0, 1, 0);
const MAGNET_AXIS_FWD = new THREE.Vector3(0, 0, 1);

function shapeEdgeResponse(v: number, edge: number) {
  const c = Math.min(1, Math.max(-1, v));
  return c * (1 - edge + edge * c * c);
}

function useCameraMagnet(cfg: {
  enabled: boolean;
  yaw: number;
  pitch: number;
  bank: number;
  swing: number;
  edge: number;
  damping: number;
}) {
  const domElement = useThree((s) => (s.gl as any).domElement as HTMLElement);
  const st = useMemo(
    () => ({
      goalX: 0,
      goalY: 0,
      x: 0,
      y: 0,
      swing: 0,
      hasBase: false,
      basePos: new THREE.Vector3(),
      baseQuat: new THREE.Quaternion(),
      lastPos: new THREE.Vector3(),
      lastQuat: new THREE.Quaternion(),
      dir: new THREE.Vector3(),
      right: new THREE.Vector3(),
      pivot: new THREE.Vector3(),
      pivotGoal: new THREE.Vector3(),
      pivotInit: false,
      qYaw: new THREE.Quaternion(),
      qPitch: new THREE.Quaternion(),
      qRoll: new THREE.Quaternion(),
      delta: new THREE.Quaternion(),
      tmp: new THREE.Vector3(),
    }),
    []
  );

  useEffect(() => {
    if (prefersReducedMotion()) return;
    let rect = { left: 0, top: 0, width: 1, height: 1 };
    const syncRect = () => {
      const r = domElement.getBoundingClientRect();
      rect = { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height) };
    };
    syncRect();
    const ro = new ResizeObserver(syncRect);
    ro.observe(domElement);
    window.addEventListener("resize", syncRect, { passive: true });
    const onMove = (e: PointerEvent) => {
      st.goalX = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
      st.goalY = Math.max(-1, Math.min(1, 1 - ((e.clientY - rect.top) / rect.height) * 2));
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        st.goalX = 0;
        st.goalY = 0;
      }
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", onUp, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", syncRect);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [domElement, st]);

  useFrame((state, dt) => {
    const cam = state.camera;
    if (!cfg.enabled) {
      st.hasBase = false;
      st.pivotInit = false;
      st.x = 0;
      st.y = 0;
      st.swing = 0;
      return;
    }
    if (!st.hasBase || !cam.position.equals(st.lastPos) || !cam.quaternion.equals(st.lastQuat)) {
      st.basePos.copy(cam.position);
      st.baseQuat.copy(cam.quaternion);
      st.hasBase = true;
    }
    const alpha = 1 - Math.exp(-cfg.damping * dt);
    const prevX = st.x;
    st.x += (st.goalX - st.x) * alpha;
    st.y += (st.goalY - st.y) * alpha;
    const vx = (st.x - prevX) / Math.max(dt, 0.001);
    st.swing += (Math.tanh(vx / 2) - st.swing) * alpha;

    const ex = shapeEdgeResponse(st.x, cfg.edge);
    const ey = shapeEdgeResponse(st.y, cfg.edge);

    st.dir.set(0, 0, -1).applyQuaternion(st.baseQuat);
    st.pivotGoal.copy(st.dir).multiplyScalar(st.basePos.length() || 1).add(st.basePos);
    if (st.pivotInit) st.pivot.lerp(st.pivotGoal, alpha);
    else {
      st.pivot.copy(st.pivotGoal);
      st.pivotInit = true;
    }

    st.right.set(1, 0, 0).applyQuaternion(st.baseQuat);
    st.qYaw.setFromAxisAngle(MAGNET_AXIS_UP, ex * cfg.yaw);
    st.qPitch.setFromAxisAngle(st.right, -ey * cfg.pitch);
    st.delta.copy(st.qYaw).multiply(st.qPitch);
    st.qRoll.setFromAxisAngle(MAGNET_AXIS_FWD, ex * cfg.bank + st.swing * cfg.swing);

    st.tmp.copy(st.basePos).sub(st.pivot).applyQuaternion(st.delta).add(st.pivot);
    cam.position.copy(st.tmp);
    cam.quaternion.copy(st.delta).multiply(st.baseQuat).multiply(st.qRoll);
    st.lastPos.copy(cam.position);
    st.lastQuat.copy(cam.quaternion);
  });
}

const pushVec = new THREE.Vector3();

export function CameraRig() {
  const cam = useThree((s) => s.camera as THREE.PerspectiveCamera);
  const size = useThree((s) => s.size);
  const cfg = cameraControls.use();

  useEffect(() => {
    cameraTrack.publish(cfg);
  }, [cfg]);

  useEffect(() => {
    if ((cam as THREE.PerspectiveCamera).isPerspectiveCamera) {
      cam.near = cfg.near;
      cam.far = cfg.far;
      cam.updateProjectionMatrix();
    }
  }, [cam, cfg.far, cfg.near]);

  useEffect(() => {
    if (!(cam as THREE.PerspectiveCamera).isPerspectiveCamera) return;
    if (cfg.shiftY === 0) {
      cam.clearViewOffset();
      return;
    }
    cam.setViewOffset(size.width, size.height, 0, -cfg.shiftY * Math.max(size.width, size.height), size.width, size.height);
  }, [cam, cfg.shiftY, size]);

  useFrame(() => {
    if (cfg.orbitControls) return;
    const live = cameraTrack.live;
    const rev = revealTrack.live;
    cam.position.set(live.positionX, live.positionY, live.positionZ);
    if (rev.viewPush > 0) {
      pushVec.set(live.targetX, live.targetY, live.targetZ).sub(cam.position);
      const len = pushVec.length();
      cam.position.addScaledVector(pushVec.normalize(), Math.min(rev.viewPush, len * 0.9));
    }
    cam.position.x += rev.aboutEyeX;
    cam.position.y += rev.aboutEyeY;
    cam.position.z += rev.aboutEyeZ;
    cam.lookAt(live.targetX + rev.aboutAimX, live.targetY + rev.aboutAimY, live.targetZ + rev.aboutAimZ);

    const nextFov = evalAdaptiveFov(live.fov + rev.aboutFov, size.width / Math.max(1, size.height), cfg.narrowLens);
    if ((cam as THREE.PerspectiveCamera).isPerspectiveCamera && cam.fov !== nextFov) {
      cam.fov = nextFov;
      cam.updateProjectionMatrix();
    }
  });

  useCameraMagnet({
    enabled: cfg.magnet && !cfg.orbitControls,
    yaw: THREE.MathUtils.degToRad(cfg.magnetYaw),
    pitch: THREE.MathUtils.degToRad(cfg.magnetPitch),
    bank: THREE.MathUtils.degToRad(cfg.magnetBank),
    swing: THREE.MathUtils.degToRad(cfg.magnetSwing),
    edge: cfg.magnetEdge,
    damping: cfg.magnetDamping,
  });

  return null;
}

// ---------------------------------------------------------------------------
// 2. Pointer Fluid Trail Pass
// ---------------------------------------------------------------------------
const trailControls = defineControls({
  id: "trail",
  name: "Trail",
  controls: withDefaults(
    {
      enabled: { kind: "boolean", label: "Enabled" },
      edges: { kind: "number", min: 0, max: 2, step: 0.01, label: "Edges" },
      edgeGlow: { kind: "number", min: 0, max: 4, step: 0.01, label: "Edge Glow" },
      edgesInAbout: { kind: "number", min: 0, max: 1, step: 0.01, label: "Edges in About" },
      pointsGlow: { kind: "number", min: 0, max: 4, step: 0.01, label: "Points Glow" },
      pointsSwell: { kind: "number", min: 0, max: 2, step: 0.01, label: "Points Swell" },
      pointsDrift: { kind: "number", min: 0, max: 0.2, step: 0.001, label: "Points Drift" },
      pointsOnWork: { kind: "number", min: 0, max: 2, step: 0.01, label: "Points on Work" },
      roomPointsOnWork: { kind: "number", min: 0, max: 2, step: 0.01, label: "Room Points on Work" },
      smoke: { kind: "number", min: 0, max: 1, step: 0.01, label: "Smoke" },
      smokeFade: { kind: "number", min: 0.1, max: 6, step: 0.01, label: "Smoke Fade" },
      smokeGlow: { kind: "number", min: 0, max: 2, step: 0.01, label: "Smoke Glow" },
      mask: { kind: "number", min: 0.01, max: 1, step: 0.01, label: "Smoke Mask" },
      airPush: { kind: "number", min: 0, max: 1, step: 0.01, label: "Air Push" },
      radius: { kind: "number", min: 0.01, max: 0.3, step: 0.001, label: "Radius" },
      dissipation: { kind: "number", min: 0.2, max: 8, step: 0.01, label: "Dissipation" },
      curl: { kind: "number", min: 0, max: 6, step: 0.01, label: "Curl" },
    },
    {
      enabled: true,
      edges: 0.48,
      edgeGlow: 4,
      edgesInAbout: 0.6,
      pointsGlow: 0.8,
      pointsSwell: 0.5,
      pointsDrift: 0,
      pointsOnWork: 1,
      roomPointsOnWork: 0,
      smoke: 0.03,
      smokeFade: 1.2,
      smokeGlow: 0,
      mask: 0.1,
      airPush: 0.7,
      radius: 0.027,
      dissipation: 1.86,
      curl: 5.96,
    }
  ),
});

const smoothRamp = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function TrailController() {
  const gl = useThree((s) => s.gl);
  const cfg = trailControls.use();
  const allControls = useControlValues();
  const pointer = useRef({ x: 0, y: 0, moved: false, inside: false, fresh: true });
  const prev = useRef({ prevX: 0, prevY: 0, hasPrev: false, density: 0, peak: 0 });

  useEffect(() => {
    TRAIL_UNIFORMS.radius.value = cfg.radius;
    TRAIL_UNIFORMS.dissipation.value = cfg.dissipation;
    TRAIL_UNIFORMS.curl.value = cfg.curl;
    TRAIL_UNIFORMS.edgeGlow.value = cfg.edgeGlow;
    TRAIL_UNIFORMS.mask.value = cfg.mask;
    TRAIL_UNIFORMS.push.value = cfg.airPush;
    TRAIL_UNIFORMS.smokeFade.value = cfg.smokeFade;
    TRAIL_UNIFORMS.smokeGlow.value = cfg.smokeGlow;
  }, [cfg]);

  const curtainTint = useMemo(() => {
    const col = (typeof allControls["curtain.color"] === "string" ? allControls["curtain.color"] : "#EBECFF") as string;
    const mCol = (typeof allControls["curtain.mistColor"] === "string" ? allControls["curtain.mistColor"] : "#9fb6d9") as string;
    const t = typeof allControls["curtain.mistRainTint"] === "number" ? (allControls["curtain.mistRainTint"] as number) : 0;
    return new THREE.Color(mCol).lerp(new THREE.Color(col), t);
  }, [allControls]);

  useEffect(() => {
    TRAIL_UNIFORMS.color.value.copy(curtainTint);
  }, [curtainTint]);

  useEffect(() => {
    if (hasTrailGrid) warmup.addKernels(TRAIL_COMPUTE_PASSES);
  }, []);

  const rectRef = useRef({ left: 0, top: 0 });

  useEffect(() => {
    if (!hasTrailGrid) return;
    const el = (gl as any).domElement as HTMLElement | undefined;
    const syncRect = () => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      rectRef.current = { left: r.left, top: r.top };
    };
    syncRect();
    const ro = el ? new ResizeObserver(syncRect) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener("resize", syncRect, { passive: true });
    const onMove = (e: PointerEvent) => {
      pointer.current.x = e.clientX;
      pointer.current.y = e.clientY;
      pointer.current.moved = true;
      pointer.current.inside = true;
    };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") Object.assign(pointer.current, { x: e.clientX, y: e.clientY, inside: true, fresh: true });
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") pointer.current.inside = false;
    };
    const onLeave = () => {
      pointer.current.inside = false;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", onUp, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", syncRect);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [gl]);

  useFrame(({ camera, size }, rawDt) => {
    if (!hasTrailGrid || (typeof document !== "undefined" && document.hidden)) return;
    const dt = Math.min(Math.max(rawDt, 0.001), 1 / 30);
    const active = cfg.enabled && !prefersReducedMotion();
    const H = Math.max(1, size.height);
    TRAIL_UNIFORMS.size.value.set(size.width / H, 1);

    let speed = 0;
    const p = pointer.current;
    const s = prev.current;
    if (active && p.inside) {
      if (p.fresh) s.hasPrev = false;
      p.fresh = false;
      const rect = rectRef.current;
      const nx = (p.x - rect.left) / H;
      const ny = (p.y - rect.top) / H;
      const dist = s.hasPrev ? Math.hypot(nx - s.prevX, ny - s.prevY) : Infinity;
      TRAIL_UNIFORMS.pointer.value.set(nx, ny);
      if (p.moved && dist < 0.5) {
        TRAIL_UNIFORMS.pointerPrevious.value.set(s.prevX, s.prevY);
        TRAIL_UNIFORMS.pointerVelocity.value
          .set(nx - s.prevX, ny - s.prevY)
          .divideScalar(dt)
          .clampLength(0, 6);
        speed = TRAIL_UNIFORMS.pointerVelocity.value.length();
      } else {
        TRAIL_UNIFORMS.pointerPrevious.value.set(nx, ny);
        TRAIL_UNIFORMS.pointerVelocity.value.set(0, 0);
      }
      s.prevX = nx;
      s.prevY = ny;
      s.hasPrev = true;
    } else {
      TRAIL_UNIFORMS.pointerVelocity.value.set(0, 0);
      s.hasPrev = false;
    }
    p.moved = false;

    const { waveSurface, aboutSurface, aboutScan, aboutTree } = revealTrack.live;
    const inAboutScan = Math.max(aboutScan, aboutTree);
    const inAbout = 1 - aboutSurface;
    const wallReady = Math.min(1, Math.max(0, (waveSurface - 0.95) / 0.05));
    const edgeGain = cfg.edges * wallReady * (1 + (cfg.edgesInAbout - 1) * inAbout);
    const ptGlow = cfg.pointsGlow * inAboutScan;
    const ptSwell = cfg.pointsSwell * inAboutScan;
    const treeW = cfg.pointsOnWork * wallReady * (1 - aboutTree);
    const roomW = cfg.roomPointsOnWork * wallReady * (1 - aboutScan);
    const maxEff = Math.max(edgeGain, ptGlow, ptSwell, treeW, roomW);

    const src = 30 * Math.min(1, speed / 0.5) * dt;
    s.density = cfg.smoke > 0 || maxEff > 0 ? Math.min(3, s.density * Math.exp(-cfg.smokeFade * dt) + src) : 0;
    s.peak = Math.max(s.peak * Math.exp(-cfg.dissipation * dt), speed);
    const airFactor = cfg.airPush * (1 - Math.exp(-(s.peak * 2) / 0.6));
    const effSig = maxEff * Math.max(smoothRamp(cfg.mask, cfg.mask * 3, s.density), airFactor);
    const smkSig = cfg.smoke * (1 - Math.exp(-s.density));
    const awake = active && Math.max(effSig, smkSig) > 0.004;
    const gate = smoothRamp(0.004, 0.004 * 4, effSig);

    TRAIL_UNIFORMS.edges.value = edgeGain * gate;
    TRAIL_UNIFORMS.points.value = ptGlow * gate;
    TRAIL_UNIFORMS.pointsSwell.value = cfg.pointsSwell * gate;
    TRAIL_UNIFORMS.treeWork.value = treeW * gate;
    TRAIL_UNIFORMS.roomWork.value = roomW * gate;
    TRAIL_UNIFORMS.drift.value = cfg.pointsDrift;
    TRAIL_UNIFORMS.lens.value = 2 / camera.projectionMatrix.elements[5];
    TRAIL_UNIFORMS.smoke.value = cfg.smoke * smoothRamp(0.004, 0.004 * 4, smkSig);
    TRAIL_UNIFORMS.awake.value = +!!awake;
    TRAIL_UNIFORMS.color.value.copy(PROJECT_MOOD_UNIFORMS.accent.value);

    if (awake && warmup.ready) {
      TRAIL_UNIFORMS.delta.value = dt;
      (gl as any).compute(TRAIL_COMPUTE_PASSES);
    }
  });

  return null;
}

// ---------------------------------------------------------------------------
// 3. PostFX: Bloom, TRAA/FXAA, Blender Filmic AgX/LUT, Vignette, Grain & Warmup
// ---------------------------------------------------------------------------
const FILMIC_LUT = uniformArray(
  [
    0, 0.0001, 0.0001, 0.0002, 0.0003, 0.0005, 0.0006, 0.0008, 0.0011, 0.0013, 0.0017, 0.0022, 0.0027, 0.0034, 0.0042, 0.0052, 0.0065, 0.008, 0.0099, 0.0123,
    0.0151, 0.0186, 0.0229, 0.028, 0.0343, 0.042, 0.0513, 0.0624, 0.0758, 0.0918, 0.1107, 0.133, 0.1589, 0.1887, 0.2227, 0.2608, 0.303, 0.3487, 0.3974, 0.4483,
    0.5003, 0.5524, 0.6034, 0.6522, 0.6982, 0.7406, 0.779, 0.8133, 0.8434, 0.8696, 0.8921, 0.9112, 0.9274, 0.941, 0.9523, 0.9617, 0.9694, 0.9758, 0.9811, 0.9854,
    0.9889, 0.9918, 0.9942, 0.9961, 0.9977, 0.999, 1, 1, 1,
  ],
  "float"
);
const FILMIC_MAX_IDX = 68;

function evalFilmicCh(x: any) {
  const t = clamp(log2(max(x, 1e-6).div(0.18)).sub(-10).mul(4), 0, FILMIC_MAX_IDX).toVar();
  const idx = clamp(floor(t), 0, FILMIC_MAX_IDX - 1).toInt();
  return mix(FILMIC_LUT.element(idx), FILMIC_LUT.element(idx.add(1)), fract(t));
}

function blenderFilmicGrade(rgb: any) {
  return sRGBTransferEOTF(min(vec3(evalFilmicCh(rgb.x), evalFilmicCh(rgb.y), evalFilmicCh(rgb.z)), float(1)));
}

function applyFilmGrain(col: any, u: Record<string, any>) {
  const gs = max(u.grainSize, 1);
  const px = floor(screenCoordinate.x.div(gs)).toUint();
  const py = floor(screenCoordinate.y.div(gs)).toUint();
  const frameSeed = uint(floor(float(time).mul(u.grainFps)));
  const seed = px.add(py.mul(uint(7919))).add(frameSeed.mul(uint(2654435769)));
  const rnd = hash(seed).add(hash(bitXor(seed, uint(1759714724)))).sub(1);
  const lum = clamp(luminance(col.rgb), 0, 1);
  const weight = mix(float(1), lum.mul(lum.oneMinus()).mul(4), u.grainResponse);
  return vec4(col.rgb.add(rnd.mul(u.grainIntensity).mul(weight)), col.a);
}

const emissiveBlend = new (THREE as any).BlendMode((THREE as any).AdditiveBlending);
const velocityBlend = new (THREE as any).BlendMode((THREE as any).NormalBlending);

function patchPassMrt(mrtNode: any): any {
  mrtNode.setBlendMode("emissive", emissiveBlend);
  const origMerge = mrtNode.merge.bind(mrtNode);
  mrtNode.merge = (other: any) => patchPassMrt(origMerge(other));
  return mrtNode;
}

const PREMULTIPLIED_VELOCITY = Fn((builder: any) => {
  const mat = builder.material;
  return mat?.transparent
    ? vec4(velocity, 0, clamp(mat.blending === THREE.AdditiveBlending ? max(output.r, max(output.g, output.b)).mul(output.a) : output.a, 0, 1))
    : vec4(velocity, 0, 1);
})();

import { pass as createRenderPass } from "three/tsl";

function createMsaaPass(scene: THREE.Scene, camera: THREE.Camera, samples: number) {
  const p = createRenderPass(scene, camera, { samples });
  p.setMRT(patchPassMrt(mrt(quality.bloom ? { emissive, output } : { output })));
  return {
    color: p.getTextureNode("output"),
    emissive: quality.bloom ? p.getTextureNode("emissive") : null,
    pass: p,
    samples,
  };
}

function wrapTraaViewOffset(traaNode: any, cam: THREE.PerspectiveCamera) {
  const origSet = traaNode.setViewOffset.bind(traaNode);
  const origClear = traaNode.clearViewOffset.bind(traaNode);
  let savedView: any = null;
  traaNode.setViewOffset = (w: number, h: number) => {
    savedView = cam.view?.enabled ? { ...cam.view } : null;
    origSet(w, h);
    const v = cam.view;
    if (savedView && v) {
      cam.setViewOffset(
        v.fullWidth,
        v.fullHeight,
        v.offsetX + (savedView.offsetX * v.fullWidth) / savedView.fullWidth,
        v.offsetY + (savedView.offsetY * v.fullHeight) / savedView.fullHeight,
        v.width,
        v.height
      );
    }
  };
  traaNode.clearViewOffset = () => {
    origClear();
    if (savedView) {
      cam.setViewOffset(savedView.fullWidth, savedView.fullHeight, savedView.offsetX, savedView.offsetY, savedView.width, savedView.height);
    }
  };
}

function createTemporalPass(scene: THREE.Scene, camera: THREE.Camera) {
  const p = createRenderPass(scene, camera, { samples: 0 });
  const mrtSpec = quality.bloom ? { emissive, output, velocity: PREMULTIPLIED_VELOCITY } : { output, velocity: PREMULTIPLIED_VELOCITY };
  p.setMRT(patchPassMrt((mrt(mrtSpec as any) as any).setBlendMode("velocity", velocityBlend)));
  const taa = traa(p.getTextureNode("output"), p.getTextureNode("depth"), p.getTextureNode("velocity"), camera) as any;
  if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) wrapTraaViewOffset(taa, camera as THREE.PerspectiveCamera);
  return {
    color: taa.getTextureNode(),
    emissive: quality.bloom ? p.getTextureNode("emissive") : null,
    pass: p,
    samples: 0,
  };
}

const HIGHPASS_THRESHOLD = (col: any, thresh: any) => col.mul(smoothstep(thresh, thresh.add(0.01), luminance(col.rgb)));
const smokeGlowNode = () => trailSmokeOverlay(TRAIL_UNIFORMS.smoke.mul(TRAIL_UNIFORMS.smokeGlow));
const smokeOverlayNode = () => trailSmokeOverlay(TRAIL_UNIFORMS.smoke);

export const postFxShader = defineShaderMaterial({
  id: "postfx",
  name: "Post FX",
  uniforms: withDefaults(
    {
      msaa: { kind: "boolean", label: "MSAA" },
      temporalAA: { kind: "boolean", label: "Temporal AA" },
      taaSharpen: { kind: "number", min: 0, max: 1, step: 0.01, label: "TAA Sharpen" },
      filmic: { kind: "boolean", label: "Blender Filmic (Very High Contrast)" },
      exposure: { kind: "number", min: 0, max: 4, step: 0.01, label: "Exposure" },
      saturation: { kind: "number", min: 0, max: 2, step: 0.01, label: "Saturation" },
      contrast: { kind: "number", min: 0.5, max: 2, step: 0.01, label: "Contrast" },
      bloomStrength: { kind: "number", min: 0, max: 4, step: 0.01, label: "Bloom Strength" },
      bloomRadius: { kind: "number", min: 0, max: 1, step: 0.01, label: "Bloom Radius" },
      bloomThreshold: { kind: "number", min: 0, max: 1, step: 0.01, label: "Bloom Threshold" },
      caEnabled: { kind: "boolean", label: "Chromatic Aberration" },
      caStrength: { kind: "number", min: 0, max: 0.2, step: 0.001, label: "CA Strength" },
      vignetteEnabled: { kind: "boolean", label: "Vignette" },
      vignetteSmoothing: { kind: "number", min: 0, max: 1, step: 0.01, label: "Vignette Smoothing" },
      vignetteExponent: { kind: "number", min: 0, max: 10, step: 0.1, label: "Vignette Exponent" },
      haloStrength: { kind: "number", min: 0, max: 1, step: 0.01, label: "Halo Strength" },
      haloThreshold: { kind: "number", min: 0, max: 4, step: 0.01, label: "Halo Threshold" },
      grainEnabled: { kind: "boolean", label: "Grain" },
      grainIntensity: { kind: "number", min: 0, max: 0.2, step: 0.001, label: "Grain Intensity" },
      grainSize: { kind: "number", min: 1, max: 4, step: 1, label: "Grain Size" },
      grainFps: { kind: "number", min: 0, max: 60, step: 1, label: "Grain FPS" },
      grainResponse: { kind: "number", min: 0, max: 1, step: 0.01, label: "Grain Response" },
    },
    {
      msaa: false,
      temporalAA: true,
      taaSharpen: 1,
      filmic: true,
      exposure: 1.3,
      saturation: 1,
      contrast: 1,
      bloomStrength: 0.6,
      bloomRadius: 0.6,
      bloomThreshold: 0.2,
      caEnabled: false,
      caStrength: 0.005,
      vignetteEnabled: true,
      vignetteSmoothing: 0.15,
      vignetteExponent: 0.6,
      haloStrength: 0.2,
      haloThreshold: 0.06,
      grainEnabled: quality.tier > 0,
      grainIntensity: 0.045,
      grainSize: 1,
      grainFps: 24,
      grainResponse: 0.7,
    }
  ),
  material(u, { renderer, scene, camera }: { renderer: any; scene: THREE.Scene; camera: THREE.Camera }) {
    const compose = (passObj: { color: any; emissive: any }, withBloom: boolean, sharpen?: any) => {
      const bl =
        withBloom && passObj.emissive
          ? (bloom(
              HIGHPASS_THRESHOLD(passObj.emissive, u.bloomThreshold)
                .add(HIGHPASS_THRESHOLD(passObj.color, u.haloThreshold).mul(u.haloStrength))
                .add(smokeGlowNode()),
              u.bloomStrength,
              u.bloomRadius,
              0
            ) as any).setResolutionScale(quality.bloomScale)
          : null;

      return Fn(() => {
        const centered = screenUV.sub(0.5).toVar();
        const base = passObj.color.sample(screenUV).toVar();
        if (sharpen) {
          const px = vec2(1).div(screenSize);
          const nbrs = passObj.color
            .sample(screenUV.add(vec2(px.x, 0)))
            .rgb.add(passObj.color.sample(screenUV.sub(vec2(px.x, 0))).rgb)
            .add(passObj.color.sample(screenUV.add(vec2(0, px.y))).rgb)
            .add(passObj.color.sample(screenUV.sub(vec2(0, px.y))).rgb);
          base.assign(vec4(max(base.rgb.add(base.rgb.mul(4).sub(nbrs).mul(sharpen.mul(0.5))), 0), base.a));
        }

        const col = base.toVar();
        If(u.caEnabled, () => {
          const off = centered.mul(u.caStrength).mul(length(centered)).toVar();
          col.assign(vec4(passObj.color.sample(screenUV.add(off)).r, base.g, passObj.color.sample(screenUV.sub(off)).b, base.a));
        });
        if (bl) col.addAssign(bl);
        col.addAssign(smokeOverlayNode());

        const exposed = col.rgb.mul(u.exposure.mul(quality.exposureGain));
        const graded = pow(max(mix(vec3(luminance(exposed)), exposed, u.saturation).div(0.18), 0), u.contrast).mul(0.18);
        col.assign(vec4(graded, col.a));

        If(u.vignetteEnabled, () => {
          const vMask = smoothstep(u.vignetteSmoothing, float(1), length(centered)).oneMinus();
          col.mulAssign(pow(vMask, u.vignetteExponent));
        });

        If(u.filmic, () => {
          col.assign(vec4(blenderFilmicGrade(col.rgb), col.a));
        }).Else(() => {
          col.assign(vec4(toneMapping(THREE.ACESFilmicToneMapping, float(1), col.rgb).rgb, col.a));
        });

        const finalCol = vec4(sRGBTransferOETF(clamp(col.rgb, 0, 1)), col.a).toVar();
        If(u.grainEnabled, () => {
          finalCol.assign(applyFilmGrain(finalCol, u));
        });
        return vec4(sRGBTransferEOTF(clamp(finalCol.rgb, 0, 1)), finalCol.a);
      })();
    };

    // Build ONLY the active render pass & AA pipeline to slash VRAM and shader compile time on weak GPUs
    const wantMode = pickAAMode(u);
    const neededPassKey = wantMode === "temporal" ? "temporal" : wantMode === "msaa" ? "msaa" : "none";
    const activePass =
      neededPassKey === "temporal"
        ? createTemporalPass(scene, camera)
        : neededPassKey === "msaa"
        ? createMsaaPass(scene, camera, 4)
        : createMsaaPass(scene, camera, 0);
    const passes: Record<string, any> = {
      msaa: activePass,
      none: activePass,
      temporal: activePass,
    };

    const buildSet = (withBloom: boolean) => {
      const out = compose(activePass, withBloom, neededPassKey === "temporal" ? u.taaSharpen : undefined);
      const fxaaOut = wantMode === "fxaa" ? fxaa(out) : out;
      return {
        msaa: out,
        none: out,
        temporal: out,
        fxaa: fxaaOut,
      };
    };

    const fullOutputs = buildSet(quality.bloom);
    const plainOutputs = quality.bloom ? buildSet(false) : fullOutputs;
    const postProcessing = new THREE.PostProcessing(renderer);
    postProcessing.outputNode = fullOutputs[wantMode];

    return {
      material: null,
      extras: { postProcessing, outputs: fullOutputs, passes, plain: plainOutputs },
    };
  },
});

function pickAAMode(u: Record<string, any>): "temporal" | "msaa" | "fxaa" | "none" {
  const mode = quality.antialias;
  if (mode === "none") return "none";
  if (mode === "fxaa") return "fxaa";
  if (u.temporalAA.value) return "temporal";
  if (u.msaa.value) return "msaa";
  return "none";
}

let warmupStarted = false;

export function PostFX() {
  const gl = useThree((s) => s.gl as any);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const bloomOn = useQualityValue("bloom");

  const { extras, uniforms } = postFxShader.use({ renderer: gl, scene, camera });
  const { postProcessing, outputs, plain, passes } = extras;

  useEffect(() => {
    gl.toneMapping = THREE.NoToneMapping;
    postProcessing.needsUpdate = true;
  }, [gl, postProcessing]);

  // Non-blocking fast warmup: yields to loader animations and never stalls on slow shader compilers
  useEffect(() => {
    if (warmupStarted || warmup.ready) return;
    warmupStarted = true;
    warmup.holdMirrors(true);
    const stopWatchdog = warmup.watchdog(5500);
    const unsubReady = warmup.onReady(() => {
      unsubReady();
      stopWatchdog();
      warmup.holdMirrors(false);
    });

    const yieldFrame = () => new Promise<void>((r) => setTimeout(r, 0));
    const raceTimeout = <T,>(promise: Promise<T>, ms: number) =>
      Promise.race([promise, new Promise<void>((r) => setTimeout(r, ms))]);

    const runWarmup = async () => {
      try {
        await raceTimeout(warmup.assetsLoaded(), 2200);
        await yieldFrame();
        if (warmup.ready) return;
        warmup.stage("assets", 1);

        const mode = pickAAMode(uniforms);
        postProcessing.outputNode = outputs[mode];
        postProcessing.needsUpdate = true;

        warmup.stage("build", 0.4);
        await yieldFrame();
        if (!warmup.ready) {
          await raceTimeout(
            warmup.hold(() => Promise.resolve(gl.compileAsync?.(scene, camera))),
            2200
          );
        }
        warmup.stage("build", 1);
        await yieldFrame();

        // Warm compute kernels with bounded timeout so weak GPUs never freeze the loader
        const kernels = warmup.kernels.map((k) => (k.computeNode ? k.computeNode() : k)).filter(Boolean);
        if (kernels.length > 0 && !warmup.ready && gl.computeAsync) {
          await raceTimeout(
            warmup.hold(() => gl.computeAsync(kernels)),
            1800
          );
        }
        void passes;
      } catch (e) {
        console.warn("Warm-up failed, rendering directly:", e);
      } finally {
        warmup.finish();
        // Prime floor reflectors lazily in the background after loader unlocks
        if (quality.reflection && warmup.primers.length > 0) {
          setTimeout(() => {
            camera.updateMatrixWorld();
            for (const primer of warmup.primers) primer(gl, scene, camera);
          }, 250);
        }
      }
    };
    runWarmup();
  }, [gl, scene, camera, uniforms, outputs, passes, postProcessing]);

  useFrame(() => {
    if (!warmup.ready) return;
    const mode = pickAAMode(uniforms);
    const out = (bloomOn ? outputs : plain)[mode];
    if (postProcessing.outputNode !== out) {
      postProcessing.outputNode = out;
      postProcessing.needsUpdate = true;
    }
    postProcessing.render();
  }, 1);

  return <TrailController />;
}

// ---------------------------------------------------------------------------
// 4. Scene Reveal & Route-Transition Timelines
// ---------------------------------------------------------------------------
function acquireAllSceneTracks() {
  const held = new Set<{ hold: () => void; release: () => void }>();
  return {
    select<K extends keyof typeof sceneTracks>(name: K): (typeof sceneTracks)[K]["live"] {
      const tr = sceneTracks[name];
      if (!held.has(tr)) {
        held.add(tr);
        tr.hold();
      }
      return tr.live as (typeof sceneTracks)[K]["live"];
    },
    release() {
      for (const tr of held) tr.release();
      held.clear();
    },
  };
}

export const enterTimingControls = defineControls({
  id: "enterTiming",
  name: "Reveal Timing",
  controls: withDefaults(
    {
      speed: { kind: "number", min: 0.1, max: 3, step: 0.05, label: "Speed" },
      delay: { kind: "number", min: 0, max: 5, step: 0.05, label: "Delay" },
      linesStart: { kind: "number", min: 0, max: 15, step: 0.05, unit: "s", label: "Edges Start" },
      linesLength: { kind: "number", min: 0.1, max: 15, step: 0.05, unit: "s", label: "Edges Duration" },
      linesPower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Edges Ease" },
      linesInOut: { kind: "boolean", label: "Edges In-Out" },
      cagePower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Draw Ease" },
      cageInOut: { kind: "boolean", label: "Draw In-Out" },
      revealStart: { kind: "number", min: 0, max: 15, step: 0.05, unit: "s", label: "Reveal Start" },
      revealLength: { kind: "number", min: 0.1, max: 15, step: 0.05, unit: "s", label: "Reveal Duration" },
      revealPower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Reveal Ease" },
      revealInOut: { kind: "boolean", label: "Reveal In-Out" },
      cameraStart: { kind: "number", min: 0, max: 15, step: 0.05, unit: "s", label: "Camera Start" },
      cameraLength: { kind: "number", min: 0.1, max: 15, step: 0.05, unit: "s", label: "Camera Duration" },
      cameraPower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Camera Ease" },
      cameraInOut: { kind: "boolean", label: "Camera In-Out" },
      cameraPush: { kind: "number", min: 0, max: 0.6, step: 0.01, label: "Camera Push" },
      cameraRise: { kind: "number", min: -3, max: 5, step: 0.05, label: "Camera Rise" },
      cameraFov: { kind: "number", min: 0, max: 25, step: 0.5, label: "Camera Fov" },
      chamberStart: { kind: "number", min: 0, max: 15, step: 0.05, unit: "s", label: "Chamber Start" },
      chamberLength: { kind: "number", min: 0.1, max: 15, step: 0.05, unit: "s", label: "Chamber Duration" },
      chamberPower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Chamber Ease" },
      chamberInOut: { kind: "boolean", label: "Chamber In-Out" },
      uiStart: { kind: "number", min: 0, max: 15, step: 0.05, unit: "s", label: "UI Start" },
      lightCharge: { kind: "boolean", label: "Light Charge" },
      lightStart: { kind: "number", min: 0, max: 15, step: 0.05, unit: "s", label: "Light Start" },
      lightLength: { kind: "number", min: 0.1, max: 15, step: 0.05, unit: "s", label: "Light Duration" },
      lightPower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Light Ease" },
      lightInOut: { kind: "boolean", label: "Light In-Out" },
      lightFrom: { kind: "number", min: 0, max: 1, step: 0.01, label: "Light From" },
      shaftsDim: { kind: "number", min: 0, max: 1, step: 0.01, label: "Shafts Dim" },
      shaftsStart: { kind: "number", min: 0, max: 15, step: 0.05, unit: "s", label: "Shafts Start" },
    },
    {
      speed: 1,
      delay: 0,
      linesStart: 0,
      linesLength: 2.8,
      linesPower: 1.5,
      linesInOut: true,
      cagePower: 2,
      cageInOut: true,
      revealStart: 1.2,
      revealLength: 3.4,
      revealPower: 1.5,
      revealInOut: true,
      cameraStart: 0,
      cameraLength: 3.8,
      cameraPower: 3,
      cameraInOut: true,
      cameraPush: 0.6,
      cameraRise: 5,
      cameraFov: 13.5,
      chamberStart: 3.6,
      chamberLength: 0.9,
      chamberPower: 1.5,
      chamberInOut: true,
      uiStart: 4.6,
      lightCharge: false,
      lightStart: 1.8,
      lightLength: 3.4,
      lightPower: 2,
      lightInOut: true,
      lightFrom: 0,
      shaftsDim: 0.5,
      shaftsStart: 0.3,
    }
  ),
});

const easeCurve = (power: number, inOut: boolean) => (inOut ? `inOut(${power})` : `out(${power})`);

function buildEnterTimeline(select: (k: any) => any, cfg: ReturnType<typeof enterTimingControls.use>) {
  const tl = createTimeline({ defaults: { ease: EASE.expo }, delay: cfg.delay * 1000, playbackRate: cfg.speed });
  const rev = select("reveal");
  const cam = select("camera");
  const sky = select("sky");

  const pullMult = 1 + cfg.cameraPush;
  const pullCoord = (p: number, tgt: number) => tgt + (p - tgt) * pullMult;
  const startCam = {
    positionX: pullCoord(cam.positionX, cam.targetX),
    positionY: pullCoord(cam.positionY, cam.targetY) + cfg.cameraRise,
    positionZ: pullCoord(cam.positionZ, cam.targetZ),
    fov: cam.fov + cfg.cameraFov,
  };
  const targetCam = { ...cam, waveLines: rev.waveLines, shafts: rev.shafts };

  // Charge phase (0 -> 1000ms)
  const chargeMs = 1000;
  tl.label("charge", 0)
    .add(cam, { fov: { from: startCam.fov - 8, to: startCam.fov }, duration: chargeMs, ease: "inOut(2)" }, 0)
    .add(rev, { chamberWell: { from: 0, to: rev.chamberWell }, duration: chargeMs, ease: easeCurve(cfg.cagePower, cfg.cageInOut) }, 0)
    .add(
      sky,
      {
        backgroundIntensity: { from: sky.backgroundIntensity * 0.45, to: sky.backgroundIntensity },
        sunIntensity: { from: sky.sunIntensity * 0.4, to: sky.sunIntensity },
        lightIntensity: { from: sky.lightIntensity * 0.6, to: sky.lightIntensity },
        envIntensity: { from: sky.envIntensity * 0.6, to: sky.envIntensity },
        duration: chargeMs,
        ease: "in(2)",
      },
      0
    )
    .add(rev, { shafts: { from: rev.shafts * 0.5, to: rev.shafts }, duration: chargeMs, ease: "in(2)" }, 0)
    .label("charged", chargeMs);

  const afterCharge = (s: number) => chargeMs + s * 1000;
  const afterChamber = (ms: number) => afterCharge(cfg.chamberStart) + ms;

  tl.add(rev, { waveLines: { from: 0, to: targetCam.waveLines }, duration: cfg.linesLength * 1000, ease: easeCurve(cfg.linesPower, cfg.linesInOut) }, afterCharge(cfg.linesStart))
    .label("lines", afterCharge(cfg.linesStart))
    .add(
      cam,
      {
        positionX: { from: startCam.positionX, to: targetCam.positionX },
        positionY: { from: startCam.positionY, to: targetCam.positionY },
        positionZ: { from: startCam.positionZ, to: targetCam.positionZ },
        fov: { from: startCam.fov, to: targetCam.fov },
        duration: cfg.cameraLength * 1000,
        ease: easeCurve(cfg.cameraPower, cfg.cameraInOut),
      },
      afterCharge(cfg.cameraStart)
    )
    .label("reveal", afterCharge(cfg.revealStart))
    .add(rev, { waveSurface: { from: 0 }, duration: cfg.revealLength * 1000, ease: easeCurve(cfg.revealPower, cfg.revealInOut) }, "reveal")
    .label("chamber", afterChamber(0))
    .add(rev, { chamberLights: { from: 0 }, duration: cfg.chamberLength * 1000, ease: easeCurve(cfg.chamberPower, cfg.chamberInOut) }, "chamber")
    .add(rev, { rain: { from: 0 }, duration: 1100, ease: EASE.exit }, afterChamber(200))
    .add(rev, { form: { from: 0 }, duration: 1600, ease: EASE.settle }, afterChamber(800))
    .add(rev, { lattice: { from: 0 }, duration: 1800, ease: EASE.settle }, afterChamber(1000))
    .add(rev, { dust: { from: 0 }, duration: 1800, ease: EASE.settle }, afterChamber(1200));

  tl.label("ui", afterCharge(cfg.uiStart));
  return tl;
}

const projectChangeControls = defineControls({
  id: "change",
  name: "Project Change",
  controls: {
    next: { kind: "action", label: "Play Change", run: () => selectProjectIndex(useProjectIndex as any) },
    ...withDefaults(
      {
        waveStart: { kind: "number", min: 0, max: 2, step: 0.05, unit: "s", label: "Wave Start" },
        waveLength: { kind: "number", min: 0.1, max: 4, step: 0.05, unit: "s", label: "Wave Duration" },
        waveFlash: { kind: "number", min: 1, max: 5, step: 0.1, label: "Wave Flash" },
        wavePower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Wave Ease" },
        waveInOut: { kind: "boolean", label: "Wave In-Out" },
        waveFade: { kind: "number", min: 0.1, max: 4, step: 0.05, unit: "s", label: "Wave Fade" },
        waveShift: { kind: "number", min: 0, max: 20, step: 0.1, unit: "m", label: "Wave Shift" },
        band: { kind: "number", min: 0.5, max: 20, step: 0.5, label: "Band Width" },
        trailTime: { kind: "number", min: 0, max: 3, step: 0.05, unit: "s", label: "Trail Time" },
        trailLevel: { kind: "number", min: 0, max: 1, step: 0.01, label: "Trail Level" },
        trailFalloff: { kind: "number", min: 0.2, max: 5, step: 0.05, label: "Trail Falloff" },
        trailBreakup: { kind: "number", min: 0, max: 1, step: 0.01, label: "Trail Break-up" },
        roomDim: { kind: "number", min: 0, max: 1, step: 0.01, label: "Room Dim" },
        roomDown: { kind: "number", min: 0.1, max: 4, step: 0.05, unit: "s", label: "Room Down" },
        shaftsDim: { kind: "number", min: 0, max: 1, step: 0.01, label: "Shafts Dim" },
        lightsLow: { kind: "number", min: 0, max: 1, step: 0.01, label: "Lights Low" },
        lightsDown: { kind: "number", min: 0.1, max: 4, step: 0.05, unit: "s", label: "Lights Down" },
        lightsBack: { kind: "number", min: -2, max: 2, step: 0.05, unit: "s", label: "Lights Back" },
        lightsUp: { kind: "number", min: 0.1, max: 4, step: 0.05, unit: "s", label: "Lights Up" },
        cellFade: { kind: "number", min: 0.01, max: 0.6, step: 0.01, label: "Cell Fade" },
      },
      {
        waveStart: 0,
        waveLength: 1.5,
        waveFlash: 4,
        wavePower: 2.5,
        waveInOut: false,
        waveFade: 0.1,
        waveShift: 6,
        band: 4,
        trailTime: 1.2,
        trailLevel: 1,
        trailFalloff: 3.45,
        trailBreakup: 0,
        roomDim: 0.55,
        roomDown: 0.25,
        shaftsDim: 0.55,
        lightsLow: 0,
        lightsDown: 0.7,
        lightsBack: 0.15,
        lightsUp: 1.2,
        cellFade: 0.3,
      }
    ),
  },
});

const aboutShotControls = defineControls({
  id: "aboutShots",
  name: "About Shots",
  controls: withDefaults(
    {
      treeSweepClear: { kind: "number", min: 0, max: 15, step: 0.1, unit: "m", label: "Tree Clearing" },
      treeDistance: { kind: "number", min: 0, max: 30, step: 0.05, unit: "m", label: "Tree Distance" },
      treeSide: { kind: "number", min: -10, max: 10, step: 0.05, unit: "m", label: "Tree Side" },
      treeHeight: { kind: "number", min: -2, max: 15, step: 0.05, unit: "m", label: "Tree Height" },
      treeAim: { kind: "number", min: -1, max: 1, step: 0.01, label: "Tree Aim" },
      treeLook: { kind: "number", min: -2, max: 10, step: 0.05, unit: "m", label: "Tree Look" },
      treeFov: { kind: "number", min: -30, max: 50, step: 0.5, unit: "°", label: "Tree Fov" },
      treeLength: { kind: "number", min: 0.1, max: 8, step: 0.05, unit: "s", label: "Tree Duration" },
    },
    {
      treeSweepClear: 4.0,
      treeDistance: 12.5,
      treeSide: 1.8,
      treeHeight: 1.2,
      treeAim: -0.35,
      treeLook: 7.5,
      treeFov: 6,
      treeLength: 3.2,
    }
  ),
});

function computeAboutTreeShot(shots: ReturnType<typeof aboutShotControls.use>) {
  const clampEyeInAtrium = (eye: [number, number, number]): [number, number, number] => {
    if (atriumWorldBox.isEmpty()) return eye;
    const base = cameraTrack.rest;
    const world: [number, number, number] = [base.positionX + eye[0], base.positionY + eye[1], base.positionZ + eye[2]];
    const mn = [atriumWorldBox.min.x + 1, atriumWorldBox.min.y + 0.25, atriumWorldBox.min.z + 1];
    const mx = [atriumWorldBox.max.x - 1, atriumWorldBox.max.y - 0.25, atriumWorldBox.max.z - 1];
    const c = (i: number) => Math.min(mx[i], Math.max(mn[i], world[i]));
    return [c(0) - world[0] + eye[0], c(1) - world[1] + eye[1], c(2) - world[2] + eye[2]];
  };

  if (treeWorldBox.isEmpty()) {
    const base = cameraTrack.rest;
    const dx = base.targetX - base.positionX;
    const dy = base.targetY - base.positionY;
    const dz = base.targetZ - base.positionZ;
    const d = Math.hypot(dx, dy, dz) || 1;
    return { eye: [(-dx / d) * 4, (-dy / d) * 4, (-dz / d) * 4] as [number, number, number], aim: [0, 0, 0] as [number, number, number], fov: 0, length: 3 };
  }

  const base = cameraTrack.rest;
  const cx = (treeWorldBox.min.x + treeWorldBox.max.x) / 2;
  const cz = (treeWorldBox.min.z + treeWorldBox.max.z) / 2;
  const xzLen = Math.hypot(base.targetX - base.positionX, base.targetZ - base.positionZ) || 1;
  const fx = (base.targetX - base.positionX) / xzLen;
  const fz = (base.targetZ - base.positionZ) / xzLen;

  const eye = clampEyeInAtrium([
    cx - fx * shots.treeDistance - fz * shots.treeSide - base.positionX,
    shots.treeHeight,
    cz - fz * shots.treeDistance + fx * shots.treeSide - base.positionZ,
  ]);

  const wx = base.positionX + eye[0];
  const wz = base.positionZ + eye[2];
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  const tanHalf = Math.tan(((base.fov + shots.treeFov) * Math.PI) / 360) * aspect;
  const pan = Math.atan(-shots.treeAim * tanHalf);
  const h = Math.hypot(cx - wx, cz - wz) || 1;
  const dirX = (cx - wx) / h;
  const dirZ = (cz - wz) / h;
  const aim: [number, number, number] = [
    wx + (dirX * Math.cos(pan) - dirZ * Math.sin(pan)) * h - base.targetX,
    treeWorldBox.min.y + shots.treeLook - base.targetY,
    wz + (dirZ * Math.cos(pan) + dirX * Math.sin(pan)) * h - base.targetZ,
  ];
  return { eye, aim, fov: shots.treeFov, length: shots.treeLength };
}

function useTransientTimeline<T>(
  active: boolean,
  depsKey: string,
  builder: { in: (select: (k: any) => any, cfg: T) => any; out: (select: (k: any) => any, cfg: T) => any },
  cfg: T
) {
  const ref = useRef({ builder, cfg });
  ref.current = { builder, cfg };
  const activeHandle = useRef<{ tl: any; release: () => void } | null>(null);

  useEffect(() => {
    if (!active && activeHandle.current === null) return;
    const acq = acquireAllSceneTracks();
    const { builder: b, cfg: c } = ref.current;
    const tl = (active ? b.in : b.out)(acq.select, c);
    if (activeHandle.current) {
      activeHandle.current.tl.cancel();
      activeHandle.current.release();
    }
    const rec = { tl, release: acq.release };
    activeHandle.current = rec;
    if (!active) {
      const prev = tl.onComplete;
      tl.onComplete = (arg: any) => {
        acq.release();
        if (activeHandle.current === rec) activeHandle.current = null;
        prev?.(arg);
      };
    }
    if (prefersReducedMotion()) tl.complete();
    else tl.play();
    trackTimeline(tl);
  }, [active, active ? depsKey : ""]);

  useEffect(() => () => {
    const cur = activeHandle.current;
    if (cur) {
      activeHandle.current = null;
      cur.tl.revert();
      cur.release();
    }
  }, []);
}

export function RevealController({
  revealed,
  onRevealed,
  grip,
}: {
  revealed: boolean;
  onRevealed?: () => void;
  grip: GripChannel;
}) {
  const revCfg = revealControls.use();
  useEffect(() => {
    revealTrack.publish(revCfg);
  }, [revCfg]);

  const enterCfg = enterTimingControls.use();
  const buildEnter = useCallback((sel: any, o: typeof enterCfg) => buildEnterTimeline(sel, o), []);
  useSceneTimeline(sceneTracks, buildEnter, {
    ...enterCfg,
    play: revealed,
    skip: prefersReducedMotion(),
    grip,
    gripTo: "charged",
    doneAt: "ui",
    onDone: () => {
      warmup.finish();
      onRevealed?.();
    },
  });

  // Project Change transition pulse
  const changeCfg = projectChangeControls.use();
  const changeRef = useRef(changeCfg);
  changeRef.current = changeCfg;
  useEffect(() => {
    let active: { tl: any; release: () => void } | null = null;
    const unsub = curtainTransitionBus.subscribe((ev: { seconds: number; direction: number }) => {
      if (prefersReducedMotion()) return;
      const acq = acquireAllSceneTracks();
      const c = changeRef.current;
      const tl = createTimeline({ defaults: { ease: EASE.expo } });
      const rev = acq.select("reveal");
      const ch = acq.select("chamber");
      const rest = revealTrack.rest;
      const chRest = chamberTrack.rest;
      const fadeAt = rev.edgesPulse > 0 ? 120 : 0;
      const waveAt = Math.max(fadeAt, c.waveStart * 1000);
      const flashEnd = waveAt + Math.max(120, c.waveLength * 1000 * 0.6);
      const tailAt = waveAt + c.trailTime * 1000;
      const downMs = Math.max(c.lightsDown * 1000, ev.seconds * 1000 + c.lightsBack * 1000);
      const upAt = Math.max(downMs, c.roomDown * 1000);

      if (fadeAt > 0) tl.add(rev, { edgesPulse: { from: rev.edgesPulse, to: 0 }, duration: fadeAt, ease: "linear" }, 0);
      if (tailAt > waveAt) tl.add(rev, { pulseTail: { from: 0, to: 0 }, duration: tailAt - waveAt, ease: "linear" }, waveAt);
      tl.add(rev, { pulseFront: { from: 0, to: 1 }, duration: c.waveLength * 1000, ease: easeCurve(c.wavePower, c.waveInOut) }, waveAt)
        .add(rev, { pulseTail: { from: 0, to: 1 }, duration: c.waveLength * 1000, ease: easeCurve(c.wavePower, c.waveInOut) }, tailAt)
        .add(rev, { edgesPulse: { from: 0, to: c.waveFlash }, duration: 120, ease: "linear" }, waveAt)
        .add(rev, { edgesPulse: { from: c.waveFlash, to: 1 }, duration: flashEnd - waveAt - 120, ease: EASE.settle }, waveAt + 120)
        .add(rev, { edgesPulse: { from: 1, to: 0 }, duration: c.waveFade * 1000, ease: "linear" }, Math.max(flashEnd, tailAt + c.waveLength * 1000))
        .add(rev, { pulseSide: { from: ev.direction, to: ev.direction }, duration: Math.max(flashEnd, tailAt + c.waveLength * 1000) + c.waveFade * 1000 - waveAt, ease: "linear" }, waveAt)
        .add(rev, { roomLight: { from: rev.roomLight, to: rest.roomLight * c.roomDim }, duration: c.roomDown * 1000, ease: "out(2)" }, 0)
        .add(rev, { shafts: { from: rev.shafts, to: rest.shafts * c.shaftsDim }, duration: c.roomDown * 1000, ease: "out(2)" }, 0)
        .add(rev, { roomLight: { from: rest.roomLight * c.roomDim, to: rest.roomLight }, duration: c.lightsUp * 1000, ease: "inOut(2)" }, upAt)
        .add(rev, { shafts: { from: rest.shafts * c.shaftsDim, to: rest.shafts }, duration: c.lightsUp * 1000, ease: "inOut(2)" }, upAt)
        .add(ch, { cellFade: { from: ch.cellFade, to: c.cellFade }, duration: 150, ease: "linear" }, 0)
        .add(rev, { chamberLights: { from: rev.chamberLights, to: rest.chamberLights * c.lightsLow }, duration: c.lightsDown * 1000, ease: "inOut(2)" }, 0)
        .add(rev, { chamberLights: { from: rest.chamberLights * c.lightsLow, to: rest.chamberLights }, duration: c.lightsUp * 1000, ease: "inOut(2)" }, downMs)
        .add(ch, { cellFade: { from: c.cellFade, to: chRest.cellFade }, duration: 150, ease: "linear" }, downMs + c.lightsUp * 1000);

      if (active) {
        active.tl.cancel();
        active.release();
      }
      const rec = { tl, release: acq.release };
      tl.onComplete = () => {
        acq.release();
        if (active === rec) active = null;
      };
      active = rec;
      tl.play();
      trackTimeline(tl);
    });
    return () => {
      unsub();
      if (active) {
        active.tl.revert();
        active.release();
      }
    };
  }, []);

  // Project Open view push & dimming
  const openFlag = useIsOpen();
  const navView = useCurrentView();
  const openCfg = projectOpenControls.use();
  const aboutCfg = aboutViewControls.use();
  const aboutShotsCfg = aboutShotControls.use();

  const openScores = useMemo(
    () => ({
      in: (sel: any, o: typeof openCfg) => {
        const tl = createTimeline({ defaults: { ease: EASE.expo } });
        const rev = sel("reveal");
        const sky = sel("sky");
        const rest = revealTrack.rest;
        const sRest = skyTrack.rest;
        const eDim = easeCurve(o.openPower, false);
        const dimMs = o.openLength * 1000;
        tl.add(rev, { ...diffTrackProps(rev, { viewRoom: rest.viewRoom * o.roomDim, viewShafts: rest.viewShafts * o.shaftsDim, viewSky: rest.viewSky * o.skyDim, viewCeiling: 0 }), duration: dimMs, ease: eDim }, 0)
          .add(
            sky,
            {
              ...diffTrackProps(sky, {
                sunIntensity: sRest.sunIntensity * o.skyDim,
                lightIntensity: sRest.lightIntensity * o.skyDim,
                envIntensity: sRest.envIntensity * o.skyDim,
                backgroundIntensity: sRest.backgroundIntensity * o.skyDim,
              }),
              duration: dimMs,
              ease: eDim,
            },
            0
          )
          .add(rev, { ...diffTrackProps(rev, { viewForm: 0 }), duration: o.shapeOut * 1000, ease: easeCurve(o.shapePower, true) }, 0)
          .add(rev, { ...diffTrackProps(rev, { viewRain: 0 }), duration: o.rainOut * 1000, ease: eDim }, o.rainLag * 1000)
          .add(rev, { ...diffTrackProps(rev, { viewPush: o.push }), duration: o.pushLength * 1000, ease: EASE.expo }, 0);
        return tl;
      },
      out: (sel: any, o: typeof openCfg) => {
        const rev = sel("reveal");
        const sky = sel("sky");
        const rest = revealTrack.rest;
        const sRest = skyTrack.rest;
        const eBack = easeCurve(o.closePower, true);
        const ms = o.closeLength * 1000;
        return createTimeline({ defaults: { ease: EASE.expo }, onComplete: releaseHomeReturn })
          .add(rev, { ...diffTrackProps(rev, { viewRoom: rest.viewRoom, viewShafts: rest.viewShafts, viewSky: rest.viewSky, viewPush: rest.viewPush, viewForm: rest.viewForm, viewRain: rest.viewRain, viewCeiling: rest.viewCeiling }), duration: ms, ease: eBack }, 0)
          .add(sky, { ...diffTrackProps(sky, sRest), duration: ms, ease: eBack }, 0);
      },
    }),
    []
  );

  useTransientTimeline(openFlag && navView === "project", "", openScores, openCfg);

  // About reveal + juniper scan sweep
  const aboutScores = useMemo(
    () => ({
      in: (sel: any, a: typeof aboutCfg) => {
        const rev = sel("reveal");
        const sky = sel("sky");
        const rest = revealTrack.rest;
        const sRest = skyTrack.rest;
        const eNight = easeCurve(a.nightPower, true);
        const nightMs = a.nightLength * 1000;
        const skyD = rest.aboutSky * a.skyDim;
        const tl = createTimeline({ defaults: { ease: EASE.expo } })
          .add(rev, { ...diffTrackProps(rev, { aboutSurface: 0 }), duration: a.matterOut * 1000, ease: easeCurve(a.matterPower, true) }, 0)
          .add(rev, { ...diffTrackProps(rev, { aboutLines: 0 }), duration: a.edgesOut * 1000, ease: easeCurve(a.edgesPower, true) }, a.edgesLag * 1000)
          .add(rev, { ...diffTrackProps(rev, { aboutForm: 0 }), duration: a.shapeOut * 1000, ease: easeCurve(a.shapePower, true) }, 0)
          .add(rev, { ...diffTrackProps(rev, { aboutRain: 0 }), duration: a.rainOut * 1000, ease: "out(2)" }, a.rainLag * 1000)
          .add(rev, { ...diffTrackProps(rev, { aboutChamber: 0 }), duration: a.centreLength * 1000, ease: easeCurve(a.centrePower, true) }, a.centreAt * 1000)
          .add(rev, { ...diffTrackProps(rev, { aboutSky: skyD, aboutShafts: rest.aboutShafts * a.shaftsDim, aboutGrid: rest.aboutGrid * a.gridDim, aboutRoom: rest.aboutRoom * a.roomDim, aboutMist: 1 }), duration: nightMs, ease: eNight }, 0)
          .add(sky, { ...diffTrackProps(sky, { sunIntensity: sRest.sunIntensity * skyD, lightIntensity: sRest.lightIntensity * skyD, envIntensity: sRest.envIntensity * skyD, backgroundIntensity: sRest.backgroundIntensity * skyD }), duration: nightMs, ease: eNight }, 0);
        if (a.sweep > 0) {
          const tAt = a.sweepStart * 1000;
          tl.add(rev, { aboutSweep: { from: 0, to: 1 }, duration: 400, ease: "out(2)" }, tAt)
            .add(rev, { aboutTree: { from: 0, to: 1 }, duration: 1800, ease: EASE.settle }, tAt + 200);
        }
        return tl;
      },
      out: (sel: any, a: typeof aboutCfg) => {
        const rev = sel("reveal");
        const sky = sel("sky");
        const rest = revealTrack.rest;
        const sRest = skyTrack.rest;
        const backMs = a.matterBack * 1000;
        const eBack = easeCurve(a.backPower, true);
        return createTimeline({ defaults: { ease: EASE.expo }, onComplete: releaseHomeReturn })
          .add(rev, { ...diffTrackProps(rev, { aboutForm: rest.aboutForm, aboutRain: rest.aboutRain, aboutChamber: rest.aboutChamber }), duration: backMs, ease: eBack }, a.chamberLag * 1000)
          .add(rev, { ...diffTrackProps(rev, { aboutSurface: rest.aboutSurface, aboutLattice: rest.aboutLattice, aboutScan: rest.aboutScan, aboutSweep: rest.aboutSweep, aboutTree: rest.aboutTree, aboutSky: rest.aboutSky, aboutShafts: rest.aboutShafts, aboutMist: rest.aboutMist, aboutGrid: rest.aboutGrid, aboutRoom: rest.aboutRoom }), duration: backMs, ease: eBack }, a.matterLag * 1000)
          .add(rev, { ...diffTrackProps(rev, { aboutLines: rest.aboutLines }), duration: a.edgesBack * 1000, ease: EASE.expo }, 0)
          .add(sky, { ...diffTrackProps(sky, sRest), duration: backMs, ease: eBack }, a.matterLag * 1000);
      },
    }),
    []
  );

  const inAbout = openFlag && navView === "about";
  useTransientTimeline(inAbout, "", aboutScores, aboutCfg);

  const treeCamScores = useMemo(
    () => ({
      in: (sel: any, o: typeof aboutCfg & typeof aboutShotsCfg) => {
        const rev = sel("reveal");
        const rest = revealTrack.rest;
        const shot = computeAboutTreeShot(o);
        return createTimeline().add(
          rev,
          {
            ...diffTrackProps(rev, {
              aboutEyeX: rest.aboutEyeX + shot.eye[0],
              aboutEyeY: rest.aboutEyeY + shot.eye[1],
              aboutEyeZ: rest.aboutEyeZ + shot.eye[2],
              aboutAimX: rest.aboutAimX + shot.aim[0],
              aboutAimY: rest.aboutAimY + shot.aim[1],
              aboutAimZ: rest.aboutAimZ + shot.aim[2],
              aboutFov: rest.aboutFov + shot.fov,
            }),
            duration: shot.length * 1000,
            ease: "inOutSine",
          },
          0
        );
      },
      out: (sel: any, o: typeof aboutCfg & typeof aboutShotsCfg) => {
        const rev = sel("reveal");
        const rest = revealTrack.rest;
        return createTimeline({ onComplete: releaseHomeReturn }).add(
          rev,
          {
            ...diffTrackProps(rev, {
              aboutEyeX: rest.aboutEyeX,
              aboutEyeY: rest.aboutEyeY,
              aboutEyeZ: rest.aboutEyeZ,
              aboutAimX: rest.aboutAimX,
              aboutAimY: rest.aboutAimY,
              aboutAimZ: rest.aboutAimZ,
              aboutFov: rest.aboutFov,
            }),
            duration: (o.matterLag + o.matterBack) * 1000,
            ease: easeCurve(o.backPower, true),
          },
          0
        );
      },
    }),
    []
  );

  const aboutShotKey = `${aboutShotsCfg.treeDistance} ${aboutShotsCfg.treeSide} ${aboutShotsCfg.treeHeight} ${aboutShotsCfg.treeAim} ${aboutShotsCfg.treeLook} ${aboutShotsCfg.treeFov}`;
  useTransientTimeline(inAbout, aboutShotKey, treeCamScores, { ...aboutCfg, ...aboutShotsCfg });

  // About wave sweep & Reveal Wave uniform sync
  const waveCfg = waveControls.use();
  const chamberCfg = chamberLayoutControls.use();
  const lightsRelY = useMemo(() => computeChamberDimensions(chamberCfg).lightsY, [chamberCfg]);

  useEffect(() => {
    WAVE_UNIFORMS.pulseBand.value = changeCfg.band;
    WAVE_UNIFORMS.pulseTrailLevel.value = changeCfg.trailLevel;
    WAVE_UNIFORMS.pulseFalloff.value = changeCfg.trailFalloff;
    WAVE_UNIFORMS.pulseBreakup.value = changeCfg.trailBreakup;
  }, [changeCfg.band, changeCfg.trailLevel, changeCfg.trailFalloff, changeCfg.trailBreakup]);

  useEffect(() => {
    WAVE_UNIFORMS.noiseScale.value = waveCfg.noiseScale;
    WAVE_UNIFORMS.noiseAmount.value = waveCfg.noiseAmount;
    WAVE_UNIFORMS.curve.value = waveCfg.curve;
    WAVE_UNIFORMS.descent.value = waveCfg.descent;
    WAVE_UNIFORMS.trailLength.value = waveCfg.trailLength;
    WAVE_UNIFORMS.trailGlow.value = waveCfg.trailGlow;
    WAVE_UNIFORMS.dripDensity.value = waveCfg.dripDensity;
    WAVE_UNIFORMS.scanSize.value = waveCfg.scanSize;
    WAVE_UNIFORMS.leafLag.value = waveCfg.leafLag;
    WAVE_UNIFORMS.leafFlash.value = waveCfg.leafFlash;
    WAVE_UNIFORMS.barkFlash.value = waveCfg.barkFlash;
    WAVE_UNIFORMS.plantFlashLength.value = waveCfg.plantFlashLength;
    WAVE_UNIFORMS.lineColor.value.set(waveCfg.lineColor);
    WAVE_UNIFORMS.lineOpacity.value = waveCfg.lineOpacity;
    WAVE_UNIFORMS.lineGlow.value = waveCfg.lineGlow;
    WAVE_UNIFORMS.pulseSpeed.value = waveCfg.pulseSpeed;
    WAVE_UNIFORMS.pulseAmount.value = waveCfg.pulseAmount;
    WAVE_UNIFORMS.trail.value = waveCfg.trail;
    WAVE_UNIFORMS.trailFloor.value = waveCfg.trailFloor;
    WAVE_UNIFORMS.wireLevel.value = waveCfg.wireLevel;
    WAVE_UNIFORMS.wellRadius.value = waveCfg.wellRadius;
    WAVE_UNIFORMS.bandColor.value.set(waveCfg.bandColor);
    WAVE_UNIFORMS.bandWidth.value = waveCfg.bandWidth;
    WAVE_UNIFORMS.bandGlow.value = waveCfg.bandGlow;
  }, [waveCfg]);

  useEffect(() => {
    // Matches chamber world transform [-6, -0.06, -6] + chamber offset
    WAVE_UNIFORMS.center.value.set(-6 + chamberCfg.centerX, -0.06 + chamberCfg.floorY + lightsRelY, -6 + chamberCfg.centerZ);
  }, [chamberCfg.centerX, chamberCfg.centerZ, chamberCfg.floorY, lightsRelY]);

  const sweepTimerRef = useRef(0);
  useFrame((_, dt) => {
    if (!atriumWorldBox.isEmpty()) {
      const { x: cx, y: cy, z: cz } = WAVE_UNIFORMS.center.value;
      let maxH = 0;
      for (const bx of [atriumWorldBox.min.x, atriumWorldBox.max.x]) {
        for (const bz of [atriumWorldBox.min.z, atriumWorldBox.max.z]) {
          maxH = Math.max(maxH, Math.hypot(bx - cx, bz - cz));
        }
      }
      const maxV = Math.max(Math.abs(atriumWorldBox.min.y - cy), Math.abs(atriumWorldBox.max.y - cy)) * WAVE_UNIFORMS.descent.value;
      WAVE_UNIFORMS.room.value = maxH + maxV;
      WAVE_UNIFORMS.wellBottom.value = atriumWorldBox.min.y;
      WAVE_UNIFORMS.wellTop.value = atriumWorldBox.max.y;
    }

    const r = revealTrack.live;
    const surf = r.waveSurface * r.aboutSurface;
    WAVE_UNIFORMS.lines.value = r.waveLines * r.aboutLines;
    WAVE_UNIFORMS.surface.value = surf;
    WAVE_UNIFORMS.revealSurface.value = r.waveSurface;
    WAVE_UNIFORMS.well.value = r.chamberWell * r.aboutChamber;
    WAVE_UNIFORMS.cage.value = quality.aboutForeground ? r.chamberWell : WAVE_UNIFORMS.well.value;
    WAVE_UNIFORMS.pulseFront.value = r.pulseFront;
    WAVE_UNIFORMS.pulseTail.value = r.pulseTail;
    WAVE_UNIFORMS.pulseFade.value = r.edgesPulse;

    const rest = cameraTrack.rest;
    WAVE_UNIFORMS.pulseShift.value.set(rest.positionZ - rest.targetZ, rest.targetX - rest.positionX);
    WAVE_UNIFORMS.pulseShift.value.normalize().multiplyScalar(r.pulseSide * changeCfg.waveShift);
    WAVE_UNIFORMS.active.value = +(surf < 1);

    WAVE_UNIFORMS.foreground.value = quality.aboutForeground ? (1 - r.aboutLines) * aboutCfg.foreEdges : 0;
    if (!treeWorldBox.isEmpty()) {
      SWEEP_UNIFORMS.treeAt.value.set((treeWorldBox.min.x + treeWorldBox.max.x) / 2, (treeWorldBox.min.z + treeWorldBox.max.z) / 2);
    }
    SWEEP_UNIFORMS.treeClear.value = treeWorldBox.isEmpty() ? 0 : aboutShotsCfg.treeSweepClear;
    SWEEP_UNIFORMS.clear.value = aboutCfg.clearRadius * (1 - r.aboutChamber);
    SWEEP_UNIFORMS.width.value = aboutCfg.sweepWidth;
    SWEEP_UNIFORMS.glow.value = aboutCfg.sweepGlow;
    SWEEP_UNIFORMS.scanGap.value = aboutCfg.scanGap;
    SWEEP_UNIFORMS.flash.value = aboutCfg.scanFlash;

    const sweepActive = r.aboutSweep * aboutCfg.sweep;
    sweepTimerRef.current = sweepActive > 0 ? sweepTimerRef.current + dt : 0;
    const minD = -WAVE_UNIFORMS.noiseAmount.value;
    const spanT = (WAVE_UNIFORMS.room.value + WAVE_UNIFORMS.noiseAmount.value + aboutCfg.sweepWidth * 2 - minD) / Math.max(0.1, aboutCfg.sweepSpeed);
    const modT = sweepTimerRef.current % (spanT + aboutCfg.sweepGap);
    SWEEP_UNIFORMS.front.value = minD + Math.min(modT, spanT) * aboutCfg.sweepSpeed;
    SWEEP_UNIFORMS.fade.value = modT < spanT ? sweepActive : 0;
  });

  void getOpenLandingMs;
  void scheduleOnHomeReady;
  void runtimeStore;
  void useProjectIndex;
  void selectProjectIndex;
  void isWireOnly;

  return null;
}
