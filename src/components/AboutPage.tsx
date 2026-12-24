import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ABOUT_COPY,
  EXPERIENCE_ITEMS,
  READOUT_CLASS,
  TEXT_TRIM_CLASS,
} from "../data/projects";
import { animate, EASE, prefersReducedMotion, stagger } from "../motion/ui";
import { aboutViewControls, getAboutLandingMs } from "../state/controls";
import { pageMotionKey, PROJECT_BODY_CLASS, PROJECT_LEAD_CLASS, ProjectShell, SlideRevealLabel } from "./ProjectShell";

const DISPLAY_HEADLINE_CLASS = "font-display font-extralight leading-[0.95] tracking-[-0.03em] text-balance";
const LINK_TITLE_CLASS =
  "font-display text-[21px] leading-none font-extralight tracking-[-0.03em] underline decoration-accent/45 decoration-1 underline-offset-[0.2em] transition-colors group-hover:decoration-accent xl:text-[26px] max-md:break-all max-md:text-[17px]";

function useCopyEmail() {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(ABOUT_COPY.email);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };
  return [copied, copy] as const;
}

function LabeledBlock({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid content-start justify-items-start gap-3 max-md:gap-2">
      <span className={`${READOUT_CLASS} text-ink-3`}>[ {label} ]</span>
      {children}
    </div>
  );
}

function ContactRow() {
  const [copied, copy] = useCopyEmail();
  const [, githubUrl] = ABOUT_COPY.links[1];
  const handle = `@${githubUrl.split("/").pop() ?? "shivam108ku"}`;

  return (
    <div className="grid w-full grid-cols-2 gap-x-10 gap-y-8 max-md:grid-cols-1 max-md:gap-y-6">
      <LabeledBlock label="Email">
        <button
          className="group pointer-events-auto grid cursor-pointer justify-items-start gap-2.5 text-left"
          onClick={copy}
          type="button"
        >
          <span className={LINK_TITLE_CLASS}>{ABOUT_COPY.email}</span>
          <span className={`${READOUT_CLASS} text-ink-3`} {...pageMotionKey("text")}>
            <SlideRevealLabel text={copied ? "Copied ✓" : "Click to copy ⧉"} />
          </span>
        </button>
      </LabeledBlock>

      <LabeledBlock label="GitHub">
        <a
          className="group pointer-events-auto grid justify-items-start gap-2.5"
          href={githubUrl}
          rel="noreferrer"
          target="_blank"
        >
          <span className={LINK_TITLE_CLASS}>{handle}</span>
          <span className={`${READOUT_CLASS} text-ink-3`}>
            <SlideRevealLabel text="View repos ↗" />
          </span>
        </a>
      </LabeledBlock>

      <LabeledBlock label="Phone">
        <a
          className="group pointer-events-auto grid justify-items-start gap-2"
          href={`tel:${ABOUT_COPY.phone.replace(/\s+/g, "")}`}
        >
          <span className="font-display text-[20px] leading-none font-extralight tracking-[-0.02em] text-ink">
            {ABOUT_COPY.phone}
          </span>
          <span className={`${READOUT_CLASS} text-ink-4`}>{ABOUT_COPY.location}</span>
        </a>
      </LabeledBlock>

      <LabeledBlock label="LinkedIn">
        <a
          className="group pointer-events-auto grid justify-items-start gap-2"
          href={ABOUT_COPY.links[0][1]}
          rel="noreferrer"
          target="_blank"
        >
          <span className="font-display text-[20px] leading-none font-extralight tracking-[-0.02em] text-ink underline decoration-white/25 underline-offset-[0.2em] group-hover:decoration-accent">
            shivam-kumar108
          </span>
          <span className={`${READOUT_CLASS} text-ink-3`}>Connect ↗</span>
        </a>
      </LabeledBlock>
    </div>
  );
}

function AboutScrollCue() {
  return (
    <div className="pointer-events-none absolute right-8 bottom-14 left-8 grid grid-cols-12 gap-x-6 max-md:right-5 max-md:left-5 max-md:grid-cols-4 max-md:gap-x-4">
      <span
        className={`${READOUT_CLASS} col-span-3 col-start-8 overflow-hidden text-ink-3 transition-opacity duration-300 group-data-[scrolled]/project:opacity-0 max-md:col-start-1`}
      >
        <span className="block" {...pageMotionKey("cue")}>
          ↓ Scroll down for full resume
        </span>
      </span>
    </div>
  );
}

function useScrollRevealChildren() {
  const ref = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion()) return;
    const children = [...el.children] as HTMLElement[];
    for (const c of children) c.style.opacity = "0";
    let anim: any;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          io.disconnect();
          anim = animate(children, {
            opacity: [0, 1],
            translateY: [20, 0],
            duration: 1800,
            ease: EASE.expo,
            delay: stagger(60),
          });
        }
      },
      { rootMargin: "0px 0px -15% 0px" }
    );
    io.observe(el);
    return () => {
      io.disconnect();
      anim?.revert();
      for (const c of children) c.style.opacity = "";
    };
  }, []);
  return ref;
}

function CrispBulletList({ items }: { items: string[] }) {
  return (
    <ul className="grid gap-2">
      {items.map((b) => {
        const sep = b.indexOf(" — ");
        const lead = sep >= 0 ? b.slice(0, sep) : "";
        const body = sep >= 0 ? b.slice(sep + 3) : b;
        return (
          <li key={b} className={`${PROJECT_BODY_CLASS} flex gap-2.5 text-ink-2`}>
            <span className="shrink-0 text-accent">▪</span>
            <span>
              {lead && <strong className="font-normal text-ink">{lead} — </strong>}
              {body}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function AboutPage(props: { index: number; leaving: boolean; onGone: () => void }) {
  const about = aboutViewControls.use();
  const bioRef = useScrollRevealChildren();

  return (
    <ProjectShell
      {...props}
      back={false}
      landing={getAboutLandingMs(about)}
      overlay={<AboutScrollCue />}
      veil={{
        dim: about.veilDim,
        centre: about.veilCentre,
        blur: about.veilBlur,
        scrolled: about.veilScrolled,
      }}
    >
      <article
        className="grid grid-cols-12 gap-x-6 px-8 pb-[30vh] max-md:grid-cols-4 max-md:gap-x-4 max-md:px-5 max-md:pb-[max(8rem,calc(env(safe-area-inset-bottom)+6rem))]"
        {...pageMotionKey("page")}
      >
        <section className="col-span-5 col-start-8 grid min-h-[100vh] content-start justify-items-start pt-[26vh] max-md:col-span-4 max-md:col-start-1 max-md:min-h-0 max-md:pb-14 max-md:pt-[22vh]">
          <span hidden {...pageMotionKey("back")} />
          <span hidden {...pageMotionKey("media")} />
          <span className="overflow-hidden">
            <span className="block" {...pageMotionKey("facts")}>
              <span className={`${READOUT_CLASS} block text-ink-2`}>
                <span className="text-accent">▪ </span>
                {ABOUT_COPY.availability}
              </span>
            </span>
          </span>

          <h1 className={`${DISPLAY_HEADLINE_CLASS} mt-6 text-[50px] max-md:mt-4 max-md:text-[32px]`} {...pageMotionKey("title")}>
            {ABOUT_COPY.headline}
          </h1>

          <div className="mt-10 w-full max-md:mt-6" {...pageMotionKey("meta")}>
            <ContactRow />
          </div>
        </section>

        <section
          ref={bioRef}
          className="col-span-6 col-start-7 grid content-start justify-items-start gap-10 max-md:col-span-4 max-md:col-start-1"
          {...pageMotionKey("next")}
        >
          <div className="grid gap-4">
            <span className={`${READOUT_CLASS} text-ink-3`}>[ Profile ]</span>
            <div className="grid gap-3" style={{ maxWidth: "38rem" }}>
              {ABOUT_COPY.bio.map((para) => (
                <p key={para} className={`${PROJECT_LEAD_CLASS} text-ink`} style={{ lineHeight: 1.55 }}>
                  {para}
                </p>
              ))}
            </div>
          </div>

          <div className="grid w-full gap-6 border-t border-white/10 pt-8">
            <span className={`${READOUT_CLASS} text-accent`}>[ Experience ]</span>
            {EXPERIENCE_ITEMS.map((exp) => (
              <div key={exp.company} className="grid gap-3 border-l border-accent/40 pl-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h2 className="font-display text-[24px] leading-tight font-extralight text-ink">
                      {exp.role} ·{" "}
                      <a
                        className="underline decoration-accent/50 underline-offset-4 hover:decoration-accent"
                        href={exp.url}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {exp.company}
                      </a>
                    </h2>
                  </div>
                  <span className={`${READOUT_CLASS} text-ink-3`}>
                    {exp.period} · {exp.location}
                  </span>
                </div>
                <CrispBulletList items={exp.bullets.slice(0, 2)} />
              </div>
            ))}
          </div>

          <div className="grid w-full gap-3 border-t border-white/10 pt-8">
            <span className={`${READOUT_CLASS} text-accent`}>[ Education ]</span>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-[22px] font-extralight text-ink">
                {ABOUT_COPY.education.degree} ({ABOUT_COPY.education.score})
              </h2>
              <span className={`${READOUT_CLASS} text-ink-3`}>{ABOUT_COPY.education.period}</span>
            </div>
            <p className={`${PROJECT_BODY_CLASS} text-ink-2`}>
              {ABOUT_COPY.education.school} · {ABOUT_COPY.education.location}
            </p>
          </div>

          <div className="grid w-full gap-4 border-t border-white/10 pt-8">
            <span className={`${READOUT_CLASS} text-accent`}>[ Technical Skills ]</span>
            <div className="grid gap-4">
              {ABOUT_COPY.skills.map(([cat, items]) => (
                <dl key={cat} className={`${READOUT_CLASS} grid grid-cols-[9.5rem_1fr] gap-x-4 gap-y-1 max-md:grid-cols-1`}>
                  <dt className="text-ink-3">{cat}:</dt>
                  <dd className="flex flex-wrap gap-1.5">
                    {items.map((item) => (
                      <span
                        key={item}
                        className="border border-white/15 px-1.5 py-0.5 text-ink-2 transition-colors hover:border-accent/55 hover:text-ink"
                        data-sound-hover
                      >
                        {item}
                      </span>
                    ))}
                  </dd>
                </dl>
              ))}
            </div>
          </div>

          <div className="mt-2 flex flex-wrap gap-2">
            {ABOUT_COPY.links.map(([name, url]) => (
              <a
                key={name}
                className={`${READOUT_CLASS} ${TEXT_TRIM_CLASS} group pointer-events-auto block border border-accent/40 px-2.5 py-1 text-ink hover:border-accent hover:bg-accent/15`}
                href={url}
                rel="noreferrer"
                target="_blank"
              >
                <SlideRevealLabel text={`${name} ↗`} />
              </a>
            ))}
          </div>
        </section>
      </article>
    </ProjectShell>
  );
}
