export interface ProjectedMark {
  x: number;
  y: number;
  visible: boolean;
}

export const arrowMarkKey = (side: -1 | 1) => `marks · arrow ${side}`;
export const CALLOUT_MARK_KEY = "marks · callout";
export const FORM_MARK_KEY = "marks · form";
export const CALLOUT_GAP = 12;
export const HOOK_SIZE = 6;

export const marksHudState = {
  presence: 0,
  shown: 1,
  hovered: 0 as -1 | 0 | 1,
};

export const isFormInteractive = () => marksHudState.presence * marksHudState.shown;

let holdingHomeReturn = false;
const homeReturnQueue = new Set<() => void>();

export function holdHomeReturn() {
  holdingHomeReturn = true;
}

export function releaseHomeReturn() {
  holdingHomeReturn = false;
  const queued = [...homeReturnQueue];
  homeReturnQueue.clear();
  for (const fn of queued) fn();
}

export function scheduleOnHomeReady(fn: () => void): () => void {
  if (!holdingHomeReturn) {
    fn();
    return () => {};
  }
  homeReturnQueue.add(fn);
  return () => {
    homeReturnQueue.delete(fn);
  };
}

const arrowHoverListeners = new Set<(side: -1 | 1) => void>();
export function emitArrowFlash(side: -1 | 1) {
  for (const fn of arrowHoverListeners) fn(side);
}
export function onArrowFlash(fn: (side: -1 | 1) => void) {
  arrowHoverListeners.add(fn);
  return () => {
    arrowHoverListeners.delete(fn);
  };
}

const scrollProgressListeners = new Set<(p: number) => void>();
export function emitScrollProgress(p: number) {
  for (const fn of scrollProgressListeners) fn(p);
}
export function onScrollProgress(fn: (p: number) => void) {
  scrollProgressListeners.add(fn);
  return () => {
    scrollProgressListeners.delete(fn);
  };
}

let isTucked = false;
const tuckedListeners = new Set<(t: boolean) => void>();
export function setNavTucked(t: boolean) {
  if (t !== isTucked) {
    isTucked = t;
    for (const fn of tuckedListeners) fn(t);
  }
}
export function onNavTucked(fn: (t: boolean) => void) {
  tuckedListeners.add(fn);
  fn(isTucked);
  return () => {
    tuckedListeners.delete(fn);
  };
}

// 3D -> 2D projection registry
const markSources = new Map<string, [number, number, number][]>();
const projectedMarks = new Map<string, ProjectedMark[]>();
const projectedListeners = new Set<() => void>();

export function registerMarkSource(key: string, points: [number, number, number][]) {
  markSources.set(key, points);
  return () => {
    markSources.delete(key);
    projectedMarks.delete(key);
  };
}

export function getMarkSources() {
  return markSources;
}

export function publishProjectedMarks(next: Map<string, ProjectedMark[]>) {
  for (const [k, v] of next) projectedMarks.set(k, v);
  for (const fn of projectedListeners) fn();
}

export function getProjectedMarks(key: string) {
  return projectedMarks.get(key);
}

export function onProjectedMarks(fn: () => void) {
  projectedListeners.add(fn);
  return () => {
    projectedListeners.delete(fn);
  };
}

export function setHoveredArrow(side: -1 | 1, active: boolean) {
  if (active) {
    marksHudState.hovered = side;
    emitArrowFlash(side);
  } else if (marksHudState.hovered === side) {
    marksHudState.hovered = 0;
  }
}
