import { useMemo, useRef, type ReactNode, useEffect, useSyncExternalStore } from "react";
import { Canvas, extend, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { createGripChannel, type GripChannel } from "../motion/ui";
import { ControlsProvider, useControlValues, useSetControlValue } from "../state/controls";
import { getMarkSources, publishProjectedMarks, type ProjectedMark } from "../state/marks";
import { forceWebGL, quality, runtimeStore, useQualityValue, warmup } from "../state/quality";
import {
  BlueprintGrid,
  DustField,
  FogLamp,
  Lattice,
  LightShafts,
  MistField,
  SkyDome,
  VolumetricFog,
} from "./Atrium";
import { BrutalistGalleryBackground } from "./CustomBackground";
import { Chamber, Curtain, Marks3D } from "./Chamber";
import { CameraRig, PostFX, RevealController } from "./CameraPost";

// Ensure R3F instantiates WebGPU-compatible Object3D/Material/Sprite classes
extend(THREE as any);

interface SceneItemDef {
  id: string;
  position: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
  render: () => ReactNode;
}

const SCENE_ITEMS: SceneItemDef[] = [
  { id: "gridFloor", position: [0, 0, 0], render: () => <BlueprintGrid /> },
  { id: "gridCeiling", position: [0, 10, 0], render: () => <BlueprintGrid ceiling /> },
  { id: "lattice", position: [0, 0, 0], render: () => <Lattice /> },
  { id: "chamber", position: [-6, -0.06, -6], render: () => <Chamber /> },
  { id: "curtain", position: [-6, -0.06, -6], render: () => <Curtain /> },
  { id: "marks", position: [-6, -0.06, -6], render: () => <Marks3D /> },
  { id: "atrium", position: [-6, -0.06, -6], render: () => <BrutalistGalleryBackground /> },
  { id: "dust", position: [0, 0, 0], render: () => <DustField /> },
  { id: "shaftA", position: [-14, 0, -11], rotation: [0, 0.25, 0.35], scale: [0.9, 1.1, 0.55], render: () => <LightShafts /> },
  { id: "shaftB", position: [-8.5, 0, -14.5], rotation: [0, -0.2, -0.28], scale: [0.85, 1.0, 0.5], render: () => <LightShafts /> },
  { id: "fogGlow", position: [-12.5, 5.2, -11.5], render: () => <FogLamp /> },
  { id: "mist", position: [0, 0, 0], render: () => <MistField /> },
];

const projVec = new THREE.Vector3();
const projOutMap = new Map<string, ProjectedMark[]>();
const lastCamElems = new Float32Array(16);

function MarksProjector() {
  const stateRef = useRef({ lastW: 0, lastH: 0, lastCount: 0, init: false });

  useFrame(({ camera, size }) => {
    if (typeof document !== "undefined" && document.hidden) return;
    const sources = getMarkSources();
    if (sources.size === 0) return;

    camera.updateMatrixWorld();
    const el = camera.matrixWorld.elements;
    const st = stateRef.current;
    let dirty = !st.init || st.lastW !== size.width || st.lastH !== size.height || st.lastCount !== sources.size;
    if (!dirty) {
      for (let i = 0; i < 16; i++) {
        if (Math.abs(el[i] - lastCamElems[i]) > 1e-4) {
          dirty = true;
          break;
        }
      }
    }
    if (!dirty) return;

    st.init = true;
    st.lastW = size.width;
    st.lastH = size.height;
    st.lastCount = sources.size;
    lastCamElems.set(el);

    // Reuse persistent Map & mark objects to avoid per-frame GC churn
    for (const [key, pts] of sources) {
      let arr = projOutMap.get(key);
      if (!arr || arr.length !== pts.length) {
        arr = pts.map(() => ({ x: 0, y: 0, visible: false }));
        projOutMap.set(key, arr);
      }
      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        projVec.set(pt[0], pt[1], pt[2]).project(camera);
        arr[i].x = ((projVec.x + 1) / 2) * size.width;
        arr[i].y = ((1 - projVec.y) / 2) * size.height;
        arr[i].visible = projVec.z < 1;
      }
    }
    publishProjectedMarks(projOutMap);
  });
  return null;
}

function DprSync() {
  const setDpr = useThree((s) => s.setDpr);
  const vpDpr = useThree((s) => s.viewport.dpr);
  const { dprOverride } = useSyncExternalStore(runtimeStore.subscribe, runtimeStore.get);
  const presetDpr = useQualityValue("dpr");

  useEffect(() => {
    setDpr(dprOverride ?? presetDpr);
  }, [dprOverride, presetDpr, setDpr]);

  useEffect(() => {
    runtimeStore.set({ dpr: vpDpr });
  }, [vpDpr]);

  return null;
}

/** Dynamically steps DPR down (and disables bloom if severely struggling) to keep weak GPUs smooth. */
function AdaptiveDprGovernor() {
  const stateRef = useRef({ frames: 0, elapsed: 0, rung: 0, cooldown: 3.0 });

  useFrame((_, rawDt) => {
    if (!warmup.ready || (typeof document !== "undefined" && document.hidden)) return;
    const dt = Math.min(rawDt, 0.25);
    const st = stateRef.current;
    if (st.cooldown > 0) {
      st.cooldown -= dt;
      return;
    }
    st.frames += 1;
    st.elapsed += dt;
    if (st.elapsed < 1.8) return;

    const avgMs = (st.elapsed / Math.max(1, st.frames)) * 1000;
    st.frames = 0;
    st.elapsed = 0;

    if (avgMs > 30 && st.rung < 3) {
      st.rung += 1;
      st.cooldown = 2.0;
      const cur = runtimeStore.get();
      if (st.rung === 1) {
        runtimeStore.set({ dprOverride: Math.min(quality.dpr, 0.85), rung: 1 });
      } else if (st.rung === 2) {
        runtimeStore.set({
          dprOverride: Math.min(quality.dpr, 0.72),
          rung: 2,
          lowered: { ...cur.lowered, bloom: false },
        });
      } else {
        runtimeStore.set({
          dprOverride: 0.62,
          rung: 3,
          lowered: { ...cur.lowered, bloom: false },
        });
      }
    }
  });

  return null;
}

function SceneItems() {
  const dropped = useQualityValue("dropItems");
  return (
    <>
      {SCENE_ITEMS.filter((it) => !dropped.includes(it.id)).map((it) => (
        <group key={it.id} name={it.id} position={it.position} rotation={it.rotation ?? [0, 0, 0]} scale={it.scale ?? [1, 1, 1]}>
          {it.render()}
        </group>
      ))}
    </>
  );
}

export default function Scene({
  revealed,
  onRevealed,
  grip,
  children,
}: {
  revealed: boolean;
  onRevealed?: () => void;
  grip?: GripChannel;
  children?: ReactNode;
}) {
  const defaultGrip = useMemo(createGripChannel, []);
  const activeGrip = grip ?? defaultGrip;
  const controlValues = useControlValues();
  const setControlValue = useSetControlValue();

  return (
    <Canvas
      camera={{ far: 500, fov: 35, near: 0.1 }}
      dpr={quality.dpr}
      style={{ touchAction: "none" }}
      shadows={false}
      gl={async (defaultProps) => {
        const needsWideColor = quality.bloom && quality.antialias !== "taa";
        const requiredLimits: Record<string, number> = needsWideColor ? { maxColorAttachmentBytesPerSample: 64 } : {};
        const navGpu = typeof navigator !== "undefined" ? (navigator as any).gpu : undefined;
        if (!forceWebGL && navGpu) {
          try {
            const adapter = await navGpu.requestAdapter();
            const maxSB = adapter?.limits?.maxStorageBuffersPerShaderStage ?? 8;
            if (maxSB >= 10) requiredLimits.maxStorageBuffersPerShaderStage = Math.min(16, maxSB);
          } catch {
            // Fall back to default limits
          }
        }
        const renderer = new THREE.WebGPURenderer({
          ...(defaultProps as any),
          forceWebGL,
          ...(Object.keys(requiredLimits).length > 0 ? { requiredLimits } : {}),
        });
        await renderer.init();
        const isWebGPU = "isWebGPUBackend" in renderer.backend && Boolean((renderer.backend as any).isWebGPUBackend);
        runtimeStore.set({ backend: isWebGPU ? "WebGPU" : "WebGL" });
        return renderer as any;
      }}
    >
      <ControlsProvider values={controlValues} setValue={setControlValue}>
        <SkyDome />
        <SceneItems />
        <VolumetricFog />
        <RevealController revealed={revealed} onRevealed={onRevealed} grip={activeGrip} />
        <CameraRig />
        <PostFX />
        <MarksProjector />
        <DprSync />
        <AdaptiveDprGovernor />
        {children}
      </ControlsProvider>
    </Canvas>
  );
}
