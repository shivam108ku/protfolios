import { useRef, useSyncExternalStore } from "react";
import { PROJECT_COPY, PROJECTS, READOUT_CLASS } from "../data/projects";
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
  const { headline, line, live, tags = [] } = PROJECT_COPY[proj.id];
  const count = Math.max(1, projectMediaKeys(props.index).length, PROJECT_COPY[proj.id].highlights.length);
  const restSlots = Array.from({ length: count - 1 }, (_, i) => i + 1);

  return (
    <ProjectShell {...props} back={false} overlay={<ProjectScrollCue />}>
      <article className="flex flex-col px-5 pt-28 pb-40" {...pageMotionKey("page")}>
        <MobileBackButton />
        <h1 className="mt-[72px] font-display text-[28px] leading-none tracking-[-0.03em]" {...pageMotionKey("title")}>
          {headline ?? proj.title}
        </h1>
        <ProjectMediaFigure className="mt-[72px]" index={props.index} ratio="16:9" slot={0} />
        <p className={`${MOBILE_BODY_CLASS} mt-[72px]`} {...pageMotionKey("text")}>
          {line}
        </p>
        <div className="mt-[88px]">
          <ProjectFacts index={props.index} stacked />
        </div>
        {live || tags.length > 0 ? (
          <div className="mt-10">
            <ProjectMetaTags live={live} tags={tags} />
          </div>
        ) : (
          <span hidden {...pageMotionKey("meta")} />
        )}
        {restSlots.map((slot, i) => (
          <ProjectMediaFigure
            key={slot}
            className={i === 0 ? "mt-[120px]" : "mt-[72px]"}
            index={props.index}
            ratio="16:9"
            slot={slot}
          />
        ))}
        <ProjectInquiryCTA className="mt-[160px]" />
        <NextProjectPreview className="mt-[120px]" index={props.index} />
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

  return (
    <ProjectShell {...props} back={false} overlay={<ProjectScrollCue />}>
      <article className="grid grid-cols-12 gap-x-6 px-8 pt-[24vh] pb-[24vh]" {...pageMotionKey("page")}>
        <ProjectSidebar index={props.index} />
        <div className="col-span-6 col-start-7 grid gap-[18vh]">
          {slots.map(({ ratio, still }, slot) => (
            <ProjectMediaFigure key={slot} index={props.index} ratio={ratio} slot={slot} still={still} />
          ))}
          <ProjectInquiryCTA className="mt-[10vh]" />
          <NextProjectPreview className="mt-[6vh]" index={props.index} />
        </div>
      </article>
    </ProjectShell>
  );
}
