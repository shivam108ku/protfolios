import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  animate,
  createTimeline,
  drawRule,
  EASE,
  fadeIn,
  fadeOut,
  flicker,
  frameMs,
  lockElementWidth,
  makeMotionKeys,
  prefersReducedMotion,
  scaleIn,
  scrambleText,
  stagger,
  useMotionTimeline,
  type GripChannel,
} from "../motion/ui";
import { defineTimelineControls, withDefaults } from "../state/controls";
import { warmup } from "../state/quality";
import { playEnterLab, playHoldProgress, resetHoldProgress } from "../audio/soundEngine";
import { DotCube, DOT_SHAPES, DOT_WAVES } from "./DotCube";
import { BlankMark, BottomCornerMark, CornersMark, DotGridMark, GlobeIcon, TopCornerMark } from "./Icons";

const COUNTER_CLASS = "font-counter counter leading-[0.86] tracking-[-0.02em]";
const PROMPT_CLASS = "font-display text-[14px] leading-[1.5] tracking-[0.04em] uppercase";

const CounterCanvas = forwardRef<{ set: (val: string) => void }, { suffix?: string; widest: string; initial?: string }>(
  function CounterCanvas({ suffix = "", widest, initial = "0" }, ref) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const srRef = useRef<HTMLSpanElement | null>(null);
    const valRef = useRef(initial);

    const draw = useCallback(() => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) return;

      const cs = getComputedStyle(canvas);
      const size = parseFloat(cs.fontSize);
      const lh = parseFloat(cs.lineHeight) || size;
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      ctx.letterSpacing = cs.letterSpacing === "normal" ? "0px" : cs.letterSpacing;

      const digitW = Math.max(...[..."0123456789"].map((d) => ctx.measureText(d).width));
      const metrics = ctx.measureText(widest);
      const ascent = metrics.fontBoundingBoxAscent;
      const descent = metrics.fontBoundingBoxDescent;
      const pad = Math.ceil(size * 0.08);
      const w = Math.ceil(digitW * widest.length + ctx.measureText(suffix).width) + pad * 2;
      const h = Math.ceil(Math.max(lh, ascent + descent)) + pad * 2;
      const dpr = window.devicePixelRatio || 1;

      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        canvas.style.margin = `${(lh - h) / 2}px ${-pad}px`;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      ctx.letterSpacing = cs.letterSpacing === "normal" ? "0px" : cs.letterSpacing;
      ctx.fillStyle = cs.color;
      ctx.textBaseline = "alphabetic";

      const baseline = (h - ascent - descent) / 2 + ascent;
      let x = pad;
      for (const ch of valRef.current) {
        ctx.textAlign = "center";
        ctx.fillText(ch, x + digitW / 2, baseline);
        x += digitW;
      }
      ctx.textAlign = "left";
      ctx.fillText(suffix, x, baseline);
    }, [suffix, widest]);

    useImperativeHandle(
      ref,
      () => ({
        set(next: string) {
          if (next !== valRef.current) {
            valRef.current = next;
            if (srRef.current) srRef.current.textContent = `${next}${suffix}`;
            draw();
          }
        },
      }),
      [draw, suffix]
    );

    useLayoutEffect(() => draw(), [draw]);

    useEffect(() => {
      const parent = canvasRef.current?.parentElement;
      if (!parent) return;
      const ro = new ResizeObserver(draw);
      ro.observe(parent);
      return () => ro.disconnect();
    }, [draw]);

    useEffect(() => {
      let alive = true;
      const el = canvasRef.current;
      if (!el) return;
      const cs = getComputedStyle(el);
      document.fonts
        .load(`${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`)
        .catch(() => undefined)
        .then(() => {
          if (alive) draw();
        });
      return () => {
        alive = false;
      };
    }, [draw]);

    return (
      <>
        <canvas aria-hidden="true" className="block" ref={canvasRef} />
        <span className="sr-only" ref={srRef}>
          {initial}
          {suffix}
        </span>
      </>
    );
  }
);

const { key: motionKey } = makeMotionKeys([
  "frame-rule-x",
  "frame-rule-y",
  "frame-corner",
  "chamber",
  "rail-left",
  "rail-right",
  "session",
  "progress",
  "count-block",
  "globe",
  "frame",
  "veil",
  "prompt",
  "sweep",
]);

const RAIL_MARKS_MAP = {
  bottom: BottomCornerMark,
  corners: CornersMark,
  grid: DotGridMark,
  none: BlankMark,
  top: TopCornerMark,
} as const;

type MarkKind = keyof typeof RAIL_MARKS_MAP;
const LEFT_RAIL_MARKS: MarkKind[] = ["corners", "top", "top", "bottom", "corners", "grid", "none", "bottom", "corners"];
const RIGHT_RAIL_MARKS: MarkKind[] = ["corners", "grid"];

function RailMarks({ className, introKey, marks }: { className: string; introKey: "rail-left" | "rail-right"; marks: MarkKind[] }) {
  return (
    <div className={`rail flex flex-col text-ink ${className}`}>
      {marks.map((kind, idx) => {
        const Comp = RAIL_MARKS_MAP[kind];
        return <Comp key={`${kind}-${idx}`} {...motionKey(introKey)} />;
      })}
    </div>
  );
}

const introControls = defineTimelineControls({
  id: "intro",
  name: "Loader intro",
  values: { speed: 1, delay: 0.2, scrub: false, head: 0 },
  extra: withDefaults(
    {
      loop: { kind: "boolean", label: "Loop preview" },
      loopDelay: { kind: "number", min: 0, max: 4, step: 0.1, unit: "s", label: "Loop pause" },
    },
    { loop: false, loopDelay: 1.2 }
  ),
});

function buildLoaderTimeline(
  select: (k: string) => HTMLElement[],
  opts: {
    delay: number;
    loop: boolean;
    loopDelay: number;
    speed: number;
    hold?: (resume: () => void) => boolean;
    onGauge?: () => void;
    onReady?: () => void;
  }
) {
  const chromeDur = frameMs(5);
  const textDur = frameMs(7);
  const tl = createTimeline({
    defaults: { duration: chromeDur, ease: EASE.ignite },
    delay: opts.delay * 1000,
    loop: opts.loop,
    loopDelay: opts.loopDelay * 1000,
    onComplete: opts.onReady,
    playbackRate: opts.speed,
  });

  tl.add(select("frame-rule-x"), { ...drawRule("x"), duration: 1100, ease: EASE.enter }, 0)
    .add(select("frame-rule-y"), { ...drawRule("y"), duration: 1100, ease: EASE.enter }, "-=850")
    .label("marks", 550)
    .add(select("frame-corner"), { ...fadeIn(), delay: stagger(frameMs(2)) }, "marks")
    .add(select("chamber"), { ...scaleIn(0.86), duration: 1400, ease: EASE.expo }, "marks")
    .label("chrome", "marks+=250")
    .add(select("rail-left"), { ...fadeIn(), delay: stagger(frameMs(1), { from: "center" }) }, "chrome")
    .add(select("globe"), { ...flicker.misfire() }, "chrome")
    .label("gauge", `chrome+=${frameMs(9)}`)
    .add(select("progress"), { ...fadeIn(), duration: textDur }, "gauge")
    .add(select("count-block"), { ...fadeIn(), duration: textDur }, "<<")
    .call(() => opts.onGauge?.(), `gauge+=${frameMs(4)}`)
    .label("outro", "gauge+=400")
    .call(() => {
      if (opts.hold?.(() => tl.play())) {
        tl.pause();
        queueMicrotask(() => tl.seek(tl.labels.outro, true));
      }
    }, "outro")
    .add(select("frame"), { "--frame-h": 100, "--open": 1, duration: 1400, ease: EASE.expo }, "outro")
    .add(select("veil"), { ...fadeOut(), duration: 1200, ease: EASE.settle }, "outro")
    .add(
      [
        ...select("count-block"),
        ...select("rail-left"),
        ...select("rail-right"),
        ...select("session"),
        ...select("globe"),
      ],
      { ...fadeOut(), duration: chromeDur, ease: EASE.cutout, delay: stagger(frameMs(1)) },
      "outro"
    )
    .add(select("progress"), { filter: ["brightness(1)", "brightness(2.6)"], duration: frameMs(2), ease: "linear" }, "outro")
    .add(select("progress"), { scaleX: [1, 0], duration: 320, ease: EASE.exit }, `outro+=${frameMs(2)}`)
    .label("prompt", `outro+=${frameMs(2) + 320 - frameMs(3)}`)
    .add(select("sweep"), { scaleX: [0, 1], duration: 320, ease: "outExpo" }, "prompt")
    .set(select("sweep"), { transformOrigin: "100% 50%" }, "prompt+=320")
    .add(select("sweep"), { scaleX: [1, 0], duration: 420, ease: "outExpo" }, "prompt+=320")
    .add(select("prompt"), { ...flicker() }, "prompt+=320")
    .call(() => opts.onReady?.(), "prompt+=320")
    .call(() => {
      for (const p of select("prompt")) {
        const text = p.dataset.text ?? "";
        lockElementWidth(p, frameMs(12) + 200);
        p.textContent = "\u00A0";
        scrambleText(p, text, frameMs(12));
      }
    }, "prompt+=320");

  return tl;
}

function useFitCube(stageRef: RefObject<HTMLDivElement | null>, holdRef: RefObject<HTMLButtonElement | null>) {
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const hold = holdRef.current;
    if (!stage || !hold) return;
    const update = () => {
      const cs = getComputedStyle(stage);
      const num = (v: string) => parseFloat(cs.getPropertyValue(v)) || 0;
      const avail = (stage.clientHeight * (num("--frame-rest") || 34)) / 200 - num("--slot-h") - num("--hint-h") - num("--bar-gap");
      const half = hold.offsetHeight / 2;
      stage.style.setProperty("--fit", String(Math.min(1, Math.max(0.35, half > 0 ? avail / half : 1))));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(stage);
    ro.observe(hold);
    return () => ro.disconnect();
  }, [stageRef, holdRef]);
}

function useGaugeProgress(
  progressBarRef: RefObject<HTMLDivElement | null>,
  counterRef: RefObject<{ set: (v: string) => void } | null>,
  onFull: () => void
) {
  const rafRef = useRef(0);
  const fullRef = useRef(false);
  const onFullRef = useRef(onFull);
  onFullRef.current = onFull;

  const paint = useCallback(
    (p: number) => {
      progressBarRef.current?.style.setProperty("--p", String(p));
      counterRef.current?.set(String(p >= 1 ? 100 : Math.floor(p * 100)));
    },
    [progressBarRef, counterRef]
  );

  const start = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    fullRef.current = false;
    let shown = 0;
    let last = performance.now();
    const startedAt = last;
    paint(0);
    const tick = (now: number) => {
      const dt = Math.min(120, now - last);
      last = now;
      // Snappy responsive progress bar that never hangs behind slow shader drivers
      const elapsed = now - startedAt;
      const target = warmup.ready || elapsed > 3800 ? 1 : Math.max(warmup.progress, Math.min(0.92, elapsed / 3200));
      const spring = (target - shown) * (1 - Math.exp(-dt / 55));
      const step = Math.min(Math.max(spring, dt / 600), dt / 180);
      shown = Math.min(target, shown + step);
      paint(shown);
      if (shown >= 0.999 && (warmup.ready || elapsed > 4200)) {
        paint(1);
        fullRef.current = true;
        onFullRef.current();
      } else {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [paint]);

  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  return { start, isFull: useCallback(() => fullRef.current, []) };
}

function useHoldCharge(onComplete: () => void, onUpdate: (v: number) => void) {
  const valRef = useRef({ value: 0 });
  const animRef = useRef<any>(null);
  const completeRef = useRef(onComplete);
  completeRef.current = onComplete;
  const updateRef = useRef(onUpdate);
  updateRef.current = onUpdate;

  useEffect(() => () => animRef.current?.cancel(), []);

  const run = (to: number, duration: number, ease: string, done = () => {}, delay = 0) => {
    animRef.current?.cancel();
    animRef.current = animate(valRef.current, {
      value: to,
      duration,
      delay,
      ease,
      onUpdate: () => updateRef.current(valRef.current.value),
      onComplete: done,
    });
  };

  return {
    press: () => {
      if (prefersReducedMotion()) return completeRef.current();
      run(1, 650 * (1 - valRef.current.value), "linear", () => completeRef.current());
    },
    release: () => {
      const cur = valRef.current.value;
      if (cur >= 1) return;
      if (cur === 0) {
        animRef.current?.cancel();
        return;
      }
      run(0, Math.max(450, 1200 * cur), "inOut(2)", undefined, 120);
    },
  };
}

function useSpaceEnterHold(
  holdBtnRef: RefObject<HTMLButtonElement | null>,
  grab: () => void,
  letGo: () => void,
  enabled: boolean
) {
  const cbRef = useRef({ grab, letGo });
  cbRef.current = { grab, letGo };

  useEffect(() => {
    if (!enabled) return;
    const isActionKey = (e: KeyboardEvent) => e.key === " " || e.key === "Enter";
    const ignoreTarget = (e: KeyboardEvent) =>
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      (e.target instanceof Element &&
        e.target !== holdBtnRef.current &&
        e.target.closest("input, textarea, select, a, button, [contenteditable]") !== null);

    const onDown = (e: KeyboardEvent) => {
      if (isActionKey(e) && !ignoreTarget(e)) {
        e.preventDefault();
        if (!e.repeat) cbRef.current.grab();
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (isActionKey(e)) {
        if (!ignoreTarget(e)) e.preventDefault();
        cbRef.current.letGo();
      }
    };
    const onBlur = () => cbRef.current.letGo();

    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [enabled, holdBtnRef]);
}

export function Loader({
  grip,
  onEnter,
  onEntered,
  ready = true,
}: {
  grip?: GripChannel;
  onEnter?: () => void;
  onEntered?: () => void;
  ready?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const holdBtnRef = useRef<HTMLButtonElement | null>(null);
  useFitCube(stageRef, holdBtnRef);

  const [phase, setPhase] = useState<"loading" | "ready" | "leaving">("loading");
  const markReady = useCallback(() => setPhase((p) => (p === "leaving" ? p : "ready")), []);

  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const counterRef = useRef<{ set: (v: string) => void } | null>(null);
  const resumeRef = useRef<(() => void) | null>(null);

  const { start: startGauge, isFull } = useGaugeProgress(
    progressBarRef,
    counterRef,
    useCallback(() => {
      resumeRef.current?.();
      resumeRef.current = null;
    }, [])
  );

  const holdUntilFull = useCallback(
    (resume: () => void) => {
      if (isFull()) return false;
      resumeRef.current = resume;
      return true;
    },
    [isFull]
  );

  useMotionTimeline(rootRef, buildLoaderTimeline, {
    ...introControls.use(),
    hold: holdUntilFull,
    onGauge: startGauge,
    onReady: markReady,
  });

  useEffect(() => {
    if (prefersReducedMotion()) markReady();
  }, [markReady]);

  useEffect(() => {
    document.fonts?.load('400 1em "Space Grotesk"').catch(() => undefined);
  }, []);

  const enterLab = () => {
    const el = rootRef.current;
    if (el && phase === "ready" && ready) {
      playEnterLab();
      setPhase("leaving");
      onEnter?.();
      animate(el, {
        ...fadeOut(),
        duration: 700,
        ease: EASE.exit,
        onComplete: () => onEntered?.(),
      });
    }
  };

  const [vessel] = useState(() => ({ fill: 0, hover: false }));
  const { press, release } = useHoldCharge(enterLab, (v) => {
    vessel.fill = v;
    grip?.set(v);
    if (v > 0.02) playHoldProgress(v);
  });

  const interactive = phase === "ready" && ready;
  const pressedRef = useRef(false);
  const startPress = () => {
    pressedRef.current = true;
    if (interactive) press();
  };
  const endPress = () => {
    pressedRef.current = false;
    resetHoldProgress();
    release();
  };
  const pressRef = useRef(press);
  pressRef.current = press;
  useEffect(() => {
    if (interactive && pressedRef.current) pressRef.current();
  }, [interactive]);

  useSpaceEnterHold(holdBtnRef, startPress, endPress, phase !== "leaving");

  return (
    <div
      ref={rootRef}
      className={`loader absolute inset-0 z-20 overflow-hidden p-6 text-ink md:p-4 ${
        phase === "leaving" ? "pointer-events-none" : `press ${interactive ? "cursor-pointer" : ""}`
      }`}
      onContextMenu={(e) => e.preventDefault()}
      onPointerCancel={(e) => e.isPrimary && endPress()}
      onPointerDown={(e) => {
        if (e.isPrimary && e.button === 0) {
          e.currentTarget.setPointerCapture(e.pointerId);
          startPress();
        }
      }}
      onPointerUp={(e) => e.isPrimary && endPress()}
    >
      <div className="absolute inset-0 bg-black/85" {...motionKey("veil")} />
      <div className="stage relative grid h-full grid-cols-12 grid-rows-8 gap-x-4 md:gap-x-6" ref={stageRef}>
        <div
          className="frame col-span-6 col-start-4 row-span-8 row-start-1"
          style={{ "--px": `${1 / (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1)}px` } as React.CSSProperties}
          {...motionKey("frame")}
        >
          <i data-rule="top" {...motionKey("frame-rule-x")} />
          <i data-rule="bottom" {...motionKey("frame-rule-x")} />
          <i data-rule="left" {...motionKey("frame-rule-y")} />
          <i data-rule="right" {...motionKey("frame-rule-y")} />
          <i className="sq" data-corner="tl" {...motionKey("frame-corner")} />
          <i className="sq" data-corner="tr" {...motionKey("frame-corner")} />
          <i className="sq" data-corner="bl" {...motionKey("frame-corner")} />
          <i className="sq" data-corner="br" {...motionKey("frame-corner")} />
        </div>

        <RailMarks
          className="fit absolute top-1/2 -translate-y-1/2 transform opacity-50 max-md:hidden"
          introKey="rail-left"
          marks={LEFT_RAIL_MARKS}
        />
        <RailMarks
          className="col-span-1 col-start-12 row-start-1 items-end justify-self-end"
          introKey="rail-right"
          marks={RIGHT_RAIL_MARKS}
        />

        <div
          className={`${PROMPT_CLASS} col-span-1 col-start-12 row-start-2 flex justify-start justify-self-end whitespace-nowrap text-ink-2 [writing-mode:vertical-rl] max-md:hidden`}
          {...motionKey("session")}
        >
          Session 0x7F3A-SK
        </div>

        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
          <button
            ref={holdBtnRef}
            aria-disabled={!interactive}
            aria-label="Hold to enter"
            className={`hold ${interactive ? "live" : ""}`}
            type="button"
            onBlur={() => {
              vessel.hover = false;
              endPress();
            }}
            onClick={(e) => {
              if (e.detail === 0 && interactive) enterLab();
            }}
            onFocus={() => {
              vessel.hover = true;
            }}
            onPointerEnter={() => {
              vessel.hover = true;
            }}
            onPointerLeave={() => {
              vessel.hover = false;
            }}
          >
            <div {...motionKey("chamber")}>
              <DotCube
                activeOpacity={0.8}
                activeScale={1.5}
                dotSize={1.5}
                height={90}
                heightSteps={12}
                overlap={0.3}
                restOpacity={0.05}
                shapes={[DOT_SHAPES.wireframe, DOT_SHAPES.surface]}
                size={70}
                spread={0.9}
                stepDuration={1}
                steps={9}
                vessel={vessel}
                wave={DOT_WAVES.down}
              />
            </div>
          </button>

          <div className="bar-slot absolute left-1/2 grid -translate-x-1/2 place-items-center">
            <div
              ref={progressBarRef}
              className="progress col-start-1 row-start-1 h-[13px] w-[128px] origin-right"
              {...motionKey("progress")}
            >
              <i className="progress-fill bg-accent" />
              <i className="progress-tail [background-image:repeating-conic-gradient(var(--brand-accent)_0%_15%,transparent_0%_50%)] [background-size:4px_4px]" />
            </div>

            <div className="relative col-start-1 row-start-1 bg-black/65 px-2.5 py-0.5 backdrop-blur-xs">
              <p
                className={`${PROMPT_CLASS} prompt px-1 whitespace-nowrap text-ink drop-shadow-[0_1px_6px_rgba(0,0,0,0.95)]`}
                data-text="Hold to enter the lab"
                {...motionKey("prompt")}
              >
                Hold to enter the lab
              </p>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-ink"
                style={{ transform: "scaleX(0)", transformOrigin: "0% 50%" }}
                {...motionKey("sweep")}
              />
              <div className="hint mt-1 bg-black/65 px-2 py-0.5 absolute top-full left-1/2 -translate-x-1/2">
                <p
                  className={`${PROMPT_CLASS} whitespace-nowrap text-ink-2 drop-shadow-[0_1px_6px_rgba(0,0,0,0.95)]`}
                  data-text="or hold Space"
                  {...motionKey("prompt")}
                >
                  or hold Space
                </p>
              </div>
            </div>
          </div>
        </div>

        <div
          className={`${COUNTER_CLASS} col-span-3 col-start-1 row-start-8 flex items-end text-ink [font-variant-numeric:tabular-nums]`}
          {...motionKey("count-block")}
        >
          <CounterCanvas ref={counterRef} suffix="%" widest="100" />
        </div>

        <div className="col-span-1 col-start-12 row-start-8 flex items-end justify-end">
          <GlobeIcon className="text-ink" size={30} {...motionKey("globe")} />
        </div>
      </div>
    </div>
  );
}
