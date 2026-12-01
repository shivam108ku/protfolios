import { useMemo, type ReactNode, useEffect, useSyncExternalStore } from "react";
import { Canvas, extend, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { createGripChannel, type GripChannel } from "../motion/ui";
import { ControlsProvider, useControlValues, useSetControlValue } from "../state/controls";
import { getMarkSources, publishProjectedMarks, type ProjectedMark } from "../state/marks";
import { forceWebGL, quality, runtimeStore, useQualityValue } from "../state/quality";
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
import { CyberSanctuaryBackground, NeuralConstellationPoints } from "./CustomBackground";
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
  { id: "atrium", position: [-6, -0.06, -6], render: () => <CyberSanctuaryBackground /> },
  { id: "atriumPoints", position: [-6, -0.06, -6], render: () => <NeuralConstellationPoints /> },
  { id: "dust", position: [0, 0, 0], render: () => <DustField /> },
  { id: "shaftA", position: [-5.388, -0.902, -1.424], rotation: [0, 0, 1.717], render: () => <LightShafts /> },
  { id: "shaftB", position: [-3, 0, 5], scale: [0.5, 1, 0.6], render: () => <LightShafts /> },
  { id: "fogGlow", position: [8.7, 0, -17.655], render: () => <FogLamp /> },
  { id: "mist", position: [0, 0, 0], render: () => <MistField /> },
];

const projVec = new THREE.Vector3();

function MarksProjector() {
  useFrame(({ camera, size }) => {
    const sources = getMarkSources();
    if (sources.size === 0) return;
    camera.updateMatrixWorld();
    const out = new Map<string, ProjectedMark[]>();
    for (const [key, pts] of sources) {
      out.set(
        key,
        pts.map(([x, y, z]) => {
          projVec.set(x, y, z).project(camera);
          return {
            x: ((projVec.x + 1) / 2) * size.width,
            y: ((1 - projVec.y) / 2) * size.height,
            visible: projVec.z < 1,
          };
        })
      );
    }
    publishProjectedMarks(out);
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
        {children}
      </ControlsProvider>
    </Canvas>
  );
}
