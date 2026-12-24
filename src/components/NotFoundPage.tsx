import { lazy, Suspense, useEffect, useState, startTransition } from "react";
import { READOUT_CLASS, SITE_AUTHOR } from "../data/projects";
import { hoverInvert, pulsePress } from "../motion/ui";
import { useWarmupReady } from "../state/quality";
import { DotCube, DOT_SHAPES, DOT_WAVES } from "./DotCube";

const LabScene = lazy(() => import("../scene/Scene"));

export function NotFoundPage() {
  const [mountScene, setMountScene] = useState(false);
  const ready = useWarmupReady();

  useEffect(() => {
    const id = requestAnimationFrame(() => startTransition(() => setMountScene(true)));
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    document.title = `404 - ${SITE_AUTHOR}`;
  }, []);

  return (
    <main className="relative h-dvh overflow-hidden bg-black font-readout text-ink">
      <div className="absolute inset-0">
        {mountScene && (
          <Suspense fallback={null}>
            <LabScene revealed={false} />
          </Suspense>
        )}
      </div>
      <div
        className={`pointer-events-none absolute inset-0 bg-black transition-opacity duration-[1200ms] ${
          ready ? "opacity-30" : "opacity-100"
        }`}
      />
      <div className="absolute top-1/2 left-1/2 grid -translate-x-1/2 -translate-y-1/2 justify-items-center gap-12">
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
          wave={DOT_WAVES.down}
        />
        <a
          className={`${READOUT_CLASS} cursor-pointer border border-dashed border-white/40 px-3.5 py-2 text-ink`}
          href="/"
          onPointerDown={(e) => pulsePress(e.currentTarget)}
          onPointerEnter={(e) => hoverInvert(e.currentTarget, true)}
          onPointerLeave={(e) => hoverInvert(e.currentTarget, false)}
        >
          ← Back to portfolio
        </a>
      </div>
      <p className="absolute bottom-6 left-8 font-display text-[6rem] leading-[0.86] tracking-[-0.02em] text-ink max-md:left-5">
        404
      </p>
    </main>
  );
}
