import Lenis from "lenis";
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  MEDIA_CLIPS,
  padIndex,
  PROJECT_COPY,
  PROJECTS,
  READOUT_CLASS,
  TEXT_TRIM_CLASS,
} from "../data/projects";
import {
  animate,
  createTimeline,
  EASE,
  hoverInvert,
  makeMotionKeys,
  prefersReducedMotion,
  pulsePress,
  stagger,
  useMotionTimeline,
} from "../motion/ui";
import {
  getOpenLandingMs,
  projectOpenControls,
  projectPageControls,
} from "../state/controls";
import { emitScrollProgress, setNavTucked } from "../state/marks";
import { getOpenedAt, goHome, openAbout, selectProjectIndex } from "../state/navigation";
import { ProjectVisualShowcase } from "./ProjectVisualShowcase";

export function SlideRevealLabel({ text }: { text: string }) {
  const cls = "block transition-transform duration-[1600ms] ease-[cubic-bezier(0.19,1,0.22,1)]";
  return (
    <span className="relative block [clip-path:inset(-0.25em_0)]">
      <span className={`${cls} group-hover:-translate-y-[102%]`}>{text}</span>
      <span aria-hidden="true" className={`${cls} absolute inset-0 translate-y-[102%] group-hover:translate-y-0`}>
        {text}
      </span>
    </span>
  );
}

const isSaveData = () => {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return conn?.saveData === true;
};

function findScrollContainer(el: HTMLElement): HTMLElement | null {
  for (let cur = el.parentElement; cur; cur = cur.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) return cur;
  }
  return null;
}

const VIDEO_SOURCES: [string, string][] = [
  ["webm", 'video/webm; codecs="av01.0.05M.08"'],
  ["mp4", "video/mp4"],
];

let leadVideoGate = Promise.resolve();

const DOT_PLACEHOLDER_STYLE: React.CSSProperties = {
  background: "radial-gradient(circle, rgb(232 236 239 / 0.28) 0.9px, transparent 1.5px) 0 0 / 6px 6px",
  maskImage: "radial-gradient(75% 75% at 50% 50%, #000, transparent)",
};

const MEDIA_EL_CLASS =
  "absolute inset-0 size-full object-cover opacity-0 transition-opacity ease-out data-[shown]:opacity-100 motion-reduce:transition-none";

function ProgressiveMedia({
  base,
  kind,
  size,
  lead = false,
  still = false,
}: {
  base: string;
  kind: "video" | "image";
  size: string;
  lead?: boolean;
  still?: boolean;
}) {
  const dotsRef = useRef<HTMLSpanElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const vidRef = useRef<HTMLVideoElement | null>(null);
  const wantVideo = kind === "video" && !still && !isSaveData();

  useEffect(() => {
    const img = imgRef.current;
    if (!img) return;
    const vid = vidRef.current;
    const scroller = findScrollContainer(img);
    const show = (el: HTMLElement) => el.toggleAttribute("data-shown", true);
    let pulse: Animation | null = null;
    let resolveGate = () => {};

    if (lead) {
      leadVideoGate = new Promise<void>((res) => {
        resolveGate = res;
        window.setTimeout(res, 4000);
      });
    }

    const loadPoster = () => {
      if (!prefersReducedMotion()) {
        pulse ??=
          dotsRef.current?.animate([{ opacity: 1 }, { opacity: 0.35 }], {
            duration: 1400,
            direction: "alternate",
            easing: "ease-in-out",
            iterations: Infinity,
          }) ?? null;
      }
      if (!img.hasAttribute("src")) {
        img.fetchPriority = lead ? "high" : "low";
        img.src = kind === "video" ? `${base}.sm.webp` : `${base}${size}.webp`;
      }
      img
        .decode()
        .then(() => show(img))
        .catch(() => undefined)
        .finally(() => {
          pulse?.pause();
          if (!vid) resolveGate();
        });
    };

    let visible = false;
    let canPlay = false;
    let loadedVid = false;
    let disposed = false;

    const loadVideo = () => {
      if (loadedVid || disposed || !vid) return;
      loadedVid = true;
      for (const [ext, type] of VIDEO_SOURCES) {
        const src = document.createElement("source");
        src.src = `${base}${size}.${ext}`;
        src.type = type;
        vid.append(src);
      }
      vid.preload = "auto";
      vid.load();
    };

    const tryPlay = () => {
      if (visible && canPlay) vid?.play().catch(() => undefined);
    };
    const onCanPlay = () => {
      canPlay = true;
      resolveGate();
      tryPlay();
    };
    const onPlaying = () => {
      if (vid) show(vid);
    };

    vid?.addEventListener("canplaythrough", onCanPlay, { once: true });
    vid?.addEventListener("playing", onPlaying, { once: true });

    const imgObs = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          imgObs.disconnect();
          loadPoster();
        }
      },
      { root: scroller, rootMargin: "100% 0px" }
    );

    const vidObs = new IntersectionObserver(
      ([entry]) => {
        visible = entry?.isIntersecting ?? false;
        if (visible) {
          if (lead) loadVideo();
          else leadVideoGate.then(loadVideo);
          tryPlay();
        } else {
          vid?.pause();
        }
      },
      { root: scroller, rootMargin: "200px 0px" }
    );

    if (lead) {
      loadPoster();
      loadVideo();
    } else {
      imgObs.observe(img);
    }
    if (vid) vidObs.observe(vid);

    return () => {
      disposed = true;
      imgObs.disconnect();
      vidObs.disconnect();
      pulse?.cancel();
      resolveGate();
      vid?.removeEventListener("canplaythrough", onCanPlay);
      vid?.removeEventListener("playing", onPlaying);
      if (vid && loadedVid) {
        vid.pause();
        vid.replaceChildren();
        vid.load();
      }
    };
  }, [base, kind, size, lead, wantVideo]);

  return (
    <>
      <span ref={dotsRef} aria-hidden="true" className="absolute inset-0" style={DOT_PLACEHOLDER_STYLE} />
      <img ref={imgRef} alt="" className={`${MEDIA_EL_CLASS} duration-500`} decoding="async" />
      {wantVideo && (
        <video
          ref={vidRef}
          className={`${MEDIA_EL_CLASS} duration-700`}
          loop
          muted
          playsInline
          preload="none"
        />
      )}
    </>
  );
}

const RISE_ENTER = { opacity: [0, 1], translateY: [20, 0] };
const CLIP_RISE_ENTER = { opacity: [0, 1], translateY: ["102%", "0%"] };
export const { key: pageMotionKey } = makeMotionKeys([
  "veil",
  "page",
  "back",
  "title",
  "meta",
  "text",
  "facts",
  "media",
  "next",
  "cue",
]);

function buildPageEnterTimeline(
  select: (k: string) => HTMLElement[],
  opts: { delay: number; wait: number; speed: number; veil: boolean }
) {
  const tl = createTimeline({
    defaults: { duration: 1800, ease: EASE.expo },
    delay: opts.delay * 1000 + opts.wait,
    playbackRate: opts.speed,
  });
  const at = (lines: number) => lines * 30;
  const veil = select("veil");
  const fadeEls = opts.veil ? [...veil, ...select("page")] : select("page");

  return tl
    .add(fadeEls, { opacity: [0, 1], duration: 500, ease: "linear" }, 0)
    .add(select("back"), { ...CLIP_RISE_ENTER }, at(0))
    .add(select("title"), { ...RISE_ENTER }, at(0))
    .add(select("meta"), { ...CLIP_RISE_ENTER }, at(1))
    .add(select("text"), { ...RISE_ENTER }, at(1))
    .add(select("facts"), { ...CLIP_RISE_ENTER, delay: stagger(50) }, at(3))
    .add([...select("media"), ...select("next")], { ...RISE_ENTER, delay: stagger(30) }, at(4))
    .add(select("cue"), { ...CLIP_RISE_ENTER }, at(6));
}

export function projectMediaKeys(index: number) {
  const prefix = `${PROJECTS[index].id}/`;
  return Object.keys(MEDIA_CLIPS).filter((k) => k.startsWith(prefix));
}

function getClipAtSlot(index: number, slot: number) {
  const key = projectMediaKeys(index)[slot];
  const media = key ? MEDIA_CLIPS[key] : undefined;
  return key && media ? { media, base: `/media/${key}` } : null;
}

const isMobileWidth = () => window.matchMedia("(max-width: 767px)").matches;

function useScrollParallax(ref: RefObject<HTMLElement | null>, onUpdate: (norm: number) => void) {
  const cbRef = useRef(onUpdate);
  cbRef.current = onUpdate;

  useEffect(() => {
    const el = ref.current;
    const scroller = el && findScrollContainer(el);
    if (!el || !scroller || prefersReducedMotion() || isMobileWidth()) return;

    let raf = 0;
    const measure = () => {
      raf = 0;
      const sr = scroller.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      const denom = (sr.height + er.height) / 2;
      const delta = sr.top + sr.height / 2 - (er.top + er.height / 2);
      cbRef.current(Math.max(-1, Math.min(1, delta / denom)));
    };
    const schedule = () => {
      if (raf === 0) raf = requestAnimationFrame(measure);
    };
    measure();
    scroller.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(raf);
      scroller.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [ref]);
}

function FallbackMediaAtmosphere({ seed, still }: { seed: number; still: boolean }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const pos = `${30 + ((seed * 37) % 40)}% ${30 + ((seed * 53) % 40)}%`;

  useEffect(() => {
    if (still || prefersReducedMotion() || !ref.current) return;
    const anim = ref.current.animate(
      [{ transform: "translate(-5%, -3%)" }, { transform: "translate(5%, 4%)" }],
      { duration: (7 + (seed % 5)) * 1000, easing: "ease-in-out", iterations: Infinity, direction: "alternate" }
    );
    return () => anim.cancel();
  }, [seed, still]);

  return (
    <span ref={ref} className="absolute inset-0">
      <span
        className="absolute inset-0"
        style={{ background: `radial-gradient(75% 85% at ${pos}, rgb(255 42 60 / 0.24), rgb(32 10 16 / 0.16) 55%, transparent 78%)` }}
      />
      <span
        className="absolute inset-0 opacity-55"
        style={{
          background: "radial-gradient(circle, rgb(255 90 105 / 0.72) 1.1px, transparent 1.7px) 0 0 / 7px 7px",
          maskImage: `radial-gradient(circle at ${pos}, #000 0%, rgb(0 0 0 / 0.52) 32%, transparent 62%)`,
        }}
      />
    </span>
  );
}

const PARALLAX_BLEED = 0.14;
export function ProjectMediaFigure({
  index,
  slot,
  ratio,
  className = "",
  still = false,
}: {
  index: number;
  slot: number;
  ratio: string;
  className?: string;
  still?: boolean;
}) {
  const figRef = useRef<HTMLElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const key = projectMediaKeys(index)[slot];
  const clip = key ? MEDIA_CLIPS[key] : undefined;
  const base = key ? `/media/${key}` : null;
  const projCopy = PROJECT_COPY[PROJECTS[index].id];
  const [w, h] = clip ? [clip.width, clip.height] : ratio.split(":").map(Number);
  const caption = projCopy.captions?.[slot];
  const highlight = projCopy.highlights?.[slot];
  const bleed = clip?.kind === "video" ? 0 : PARALLAX_BLEED;

  useScrollParallax(figRef, (p) => {
    if (innerRef.current) {
      innerRef.current.style.transform = `translateY(${p * bleed * 50}%) scale(${1 + bleed})`;
    }
  });

  return (
    <figure ref={figRef} className={`grid gap-2.5 ${className}`} {...pageMotionKey("media")}>
      <div
        className="relative overflow-hidden border border-white/10 bg-void"
        style={clip ? { aspectRatio: `${w} / ${h}` } : { minHeight: 270 }}
      >
        <div ref={innerRef} className="absolute inset-0 will-change-transform" style={{ transform: `scale(${1 + bleed})` }}>
          {clip && base && (
            <ProgressiveMedia base={base} kind={clip.kind} lead={slot === 0} size={isMobileWidth() ? ".sm" : ""} />
          )}
          {!clip && <FallbackMediaAtmosphere seed={index * 7 + slot} still={still} />}
        </div>
        {!clip && (
          <div className="relative flex h-full min-h-[260px] flex-col justify-between gap-4 p-6 max-md:p-4">
            <div className={`${READOUT_CLASS} flex justify-between gap-3 text-accent`}>
              <span>
                {PROJECTS[index].title} // {padIndex(slot)}
              </span>
              <span className="text-ink-3">{projCopy.what}</span>
            </div>
            <ProjectVisualShowcase projectId={PROJECTS[index].id} slot={slot} />
            {highlight && (
              <p className="max-w-[42ch] font-body text-[15px] leading-[1.45] font-extralight text-ink max-md:text-[13px]">
                {highlight}
              </p>
            )}
          </div>
        )}
      </div>
      {caption && (
        <figcaption className={`${READOUT_CLASS} flex justify-between gap-3 text-ink-2`}>
          <span>{caption}</span>
          <span className="text-accent">{padIndex(slot)}</span>
        </figcaption>
      )}
    </figure>
  );
}

export const PROJECT_HEADING_CLASS = "font-display text-[28px] leading-none tracking-[-0.03em]";
export const PROJECT_LEAD_CLASS = "font-body text-[20px] leading-[1.4] tracking-[-0.02em] max-md:text-[16px]";
export const PROJECT_BODY_CLASS = "font-body text-[16px] leading-[1.5] font-extralight tracking-[-0.01em]";

export function ProjectFacts({ index, stacked = false }: { index: number; stacked?: boolean }) {
  const proj = PROJECTS[index];
  const copy = PROJECT_COPY[proj.id];
  const rows: [string, string][] = [
    ["Client", copy.client ?? proj.kind],
    ["Role", copy.role],
    ["Year", copy.year],
  ];

  return (
    <dl className={`${READOUT_CLASS} grid ${stacked ? "gap-5" : "grid-cols-[7rem_1fr] gap-y-1"}`}>
      {rows.map(([label, value]) => {
        const row = (
          <>
            <dt className="overflow-hidden text-ink-3">
              <span className="block" {...pageMotionKey("facts")}>
                {label}:
              </span>
            </dt>
            <dd className="overflow-hidden">
              <span className="block" {...pageMotionKey("facts")}>
                {value}
              </span>
            </dd>
          </>
        );
        return stacked ? (
          <div key={label} className="grid gap-0.5">
            {row}
          </div>
        ) : (
          <Fragment key={label}>{row}</Fragment>
        );
      })}
    </dl>
  );
}

export function ProjectMetaTags({ live, tags }: { live?: string; tags: string[] }) {
  const chipCls = `${READOUT_CLASS} ${TEXT_TRIM_CLASS} block border px-2.5 py-1`;
  return (
    <div className="flex flex-wrap gap-2.5" {...pageMotionKey("meta")}>
      {live && (
        <a
          className={`${chipCls} group pointer-events-auto border-ink bg-ink text-void`}
          href={live}
          rel="noreferrer"
          target="_blank"
        >
          <SlideRevealLabel text="Live site ↗" />
        </a>
      )}
      {tags.map((t) => (
        <span key={t} className={`${chipCls} border-white/20 text-ink-2`}>
          {t}
        </span>
      ))}
    </div>
  );
}

export function BackToIndexLink({ className = "" }: { className?: string }) {
  return (
    <button
      className={`${READOUT_CLASS} group pointer-events-auto flex cursor-pointer gap-2 overflow-hidden ${className}`}
      onClick={goHome}
      type="button"
    >
      <span className="block" {...pageMotionKey("back")}>
        <SlideRevealLabel text="← To index" />
      </span>
    </button>
  );
}

export function ProjectSidebar({ index }: { index: number }) {
  const proj = PROJECTS[index];
  const { headline, line, live, tags = [] } = PROJECT_COPY[proj.id];

  return (
    <aside className="sticky top-[18vh] col-span-3 col-start-2 grid content-start justify-items-start gap-7 self-start max-md:static max-md:col-span-4 max-md:col-start-1 max-md:gap-6">
      <div className="grid justify-items-start gap-5">
        <BackToIndexLink className="mb-3" />
        <h1 className={PROJECT_HEADING_CLASS} {...pageMotionKey("title")}>
          {headline ?? proj.title}
        </h1>
        <p className={`${headline ? `${PROJECT_BODY_CLASS} text-ink-2` : `${PROJECT_LEAD_CLASS} text-ink-2`}`} {...pageMotionKey("text")}>
          {line}
        </p>
      </div>
      <ProjectFacts index={index} />
      {live || tags.length > 0 ? (
        <ProjectMetaTags live={live} tags={tags} />
      ) : (
        <span hidden {...pageMotionKey("meta")} />
      )}
    </aside>
  );
}

export function ProjectScrollCue() {
  return (
    <div className="pointer-events-none absolute right-8 bottom-6 left-8 grid grid-cols-12 gap-x-6 max-md:hidden">
      <span
        className={`${READOUT_CLASS} col-span-3 col-start-7 overflow-hidden text-ink-3 transition-opacity duration-300 group-data-[scrolled]/project:opacity-0`}
      >
        <span className="block" {...pageMotionKey("cue")}>
          ↓ Scroll down
        </span>
      </span>
    </div>
  );
}

export function ProjectInquiryCTA({ className = "" }: { className?: string }) {
  return (
    <section
      className={`grid justify-items-start gap-4 border-l-2 border-accent bg-white/[0.02] py-5 pl-6 pr-6 ${className}`}
      {...pageMotionKey("next")}
    >
      <span className={`${READOUT_CLASS} text-accent`}>▪ Open for work · Collaborations</span>
      <p className={PROJECT_HEADING_CLASS}>Got a project like this in mind?</p>
      <button
        className={`${READOUT_CLASS} pointer-events-auto cursor-pointer border border-accent bg-accent/15 px-4 py-2.5 text-ink transition-colors hover:bg-accent hover:text-void`}
        onClick={openAbout}
        onPointerDown={(e) => pulsePress(e.currentTarget)}
        onPointerEnter={(e) => hoverInvert(e.currentTarget, true)}
        onPointerLeave={(e) => hoverInvert(e.currentTarget, false)}
        type="button"
      >
        Start a project →
      </button>
    </section>
  );
}

export function NextProjectPreview({
  index,
  className = "",
  columns = 3,
}: {
  index: number;
  className?: string;
  columns?: number;
}) {
  const nextIdx = (index + 1) % PROJECTS.length;
  const clip = getClipAtSlot(nextIdx, 0);
  const style = {
    "--preview": `calc((100% - 120px) / 6 * ${columns} + ${(columns - 1) * 24}px)`,
    ...(clip ? { aspectRatio: `${clip.media.width} / ${clip.media.height}` } : { minHeight: 220 }),
  } as unknown as React.CSSProperties;

  return (
    <button
      className={`group grid w-full cursor-pointer justify-items-start text-left ${className}`}
      onClick={() => selectProjectIndex(index + 1)}
      type="button"
      {...pageMotionKey("next")}
    >
      <span className={`${READOUT_CLASS} text-ink-3`}>
        <SlideRevealLabel text="Next project" />
      </span>
      <span className={`${PROJECT_HEADING_CLASS} mt-3`}>{PROJECTS[nextIdx].title}</span>
      <span
        className="relative mt-8 block w-[var(--preview)] overflow-hidden border border-white/10 bg-void max-md:mt-6 max-md:w-full"
        style={style}
      >
        {clip ? (
          <span className="absolute inset-0 transition-transform duration-[1600ms] ease-[cubic-bezier(0.19,1,0.22,1)] group-hover:scale-[1.04]">
            <ProgressiveMedia
              base={clip.base}
              kind={clip.media.kind}
              size=".sm"
              still={prefersReducedMotion()}
            />
          </span>
        ) : (
          <span className="relative block">
            <span className="pointer-events-none absolute inset-0">
              <FallbackMediaAtmosphere seed={(index + 1) * 11} still={prefersReducedMotion()} />
            </span>
            <span className="relative flex flex-col justify-between gap-4 p-5">
              <span className="font-body text-[15px] leading-[1.4] font-extralight text-ink">
                {PROJECT_COPY[PROJECTS[nextIdx].id].headline}
              </span>
              <ProjectVisualShowcase projectId={PROJECTS[nextIdx].id} slot={0} />
              <span className={`${READOUT_CLASS} flex items-center justify-between border-t border-white/10 pt-3 text-ink-2`}>
                <span>{PROJECT_COPY[PROJECTS[nextIdx].id].what}</span>
                <span className="text-accent">Open →</span>
              </span>
            </span>
          </span>
        )}
      </span>
    </button>
  );
}

function useLenisContainer(ref: RefObject<HTMLDivElement | null>, lerp: number) {
  useEffect(() => {
    const wrapper = ref.current;
    const content = wrapper?.firstElementChild;
    if (!wrapper || !(content instanceof HTMLElement) || lerp >= 1 || prefersReducedMotion()) return;
    const lenis = new Lenis({ wrapper, content, lerp, autoRaf: true });
    return () => lenis.destroy();
  }, [ref, lerp]);
}

function updateScrollDirection(state: { down: boolean; turn: number }, top: number) {
  if (state.down ? top > state.turn : top < state.turn) {
    state.turn = top;
  } else if (Math.abs(top - state.turn) > 8) {
    state.down = !state.down;
    state.turn = top;
  }
  return state.down;
}

export interface VeilConfig {
  dim: number;
  centre: number;
  blur: number;
  scrolled?: number;
}

export function ProjectShell({
  leaving,
  onGone,
  switching = false,
  onSwitched,
  switched = false,
  children,
  overlay,
  onScroll,
  veil,
  landing,
  back = true,
}: {
  leaving: boolean;
  onGone: () => void;
  switching?: boolean;
  onSwitched?: () => void;
  switched?: boolean;
  children: ReactNode;
  overlay?: ReactNode;
  onScroll?: (el: HTMLDivElement) => void;
  veil?: VeilConfig;
  landing?: number;
  back?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const { blur, dim, scrollLerp, ...tlOpts } = projectPageControls.use();
  const [elapsedSinceOpen] = useState(() => performance.now() - getOpenedAt());
  const openLanding = getOpenLandingMs(projectOpenControls.use());
  const wait = switched ? 0 : Math.max(0, (landing ?? openLanding) - elapsedSinceOpen);

  useMotionTimeline(rootRef, buildPageEnterTimeline, { ...tlOpts, wait, veil: !switched });
  useLenisContainer(scrollerRef, scrollLerp);

  const [tuckGate] = useState(() => performance.now() + wait + tlOpts.delay * 1000);
  const dirState = useRef({ down: false, turn: 0 });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === "Escape") goHome();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!leaving || !el) return;
    const anim = animate(el, { opacity: 0, duration: 500, ease: "linear", onComplete: onGone });
    return () => {
      anim.cancel();
      el.style.opacity = "";
    };
  }, [leaving, onGone]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    if (switching && onSwitched) {
      const anim = animate(el, { opacity: 0, duration: 500, ease: "linear", onComplete: onSwitched });
      return () => {
        anim.cancel();
      };
    }
    if (!leaving && el.style.opacity !== "") {
      const anim = animate(el, {
        opacity: 1,
        duration: 500,
        ease: "linear",
        onComplete: () => {
          el.style.removeProperty("opacity");
        },
      });
      return () => {
        anim.cancel();
      };
    }
  }, [switching, leaving, onSwitched]);

  useEffect(() => {
    emitScrollProgress(0);
    setNavTucked(false);
    return () => setNavTucked(false);
  }, []);

  useEffect(() => {
    if (leaving || switching) setNavTucked(false);
  }, [leaving, switching]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const max = Math.max(1, el.scrollHeight - el.clientHeight);
    emitScrollProgress(el.scrollTop / max);
    rootRef.current?.toggleAttribute("data-scrolled", el.scrollTop > 8);
    const clamped = Math.min(Math.max(0, el.scrollTop), max);
    const reset = leaving || switching || clamped <= 48 || performance.now() < tuckGate;
    if (reset) dirState.current = { down: false, turn: clamped };
    setNavTucked(!reset && updateScrollDirection(dirState.current, clamped));
    onScroll?.(el);
  };

  const veilStyle: React.CSSProperties = veil
    ? {
        backdropFilter: veil.blur > 0 ? `blur(${veil.blur}px)` : undefined,
        background:
          veil.centre >= 1
            ? `rgb(0 0 0 / ${veil.dim})`
            : `linear-gradient(90deg, rgb(0 0 0 / ${veil.dim}), rgb(0 0 0 / ${veil.dim * veil.centre}) 50%, rgb(0 0 0 / ${veil.dim}))`,
      }
    : {
        backdropFilter: `blur(${blur}px)`,
        background: `rgb(0 0 0 / ${dim})`,
      };

  return (
    <div ref={rootRef} className="group/project pointer-events-none absolute inset-0">
      <div
        className={veil ? "absolute inset-0" : "absolute inset-0 max-md:hidden"}
        style={veilStyle}
        {...pageMotionKey("veil")}
      />
      {veil?.scrolled ? (
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-0 transition-opacity duration-700 ease-out group-data-[scrolled]/project:opacity-100"
          style={{ background: `rgb(0 0 0 / ${veil.scrolled})` }}
        />
      ) : null}

      <div ref={bodyRef} className="absolute inset-0">
        <div
          ref={scrollerRef}
          className="pointer-events-auto absolute inset-0 overflow-y-auto overscroll-contain [scrollbar-width:none]"
          onScroll={handleScroll}
        >
          <div className="min-h-full">{children}</div>
        </div>
        {back && <BackToIndexLink className="absolute top-8 right-8 max-md:top-5 max-md:right-5" />}
        {overlay}
      </div>
    </div>
  );
}
