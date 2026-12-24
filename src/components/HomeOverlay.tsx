import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  animate,
  createTimeline,
  EASE,
  fadeIn,
  flicker,
  flashInvert,
  frameMs,
  hoverInvert,
  makeMotionKeys,
  prefersReducedMotion,
  pulsePress,
  stagger,
  staggerCap,
  SWIPE_CONFIG,
  swipeScramble,
  useMotionTimeline,
} from "../motion/ui";
import {
  DISPLAY_LINE_CLASS,
  PROJECT_COPY,
  PROJECTS,
  READOUT_CLASS,
  TEXT_TRIM_CLASS,
} from "../data/projects";
import { homeUiControls } from "../state/controls";
import {
  arrowMarkKey,
  CALLOUT_GAP,
  CALLOUT_MARK_KEY,
  FORM_MARK_KEY,
  getProjectedMarks,
  isFormInteractive,
  marksHudState,
  onNavTucked,
  onProjectedMarks,
  onScrollProgress,
  scheduleOnHomeReady,
  setHoveredArrow,
} from "../state/marks";
import {
  getCurrentView,
  getIsOpen,
  getProjectIndex,
  goHome,
  openAbout,
  openCurrentProject,
  selectProjectIndex,
  useCurrentView,
  useIsOpen,
  useProjectIndex,
} from "../state/navigation";
import { quality, runtimeStore, showFpsHud } from "../state/quality";
import { ABOUT_COPY } from "../data/projects";
import { PixelArrow } from "./Icons";
import { playHover, playSwitch, toggleAudioMuted, useAudioState } from "../audio/soundEngine";

const { key: homeKey } = makeMotionKeys(["nav", "rail", "shade", "meta", "title", "cta", "hint"]);

function buildHomeHudTimeline(select: (k: string) => HTMLElement[], opts: { delay: number; speed: number }) {
  const tl = createTimeline({
    defaults: { duration: frameMs(5), ease: EASE.ignite },
    delay: opts.delay * 1000,
    playbackRate: opts.speed,
  });
  const nav = select("nav");
  const rail = select("rail");

  return tl
    .add(nav, { ...fadeIn(), delay: stagger(staggerCap(frameMs(2), nav.length)) }, 0)
    .add(rail, { ...fadeIn(), delay: stagger(staggerCap(frameMs(2), rail.length)) }, frameMs(2))
    .add(select("shade"), { ...fadeIn(), duration: frameMs(30), ease: EASE.settle }, 0)
    .add(select("meta"), { ...fadeIn() }, frameMs(5))
    .add(select("title"), { ...fadeIn(), duration: frameMs(7) }, frameMs(6))
    .add(marksHudState, { presence: [0, 1], duration: frameMs(6), ease: "linear" }, frameMs(6))
    .add(select("cta"), { ...fadeIn() }, frameMs(10))
    .add(select("hint"), { ...flicker.misfire() }, frameMs(13));
}

function toggleHudVisible(el: HTMLElement, show: boolean) {
  animate(el, { opacity: show ? 1 : 0, duration: frameMs(5), ease: show ? EASE.ignite : EASE.cutout });
  animate(marksHudState, { shown: show ? 1 : 0, duration: frameMs(6), ease: "linear" });
}

function ScrambleSwapText({ text, className = "" }: { text: string; className?: string }) {
  const textRef = useRef<HTMLSpanElement | null>(null);
  const swipeRef = useRef<HTMLSpanElement | null>(null);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    if (mounted.current) {
      swipeScramble(el, swipeRef.current, SWIPE_CONFIG, text);
    } else {
      mounted.current = true;
      el.textContent = text;
    }
  }, [text]);

  return (
    <span className="relative inline-block">
      <span className={className} ref={textRef} />
      <span
        ref={swipeRef}
        className="pointer-events-none absolute inset-0 bg-ink"
        style={{ background: "var(--color-ink)", transform: "scaleX(0)", transformOrigin: "0% 50%" }}
      />
    </span>
  );
}

function HoverDecodeLabel({ text, className = "" }: { text: string; className?: string }) {
  const armed = useRef(true);
  return (
    <span
      className="relative inline-block"
      onPointerEnter={(e) => {
        if (!armed.current) return;
        armed.current = false;
        const label = e.currentTarget.querySelector<HTMLElement>("[data-decode]");
        if (label) swipeScramble(label, e.currentTarget.querySelector<HTMLElement>("[data-swipe]"), SWIPE_CONFIG, text);
      }}
      onPointerLeave={() => {
        armed.current = true;
      }}
    >
      <span className={className} data-decode>
        {text}
      </span>
      <span
        data-swipe
        className="pointer-events-none absolute inset-0 bg-ink"
        style={{ transform: "scaleX(0)", transformOrigin: "0% 50%" }}
      />
    </span>
  );
}

const ctaRefs = new Set<HTMLButtonElement>();
function hoverAllCtas(active: boolean) {
  for (const btn of ctaRefs) hoverInvert(btn, active);
}

function CalloutTagChips({ tags, highlightFirst = false }: { tags: string[]; highlightFirst?: boolean }) {
  return (
    <span className="flex flex-wrap gap-1">
      {tags.map((t, i) => (
        <span
          key={i}
          className={`${READOUT_CLASS} ${TEXT_TRIM_CLASS} border px-1.5 ${
            highlightFirst && i === 0 ? "border-accent/55 bg-accent/10 text-ink" : "border-white/20"
          }`}
          {...homeKey("meta")}
        >
          <ScrambleSwapText className={`${READOUT_CLASS} ${highlightFirst && i === 0 ? "text-ink" : "text-ink-2"}`} text={t} />
        </span>
      ))}
    </span>
  );
}

const INDEX_KIND_BADGE: Record<string, string> = {
  Work: "EXP",
  Startup: "SAAS",
  "Play Store": "APP",
  Internship: "INT",
};

function AudioToggleCompact() {
  const { muted } = useAudioState();
  const active = !muted;
  return (
    <button
      aria-label={muted ? "Unmute portfolio audio" : "Mute portfolio audio"}
      aria-pressed={!muted}
      className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap border px-2.5 py-1.5 text-[10px] uppercase transition-colors ${
        active
          ? "border-accent/40 bg-accent/[0.08] text-ink hover:border-accent"
          : "border-white/15 text-ink-4 hover:text-ink-2"
      }`}
      data-audio-toggle="1"
      onClick={toggleAudioMuted}
      type="button"
    >
      <span aria-hidden="true" className="inline-flex h-2.5 items-end gap-[2px]">
        {[0, 0.22, 0.44].map((delay, i) => (
          <span
            key={i}
            className={`w-[2px] ${active ? "audio-eq-bar bg-accent" : "h-[3px] bg-white/30"}`}
            style={active ? { height: "100%", animationDelay: `${delay}s` } : undefined}
          />
        ))}
      </span>
      <span>Audio {active ? "On" : "Off"}</span>
    </button>
  );
}

function AudioToggleBlock() {
  const { muted } = useAudioState();
  const active = !muted;
  return (
    <div className="col-span-2 col-start-6 grid content-start gap-3 max-md:col-span-1 max-md:col-start-2 max-md:gap-2" {...homeKey("nav")}>
      <span className="whitespace-nowrap text-ink-4">[ Audio ]</span>
      <button
        aria-label={muted ? "Unmute portfolio audio" : "Mute portfolio audio"}
        aria-pressed={!muted}
        className={`pointer-events-auto inline-flex w-fit cursor-pointer items-center gap-1.5 whitespace-nowrap uppercase transition-colors ${
          active ? "text-ink hover:text-accent" : "text-ink-4 hover:text-ink-2"
        }`}
        data-audio-toggle="1"
        onClick={toggleAudioMuted}
        type="button"
      >
        <span aria-hidden="true" className="inline-flex h-2.5 items-end gap-[2px]">
          {[0, 0.22, 0.44].map((delay, i) => (
            <span
              key={i}
              className={`w-[2px] ${active ? "audio-eq-bar bg-accent" : "h-[3px] bg-white/30"}`}
              style={active ? { height: "100%", animationDelay: `${delay}s` } : undefined}
            />
          ))}
        </span>
        <span>{active ? "On" : "Off"}</span>
      </button>
    </div>
  );
}

function FooterQuickLinks() {
  const [, githubUrl] = ABOUT_COPY.links[1];
  const [, linkedinUrl] = ABOUT_COPY.links[0];
  return (
    <div className="pointer-events-auto flex items-center gap-4">
      <a className="text-ink-3 transition-colors hover:text-ink" href={githubUrl} rel="noreferrer" target="_blank">
        GitHub ↗
      </a>
      <a className="text-ink-3 transition-colors hover:text-ink" href={linkedinUrl} rel="noreferrer" target="_blank">
        LinkedIn ↗
      </a>
    </div>
  );
}

function DesktopCallout({ index }: { index: number }) {
  const project = PROJECTS[index];
  const copy = PROJECT_COPY[project.id];
  const ref = useRef<HTMLDivElement | null>(null);
  const [placed, setPlaced] = useState(false);

  useEffect(() => {
    let shown = false;
    return onProjectedMarks(() => {
      const [pt] = getProjectedMarks(CALLOUT_MARK_KEY) ?? [];
      if (pt && ref.current) {
        if (!shown) {
          shown = true;
          setPlaced(true);
        }
        const safeX = Math.min(pt.x, Math.max(180, window.innerWidth - 360));
        ref.current.style.transform = `translate(${safeX}px, ${pt.y}px)`;
      }
    });
  }, []);

  return (
    <div ref={ref} className={`absolute top-0 left-0 max-md:hidden ${placed ? "" : "invisible"}`}>
      <div
        className="absolute grid w-max translate-y-1/2 justify-items-start gap-2 whitespace-nowrap"
        style={{ bottom: 0, left: CALLOUT_GAP }}
      >
        <CalloutTagChips highlightFirst={project.kind === "Work"} tags={[copy.what, copy.year]} />
        <ScrambleSwapText className={`${DISPLAY_LINE_CLASS} text-[54px] uppercase`} text={project.title} {...homeKey("title")} />
        <span className={`${READOUT_CLASS} bg-black/55 px-1.5 py-0.5 text-ink-2`} {...homeKey("meta")}>
          {copy.tags.slice(0, 2).join(" · ")}
        </span>
        <button
          ref={(el) => {
            if (el) {
              ctaRefs.add(el);
              return () => {
                ctaRefs.delete(el);
              };
            }
          }}
          className={`${READOUT_CLASS} pointer-events-auto -mx-1 cursor-pointer px-1`}
          onClick={openCurrentProject}
          onPointerDown={(e) => pulsePress(e.currentTarget)}
          onPointerEnter={(e) => hoverInvert(e.currentTarget, true)}
          onPointerLeave={(e) => hoverInvert(e.currentTarget, false)}
          type="button"
          {...homeKey("cta")}
        >
          → View project
        </button>
      </div>
    </div>
  );
}

function MobileActionButton({
  children,
  className = "",
  onClick,
  label,
}: {
  children: ReactNode;
  className?: string;
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      aria-label={label}
      className={`${READOUT_CLASS} pointer-events-auto flex h-11 cursor-pointer items-center justify-center border border-dashed border-white/40 text-ink ${className}`}
      onClick={onClick}
      onPointerDown={(e) => pulsePress(e.currentTarget)}
      onPointerEnter={(e) => hoverInvert(e.currentTarget, true)}
      onPointerLeave={(e) => hoverInvert(e.currentTarget, false)}
      type="button"
    >
      {children}
    </button>
  );
}

function MobileBottomCard({ index, go }: { index: number; go: (idx: number) => void }) {
  const project = PROJECTS[index];
  const copy = PROJECT_COPY[project.id];
  const touchRef = useRef<{ x: number; y: number } | null>(null);

  return (
    <div
      className="pointer-events-auto absolute inset-x-0 bottom-0 isolate grid touch-none gap-3 px-5 pt-16 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:hidden"
      onPointerCancel={() => {
        touchRef.current = null;
      }}
      onPointerDown={(e) => {
        touchRef.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerUp={(e) => {
        const start = touchRef.current;
        touchRef.current = null;
        if (!start) return;
        const dx = e.clientX - start.x;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(e.clientY - start.y)) {
          go(index + (dx < 0 ? 1 : -1));
        }
      }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-t from-black/65 via-black/35 to-transparent"
        {...homeKey("shade")}
      />
      <div className="min-w-0 max-w-full overflow-hidden">
        <ScrambleSwapText
          className={`${DISPLAY_LINE_CLASS} text-[clamp(2.15rem,10.5vw,3.4rem)] uppercase`}
          text={project.title}
          {...homeKey("title")}
        />
      </div>
      <CalloutTagChips tags={[copy.what, copy.year]} />
      <span className="mt-2 grid grid-cols-[2.75rem_1fr_2.75rem] gap-2" {...homeKey("cta")}>
        <MobileActionButton label="Previous project" onClick={() => go(index - 1)}>
          <PixelArrow dir={-1} />
        </MobileActionButton>
        <MobileActionButton onClick={openCurrentProject}>View project →</MobileActionButton>
        <MobileActionButton label="Next project" onClick={() => go(index + 1)}>
          <PixelArrow dir={1} />
        </MobileActionButton>
      </span>
      <SideProgressRail across className="relative mt-3" open={false} shown={index} {...homeKey("hint")} />
    </div>
  );
}

const ARROW_HIT_W = 100;
function ArrowHitbox({ side, onStep }: { side: -1 | 1; onStep: (s: -1 | 1) => void }) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let shown = false;
    return onProjectedMarks(() => {
      const [tail, head] = getProjectedMarks(arrowMarkKey(side)) ?? [];
      if (!tail || !head || !ref.current) return;
      if (!shown) {
        shown = true;
        setReady(true);
      }
      const len = Math.hypot(head.x - tail.x, head.y - tail.y);
      const ang = Math.atan2(head.y - tail.y, head.x - tail.x);
      ref.current.style.transform = `translate(${tail.x}px, ${tail.y}px) rotate(${ang}rad) scaleX(${len / ARROW_HIT_W}) translateY(-50%)`;
    });
  }, [side]);

  return (
    <button
      ref={ref}
      aria-label={side < 0 ? "Previous project" : "Next project"}
      className={`pointer-events-auto absolute top-0 left-0 h-10 origin-top-left cursor-pointer focus-visible:bg-white/10 focus-visible:outline-none max-md:hidden ${
        ready ? "" : "invisible"
      }`}
      onBlur={() => setHoveredArrow(side, false)}
      onClick={() => onStep(side)}
      onFocus={() => setHoveredArrow(side, true)}
      onPointerEnter={() => setHoveredArrow(side, true)}
      onPointerLeave={() => setHoveredArrow(side, false)}
      style={{ width: ARROW_HIT_W }}
      type="button"
    />
  );
}

const SEG_ACTIVE = "rgba(255, 255, 255, 1)";
const SEG_DIM = "rgba(255, 255, 255, 0.25)";
const SEG_GAP = 6;

function SideProgressRail({
  shown,
  open,
  across = false,
  className = "",
  ...rest
}: {
  shown: number;
  open: boolean;
  across?: boolean;
  className?: string;
}) {
  const barRef = useRef<HTMLSpanElement | null>(null);
  const thumbWrapRef = useRef<HTMLSpanElement | null>(null);
  const thumbRef = useRef<HTMLElement | null>(null);
  const segRefs = useRef<(HTMLElement | null)[]>([]);
  const prevState = useRef<{ shown: number; open: boolean } | null>(null);
  const scrollOffset = useRef(0);

  useLayoutEffect(() => {
    const prev = prevState.current;
    prevState.current = { shown, open };
    const segs = segRefs.current.filter((e): e is HTMLElement => e !== null);
    if (!barRef.current || !thumbWrapRef.current || !thumbRef.current || segs.length !== PROJECTS.length) return;

    const bar = barRef.current;
    const thumb = thumbWrapRef.current;
    const light = thumbRef.current;

    if (prev === null || prefersReducedMotion()) {
      bar.style.rowGap = `${open ? 0 : SEG_GAP}px`;
      thumb.style.opacity = open ? "1" : "0";
      segs.forEach((el, idx) => {
        el.style.backgroundColor = !open && idx === shown ? SEG_ACTIVE : SEG_DIM;
      });
    } else if (open && !prev.open) {
      scrollOffset.current = 0;
      thumb.style.transform = "";
      thumb.style.opacity = "1";
      animate(light, { translateY: segs[shown].offsetTop });
      for (const s of segs) s.style.backgroundColor = SEG_DIM;
      animate(bar, { rowGap: 0, duration: frameMs(27), ease: EASE.expo });
      animate(thumb, { translateY: 0, duration: frameMs(27), ease: EASE.expo });
    } else if (!open && prev.open) {
      const targetY = shown * (segs[shown].offsetHeight + SEG_GAP) - scrollOffset.current;
      animate(bar, { rowGap: SEG_GAP, duration: frameMs(27), ease: EASE.expo });
      animate(light, {
        translateY: targetY,
        duration: frameMs(27),
        ease: EASE.expo,
        onComplete: () => {
          segs[shown].style.backgroundColor = SEG_ACTIVE;
          thumb.style.opacity = "0";
        },
      });
    } else if (!open && prev.shown !== shown) {
      animate(segs[prev.shown], { backgroundColor: SEG_DIM, duration: frameMs(7), ease: EASE.exit });
      animate(segs[shown], { backgroundColor: SEG_ACTIVE, duration: frameMs(7), ease: EASE.settle });
    }
  }, [shown, open]);

  useEffect(
    () =>
      onScrollProgress((p) => {
        if (barRef.current && thumbWrapRef.current) {
          scrollOffset.current = p * (barRef.current.offsetHeight - thumbWrapRef.current.offsetHeight);
          thumbWrapRef.current.style.transform = `translateY(${scrollOffset.current}px)`;
        }
      }),
    []
  );

  const segCls = across ? "block h-[3px] flex-1" : "block h-[clamp(32px,5vh,56px)] w-[3px]";

  return (
    <span
      ref={barRef}
      aria-hidden="true"
      className={`flex ${across ? "" : "flex-col items-start"} ${className}`}
      style={across ? { columnGap: SEG_GAP } : { rowGap: SEG_GAP }}
      {...rest}
    >
      {PROJECTS.map((p, idx) => (
        <i
          key={p.id}
          ref={(el) => {
            segRefs.current[idx] = el;
          }}
          className={segCls}
          style={{ backgroundColor: SEG_DIM }}
        />
      ))}
      <span ref={thumbWrapRef} className="absolute top-0 left-0 block" style={{ opacity: 0 }}>
        <i ref={thumbRef} className={segCls} style={{ backgroundColor: SEG_ACTIVE }} />
      </span>
    </span>
  );
}

function VaranasiClock({ className = "" }: { className?: string }) {
  const readTime = () =>
    new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour12: false });
  const [time, setTime] = useState(readTime);

  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) return;
    const id = window.setInterval(() => {
      if (!document.hidden) setTime(readTime());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <span className={`tabular-nums ${className}`}>
      {time} <span className="text-ink-4">Varanasi, India</span>
    </span>
  );
}

function isInsideFormHitbox(x: number, y: number): boolean {
  const [center, edgeX, edgeY] = getProjectedMarks(FORM_MARK_KEY) ?? [];
  if (!center?.visible || !edgeX || !edgeY) return false;
  const rx = Math.hypot(edgeX.x - center.x, edgeX.y - center.y);
  const ry = Math.hypot(edgeY.x - center.x, edgeY.y - center.y);
  if (rx < 1 || ry < 1) return false;
  const nx = (x - center.x) / rx;
  const ny = (y - center.y) / ry;
  return nx * nx + ny * ny <= 1;
}

function useCanvasFormHitbox(onHoverChange: (hovered: boolean) => void) {
  useEffect(() => {
    const cursor = { x: 0, y: 0, canvas: null as HTMLCanvasElement | null };
    const down = { x: 0, y: 0, at: 0, armed: false };
    let hovered = false;
    let activeCanvas: HTMLCanvasElement | null = null;

    const canHit = (e: PointerEvent) =>
      e.target instanceof HTMLCanvasElement && isFormInteractive() >= 1 && !getIsOpen();

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "mouse") {
        cursor.x = e.clientX;
        cursor.y = e.clientY;
        cursor.canvas = canHit(e) ? (e.target as HTMLCanvasElement) : null;
      }
    };
    const onDown = (e: PointerEvent) => {
      down.x = e.clientX;
      down.y = e.clientY;
      down.at = performance.now();
      down.armed = e.pointerType !== "touch" && canHit(e) && isInsideFormHitbox(e.clientX, e.clientY);
    };
    const onUp = (e: PointerEvent) => {
      if (!down.armed) return;
      down.armed = false;
      const dist = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const elapsed = performance.now() - down.at;
      if (dist <= 8 && (e.pointerType === "mouse" || elapsed <= 400) && canHit(e) && isInsideFormHitbox(e.clientX, e.clientY)) {
        openCurrentProject();
      }
    };
    const unsub = onProjectedMarks(() => {
      const next = cursor.canvas !== null && isInsideFormHitbox(cursor.x, cursor.y);
      if (next !== hovered) {
        hovered = next;
        activeCanvas?.style.removeProperty("cursor");
        activeCanvas = next ? cursor.canvas : null;
        activeCanvas?.style.setProperty("cursor", "pointer", "important");
        onHoverChange(next);
      }
    });
    const onLeave = () => {
      cursor.canvas = null;
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    document.addEventListener("pointerleave", onLeave);
    return () => {
      unsub();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointerleave", onLeave);
      activeCanvas?.style.removeProperty("cursor");
      if (hovered) onHoverChange(false);
    };
  }, [onHoverChange]);
}

export function FpsOverlay() {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    let raf = 0;
    let frames = 0;
    let maxDt = 0;
    let lastReport = performance.now();
    let prev = lastReport;

    const tick = (now: number) => {
      frames++;
      maxDt = Math.max(maxDt, now - prev);
      prev = now;
      if (now - lastReport >= 500 && ref.current) {
        const avg = (now - lastReport) / frames;
        const { dpr, backend } = runtimeStore.get();
        ref.current.textContent = `${Math.round(1000 / avg)} fps · ${avg.toFixed(1)} ms · max ${maxDt.toFixed(0)} · T${quality.tier} · dpr ${dpr.toFixed(2)} · ${backend ?? "?"}`;
        frames = 0;
        maxDt = 0;
        lastReport = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  if (!showFpsHud) return null;
  return (
    <div
      ref={ref}
      className={`${READOUT_CLASS} pointer-events-none fixed top-1 left-1 z-50 bg-black/70 px-1.5 py-0.5 text-[10px] text-white [font-variant-numeric:tabular-nums]`}
    >
      …
    </div>
  );
}

export function HomeOverlay({
  ProjectPageComp,
  AboutPageComp,
}: {
  ProjectPageComp: React.ComponentType<{
    index: number;
    leaving: boolean;
    onGone: () => void;
    switching: boolean;
    onSwitched: () => void;
    switched: boolean;
  }>;
  AboutPageComp: React.ComponentType<{
    index: number;
    leaving: boolean;
    onGone: () => void;
  }>;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const indexBtnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const coordsRef = useRef<HTMLSpanElement | null>(null);
  const index = useProjectIndex();
  const isOpen = useIsOpen();
  const view = useCurrentView();
  const isAbout = isOpen && view === "about";
  const homeContentRef = useRef<HTMLDivElement | null>(null);
  const topBarRef = useRef<HTMLDivElement | null>(null);

  useMotionTimeline(rootRef, buildHomeHudTimeline, homeUiControls.use());
  const onFormHover = useCallback((hovered: boolean) => {
    hoverAllCtas(hovered);
    if (hovered) playHover(4);
  }, []);
  useCanvasFormHitbox(onFormHover);

  const lastStepRef = useRef(0);
  const stepTo = useCallback((nextIdx: number) => {
    const now = performance.now();
    if (now < lastStepRef.current) return;
    lastStepRef.current = now + 900;
    const prevIdx = getProjectIndex();
    selectProjectIndex(nextIdx);
    if (nextIdx !== prevIdx) playSwitch(nextIdx > prevIdx ? 1 : -1);
    if (getIsOpen() && getCurrentView() === "about") openCurrentProject();
  }, []);

  useEffect(() => {
    let accum = 0;
    let timer = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) return;
      if (getIsOpen()) return;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") stepTo(getProjectIndex() + 1);
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") stepTo(getProjectIndex() - 1);
    };
    const onWheel = (e: WheelEvent) => {
      const target = e.target;
      if (
        (target instanceof HTMLCanvasElement || (target instanceof Node && rootRef.current?.contains(target))) &&
        !getIsOpen()
      ) {
        accum += e.deltaY;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          accum = 0;
        }, 220);
        if (Math.abs(accum) >= 120) {
          stepTo(getProjectIndex() + Math.sign(accum));
          accum = 0;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onWheel);
      window.clearTimeout(timer);
    };
  }, [stepTo]);

  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) return;
    let raf = 0;
    let lx = 0;
    let ly = 0;
    const onMove = (e: PointerEvent) => {
      lx = e.clientX;
      ly = e.clientY;
      if (raf !== 0) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (coordsRef.current) {
          coordsRef.current.textContent = `x ${(lx / Math.max(1, window.innerWidth)).toFixed(3)} · y ${(
            ly / Math.max(1, window.innerHeight)
          ).toFixed(3)}`;
        }
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (raf !== 0) cancelAnimationFrame(raf);
    };
  }, []);

  useEffect(() => onNavTucked((t) => topBarRef.current?.toggleAttribute("data-tucked", t)), []);

  const prevIdxRef = useRef(index);
  useEffect(() => {
    if (prevIdxRef.current === index) return;
    prevIdxRef.current = index;
    const btn = indexBtnRefs.current[index];
    if (btn) flashInvert(btn);
  }, [index]);

  const prevOpenRef = useRef(isOpen);
  useEffect(() => {
    if (prevOpenRef.current === isOpen || homeContentRef.current === null) return;
    prevOpenRef.current = isOpen;
    const el = homeContentRef.current;
    if (isOpen) {
      toggleHudVisible(el, false);
      return;
    }
    return scheduleOnHomeReady(() => toggleHudVisible(el, true));
  }, [isOpen]);

  const [drawerState, setDrawerState] = useState({ open: isOpen, fading: false });
  const isFading = drawerState.open === isOpen ? drawerState.fading : !isOpen;
  if (drawerState.open !== isOpen) {
    setDrawerState({ open: isOpen, fading: isFading });
  }
  const onDrawerGone = useCallback(() => setDrawerState((s) => ({ ...s, fading: false })), []);

  const [projState, setProjState] = useState({ index, switched: false });
  if (!((isOpen || isFading) && view === "project") && (projState.index !== index || projState.switched)) {
    setProjState({ index, switched: false });
  }
  const isSwitching = isOpen && view === "project" && projState.index !== index;
  const onProjectSwitched = useCallback(() => setProjState({ index: getProjectIndex(), switched: true }), []);

  const hoveredIndexRef = useRef(new Set<number>());
  const decodeIndexItem = (btn: HTMLButtonElement, idx: number, title: string) => {
    if (hoveredIndexRef.current.has(idx)) return;
    hoveredIndexRef.current.add(idx);
    const label = btn.querySelector<HTMLElement>("[data-label]");
    if (label) swipeScramble(label, btn.querySelector<HTMLElement>("[data-swipe]"), SWIPE_CONFIG, title);
  };

  const navItems: [string, () => void][] = [
    ["Work", goHome],
    ["About", openAbout],
  ];

  const tuckedCls =
    "max-md:motion-safe:transition-[translate,opacity,visibility] max-md:motion-safe:duration-300 max-md:motion-safe:ease-[cubic-bezier(0.5,1,0.89,1)] max-md:data-[tucked]:motion-safe:ease-[cubic-bezier(0.11,0,0.5,0)] max-md:data-[tucked]:motion-safe:-translate-y-[calc(100%+1.25rem)] max-md:data-[tucked]:invisible max-md:data-[tucked]:opacity-0";

  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-0 z-10 text-ink">
      {(isOpen || isFading) &&
        (view === "about" ? (
          <AboutPageComp key="about" index={index} leaving={!isOpen} onGone={onDrawerGone} />
        ) : (
          <ProjectPageComp
            key={projState.index}
            index={projState.index}
            leaving={!isOpen}
            onGone={onDrawerGone}
            onSwitched={onProjectSwitched}
            switched={projState.switched}
            switching={isSwitching}
          />
        ))}

      {/* Dedicated slim single-row frosted header when a Project or About page is open — zero content overlap! */}
      {isOpen ? (
        <header
          ref={topBarRef}
          className={`${READOUT_CLASS} pointer-events-auto absolute inset-x-0 top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-white/[0.09] bg-[#05080f]/92 px-8 backdrop-blur-md max-md:h-auto max-md:min-h-14 max-md:px-4 max-md:pt-[max(0.75rem,env(safe-area-inset-top))] max-md:pb-3`}
        >
          <div className="flex items-center gap-5 max-md:gap-3">
            <button
              className="cursor-pointer whitespace-nowrap border border-white/15 bg-white/[0.04] px-3 py-1.5 text-[10px] text-ink-2 transition-colors hover:border-accent/60 hover:text-ink"
              onClick={goHome}
              type="button"
            >
              ← Index
            </button>
            <nav className="flex items-center gap-3 text-[10px]">
              {navItems.map(([label, handler]) => (
                <button
                  key={label}
                  className={`cursor-pointer uppercase transition-colors ${
                    (label === "About") === isAbout ? "text-accent" : "text-ink-3 hover:text-ink"
                  }`}
                  onClick={handler}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </nav>
          </div>

          <ol className="flex items-center gap-1.5 max-lg:hidden">
            {PROJECTS.map((proj, idx) => {
              const active = view === "project" && idx === index;
              return (
                <li key={proj.id}>
                  <button
                    className={`cursor-pointer whitespace-nowrap border px-2.5 py-1.5 text-[10px] uppercase transition-colors ${
                      active
                        ? "border-accent/60 bg-accent/[0.12] text-ink"
                        : "border-transparent text-ink-3 hover:border-white/15 hover:text-ink"
                    }`}
                    onClick={() => stepTo(idx)}
                    type="button"
                  >
                    <span className={active ? "mr-1.5 text-accent" : "mr-1.5 text-ink-4"}>
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    {proj.title}
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="flex items-center gap-4">
            <AudioToggleCompact />
          </div>
        </header>
      ) : (
        <div
          ref={topBarRef}
          className={`${READOUT_CLASS} absolute top-8 right-8 left-8 grid grid-cols-12 gap-x-6 max-md:top-[max(1.25rem,env(safe-area-inset-top))] max-md:right-5 max-md:left-5 max-md:grid-cols-4 max-md:gap-x-3 ${tuckedCls}`}
        >
          <nav className="grid content-start gap-3">
            <span className="text-ink-4">[ Nav ]</span>
            <span className="grid gap-0.5">
              {navItems.map(([label, handler], idx) => (
                <span key={label} {...homeKey("nav")}>
                  <button
                    className={`pointer-events-auto cursor-pointer uppercase ${
                      (label === "About") === isAbout ? "" : "text-ink-3 hover:text-ink-2"
                    }`}
                    onClick={handler}
                    type="button"
                  >
                    <HoverDecodeLabel text={label} />
                  </button>
                  {idx < navItems.length - 1 && ","}
                </span>
              ))}
            </span>
          </nav>

          <div className="col-span-3 grid content-start gap-3 max-md:hidden">
            <span className="text-ink-4">[ Index ]</span>
            <ol className="grid gap-0.5">
              {PROJECTS.map((proj, idx) => (
                <li key={proj.id} {...homeKey("rail")}>
                  <button
                    ref={(el) => {
                      indexBtnRefs.current[idx] = el;
                    }}
                    className={`pointer-events-auto -mx-1 cursor-pointer px-1 text-left uppercase ${
                      idx === index ? "text-ink" : "text-ink-3 hover:text-ink-2"
                    }`}
                    onClick={() => stepTo(idx)}
                    onPointerEnter={(e) => decodeIndexItem(e.currentTarget, idx, proj.title)}
                    onPointerLeave={() => hoveredIndexRef.current.delete(idx)}
                    type="button"
                  >
                    {idx === index && <span className="text-accent">▪ </span>}
                    <span className="relative inline-block">
                      <span data-label>{proj.title}</span>
                      <span
                        data-swipe
                        className="pointer-events-none absolute inset-0 bg-ink"
                        style={{ transform: "scaleX(0)", transformOrigin: "0% 50%" }}
                      />
                    </span>
                    <span className={`ml-1.5 text-[9px] ${idx === index ? "text-accent" : "text-ink-4"}`}>
                      [{INDEX_KIND_BADGE[proj.kind] ?? proj.kind}]
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </div>

          <AudioToggleBlock />

          <span
            className="col-span-3 col-start-9 w-[31ch] text-ink-3 transition-opacity duration-300 max-xl:w-[20ch] max-md:hidden"
            {...homeKey("hint")}
          >
            Full Stack · AI · Real-Time 3D
          </span>
        </div>
      )}

      {!isOpen && (
        <button
          className={`${READOUT_CLASS} pointer-events-auto absolute top-8 right-8 cursor-pointer border border-dashed border-accent/60 px-3.5 py-2 text-ink hover:border-accent max-md:top-[max(1.25rem,env(safe-area-inset-top))] max-md:right-5 max-md:px-2.5 max-md:py-1.5 max-md:text-[10px]`}
          onClick={openAbout}
          onPointerDown={(e) => pulsePress(e.currentTarget)}
          onPointerEnter={(e) => hoverInvert(e.currentTarget, true)}
          onPointerLeave={(e) => hoverInvert(e.currentTarget, false)}
          type="button"
          {...homeKey("nav")}
        >
          Get in touch →
        </button>
      )}

      <div ref={homeContentRef} inert={isOpen || undefined}>
        <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-28 bg-gradient-to-b from-black/70 to-transparent md:hidden" />
        <DesktopCallout index={index} />
        <MobileBottomCard go={stepTo} index={index} />
        <ArrowHitbox side={-1} onStep={(s) => stepTo(index + s)} />
        <ArrowHitbox side={1} onStep={(s) => stepTo(index + s)} />
      </div>

      <SideProgressRail
        className="absolute top-1/2 left-8 -translate-y-1/2 max-md:hidden"
        open={isOpen}
        shown={index}
        {...homeKey("hint")}
      />

      <footer
        className={`${READOUT_CLASS} absolute right-8 bottom-6 left-8 grid grid-cols-12 items-center gap-x-6 text-ink-3 transition-opacity duration-300 max-md:right-5 max-md:left-5 max-md:grid-cols-4 max-md:gap-x-4 ${
          isOpen ? "pointer-events-none opacity-0" : "opacity-100"
        }`}
        {...homeKey("hint")}
      >
        <div className="col-span-6 col-start-1 max-md:hidden">
          {!isOpen && <FooterQuickLinks />}
        </div>
        <span ref={coordsRef} className="col-span-2 col-start-9 tabular-nums max-md:hidden">
          x 0.500 · y 0.500
        </span>
        <VaranasiClock className="col-span-2 col-start-11 justify-self-end max-md:hidden" />
      </footer>
    </div>
  );
}
