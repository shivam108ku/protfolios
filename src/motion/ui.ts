import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { animate, createTimeline, stagger } from "animejs";

export { animate, createTimeline, stagger };

const stepCurve = (steps: number[]) => (t: number) =>
  t >= 1 ? 1 : steps[Math.floor(t * steps.length)];

export const EASE = {
  enter: "outQuad",
  expo: "outExpo",
  snap: "outBack",
  settle: "outQuart",
  exit: "inQuad",
  ignite: stepCurve([0, 0.3, 0.1, 0.8, 0.45, 1]),
  cutout: stepCurve([0, 0.7, 0.35, 0.95, 0.8, 1]),
};

export const frameMs = (frames: number) => Math.round((frames * 1000) / 30);
export const staggerCap = (step: number, count: number, cap = 300) =>
  Math.min(step, cap / Math.max(count, 1));

export const fadeIn = (from = 0) => ({ opacity: [from, 1] });
export const fadeOut = (to = 0) => ({ opacity: [1, to] });
export const scaleIn = (from = 0.2) => ({ opacity: [0, 1], scale: [from, 1] });
export const drawRule = (axis: "x" | "y"): Record<string, number[]> =>
  axis === "x" ? { scaleX: [0, 1] } : { scaleY: [0, 1] };

const IGNITE_KEYFRAMES: [number, number][] = [
  [1, 40],
  [0.05, 60],
  [0.9, 50],
  [0.1, 40],
  [1, 90],
];

const CUTOUT_KEYFRAMES: [number, number][] = [
  [0.15, 50],
  [0.85, 40],
  [0.08, 70],
  [0.5, 30],
  [0, 120],
];

function mapFrames(frames: [number, number][], start: number | undefined, scale: number) {
  return frames.map(([to, dur], idx) =>
    idx === 0 && start !== undefined
      ? { from: start, to, duration: dur * scale }
      : { to, duration: dur * scale }
  );
}

export const flicker = Object.assign(
  (start = 0, scale = 1) => ({ opacity: mapFrames(IGNITE_KEYFRAMES, start, scale) }),
  {
    misfire: (start = 0, gap = 200, scale = 1) => ({
      opacity: mapFrames(
        [
          [1, 50],
          [0.06, 70],
          [0.06, gap],
          [0.85, 45],
          [0.15, 55],
          [1, 110],
        ],
        start,
        scale
      ),
    }),
    on: (start = 0, scale = 1) => mapFrames(IGNITE_KEYFRAMES, start, scale),
    off: (start: number | undefined, scale = 1) => mapFrames(CUTOUT_KEYFRAMES, start, scale),
  }
);

export const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const INK_RGB = "rgb(232, 236, 239)";
const VOID_RGB = "rgb(11, 13, 16)";
const INK_TRANSPARENT = "rgba(232, 236, 239, 0)";

export function flashInvert(el: HTMLElement, duration = frameMs(6)) {
  if (prefersReducedMotion()) return;
  el.style.color = "";
  const originalColor = getComputedStyle(el).color;
  animate(el, {
    backgroundColor: [INK_RGB, INK_TRANSPARENT],
    color: [VOID_RGB, originalColor],
    duration,
    ease: EASE.cutout,
    onComplete: () => {
      el.style.removeProperty("color");
    },
  });
}

const hoverCache = new WeakMap<HTMLElement, { color: string; border: string }>();
export function hoverInvert(el: HTMLElement, active: boolean, timing = { in: frameMs(4), out: frameMs(8) }) {
  if (!hoverCache.has(el)) {
    const cs = getComputedStyle(el);
    hoverCache.set(el, { color: cs.color, border: cs.borderColor });
  }
  const orig = hoverCache.get(el)!;
  animate(el, {
    backgroundColor: active ? INK_RGB : INK_TRANSPARENT,
    color: active ? VOID_RGB : orig.color,
    borderColor: active ? INK_RGB : orig.border,
    duration: prefersReducedMotion() ? 0 : active ? timing.in : timing.out,
    ease: active ? EASE.ignite : EASE.cutout,
  });
}

export function pulsePress(el: HTMLElement) {
  if (!prefersReducedMotion()) animate(el, flicker(0.25, 0.4));
}

const SCRAMBLE_GLYPHS = "▪▫/\\_<>01#";
const activeScrambles = new WeakMap<HTMLElement, () => void>();

export function scrambleText(
  el: HTMLElement,
  target: string,
  duration = frameMs(13),
  glyphs = SCRAMBLE_GLYPHS
): () => void {
  activeScrambles.get(el)?.();
  if (prefersReducedMotion()) {
    el.textContent = target;
    return () => {};
  }
  const startText = el.textContent ?? "";
  const len = Math.max(startText.length, target.length);
  const thresholds = Array.from({ length: len }, (_, i) => (i / len) * 0.6 + 0.4 * Math.random());
  const t0 = performance.now();
  let lastTick = -1;
  let raf = 0;

  const done = () => {
    cancelAnimationFrame(raf);
    el.textContent = target;
    activeScrambles.delete(el);
  };

  const step = (now: number) => {
    const p = (now - t0) / duration;
    const tick = Math.floor((now - t0) / frameMs(1));
    if (tick !== lastTick) {
      lastTick = tick;
      el.textContent = thresholds
        .map((th, i) => {
          const ch = target[i] ?? "";
          if (p >= th) return ch;
          if (p < th * 0.35) return startText[i] ?? "";
          return ch === " " ? " " : glyphs[Math.floor(Math.random() * glyphs.length)];
        })
        .join("");
    }
    if (p < 1) raf = requestAnimationFrame(step);
    else done();
  };

  raf = requestAnimationFrame(step);
  activeScrambles.set(el, done);
  return done;
}

export function lockElementWidth(el: HTMLElement, ms: number) {
  const { width } = el.getBoundingClientRect();
  const styles = { display: "inline-block", width: `${width}px`, "white-space": "nowrap" };
  const prev = Object.fromEntries(Object.keys(styles).map((k) => [k, el.style.getPropertyValue(k)]));
  for (const [k, v] of Object.entries(styles)) el.style.setProperty(k, v);
  window.setTimeout(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v) el.style.setProperty(k, v);
      else el.style.removeProperty(k);
    }
  }, ms);
}

function morphWidth(el: HTMLElement, nextText: string, duration: number, ease: string) {
  const w0 = el.getBoundingClientRect().width;
  const prevWidth = el.style.width;
  el.style.removeProperty("width");
  const prevText = el.textContent;
  el.textContent = nextText;
  const w1 = el.getBoundingClientRect().width;
  el.textContent = prevText;
  el.style.width = prevWidth;

  const lock = { display: "inline-block", "white-space": "nowrap", "clip-path": "inset(0)" };
  const prev = Object.fromEntries(Object.keys(lock).map((k) => [k, el.style.getPropertyValue(k)]));
  for (const [k, v] of Object.entries(lock)) el.style.setProperty(k, v);
  el.style.width = `${w0}px`;

  const restore = () => {
    el.style.removeProperty("width");
    for (const [k, v] of Object.entries(prev)) {
      if (v) el.style.setProperty(k, v);
      else el.style.removeProperty(k);
    }
  };

  if (prefersReducedMotion() || Math.abs(w1 - w0) < 0.5) {
    window.setTimeout(restore, duration + 200);
  } else {
    animate(el, {
      width: [`${w0}px`, `${w1}px`],
      duration,
      ease,
      onComplete: () => window.setTimeout(restore, 200),
    });
  }
}

export const SWIPE_CONFIG = {
  swipe: true,
  swipeIn: 320,
  swipeOut: 420,
  swipeEase: "outExpo",
  duration: 12,
  flash: true,
  flashKind: "texte" as const,
  flashFrames: 6,
  glyphs: SCRAMBLE_GLYPHS,
};

export function swipeScramble(
  textEl: HTMLElement,
  barEl: HTMLElement | null,
  cfg = SWIPE_CONFIG,
  nextText = textEl.dataset.text ?? ""
) {
  const trigger = () => {
    morphWidth(textEl, nextText, frameMs(cfg.duration), cfg.swipeEase);
    textEl.textContent = "\u00A0";
    if (cfg.flash) animate(textEl, flicker(0, cfg.flashFrames / 6));
    scrambleText(textEl, nextText, frameMs(cfg.duration), cfg.glyphs);
  };
  if (!cfg.swipe || barEl === null) return trigger();
  barEl.style.transformOrigin = "0% 50%";
  createTimeline()
    .add(barEl, { scaleX: [0, 1], duration: cfg.swipeIn, ease: cfg.swipeEase })
    .call(() => {
      barEl.style.transformOrigin = "100% 50%";
      trigger();
    })
    .add(barEl, { scaleX: [1, 0], duration: cfg.swipeOut, ease: cfg.swipeEase });
}

// Motion key registry + timeline hooks
export const MOTION_ATTR = "data-motion";
export function makeMotionKeys<T extends string>(_keys: T[]) {
  return {
    key: (name: T) => ({ [MOTION_ATTR]: name }),
    keys: _keys,
  };
}

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

const activeTimelines = new Set<any>();
function pruneTimelines() {
  for (const tl of activeTimelines) {
    if (tl.completed || tl.cancelled) activeTimelines.delete(tl);
  }
}
export function trackTimeline(tl: any) {
  pruneTimelines();
  activeTimelines.add(tl);
}
export function tracksSettled() {
  pruneTimelines();
  return activeTimelines.size === 0;
}

const replayListeners = new Set<(label?: string) => void>();
export function emitReplay(label?: string) {
  for (const fn of replayListeners) fn(label);
}
export function onReplay(fn: (label?: string) => void) {
  replayListeners.add(fn);
  return () => {
    replayListeners.delete(fn);
  };
}

export function useMotionTimeline<T extends Record<string, any>>(
  ref: RefObject<HTMLElement | null>,
  builder: (select: (key: string) => HTMLElement[], opts: T) => any,
  opts: T
) {
  const tlRef = useRef<any>(null);
  const [tick, setTick] = useState(0);
  const id = useId();
  const { head = 0, scrub = false } = opts;

  useEffect(() => onReplay((lbl) => lbl === undefined && setTick((c) => c + 1)), []);

  const depsKey = JSON.stringify({ ...opts, head: 0 });
  useIsomorphicLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const tl = builder(
      (k) => Array.from(el.querySelectorAll<HTMLElement>(`[${MOTION_ATTR}="${k}"]`)),
      opts
    );
    tl.init();
    if (scrub) {
      tl.pause();
    } else if (prefersReducedMotion()) {
      tl.pause();
      tl.seek(tl.duration, true);
    }
    tlRef.current = tl;
    return () => {
      tlRef.current = null;
      tl.revert();
    };
  }, [depsKey, id, ref, builder, tick]);

  useEffect(() => {
    const tl = tlRef.current;
    if (tl !== null && scrub) {
      tl.pause();
      tl.seek(head * tl.duration, true);
    }
  }, [head, scrub, tick]);
}

export interface GripChannel {
  set: (v: number) => void;
  at: () => number;
  subscribe: (fn: (v: number) => void) => () => void;
}

export function createGripChannel(): GripChannel {
  let val = 0;
  const subs = new Set<(v: number) => void>();
  return {
    set(v) {
      val = v;
      for (const fn of subs) fn(v);
    },
    at: () => val,
    subscribe(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
  };
}

function gripTime(tl: any, labels: string | string[] | undefined, progress: number) {
  const arr = (typeof labels === "string" ? [labels] : labels ?? []).map(
    (l) => tl.labels[l] ?? tl.duration
  );
  if (arr.length === 0) arr.push(tl.duration);
  const idx = Math.min(arr.length - 1, Math.max(0, Math.floor(progress)));
  const start = idx === 0 ? 0 : arr[idx - 1];
  return start + (arr[idx] - start) * Math.min(1, Math.max(0, progress - idx));
}

export function useSceneTimeline<T extends Record<string, any>>(
  tracks: Record<string, { hold: () => void; release: () => void; live: any }>,
  builder: (acquire: (name: any) => any, opts: T) => any,
  opts: T & {
    head?: number;
    play?: boolean;
    scrub?: boolean;
    skip?: boolean;
    grip?: GripChannel;
    gripTo?: string;
    doneAt?: string;
    onDone?: () => void;
  }
) {
  const tlRef = useRef<any>(null);
  const [tick, setTick] = useState(0);
  const replayLabelRef = useRef<string | undefined>(undefined);
  const { head = 0, play = false, scrub = false, skip = false, grip, gripTo, doneAt } = opts;
  const playRef = useRef(play);
  playRef.current = play;
  const onDoneRef = useRef(opts.onDone);
  onDoneRef.current = opts.onDone;

  useEffect(
    () =>
      onReplay((lbl) => {
        replayLabelRef.current = lbl;
        setTick((c) => c + 1);
      }),
    []
  );

  const depsKey = JSON.stringify({ ...opts, head: 0 });
  useIsomorphicLayoutEffect(() => {
    const held = new Set<{ hold: () => void; release: () => void }>();
    const tl = builder((name: string) => {
      const t = tracks[name];
      if (!held.has(t)) {
        held.add(t);
        t.hold();
      }
      return t.live;
    }, opts);

    const doneMarker = doneAt === undefined ? undefined : tl.labels[doneAt];
    if (doneMarker !== undefined) tl.call(() => onDoneRef.current?.(), doneMarker);
    tl.init();
    tl.pause();
    const prevComplete = tl.onComplete;
    tl.onComplete = (inst: any) => {
      for (const t of held) t.release();
      prevComplete?.(inst);
      onDoneRef.current?.();
    };

    if (skip || replayLabelRef.current === "@release" || prefersReducedMotion()) {
      tl.seek(tl.duration, true);
      for (const t of held) t.release();
      onDoneRef.current?.();
    } else if (play && !scrub) {
      const startAt =
        replayLabelRef.current === undefined
          ? grip
            ? gripTime(tl, gripTo, grip.at())
            : undefined
          : tl.labels[replayLabelRef.current];
      if (startAt !== undefined) tl.seek(startAt, true);
      tl.play();
      trackTimeline(tl);
    } else if (grip && !scrub) {
      const g = gripTime(tl, gripTo, grip.at());
      tl.seek(g + 1, true);
      tl.seek(g, true);
    }

    tlRef.current = tl;
    return () => {
      tlRef.current = null;
      tl.revert();
      for (const t of held) t.release();
    };
  }, [depsKey, builder, tracks, tick]);

  useEffect(() => {
    const tl = tlRef.current;
    if (tl !== null && scrub) {
      tl.pause();
      tl.seek(head * tl.duration, true);
    }
  }, [head, scrub, tick]);

  useEffect(() => {
    if (!grip) return;
    return grip.subscribe((p) => {
      const tl = tlRef.current;
      if (!tl || playRef.current || scrub) return;
      tl.seek(gripTime(tl, gripTo, p), true);
    });
  }, [grip, gripTo, scrub, tick]);
}
