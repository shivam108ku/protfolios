import { createContext, createElement, useContext, useMemo, type ReactNode } from "react";
import { goHome, openAbout, openCurrentProject } from "./navigation";
import { emitReplay, tracksSettled } from "../motion/ui";

export type ControlDef =
  | { kind: "number"; value: number; min?: number; max?: number; step?: number; unit?: string; hidden?: boolean; label?: string }
  | { kind: "boolean"; value: boolean; label?: string }
  | { kind: "color"; value: string; label?: string }
  | { kind: "folder"; value: boolean; label?: string }
  | { kind: "action"; label: string; run: (values: Record<string, unknown>, set: (key: string, val: unknown) => void) => void };

export type DistributiveOmit<T, K extends keyof any> = T extends any ? Omit<T, K> : never;
export type ControlSpec = DistributiveOmit<ControlDef, "value">;

export function withDefaults<T extends Record<string, any>, D extends Record<string, any>>(
  defs: T,
  defaults: D
): { [K in keyof T]: ControlDef & { value: K extends keyof D ? D[K] : any } } {
  const out: Record<string, unknown> = {};
  for (const key in defs) {
    out[key] = { ...(defs[key] as any), value: defaults[key] };
  }
  return out as any;
}

export const controlKey = (group: string, name: string) => `${group}.${name}`;

const ControlsCtx = createContext<{
  values: Record<string, unknown>;
  setValue: (key: string, val: unknown) => void;
}>({
  values: {},
  setValue: () => {},
});

export function ControlsProvider({
  children,
  values,
  setValue = () => {},
}: {
  children: ReactNode;
  values: Record<string, unknown>;
  setValue?: (key: string, val: unknown) => void;
}) {
  const ctx = useMemo(() => ({ values, setValue }), [values, setValue]);
  return createElement(ControlsCtx.Provider, { value: ctx }, children);
}

export function useControlValues() {
  return useContext(ControlsCtx).values;
}

export function useSetControlValue() {
  return useContext(ControlsCtx).setValue;
}

function coerceControl(def: ControlDef, raw: unknown) {
  switch (def.kind) {
    case "number":
      return typeof raw === "number" && Number.isFinite(raw) ? raw : def.value;
    case "boolean":
      return typeof raw === "boolean" ? raw : def.value;
    case "color":
      if (typeof raw === "string") return raw;
      if (raw && typeof raw === "object" && "hex" in raw && typeof (raw as any).hex === "string") {
        return (raw as any).hex;
      }
      return def.value;
    default:
      return raw;
  }
}

export function defineControls<T extends Record<string, any>>(spec: {
  id: string;
  name: string;
  controls: T;
}) {
  type Values = {
    [K in keyof T as T[K] extends { kind: "action" } ? never : K]: T[K] extends { value: infer V } ? V : any;
  };

  function read(allValues: Record<string, unknown>): Values {
    const out: Record<string, unknown> = {};
    for (const key in spec.controls) {
      const def = spec.controls[key] as ControlDef;
      if (def.kind === "action") continue;
      const raw = allValues[controlKey(spec.id, key)];
      out[key] = def.kind === "folder" ? (typeof raw === "boolean" ? raw : def.value) : coerceControl(def, raw);
    }
    return out as Values;
  }

  function use(): Values {
    const all = useControlValues();
    return useMemo(() => read(all), [all]);
  }

  return {
    id: spec.id,
    name: spec.name,
    uniforms: spec.controls,
    read,
    use,
  };
}

const TIMELINE_CONTROLS = {
  speed: { kind: "number" as const, min: 0.1, max: 4, step: 0.05, label: "Speed" },
  delay: { kind: "number" as const, min: 0, max: 3, step: 0.05, unit: "s", label: "Delay" },
  scrub: { kind: "boolean" as const, label: "Scrub" },
  head: { kind: "number" as const, min: 0, max: 1, step: 0.001, label: "Head" },
};

const TIMELINE_DEFAULTS = { speed: 1, delay: 0, scrub: false, head: 0 };

export function defineTimelineControls<E extends Record<string, any> = Record<string, never>>(spec: {
  id: string;
  name: string;
  values?: Partial<typeof TIMELINE_DEFAULTS>;
  extra?: E;
  beforeReplay?: (set: (key: string, val: unknown) => void) => void;
}) {
  const extra = spec.extra ?? ({} as E);
  const entries = Object.entries(extra as Record<string, ControlDef>);
  const actions = Object.fromEntries(entries.filter(([, d]) => d.kind === "action"));
  const rest = Object.fromEntries(entries.filter(([, d]) => d.kind !== "action"));

  const baseControls = withDefaults(TIMELINE_CONTROLS, { ...TIMELINE_DEFAULTS, ...spec.values });
  type ResultControls = { replay: { kind: "action"; label: string; run: any } } & typeof baseControls & E;

  return defineControls<ResultControls>({
    id: spec.id,
    name: spec.name,
    controls: {
      replay: {
        kind: "action" as const,
        label: "Replay",
        run: (_v: Record<string, unknown>, set: (key: string, val: unknown) => void) => {
          spec.beforeReplay?.(set);
          emitReplay();
        },
      },
      ...actions,
      ...baseControls,
      ...rest,
    } as unknown as ResultControls,
  });
}

export interface LiveTrack<T extends Record<string, any>> {
  live: T;
  rest: T;
  publish: (next: Partial<T>) => void;
  hold: () => void;
  release: () => void;
}

export function createTrack<T extends Record<string, any>>(
  ctrl: { uniforms: Record<string, any> },
  keys: (keyof T & string)[]
): LiveTrack<T> {
  const rest: Record<string, number> = {};
  for (const k of keys) {
    const def = ctrl.uniforms[k];
    if (def && def.kind === "number") rest[k] = def.value;
  }
  const live = { ...rest } as T;
  let holds = 0;

  return {
    live,
    rest: rest as T,
    publish(next) {
      for (const k of keys) {
        const v = next[k];
        if (typeof v === "number" && Number.isFinite(v)) {
          rest[k] = v;
          if (holds === 0) (live as Record<string, number>)[k] = v;
        }
      }
    },
    hold() {
      holds += 1;
    },
    release() {
      holds = Math.max(0, holds - 1);
      if (holds === 0) Object.assign(live, rest);
    },
  };
}

export const CAMERA_DEFAULTS = {
  orbitControls: false,
  magnet: true,
  magnetYaw: 8,
  magnetPitch: 4,
  magnetBank: 2,
  magnetSwing: 3,
  magnetEdge: 0.5,
  magnetDamping: 2.5,
  fov: 54.9,
  narrowLens: 0.3,
  shiftY: 0.147,
  near: 0.1,
  far: 500,
  positionX: 7.372,
  positionY: 1.543,
  positionZ: 8.605,
  targetX: 0.379,
  targetY: 1.464,
  targetZ: 1.457,
};

export const cameraControls = defineControls({
  id: "camera",
  name: "Camera",
  controls: withDefaults(
    {
      orbitControls: { kind: "boolean", label: "Orbit Controls" },
      magnet: { kind: "boolean", label: "Camera Magnet" },
      magnetYaw: { kind: "number", min: 0, max: 20, step: 0.1, label: "Magnet Yaw" },
      magnetPitch: { kind: "number", min: 0, max: 15, step: 0.1, label: "Magnet Pitch" },
      magnetBank: { kind: "number", min: -10, max: 10, step: 0.1, label: "Magnet Bank" },
      magnetSwing: { kind: "number", min: -10, max: 10, step: 0.1, label: "Magnet Swing" },
      magnetEdge: { kind: "number", min: 0, max: 1, step: 0.01, label: "Magnet Edge" },
      magnetDamping: { kind: "number", min: 1, max: 20, step: 0.5, label: "Magnet Damping" },
      fov: { kind: "number", min: 10, max: 110, step: 0.5, label: "Field of View" },
      narrowLens: { kind: "number", min: 0, max: 1, step: 0.05, label: "Narrow Lens" },
      shiftY: { kind: "number", min: -0.5, max: 0.5, step: 0.001, label: "Shift Y" },
      near: { kind: "number", min: 0.01, max: 5, step: 0.01, label: "Near Clip" },
      far: { kind: "number", min: 50, max: 2000, step: 10, label: "Far Clip" },
      positionX: { kind: "number", min: -50, max: 50, step: 0.01, label: "Position X" },
      positionY: { kind: "number", min: -50, max: 50, step: 0.01, label: "Position Y" },
      positionZ: { kind: "number", min: -50, max: 50, step: 0.01, label: "Position Z" },
      targetX: { kind: "number", min: -50, max: 50, step: 0.01, label: "Target X" },
      targetY: { kind: "number", min: -50, max: 50, step: 0.01, label: "Target Y" },
      targetZ: { kind: "number", min: -50, max: 50, step: 0.01, label: "Target Z" },
    },
    CAMERA_DEFAULTS
  ),
});

export const chamberLayoutControls = defineControls({
  id: "chamberLayout",
  name: "Chamber Layout",
  controls: withDefaults(
    {
      centerX: { kind: "number", min: -20, max: 20, step: 0.001, label: "Center X" },
      centerZ: { kind: "number", min: -20, max: 20, step: 0.001, label: "Center Z" },
      size: { kind: "number", min: 1, max: 30, step: 0.001, label: "Size" },
      floorY: { kind: "number", min: -5, max: 15, step: 0.001, label: "Floor Y" },
      ceilingY: { kind: "number", min: 1, max: 30, step: 0.001, label: "Ceiling Y" },
      plinthsVisible: { kind: "boolean", label: "Metal Plinths" },
      baseHeight: { kind: "number", min: 0.005, max: 2, step: 0.005, label: "Base Thickness" },
      capHeight: { kind: "number", min: 0.005, max: 2, step: 0.005, label: "Cap Thickness" },
      overhang: { kind: "number", min: 0, max: 3, step: 0.01, label: "Plinth Overhang" },
      glassVisible: { kind: "boolean", label: "Glass" },
      lightsVisible: { kind: "boolean", label: "Ceiling Lights" },
      lightsInset: { kind: "number", min: 0, max: 2, step: 0.005, label: "Lights Inset" },
      lightsDrop: { kind: "number", min: 0.001, max: 1, step: 0.001, label: "Lights Drop" },
      cellFade: { kind: "number", min: 0.01, max: 0.6, step: 0.01, label: "Cell Fade" },
      padVisible: { kind: "boolean", label: "Floor Pad" },
      padInset: { kind: "number", min: 0, max: 2, step: 0.005, label: "Pad Inset" },
      padRise: { kind: "number", min: 0.001, max: 1, step: 0.001, label: "Pad Rise" },
      wireVisible: { kind: "boolean", label: "Wireframe" },
      wireSubdivisions: { kind: "number", min: 0, max: 24, step: 1, label: "Wire Subdivisions" },
      wireVerticals: { kind: "boolean", label: "Wire Verticals" },
      wireInflate: { kind: "number", min: 0, max: 0.2, step: 0.001, label: "Wire Inflate" },
    },
    {
      centerX: 1.965,
      centerZ: 3.019,
      size: 6.472,
      floorY: 0,
      ceilingY: 11.218,
      plinthsVisible: true,
      baseHeight: 0.12,
      capHeight: 0.08,
      overhang: 0.28,
      glassVisible: true,
      lightsVisible: true,
      lightsInset: 0.08,
      lightsDrop: 0.22,
      cellFade: 0.05,
      padVisible: true,
      padInset: 0.18,
      padRise: 0.015,
      wireVisible: true,
      wireSubdivisions: 0,
      wireVerticals: true,
      wireInflate: 0.018,
    }
  ),
});

export const environmentControls = defineControls({
  id: "environment",
  name: "Environment",
  controls: withDefaults(
    {
      zenithColor: { kind: "color", label: "Zenith Color" },
      horizonColor: { kind: "color", label: "Horizon Color" },
      groundColor: { kind: "color", label: "Ground Color" },
      skyFalloff: { kind: "number", min: 0.02, max: 1.5, step: 0.01, label: "Sky Falloff" },
      groundFalloff: { kind: "number", min: 0.02, max: 1.5, step: 0.01, label: "Ground Falloff" },
      sunColor: { kind: "color", label: "Sun Color" },
      sunIntensity: { kind: "number", min: 0, max: 20, step: 0.1, label: "Sun Intensity" },
      sunElevation: { kind: "number", min: -10, max: 89, step: 1, label: "Sun Elevation" },
      sunAzimuth: { kind: "number", min: -180, max: 180, step: 1, label: "Sun Azimuth" },
      sunSize: { kind: "number", min: 0.5, max: 30, step: 0.1, label: "Sun Size" },
      ridgeVisible: { kind: "boolean", label: "Ridge Visible" },
      ridgeColor: { kind: "color", label: "Ridge Color" },
      ridgeHeight: { kind: "number", min: 0, max: 15, step: 0.1, label: "Ridge Height" },
      ridgeSoftness: { kind: "number", min: 0.05, max: 4, step: 0.05, label: "Ridge Softness" },
      lightIntensity: { kind: "number", min: 0, max: 6, step: 0.05, label: "Light Intensity" },
      ambientIntensity: { kind: "number", min: 0, max: 2, step: 0.05, label: "Ambient Intensity" },
      envIntensity: { kind: "number", min: 0, max: 3, step: 0.05, label: "Env Intensity" },
      skyVisible: { kind: "boolean", label: "Sky Visible" },
      backgroundIntensity: { kind: "number", min: 0, max: 3, step: 0.05, label: "Sky Brightness" },
    },
    {
      zenithColor: "#03050a",
      horizonColor: "#141f30",
      groundColor: "#020307",
      skyFalloff: 0.22,
      groundFalloff: 1.15,
      sunColor: "#b8cce8",
      sunIntensity: 0.85,
      sunElevation: 38,
      sunAzimuth: -145,
      sunSize: 12,
      ridgeVisible: true,
      ridgeColor: "#050911",
      ridgeHeight: 4.2,
      ridgeSoftness: 3.2,
      lightIntensity: 0.85,
      ambientIntensity: 0.22,
      envIntensity: 0.42,
      skyVisible: true,
      backgroundIntensity: 1,
    }
  ),
});

export const REVEAL_DEFAULTS = {
  grid: 1,
  lattice: 1,
  dust: 0,
  waveLines: 1,
  waveSurface: 1,
  chamberWire: 1,
  chamberWell: 1,
  shafts: 1,
  chamberGlass: 1,
  chamberLights: 1,
  rain: 1,
  form: 1,
  edgesPulse: 0,
  pulseFront: 1,
  pulseTail: 1,
  pulseSide: 0,
  roomLight: 1,
  viewRoom: 1,
  viewShafts: 1,
  viewSky: 1,
  viewPush: 0,
  viewForm: 1,
  viewRain: 1,
  viewCeiling: 1,
  aboutSurface: 1,
  aboutLines: 1,
  aboutLattice: 1,
  aboutForm: 1,
  aboutRain: 1,
  aboutScan: 0,
  aboutSweep: 0,
  aboutSky: 1,
  aboutShafts: 1,
  aboutMist: 1,
  aboutGrid: 1,
  aboutRoom: 1,
  aboutEyeX: 0,
  aboutEyeY: 0,
  aboutEyeZ: 0,
  aboutAimX: 0,
  aboutAimY: 0,
  aboutAimZ: 0,
  aboutFov: 0,
  aboutChamber: 1,
  aboutTree: 0,
};

const REVEAL_KEYS = Object.keys(REVEAL_DEFAULTS) as (keyof typeof REVEAL_DEFAULTS)[];
const unitNum = (label: string) => ({ kind: "number" as const, min: 0, max: 1, step: 0.01, label });
const meterNum = (label: string) => ({ kind: "number" as const, min: -40, max: 40, step: 0.05, unit: "m", label });

const revealUniformDefs = {
  waveLines: unitNum("Room Edges"),
  chamberWire: unitNum("Chamber Cage"),
  chamberWell: unitNum("Chamber Well"),
  waveSurface: unitNum("Room Matter"),
  grid: unitNum("Floor Grid"),
  shafts: unitNum("Light Shafts"),
  chamberLights: unitNum("Chamber Lights"),
  chamberGlass: unitNum("Chamber Glass"),
  rain: unitNum("Rain"),
  form: unitNum("Shape"),
  lattice: unitNum("Lattice"),
  dust: unitNum("Dust"),
  edgesPulse: unitNum("Edges Pulse"),
  pulseFront: unitNum("Pulse Front"),
  pulseTail: unitNum("Pulse Tail"),
  pulseSide: { kind: "number" as const, min: -1, max: 1, step: 0.01, label: "Pulse Side" },
  roomLight: unitNum("Room Light"),
  viewRoom: unitNum("View Room"),
  viewShafts: unitNum("View Shafts"),
  viewSky: unitNum("View Daylight"),
  viewPush: { kind: "number" as const, min: 0, max: 8, step: 0.05, unit: "m", label: "View Push" },
  viewForm: unitNum("View Shape"),
  viewRain: unitNum("View Rain"),
  viewCeiling: unitNum("View Ceiling"),
  aboutSurface: unitNum("About Matter"),
  aboutLines: unitNum("About Edges"),
  aboutLattice: unitNum("About Lattice"),
  aboutForm: unitNum("About Shape"),
  aboutRain: unitNum("About Rain"),
  aboutScan: unitNum("About Scan"),
  aboutSweep: unitNum("About Sweep"),
  aboutSky: unitNum("About Daylight"),
  aboutShafts: unitNum("About Shafts"),
  aboutMist: unitNum("About Mist"),
  aboutGrid: unitNum("About Grid"),
  aboutRoom: unitNum("About Room"),
  aboutEyeX: meterNum("About Eye X"),
  aboutEyeY: meterNum("About Eye Y"),
  aboutEyeZ: meterNum("About Eye Z"),
  aboutAimX: meterNum("About Aim X"),
  aboutAimY: meterNum("About Aim Y"),
  aboutAimZ: meterNum("About Aim Z"),
  aboutFov: { kind: "number" as const, min: -40, max: 60, step: 0.5, unit: "°", label: "About Fov" },
  aboutChamber: unitNum("About Chamber"),
  aboutTree: unitNum("About Tree"),
};

export const revealControls = defineControls({
  id: "reveal",
  name: "Reveal Levers",
  controls: withDefaults(revealUniformDefs, REVEAL_DEFAULTS),
});

export const cameraTrack = createTrack(cameraControls, [
  "positionX",
  "positionY",
  "positionZ",
  "targetX",
  "targetY",
  "targetZ",
  "fov",
]);

export const skyTrack = createTrack(environmentControls, [
  "sunIntensity",
  "lightIntensity",
  "envIntensity",
  "backgroundIntensity",
]);

export const revealTrack = createTrack(revealControls, REVEAL_KEYS);
export const chamberTrack = createTrack(chamberLayoutControls, ["cellFade"]);

export const sceneTracks = {
  camera: cameraTrack,
  chamber: chamberTrack,
  reveal: revealTrack,
  sky: skyTrack,
};

export function acquireTrack(trackName: keyof typeof sceneTracks) {
  return sceneTracks[trackName];
}

export function getTracksSettled() {
  return tracksSettled();
}

export const projectOpenControls = defineControls({
  id: "open",
  name: "Project Open",
  controls: {
    open: { kind: "action", label: "Open", run: openCurrentProject },
    close: { kind: "action", label: "Back to Index", run: goHome },
    ...withDefaults(
      {
        roomDim: { kind: "number", min: 0, max: 1, step: 0.01, label: "Room Dim" },
        shaftsDim: { kind: "number", min: 0, max: 1, step: 0.01, label: "Shafts Dim" },
        skyDim: { kind: "number", min: 0, max: 1, step: 0.01, label: "Daylight Dim" },
        push: { kind: "number", min: 0, max: 8, step: 0.05, unit: "m", label: "Push In" },
        openLength: { kind: "number", min: 0.1, max: 4, step: 0.05, unit: "s", label: "Dim Duration" },
        openPower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Dim Ease" },
        pushLength: { kind: "number", min: 0.1, max: 4, step: 0.05, unit: "s", label: "Push Duration" },
        shapeOut: { kind: "number", min: 0.1, max: 4, step: 0.05, unit: "s", label: "Shape Out" },
        shapePower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Shape Ease" },
        rainOut: { kind: "number", min: 0.1, max: 4, step: 0.05, unit: "s", label: "Rain Out" },
        rainLag: { kind: "number", min: 0, max: 4, step: 0.05, unit: "s", label: "Rain Lag" },
        ceilingSwitch: { kind: "number", min: 0.1, max: 4, step: 0.05, unit: "s", label: "Ceiling Out" },
        closeLength: { kind: "number", min: 0.1, max: 4, step: 0.05, unit: "s", label: "Back Duration" },
        closePower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Back Ease" },
      },
      {
        roomDim: 0.15,
        shaftsDim: 0.1,
        skyDim: 0.35,
        push: 1.5,
        openLength: 0.8,
        openPower: 3,
        pushLength: 2.6,
        shapeOut: 0.9,
        shapePower: 1,
        rainOut: 1.1,
        rainLag: 0.6,
        ceilingSwitch: 0.6,
        closeLength: 0.9,
        closePower: 2,
      }
    ),
  },
});

export const aboutViewControls = defineControls({
  id: "about",
  name: "About View",
  controls: {
    open: { kind: "action", label: "Open", run: openAbout },
    close: { kind: "action", label: "Back to Index", run: goHome },
    ...withDefaults(
      {
        matterOut: { kind: "number", min: 0.1, max: 6, step: 0.05, unit: "s", label: "Matter Out" },
        matterPower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Matter Ease" },
        edgesLag: { kind: "number", min: 0, max: 4, step: 0.05, unit: "s", label: "Edges Lag" },
        edgesOut: { kind: "number", min: 0.1, max: 6, step: 0.05, unit: "s", label: "Edges Out" },
        edgesPower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Edges Ease" },
        shapeOut: { kind: "number", min: 0.1, max: 6, step: 0.05, unit: "s", label: "Shape Out" },
        shapePower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Shape Ease" },
        rainOut: { kind: "number", min: 0.1, max: 6, step: 0.05, unit: "s", label: "Rain Out" },
        rainLag: { kind: "number", min: 0, max: 4, step: 0.05, unit: "s", label: "Rain Lag" },
        edgesBack: { kind: "number", min: 0.1, max: 6, step: 0.05, unit: "s", label: "Edges Back" },
        matterLag: { kind: "number", min: 0, max: 4, step: 0.05, unit: "s", label: "Matter Lag" },
        matterBack: { kind: "number", min: 0.1, max: 6, step: 0.05, unit: "s", label: "Matter Back" },
        backPower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Back Ease" },
        chamberLag: { kind: "number", min: 0, max: 4, step: 0.05, unit: "s", label: "Chamber Lag" },
        foreEdges: { kind: "number", min: 0, max: 1, step: 0.01, label: "Foreground Edges" },
        skyDim: { kind: "number", min: 0, max: 1, step: 0.01, label: "Night Sky" },
        shaftsDim: { kind: "number", min: 0, max: 1, step: 0.01, label: "Night Shafts" },
        gridDim: { kind: "number", min: 0, max: 1, step: 0.01, label: "Night Grid" },
        roomDim: { kind: "number", min: 0, max: 1, step: 0.01, label: "Night Room" },
        nightLength: { kind: "number", min: 0.1, max: 6, step: 0.05, unit: "s", label: "Night Duration" },
        nightPower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Night Ease" },
        centreAt: { kind: "number", min: 0, max: 6, step: 0.05, unit: "s", label: "Chamber Out At" },
        centreLength: { kind: "number", min: 0.1, max: 6, step: 0.05, unit: "s", label: "Chamber Out" },
        centrePower: { kind: "number", min: 1, max: 6, step: 0.5, label: "Chamber Ease" },
        clearRadius: { kind: "number", min: 0, max: 20, step: 0.1, unit: "m", label: "Clear Radius" },
        veilDim: { kind: "number", min: 0, max: 1, step: 0.01, label: "Veil Dim" },
        veilCentre: { kind: "number", min: 0, max: 1, step: 0.01, label: "Veil Centre" },
        veilBlur: { kind: "number", min: 0, max: 40, step: 0.5, unit: "px", label: "Veil Blur" },
        veilScrolled: { kind: "number", min: 0, max: 1, step: 0.01, label: "Veil Scrolled" },
        sweep: { kind: "number", min: 0, max: 1, step: 0.01, label: "Sweep Amount" },
        sweepStart: { kind: "number", min: 0, max: 15, step: 0.05, unit: "s", label: "First Sweep" },
        sweepGap: { kind: "number", min: 0, max: 30, step: 0.5, unit: "s", label: "Sweep Gap" },
        sweepSpeed: { kind: "number", min: 0.5, max: 20, step: 0.1, unit: "m/s", label: "Sweep Speed" },
        sweepWidth: { kind: "number", min: 0.5, max: 15, step: 0.1, unit: "m", label: "Band Width" },
        sweepGlow: { kind: "number", min: 0, max: 1, step: 0.01, label: "Head Glow" },
        scanGap: { kind: "number", min: 0, max: 10, step: 0.1, unit: "m", label: "Scan Gap" },
        scanFlash: { kind: "number", min: 0, max: 4, step: 0.05, label: "Scan Flash" },
        treeLevel: { kind: "number", min: 0, max: 4, step: 0.05, label: "Tree Level" },
        treeSize: { kind: "number", min: 0.25, max: 4, step: 0.05, label: "Tree Size" },
        treeClear: { kind: "number", min: 0, max: 1, step: 0.01, label: "Tree Clear" },
        treeMotion: { kind: "number", min: 0, max: 0.3, step: 0.005, unit: "m", label: "Tree Motion" },
        treeMotionSpeed: { kind: "number", min: 0, max: 4, step: 0.05, label: "Tree Motion Speed" },
        treeBreathe: { kind: "number", min: 0, max: 1, step: 0.01, label: "Tree Breathe" },
      },
      {
        matterOut: 1.8,
        matterPower: 2,
        edgesLag: 0.8,
        edgesOut: 1.4,
        edgesPower: 2,
        shapeOut: 0.9,
        shapePower: 1,
        rainOut: 1.1,
        rainLag: 0.6,
        edgesBack: 1.6,
        matterLag: 0.5,
        matterBack: 2.2,
        backPower: 1.5,
        chamberLag: 0.8,
        foreEdges: 0.5,
        skyDim: 0.45,
        shaftsDim: 0.1,
        gridDim: 0.55,
        roomDim: 0.3,
        nightLength: 1.6,
        nightPower: 2,
        centreAt: 1.4,
        centreLength: 0.1,
        centrePower: 1,
        clearRadius: 0,
        veilDim: 0.4,
        veilCentre: 0.5,
        veilBlur: 0,
        veilScrolled: 0.35,
        sweep: 0.45,
        sweepStart: 3.5,
        sweepGap: 12,
        sweepSpeed: 4,
        sweepWidth: 3,
        sweepGlow: 0.77,
        scanGap: 9,
        scanFlash: 3.8,
        treeLevel: 1.5,
        treeSize: 1,
        treeClear: 0,
        treeMotion: 0.02,
        treeMotionSpeed: 1.95,
        treeBreathe: 0.5,
      }
    ),
  },
});

export const getOpenLandingMs = (v: { shapeOut: number }) => v.shapeOut * 1000;
export const getAboutLandingMs = (v: { shapeOut: number }) => v.shapeOut * 1000;

export function diffTrackProps<T extends Record<string, number>>(cur: T, next: Partial<T>) {
  const out: Record<string, { from: number; to: number }> = {};
  for (const k in next) {
    const val = next[k];
    if (val !== undefined) out[k] = { from: cur[k], to: val };
  }
  return out;
}

export const homeUiControls = defineTimelineControls({ id: "home", name: "Home UI" });

export const projectPageControls = defineTimelineControls({
  id: "project",
  name: "Project Page",
  extra: withDefaults(
    {
      blur: { kind: "number", min: 0, max: 40, step: 0.5, unit: "px", label: "Veil Blur" },
      dim: { kind: "number", min: 0, max: 1, step: 0.01, label: "Veil Dim" },
      scrollLerp: { kind: "number", min: 0.02, max: 1, step: 0.01, label: "Scroll Smoothing" },
    },
    { blur: 10, dim: 0.2, scrollLerp: 0.1 }
  ),
});
