import { useRef, useSyncExternalStore } from "react";
import { padIndex, PROJECT_COPY, PROJECTS, READOUT_CLASS } from "../data/projects";
import { pulsePress, hoverInvert } from "../motion/ui";
import { goHome } from "../state/navigation";
import { PixelArrow } from "./Icons";
import {
  NextProjectPreview,
  pageMotionKey,
  ProjectFacts,
  ProjectInquiryCTA,
  projectMediaKeys,
  ProjectMediaFigure,
  ProjectMetaTags,
  ProjectScrollCue,
  ProjectShell,
  ProjectSidebar,
  SlideRevealLabel,
} from "./ProjectShell";

const MOBILE_QUERY = "(max-width: 767px)";
function subscribeMobile(cb: () => void) {
  const mq = window.matchMedia(MOBILE_QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
function useIsMobile() {
  return useSyncExternalStore(
    subscribeMobile,
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false
  );
}

const MOBILE_BODY_CLASS = "font-body text-[16px] leading-[1.625] font-extralight tracking-[-0.01em]";

function MobileBackButton() {
  const boxRef = useRef<HTMLSpanElement | null>(null);
  return (
    <button
      className={`${READOUT_CLASS} group pointer-events-auto flex h-11 cursor-pointer items-center self-center`}
      onClick={goHome}
      onPointerDown={() => boxRef.current && pulsePress(boxRef.current)}
      onPointerEnter={() => boxRef.current && hoverInvert(boxRef.current, true)}
      onPointerLeave={() => boxRef.current && hoverInvert(boxRef.current, false)}
      type="button"
    >
      <span className="flex overflow-hidden">
        <span className="flex items-center gap-3" {...pageMotionKey("back")}>
          <span
            ref={boxRef}
            className="grid size-7 place-items-center border border-dashed border-white/40 text-ink"
          >
            <PixelArrow dir={-1} />
          </span>
          <SlideRevealLabel text="To index" />
        </span>
      </span>
    </button>
  );
}

function MobileProjectLayout(props: {
  index: number;
  leaving: boolean;
  onGone: () => void;
  switching: boolean;
  onSwitched: () => void;
  switched: boolean;
}) {
  const proj = PROJECTS[props.index];
  const { headline, line, live, tags = [], metrics } = PROJECT_COPY[proj.id];
  const count = Math.max(1, projectMediaKeys(props.index).length, PROJECT_COPY[proj.id].highlights.length);
  const restSlots = Array.from({ length: count - 1 }, (_, i) => i + 1);

  return (
    <ProjectShell {...props} back={false} overlay={<ProjectScrollCue />}>
      <article
        className="relative flex flex-col bg-[#04060a]/72 px-4 pt-6 pb-[max(6.5rem,calc(env(safe-area-inset-bottom)+4.5rem))] backdrop-blur-sm"
        {...pageMotionKey("page")}
      >
        <div className="flex items-center justify-between gap-3">
          <MobileBackButton />
          <span className={`${READOUT_CLASS} inline-flex items-center gap-1.5 border border-accent/40 bg-accent/[0.08] px-2.5 py-1.5 text-[10px] text-accent`}>
            <span className="size-1.5 rounded-full bg-accent" />
            {proj.kind} · {padIndex(props.index)}
          </span>
        </div>

        <h1 className="mt-7 font-display text-[30px] leading-[1.04] tracking-[-0.03em] text-balance" {...pageMotionKey("title")}>
          {headline ?? proj.title}
        </h1>
        <p className={`${MOBILE_BODY_CLASS} mt-4 text-ink-2`} {...pageMotionKey("text")}>
          {line}
        </p>

        <div className="mt-6 grid w-full grid-cols-3 divide-x divide-white/10 border border-white/10 bg-white/[0.03]" {...pageMotionKey("facts")}>
          {metrics.map((m) => (
            <div key={m.label} className="grid gap-1 px-2.5 py-2.5">
              <span className="font-counter text-[20px] leading-none tracking-[-0.02em] text-accent">
                {m.value}
              </span>
              <span className={`${READOUT_CLASS} text-[8.5px] leading-tight text-ink-3`}>{m.label}</span>
            </div>
          ))}
        </div>

        <div className="mt-6">
          <ProjectFacts index={props.index} stacked />
        </div>
        {live || tags.length > 0 ? (
          <div className="mt-6">
            <ProjectMetaTags live={live} tags={tags} />
          </div>
        ) : (
          <span hidden {...pageMotionKey("meta")} />
        )}

        <div className="mt-8 grid gap-3 border border-white/[0.1] bg-[#06090f]/90 p-4" {...pageMotionKey("facts")}>
          <span className={`${READOUT_CLASS} text-[10px] text-accent`}>[ At a Glance · What I Built ]</span>
          <ul className="grid gap-2">
            {PROJECT_COPY[proj.id].highlights.map((h) => {
              const sep = h.indexOf(" — ");
              return (
                <li key={h} className="flex gap-2 font-body text-[13px] leading-snug font-extralight text-ink-2">
                  <span className="shrink-0 text-accent">▪</span>
                  <span>
                    {sep >= 0 && <strong className="font-normal text-ink">{h.slice(0, sep)} — </strong>}
                    {sep >= 0 ? h.slice(sep + 3) : h}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>

        <ProjectMediaFigure className="mt-7" index={props.index} ratio="16:9" slot={0} />
        {restSlots.map((slot) => (
          <ProjectMediaFigure
            key={slot}
            className="mt-7"
            index={props.index}
            ratio="16:9"
            slot={slot}
          />
        ))}
        <ProjectInquiryCTA className="mt-10" />
        <NextProjectPreview className="mt-8" index={props.index} />
      </article>
    </ProjectShell>
  );
}

const DESKTOP_SLOTS = [
  { ratio: "16:9", still: false },
  { ratio: "16:10", still: true },
  { ratio: "16:10", still: true },
  { ratio: "16:9", still: true },
];

export function ProjectPage(props: {
  index: number;
  leaving: boolean;
  onGone: () => void;
  switching: boolean;
  onSwitched: () => void;
  switched: boolean;
}) {
  const mobile = useIsMobile();
  if (mobile) return <MobileProjectLayout {...props} />;

  const count = Math.max(projectMediaKeys(props.index).length, PROJECT_COPY[PROJECTS[props.index].id].highlights.length);
  const slots = Array.from({ length: count }, (_, i) => DESKTOP_SLOTS[i % DESKTOP_SLOTS.length]);

  const proj = PROJECTS[props.index];
  const projCopy = PROJECT_COPY[proj.id];

  return (
    <ProjectShell {...props} back={false} overlay={<ProjectScrollCue />}>
      <article className="mx-auto grid max-w-[1440px] grid-cols-12 gap-x-8 pl-16 pr-12 pt-10 pb-28 max-xl:gap-x-6 max-xl:pl-14 max-xl:pr-8" {...pageMotionKey("page")}>
        <ProjectSidebar index={props.index} />
        <div className="col-span-7 col-start-6 grid gap-10">
          {/* Plain-English "At a Glance" summary so visitors understand the entire project in 5 seconds */}
          <section
            className="grid gap-4 border border-white/[0.1] bg-[#06090f]/80 p-6 backdrop-blur-md"
            {...pageMotionKey("facts")}
          >
            <div className={`${READOUT_CLASS} flex items-center justify-between gap-3 border-b border-white/[0.08] pb-3 text-[10px]`}>
              <span className="text-accent">[ At a Glance · What I Built ]</span>
              <span className="text-ink-3">{projCopy.what}</span>
            </div>
            <ul className="grid grid-cols-2 gap-4 max-xl:grid-cols-1">
              {projCopy.highlights.map((h, i) => {
                const sep = h.indexOf(" — ");
                return (
                  <li key={h} className="grid gap-1 border-l-2 border-accent/45 pl-3.5">
                    <span className={`${READOUT_CLASS} text-[10px] text-ink`}>
                      <span className="mr-1.5 text-accent">{padIndex(i)}</span>
                      {sep >= 0 ? h.slice(0, sep) : `Feature ${i + 1}`}
                    </span>
                    <span className="font-body text-[13px] leading-snug font-extralight text-ink-2">
                      {sep >= 0 ? h.slice(sep + 3) : h}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          {slots.map(({ ratio, still }, slot) => (
            <ProjectMediaFigure key={slot} index={props.index} ratio={ratio} slot={slot} still={still} />
          ))}
          <ProjectInquiryCTA className="mt-2" />
          <NextProjectPreview className="mt-1" index={props.index} />
        </div>
      </article>
    </ProjectShell>
  );
}
