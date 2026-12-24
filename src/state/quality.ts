import { useSyncExternalStore } from "react";

export interface QualityPreset {
  tier: number;
  dpr: number;
  shaftSteps: number;
  reflection: boolean;
  reflectionResolution: number;
  reflectionRate: number;
  reflectionHold: boolean;
  antialias: "taa" | "fxaa" | "none";
  shafts: boolean;
  shaftScale: number;
  moteScale: number;
  mistScale: number;
  pillarLamps: number;
  bloom: boolean;
  bloomScale: number;
  exposureGain: number;
  latticeCell: number;
  anisotropy: number;
  vegetationWind: boolean;
  treeOnly: boolean;
  dropItems: string[];
  aboutForeground: boolean;
  curtainRain: number;
  curtainForm: number;
  curtainGrain: number;
  fluidIterations: number;
  curtainReflected: boolean;
  curtainMist: boolean;
  fogFineSmoke: boolean;
  puddleDetail: boolean;
  floorRipples: boolean;
  trailGrid: number;
}

const BASE_PRESET: Omit<QualityPreset, "tier"> = {
  dpr: 1.25,
  shaftSteps: 2,
  reflection: false,
  reflectionResolution: 0.25,
  reflectionRate: 6,
  reflectionHold: true,
  antialias: "none",
  shafts: false,
  shaftScale: 0.4,
  moteScale: 0.3,
  mistScale: 0.25,
  pillarLamps: 1,
  bloom: false,
  bloomScale: 0.28,
  exposureGain: 1.18,
  latticeCell: 14,
  anisotropy: 2,
  vegetationWind: false,
  treeOnly: true,
  dropItems: ["fogGlow", "mist", "dust", "lattice", "gridCeiling", "vegetation", "shaftA", "shaftB"],
  aboutForeground: true,
  curtainRain: 4000,
  curtainForm: 14000,
  curtainGrain: 1.32,
  fluidIterations: 1,
  curtainReflected: false,
  curtainMist: true,
  fogFineSmoke: false,
  puddleDetail: false,
  floorRipples: false,
  trailGrid: 0,
};

const TIER_PRESETS: Record<number, Omit<QualityPreset, "tier">> = {
  3: {
    dpr: 1,
    shaftSteps: 3,
    reflection: true,
    reflectionResolution: 0.25,
    reflectionRate: 8,
    reflectionHold: true,
    antialias: "fxaa",
    shafts: true,
    shaftScale: 0.65,
    moteScale: 0.55,
    mistScale: 0.5,
    pillarLamps: 2,
    bloom: true,
    bloomScale: 0.35,
    exposureGain: 1,
    latticeCell: 10,
    anisotropy: 2,
    vegetationWind: true,
    treeOnly: false,
    dropItems: [],
    aboutForeground: false,
    curtainRain: 10000,
    curtainForm: 30000,
    curtainGrain: 1.08,
    fluidIterations: 2,
    curtainReflected: false,
    curtainMist: true,
    fogFineSmoke: true,
    puddleDetail: true,
    floorRipples: true,
    trailGrid: 48,
  },
  2: {
    dpr: 1,
    shaftSteps: 2,
    reflection: false,
    reflectionResolution: 0.25,
    reflectionRate: 6,
    reflectionHold: true,
    antialias: "fxaa",
    shafts: true,
    shaftScale: 0.5,
    moteScale: 0.4,
    mistScale: 0.35,
    pillarLamps: 1,
    bloom: true,
    bloomScale: 0.3,
    exposureGain: 1.04,
    latticeCell: 12,
    anisotropy: 2,
    vegetationWind: false,
    treeOnly: true,
    dropItems: ["fogGlow", "vegetation"],
    aboutForeground: false,
    curtainRain: 6000,
    curtainForm: 20000,
    curtainGrain: 1.22,
    fluidIterations: 2,
    curtainReflected: false,
    curtainMist: true,
    fogFineSmoke: false,
    puddleDetail: false,
    floorRipples: true,
    trailGrid: 0,
  },
  1: {
    ...BASE_PRESET,
    bloom: true,
    bloomScale: 0.28,
    exposureGain: 1.06,
    floorRipples: false,
    curtainRain: 4000,
    curtainForm: 14000,
    curtainGrain: 1.35,
  },
  0: {
    ...BASE_PRESET,
    dpr: 1,
    moteScale: 0.2,
    mistScale: 0.2,
    curtainMist: false,
    curtainRain: 2400,
    curtainForm: 8500,
    curtainGrain: 1.55,
    latticeCell: 18,
  },
};

let cachedRendererName: string | undefined;
function getGpuRenderer(): string {
  if (cachedRendererName !== undefined) return cachedRendererName;
  try {
    const gl = document.createElement("canvas").getContext("webgl2", { powerPreference: "high-performance" });
    if (!gl) return (cachedRendererName = "");
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "";
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return (cachedRendererName = name);
  } catch {
    return (cachedRendererName = "");
  }
}

const searchParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
const offSet = new Set((searchParams.get("off") ?? "").split(",").map((s) => s.trim()).filter(Boolean));
const OFF_GROUPS: Record<string, string[]> = {
  shafts: ["shaftA", "shaftB"],
  veg: ["vegetation"],
  motes: ["dust"],
  grid: ["gridFloor", "gridCeiling"],
};

export function isFeatureOff(name: string): boolean {
  if (offSet.has(name)) return true;
  for (const [group, items] of Object.entries(OFF_GROUPS)) {
    if (offSet.has(group) && items.includes(name)) return true;
  }
  return false;
}

const MOBILE_STRONG_GPUS = [/adreno[^0-9]*(6[5-9]\d|[78]\d\d)\b/i, /mali-g7[78]/i, /mali-g7[1-9]\d/i, /immortalis/i, /xclipse/i];
const SOFTWARE_GPUS = /swiftshader|llvmpipe|softpipe|basic render/i;
const INTEGRATED_GPUS = [/intel.*\b(hd|uhd|iris)\b/i, /radeon\(tm\)\s*(vega\s*\d+\s*)?graphics/i];

function detectTier(): number {
  const override = Number(searchParams.get("tier") ?? NaN);
  if ([0, 1, 2, 3].includes(override)) return override;
  const gpu = getGpuRenderer();
  const coarse = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  const cores = typeof navigator !== "undefined" ? (navigator.hardwareConcurrency ?? 8) : 8;
  const memGB = typeof navigator !== "undefined" ? ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 16) : 16;

  if (coarse) {
    const strong = /apple/i.test(gpu) ? "gpu" in navigator : MOBILE_STRONG_GPUS.some((r) => r.test(gpu));
    return strong && memGB >= 6 ? 1 : 0;
  }
  if (SOFTWARE_GPUS.test(gpu)) return 0;
  if (memGB <= 4 || (memGB <= 8 && cores <= 4)) return 1;
  if (gpu === "" || /^brave$/i.test(gpu.trim())) return 2;
  if (INTEGRATED_GPUS.some((r) => r.test(gpu)) || cores <= 4 || memGB <= 8) return 2;
  if (/nvidia|geforce|rtx|gtx|radeon\s*rx|apple\s*m\d|arc\s*a\d/i.test(gpu)) return 3;
  return 2;
}

const dprParam = Number(searchParams.get("dpr") ?? NaN);
const wireParam = searchParams.get("wire");
export const wireMode = wireParam === "atrium" || wireParam === "full" ? wireParam : null;
export const isWireOnly = wireMode !== null;
export const isWireFull = wireMode === "full";

const revealParam = searchParams.get("reveal");
export const revealEnabled = revealParam !== "off";
export const revealSkipped = !revealEnabled || revealParam === "skip";
export const forceWebGL = searchParams.has("gl") || searchParams.get("gpu") === "webgl";
export const showFpsHud = searchParams.has("fps");

function buildQuality(): QualityPreset {
  const tier = detectTier();
  const base = { ...TIER_PRESETS[tier] };
  const devDpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const coarse = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  const dpr = dprParam > 0 ? dprParam : Math.min(base.dpr, coarse ? devDpr : Math.min(devDpr, 1));
  return {
    tier,
    ...base,
    dpr,
    ...(isFeatureOff("reflection") && { reflection: false }),
    ...(isFeatureOff("bloom") && { bloom: false }),
    ...(isFeatureOff("trail") && { trailGrid: 0 }),
    ...(isFeatureOff("wind") && { vegetationWind: false }),
    ...(isFeatureOff("curtainMist") && { curtainMist: false }),
    ...(isFeatureOff("curtainRefl") && { curtainReflected: false }),
    ...(isWireOnly && { reflection: false }),
    ...(isWireFull && {
      shafts: false,
      dropItems: [...base.dropItems, "dust", "mist", "fogGlow", "vegetation", "shaftA", "shaftB"],
    }),
  };
}

export const quality: QualityPreset = buildQuality();

interface RuntimeStats {
  dprOverride: number | null;
  dpr: number;
  reflectionRate: number;
  backend: "WebGPU" | "WebGL" | null;
  rung: number;
  lowered: Partial<QualityPreset>;
}

let runtimeStats: RuntimeStats = {
  dprOverride: null,
  dpr: quality.dpr,
  reflectionRate: quality.reflectionRate,
  backend: null,
  rung: 0,
  lowered: {},
};

const statsListeners = new Set<() => void>();
export const runtimeStore = {
  get: () => runtimeStats,
  set(patch: Partial<RuntimeStats>) {
    runtimeStats = { ...runtimeStats, ...patch };
    for (const fn of statsListeners) fn();
  },
  subscribe(fn: () => void) {
    statsListeners.add(fn);
    return () => {
      statsListeners.delete(fn);
    };
  },
};

export function readQuality<K extends keyof QualityPreset>(key: K): QualityPreset[K] {
  return (runtimeStats.lowered[key] as QualityPreset[K] | undefined) ?? quality[key];
}

export function useQualityValue<K extends keyof QualityPreset>(key: K): QualityPreset[K] {
  return useSyncExternalStore(runtimeStore.subscribe, () => readQuality(key));
}

// Warmup / Asset Loading Tracker
const STAGE_RANGES = {
  assets: [0, 0.35] as const,
  build: [0.35, 0.9] as const,
  pipelines: [0.9, 1] as const,
};

let ready = false;
let progress = 0;
let mirrorsHeld = false;
let inDecor = false;
let trackedCount = 0;
let heldCount = 0;
let watchdogExpired = false;

const readyListeners = new Set<() => void>();
const progressListeners = new Set<(p: number) => void>();
const activityListeners = new Set<() => void>();
const contexts: Array<{
  depth: string;
  hidden: () => unknown[];
  renderTarget: (camera: unknown) => unknown;
}> = [];
const primers: Array<(renderer: unknown, scene: unknown, camera: unknown) => void> = [];
const kernels = new Set<{ computeNode: () => unknown }>();
const allTracked = new Set<Promise<unknown>>();
const coreTracked = new Set<Promise<unknown>>();

function setProgress(next: number) {
  if (next <= progress) return;
  progress = Math.min(1, next);
  for (const fn of progressListeners) fn(progress);
}

async function settleSet(set: Set<Promise<unknown>>) {
  let prev = -1;
  while (prev !== set.size) {
    prev = set.size;
    await Promise.allSettled([...set]);
  }
}

export const warmup = {
  get ready() {
    return ready;
  },
  get progress() {
    return progress;
  },
  onProgress(fn: (p: number) => void) {
    progressListeners.add(fn);
    return () => {
      progressListeners.delete(fn);
    };
  },
  stage(name: keyof typeof STAGE_RANGES, ratio: number) {
    for (const fn of activityListeners) fn();
    const [a, b] = STAGE_RANGES[name];
    setProgress(a + (b - a) * Math.min(1, Math.max(0, ratio)));
  },
  get contexts() {
    return contexts;
  },
  add(ctx: { depth: string; hidden: () => unknown[]; renderTarget: (camera: unknown) => unknown }) {
    contexts.push(ctx);
  },
  addReflector({ reflector, target }: { reflector: any; target: any }, depth = "scene") {
    const orig = reflector.updateBefore.bind(reflector);
    reflector.updateBefore = (frame: unknown) => (mirrorsHeld ? undefined : orig(frame));
    contexts.push({
      depth,
      hidden: () => [target],
      renderTarget: (cam) => reflector.getRenderTarget(reflector.getVirtualCamera(cam)),
    });
  },
  addPrimer(fn: (renderer: unknown, scene: unknown, camera: unknown) => void) {
    primers.push(fn);
  },
  get primers() {
    return primers;
  },
  holdMirrors(v: boolean) {
    mirrorsHeld = v;
  },
  addKernels(list: any[]) {
    for (const k of list) kernels.add(k);
  },
  get kernels() {
    return [...kernels];
  },
  track<T>(promise: Promise<T>): Promise<T> {
    if (!ready) {
      allTracked.add(promise);
      if (!inDecor) coreTracked.add(promise);
      const done = () => {
        trackedCount++;
        if (!ready) warmup.stage("assets", trackedCount / Math.max(1, allTracked.size));
      };
      promise.then(done, done);
    }
    return promise;
  },
  decor<T>(fn: () => Promise<T>): Promise<T> {
    if (ready) return fn();
    const prevDecor = inDecor;
    inDecor = true;
    try {
      const p = new Promise<void>((r) => setTimeout(r, 0))
        .then(() => settleSet(coreTracked))
        .then(() => {
          inDecor = true;
          try {
            return fn();
          } finally {
            inDecor = false;
          }
        });
      return this.track(p);
    } finally {
      inDecor = prevDecor;
    }
  },
  assetsLoaded() {
    return settleSet(allTracked);
  },
  async hold<T>(fn: () => Promise<T>): Promise<T> {
    heldCount++;
    try {
      return await fn();
    } finally {
      heldCount--;
      if (watchdogExpired && heldCount === 0) warmup.finish();
    }
  },
  watchdog(ms: number) {
    let timer: number | undefined;
    const expire = () => {
      if (heldCount > 0 && !watchdogExpired) {
        watchdogExpired = true;
        reset();
      } else {
        warmup.finish();
      }
    };
    const reset = () => {
      window.clearTimeout(timer);
      timer = document.hidden ? undefined : window.setTimeout(expire, ms);
    };
    reset();
    activityListeners.add(reset);
    document.addEventListener("visibilitychange", reset);
    return () => {
      window.clearTimeout(timer);
      activityListeners.delete(reset);
      document.removeEventListener("visibilitychange", reset);
    };
  },
  onReady(fn: () => void) {
    readyListeners.add(fn);
    return () => {
      readyListeners.delete(fn);
    };
  },
  finish() {
    if (!ready) {
      ready = true;
      setProgress(1);
      for (const fn of readyListeners) fn();
    }
  },
};

export function useWarmupReady(): boolean {
  return useSyncExternalStore(warmup.onReady, () => warmup.ready);
}

export function fetchWithRetry(url: string, init?: RequestInit): Promise<Response> {
  const waits = [500, 1500];
  const attempt = async (): Promise<Response> => {
    for (const w of waits) {
      try {
        const res = await fetch(url, init);
        if (!res.ok) throw new Error(`${url} answered ${res.status}`);
        return res;
      } catch {
        await new Promise((r) => setTimeout(r, w));
      }
    }
    const res = await fetch(url, init);
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return res;
  };
  return attempt();
}
