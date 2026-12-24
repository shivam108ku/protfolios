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

/** Precision L-shaped architectural corner ticks framing case-study panels. */
function CornerBrackets({ accentOnHover = true }: { accentOnHover?: boolean }) {
  const cls = accentOnHover
    ? "border-white/25 transition-colors duration-300 group-hover/card:border-accent"
    : "border-accent/60";
  return (
    <>
      <span aria-hidden="true" className={`pointer-events-none absolute top-0 left-0 size-2.5 border-t border-l ${cls}`} />
      <span aria-hidden="true" className={`pointer-events-none absolute top-0 right-0 size-2.5 border-t border-r ${cls}`} />
      <span aria-hidden="true" className={`pointer-events-none absolute bottom-0 left-0 size-2.5 border-b border-l ${cls}`} />
      <span aria-hidden="true" className={`pointer-events-none absolute right-0 bottom-0 size-2.5 border-r border-b ${cls}`} />
    </>
  );
}

function FallbackMediaAtmosphere({ seed, still }: { seed: number; still: boolean }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const pos = `${28 + ((seed * 37) % 44)}% ${28 + ((seed * 53) % 44)}%`;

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
        style={{
          background: `radial-gradient(75% 85% at ${pos}, color-mix(in oklab, var(--brand-accent) 20%, transparent), color-mix(in oklab, var(--brand-accent) 6%, transparent) 52%, transparent 78%)`,
        }}
      />
      <span
        className="absolute inset-0 opacity-45"
        style={{
          background:
            "radial-gradient(circle, color-mix(in oklab, var(--brand-accent) 72%, white) 1px, transparent 1.7px) 0 0 / 10px 10px",
          maskImage: `radial-gradient(circle at ${pos}, #000 0%, rgb(0 0 0 / 0.45) 35%, transparent 68%)`,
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
  const proj = PROJECTS[index];
  const projCopy = PROJECT_COPY[proj.id];
  const [w, h] = clip ? [clip.width, clip.height] : ratio.split(":").map(Number);
  const caption = projCopy.captions?.[slot];
  const highlight = projCopy.highlights?.[slot];
  const sepIdx = highlight ? highlight.indexOf(" — ") : -1;
  const hTitle = sepIdx >= 0 ? highlight!.slice(0, sepIdx) : "";
  const hBody = sepIdx >= 0 ? highlight!.slice(sepIdx + 3) : highlight ?? "";
  const bleed = clip?.kind === "video" ? 0 : PARALLAX_BLEED;

  useScrollParallax(figRef, (p) => {
    if (innerRef.current) {
      innerRef.current.style.transform = `translateY(${p * bleed * 50}%) scale(${1 + bleed})`;
    }
  });

  return (
    <figure ref={figRef} className={`group/card grid gap-3 ${className}`} {...pageMotionKey("media")}>
      <div
        className="relative overflow-hidden border border-white/[0.11] bg-[#06090f]/78 shadow-[0_24px_70px_-24px_rgba(0,0,0,0.85)] backdrop-blur-md transition-all duration-500 hover:border-accent/45 max-md:bg-[#06090f]/92 max-md:backdrop-blur-none"
        style={clip ? { aspectRatio: `${w} / ${h}` } : { minHeight: 300 }}
      >
        <div ref={innerRef} className="absolute inset-0 will-change-transform" style={{ transform: `scale(${1 + bleed})` }}>
          {clip && base && (
            <ProgressiveMedia base={base} kind={clip.kind} lead={slot === 0} size={isMobileWidth() ? ".sm" : ""} />
          )}
          {!clip && <FallbackMediaAtmosphere seed={index * 7 + slot} still={still} />}
        </div>

        {/* Continuous flowing accent sheen gliding across the card top hairline */}
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px overflow-hidden">
          <span
            className="project-border-flow block h-full w-1/2"
            style={{
              background: "linear-gradient(90deg, transparent, var(--brand-accent), transparent)",
              animationDelay: `${slot * 0.9}s`,
            }}
          />
        </span>
        <CornerBrackets />

        {!clip && (
          <div className="relative flex h-full min-h-[300px] flex-col justify-between gap-6 p-7 max-md:min-h-[260px] max-md:gap-5 max-md:p-5">
            <div className={`${READOUT_CLASS} flex items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5 text-[10px]`}>
              <span className="flex items-center gap-2 text-accent">
                <span className="size-1.5 rounded-full bg-accent shadow-[0_0_8px_var(--brand-accent)]" />
                <span>
                  {proj.title} // {padIndex(slot)}
                </span>
              </span>
              <span className="text-ink-3">{caption ?? projCopy.what}</span>
            </div>

            <div className="my-auto">
              <ProjectVisualShowcase projectId={proj.id} slot={slot} />
            </div>

            {highlight && (
              <div className="grid gap-1 border-t border-white/[0.08] pt-4">
                {hTitle && (
                  <h3 className="font-display text-[21px] leading-tight font-extralight tracking-[-0.02em] text-ink max-md:text-[18px]">
                    {hTitle}
                  </h3>
                )}
                <p className="max-w-[54ch] font-body text-[14px] leading-[1.5] font-extralight text-ink-2 max-md:text-[13px]">
                  {hBody}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
      {caption && (
        <figcaption className={`${READOUT_CLASS} flex items-center justify-between gap-3 px-0.5 text-[10px] text-ink-3`}>
          <span>
            <span className="mr-2 text-accent">▪</span>
            {caption}
          </span>
          <span className="tabular-nums text-ink-4">
            {padIndex(slot)} / {padIndex(Math.max(1, projCopy.highlights.length) - 1)}
          </span>
        </figcaption>
      )}
    </figure>
  );
}

export const PROJECT_HEADING_CLASS = "font-display text-[32px] leading-[1.02] tracking-[-0.03em] xl:text-[38px]";
export const PROJECT_LEAD_CLASS = "font-body text-[19px] leading-[1.45] tracking-[-0.02em] max-md:text-[16px]";
export const PROJECT_BODY_CLASS = "font-body text-[15px] leading-[1.58] font-extralight tracking-[-0.01em]";

export function ProjectFacts({ index, stacked = false }: { index: number; stacked?: boolean }) {
  const proj = PROJECTS[index];
  const copy = PROJECT_COPY[proj.id];
  const rows: [string, string][] = [
    ["Client", copy.client ?? proj.kind],
    ["Role", copy.role],
    ["Timeline", copy.year],
    ["Track", copy.what],
  ];

  return (
    <dl
      className={`${READOUT_CLASS} grid w-full border-t border-white/10 text-[10px] ${
        stacked ? "divide-y divide-white/[0.08]" : "divide-y divide-white/[0.08]"
      }`}
    >
      {rows.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[5.8rem_1fr] items-baseline gap-2 py-2.5 max-md:grid-cols-[5.1rem_1fr]">
          <dt className="overflow-hidden text-ink-4">
            <span className="block" {...pageMotionKey("facts")}>
              {label}
            </span>
          </dt>
          <dd className="min-w-0 overflow-hidden break-words text-right text-ink-2">
            <span className="block" {...pageMotionKey("facts")}>
              {value}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ProjectMetaTags({ live, tags }: { live?: string; tags: string[] }) {
  const chipCls = `${READOUT_CLASS} ${TEXT_TRIM_CLASS} block border px-2.5 py-1 text-[10px]`;
  return (
    <div className="grid w-full justify-items-start gap-4" {...pageMotionKey("meta")}>
      {live && (
        <a
          className={`${READOUT_CLASS} group pointer-events-auto inline-flex items-center gap-2.5 border border-accent bg-accent px-4 py-2.5 text-[11px] font-medium text-void transition-all hover:bg-transparent hover:text-accent hover:shadow-[0_0_24px_color-mix(in_oklab,var(--brand-accent)_28%,transparent)]`}
          href={live}
          rel="noreferrer"
          target="_blank"
        >
          <SlideRevealLabel text="Launch Live Site ↗" />
        </a>
      )}
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <span key={t} className={`${chipCls} border-white/15 bg-white/[0.03] text-ink-2`}>
              {t}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function BackToIndexLink({ className = "" }: { className?: string }) {
  return (
    <button
      className={`${READOUT_CLASS} group pointer-events-auto inline-flex cursor-pointer items-center gap-2.5 overflow-hidden border border-white/15 bg-black/45 px-3 py-1.5 text-[10px] text-ink-2 backdrop-blur-xs transition-colors hover:border-accent/65 hover:text-ink ${className}`}
      onClick={goHome}
      type="button"
    >
      <span className="block" {...pageMotionKey("back")}>
        <SlideRevealLabel text="← Index" />
      </span>
      <span className="border-l border-white/15 pl-2 text-[9px] text-ink-4 max-md:hidden">ESC</span>
    </button>
  );
}

export function ProjectSidebar({ index }: { index: number }) {
  const proj = PROJECTS[index];
  const copy = PROJECT_COPY[proj.id];
  const { headline, line, live, tags = [], metrics } = copy;

  return (
    <aside className="sticky top-[21vh] col-span-4 col-start-1 grid content-start justify-items-start gap-5 self-start pr-4 max-md:static max-md:col-span-4 max-md:col-start-1 max-md:pr-0">
      {/* Giant subtle ghost numeral tucked cleanly beneath the top nav */}
      <span
        aria-hidden="true"
        className="pointer-events-none font-counter -mb-11 -ml-1 select-none text-[96px] leading-none tracking-[-0.04em] text-accent/[0.13] xl:text-[118px]"
      >
        {padIndex(index)}
      </span>

      <div className="relative grid justify-items-start gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <BackToIndexLink />
          <span className={`${READOUT_CLASS} inline-flex items-center gap-1.5 border border-accent/40 bg-accent/[0.08] px-2.5 py-1.5 text-[10px] text-accent`}>
            <span className="size-1.5 rounded-full bg-accent shadow-[0_0_8px_var(--brand-accent)]" />
            {proj.kind}
          </span>
        </div>

        <h1 className={`${PROJECT_HEADING_CLASS} mt-1 text-balance text-ink`} {...pageMotionKey("title")}>
          {headline ?? proj.title}
        </h1>
        <p className={`${PROJECT_BODY_CLASS} max-w-[38ch] text-ink-2`} {...pageMotionKey("text")}>
          {line}
        </p>
      </div>

      {/* Key impact metric KPI strip */}
      <div className="grid w-full grid-cols-3 divide-x divide-white/10 border border-white/10 bg-white/[0.025] backdrop-blur-xs" {...pageMotionKey("facts")}>
        {metrics.map((m) => (
          <div key={m.label} className="grid gap-1 px-3 py-3">
            <span className="font-counter text-[22px] leading-none tracking-[-0.02em] text-accent xl:text-[26px]">
              {m.value}
            </span>
            <span className={`${READOUT_CLASS} text-[9px] leading-tight text-ink-3`}>{m.label}</span>
          </div>
        ))}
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
        className={`${READOUT_CLASS} col-span-3 col-start-6 overflow-hidden text-[10px] text-ink-3 transition-opacity duration-300 group-data-[scrolled]/project:opacity-0`}
      >
        <span className="block" {...pageMotionKey("cue")}>
          <span className="mr-1.5 text-accent">↓</span>Scroll to explore architecture
        </span>
      </span>
    </div>
  );
}

export function ProjectInquiryCTA({ className = "" }: { className?: string }) {
  return (
    <section
      className={`group/card relative grid justify-items-start gap-5 overflow-hidden border border-white/[0.12] bg-[#06090f]/82 p-8 backdrop-blur-md transition-colors hover:border-accent/45 max-md:bg-[#06090f]/92 max-md:p-5 max-md:backdrop-blur-none ${className}`}
      {...pageMotionKey("next")}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          background:
            "radial-gradient(65% 90% at 100% 0%, color-mix(in oklab, var(--brand-accent) 16%, transparent), transparent 65%)",
        }}
      />
      <CornerBrackets accentOnHover={false} />
      <span className={`${READOUT_CLASS} relative inline-flex items-center gap-2 text-[10px] text-accent`}>
        <span className="size-1.5 animate-pulse rounded-full bg-accent shadow-[0_0_8px_var(--brand-accent)]" />
        Open for Full Stack, AI & 3D Web collaborations
      </span>
      <p className={`${PROJECT_HEADING_CLASS} relative max-w-[18ch] text-ink`}>
        Want to build something this sharp?
      </p>
      <button
        className={`${READOUT_CLASS} relative pointer-events-auto cursor-pointer border border-accent bg-accent px-5 py-3 text-[11px] font-medium text-void transition-all hover:bg-transparent hover:text-accent hover:shadow-[0_0_24px_color-mix(in_oklab,var(--brand-accent)_26%,transparent)]`}
        onClick={openAbout}
        onPointerDown={(e) => pulsePress(e.currentTarget)}
        onPointerEnter={(e) => hoverInvert(e.currentTarget, true)}
        onPointerLeave={(e) => hoverInvert(e.currentTarget, false)}
        type="button"
      >
        Start a conversation →
      </button>
    </section>
  );
}

export function NextProjectPreview({
  index,
  className = "",
}: {
  index: number;
  className?: string;
  columns?: number;
}) {
  const nextIdx = (index + 1) % PROJECTS.length;
  const nextProj = PROJECTS[nextIdx];
  const nextCopy = PROJECT_COPY[nextProj.id];
  const clip = getClipAtSlot(nextIdx, 0);

  return (
    <button
      className={`group/card relative grid w-full cursor-pointer overflow-hidden border border-white/[0.11] bg-[#06090f]/80 text-left backdrop-blur-md transition-all duration-500 hover:border-accent/60 max-md:bg-[#06090f]/92 max-md:backdrop-blur-none ${className}`}
      onClick={() => selectProjectIndex(index + 1)}
      type="button"
      {...pageMotionKey("next")}
    >
      <CornerBrackets />
      {clip ? (
        <span className="relative block aspect-[16/9] w-full overflow-hidden">
          <span className="absolute inset-0 transition-transform duration-[1600ms] ease-[cubic-bezier(0.19,1,0.22,1)] group-hover/card:scale-[1.04]">
            <ProgressiveMedia
              base={clip.base}
              kind={clip.media.kind}
              size=".sm"
              still={prefersReducedMotion()}
            />
          </span>
        </span>
      ) : (
        <span className="relative grid w-full gap-5 p-7 max-md:p-5">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background: `radial-gradient(70% 90% at 100% 100%, ${nextProj.accent}26, transparent 62%)`,
            }}
          />
          <span className="relative flex items-start justify-between gap-4">
            <span className="grid gap-2">
              <span className={`${READOUT_CLASS} text-[10px] text-ink-3`}>
                <SlideRevealLabel text={`Next Case Study · ${padIndex(nextIdx)}`} />
              </span>
              <span className="font-display text-[38px] leading-none tracking-[-0.03em] text-ink transition-colors group-hover/card:text-accent max-md:text-[28px]">
                {nextProj.title}
              </span>
              <span className="max-w-[44ch] font-body text-[14px] leading-snug font-extralight text-ink-2">
                {nextCopy.headline}
              </span>
            </span>
            <span
              aria-hidden="true"
              className="pointer-events-none shrink-0 font-counter text-[64px] leading-none tracking-[-0.04em] max-md:text-[42px]"
              style={{ color: `${nextProj.accent}38` }}
            >
              {padIndex(nextIdx)}
            </span>
          </span>

          <span className="relative mt-1 flex items-center justify-between border-t border-white/[0.08] pt-4 text-[10px]">
            <span className={`${READOUT_CLASS} text-ink-3`}>
              {nextCopy.what} · {nextCopy.year}
            </span>
            <span
              className={`${READOUT_CLASS} inline-flex items-center gap-2 transition-transform duration-300 group-hover/card:translate-x-1`}
              style={{ color: nextProj.accent }}
            >
              Open case study →
            </span>
          </span>
        </span>
      )}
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
  const progressBarRef = useRef<HTMLSpanElement | null>(null);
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
    const pct = el.scrollTop / max;
    emitScrollProgress(pct);
    if (progressBarRef.current) {
      progressBarRef.current.style.transform = `scaleX(${Math.min(1, Math.max(0, pct))})`;
    }
    rootRef.current?.toggleAttribute("data-scrolled", el.scrollTop > 8);
    const clamped = Math.min(Math.max(0, el.scrollTop), max);
    const reset = leaving || switching || clamped <= 48 || performance.now() < tuckGate;
    if (reset) dirState.current = { down: false, turn: clamped };
    setNavTucked(!reset && updateScrollDirection(dirState.current, clamped));
    onScroll?.(el);
  };

  const veilStyle: React.CSSProperties = veil
    ? {
        backdropFilter: veil.blur > 0 ? `blur(${veil.blur}px) saturate(130%)` : undefined,
        background:
          veil.centre >= 1
            ? `rgb(4 6 10 / ${veil.dim})`
            : `linear-gradient(90deg, rgb(4 6 10 / ${veil.dim}), rgb(4 6 10 / ${veil.dim * veil.centre}) 50%, rgb(4 6 10 / ${veil.dim}))`,
      }
    : {
        backdropFilter: `blur(${Math.max(10, blur)}px) saturate(135%)`,
        background: `radial-gradient(65% 55% at 15% 20%, color-mix(in oklab, var(--brand-accent) 13%, transparent), transparent 65%), rgb(4 6 10 / ${Math.max(0.32, dim)})`,
      };

  return (
    <div ref={rootRef} className="group/project pointer-events-none absolute inset-0 overflow-hidden">
      <div
        className={veil ? "absolute inset-0" : "absolute inset-0 max-md:hidden"}
        style={veilStyle}
        {...pageMotionKey("veil")}
      />
      {/* Subtle continuous flowing ambient light layer (pure CSS transform/opacity) */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <span
          className="project-flow-orb-a absolute -top-1/4 -left-1/4 h-[70vmax] w-[70vmax] rounded-full"
          style={{
            background: "radial-gradient(circle, color-mix(in oklab, var(--brand-accent) 16%, transparent) 0%, transparent 62%)",
          }}
        />
        <span
          className="project-flow-orb-b absolute -right-1/4 -bottom-1/4 h-[62vmax] w-[62vmax] rounded-full"
          style={{
            background: "radial-gradient(circle, color-mix(in oklab, var(--brand-accent) 12%, transparent) 0%, transparent 64%)",
          }}
        />
        <span
          className="project-scan-line absolute inset-x-0 top-0 h-[1px]"
          style={{
            background: "linear-gradient(90deg, transparent 5%, var(--brand-accent) 50%, transparent 95%)",
            boxShadow: "0 0 28px 2px color-mix(in oklab, var(--brand-accent) 45%, transparent)",
          }}
        />
      </div>
      {/* Live reading progress line synced to project accent */}
      <span
        ref={progressBarRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-30 h-[2px] origin-left bg-accent shadow-[0_0_12px_var(--brand-accent)]"
        style={{ transform: "scaleX(0)" }}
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
          className="pointer-events-auto absolute inset-0 overflow-x-hidden overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] [scrollbar-width:none] md:[mask-image:linear-gradient(to_bottom,transparent_0px,black_112px,black_calc(100%-56px),transparent_100%)]"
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
