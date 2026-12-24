import { useState } from "react";
import { type ProjectMeta, READOUT_CLASS } from "../data/projects";

function MetricBars({
  rows,
}: {
  rows: { label: string; value: string; pct: number; accent?: boolean }[];
}) {
  return (
    <div className="grid gap-3.5 rounded-sm border border-white/[0.08] bg-black/45 p-4 backdrop-blur-xs max-sm:gap-2.5 max-sm:p-3 max-sm:backdrop-blur-none">
      {rows.map((r) => (
        <div key={r.label} className="grid gap-1.5">
          <div className={`${READOUT_CLASS} flex items-baseline justify-between gap-3 text-[10px]`}>
            <span className="text-ink-2">{r.label}</span>
            <span className={`font-mono tracking-[0.06em] ${r.accent ? "text-accent" : "text-ink"}`}>
              {r.value}
            </span>
          </div>
          <div className="relative h-2 w-full overflow-hidden bg-white/[0.07]">
            <div
              className="absolute inset-y-0 left-0 overflow-hidden transition-all duration-700"
              style={{
                width: `${Math.min(100, Math.max(4, r.pct))}%`,
                background: r.accent
                  ? "linear-gradient(90deg, color-mix(in oklab, var(--brand-accent) 45%, transparent), var(--brand-accent))"
                  : "linear-gradient(90deg, rgba(232,236,239,0.28), rgba(232,236,239,0.85))",
                boxShadow: r.accent ? "0 0 14px color-mix(in oklab, var(--brand-accent) 60%, transparent)" : undefined,
              }}
            >
              {r.accent && (
                <span
                  aria-hidden="true"
                  className="project-bar-shimmer absolute inset-y-0 left-0 w-1/3"
                  style={{
                    background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.65), transparent)",
                  }}
                />
              )}
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage:
                  "repeating-linear-gradient(90deg, transparent 0 19px, rgba(0,0,0,0.45) 19px 20px)",
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function NodePipeline({
  nodes,
  badge,
}: {
  nodes: { title: string; sub: string; active?: boolean }[];
  badge: string;
}) {
  return (
    <div className="grid gap-3.5 rounded-sm border border-white/[0.08] bg-black/45 p-4 backdrop-blur-xs max-sm:gap-2.5 max-sm:p-3 max-sm:backdrop-blur-none">
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        {nodes.map((n, idx) => (
          <div key={n.title} className="flex min-w-0 items-center gap-2">
            <div
              className={`relative min-w-0 flex-1 border px-3 py-2.5 transition-colors sm:min-w-[104px] sm:flex-none max-sm:px-2.5 max-sm:py-2 ${
                n.active
                  ? "border-accent/65 bg-accent/[0.12] text-ink shadow-[0_0_24px_color-mix(in_oklab,var(--brand-accent)_16%,transparent)]"
                  : "border-white/15 bg-black/55 text-ink-2"
              }`}
            >
              {n.active && (
                <span
                  aria-hidden="true"
                  className="project-pulse-soft absolute top-1.5 right-1.5 size-1.5 rounded-full bg-accent shadow-[0_0_8px_var(--brand-accent)]"
                />
              )}
              <div className={`${READOUT_CLASS} truncate text-[10px] leading-tight text-ink`}>{n.title}</div>
              <div className="mt-0.5 truncate font-mono text-[10px] text-ink-3">{n.sub}</div>
            </div>
            {idx < nodes.length - 1 && (
              <span aria-hidden="true" className="relative hidden items-center gap-0.5 font-mono text-[11px] text-accent sm:flex">
                <span className="relative h-px w-4 overflow-hidden bg-accent/35">
                  <span
                    className="project-packet-flow absolute -top-[1px] left-0 h-[3px] w-2 rounded-full bg-accent shadow-[0_0_6px_var(--brand-accent)]"
                    style={{ animationDelay: `${idx * 0.35}s` }}
                  />
                </span>
                ›
              </span>
            )}
          </div>
        ))}
      </div>
      <div className={`${READOUT_CLASS} flex items-center gap-2 border-t border-white/[0.08] pt-2.5 text-[10px] text-accent`}>
        <span className="size-1.5 rounded-full bg-accent/90" />
        <span>{badge}</span>
      </div>
    </div>
  );
}

function TerminalPanel({
  header,
  status,
  lines,
}: {
  header: string;
  status: string;
  lines: { tag: string; text: string; highlight?: boolean }[];
}) {
  return (
    <div className="overflow-hidden rounded-sm border border-white/[0.1] bg-black/55 font-mono text-[11px] backdrop-blur-xs max-sm:text-[10px] max-sm:backdrop-blur-none">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-white/[0.03] px-3.5 py-2 max-sm:px-3">
        <div className="flex min-w-0 items-center gap-2 text-ink-3">
          <span className="flex shrink-0 gap-1" aria-hidden="true">
            <i className="size-1.5 rounded-full bg-white/25" />
            <i className="size-1.5 rounded-full bg-white/25" />
            <i className="size-1.5 rounded-full bg-accent/80" />
          </span>
          <span className="truncate text-[10px] tracking-[0.06em]">{header}</span>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 text-[10px] text-accent">
          <span className="project-pulse-soft size-1.5 rounded-full bg-accent" />
          {status}
        </span>
      </div>
      <div className="grid gap-2 p-3.5 max-sm:p-3">
        {lines.map((l, i) => (
          <div
            key={l.tag + l.text}
            className={`flex gap-3 max-sm:gap-2 ${l.highlight ? "border-l-2 border-accent pl-3 text-ink max-sm:pl-2.5" : "text-ink-2"}`}
          >
            <span className={`shrink-0 text-[10px] ${l.highlight ? "text-accent" : "text-ink-4"}`}>{l.tag}</span>
            <span className="min-w-0 break-words leading-relaxed">
              {l.text}
              {i === lines.length - 1 && (
                <span aria-hidden="true" className="project-cursor-blink ml-1 inline-block h-[11px] w-[5px] translate-y-[1px] bg-accent align-baseline" />
              )}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ShoroShowcase({ slot }: { slot: number }) {
  if (slot === 0) {
    return (
      <NodePipeline
        badge="MCP TOOL CALLING · 1.8S END-TO-END"
        nodes={[
          { title: "MCP Host", sub: "Tool Router", active: true },
          { title: "Pinecone", sub: "Vector Docs" },
          { title: "Mem0", sub: "User Memory" },
          { title: "Quiz Agent", sub: "Adaptive UI", active: true },
        ]}
      />
    );
  }
  if (slot === 1) {
    return (
      <MetricBars
        rows={[
          { label: "LLM Query Rewrite", value: "0.35s", pct: 22 },
          { label: "Pinecone Hybrid Top-K", value: "0.42s", pct: 28 },
          { label: "Mem0 Context Injection", value: "0.38s", pct: 25 },
          { label: "Total Agentic RAG Response", value: "2.1s · Sub-3s", pct: 86, accent: true },
        ]}
      />
    );
  }
  if (slot === 2) {
    return (
      <TerminalPanel
        header="TUTOR_STREAM // MEM0_ACTIVE"
        status="MASTERY 84%"
        lines={[
          { tag: "USR", text: "Explain Constitutional Amendment process under Article 368." },
          {
            tag: "AGT",
            text: "Streaming concise rubric breakdown + weak-topic recall flashcards pinned to learner history.",
            highlight: true,
          },
        ]}
      />
    );
  }
  return (
    <NodePipeline
      badge="CLOUDFLARE WORKERS · 50K+ LOCALIZED ROUTES"
      nodes={[
        { title: "Next.js 15", sub: "OpenNext Edge" },
        { title: "Apollo GQL", sub: "20+ Resolvers", active: true },
        { title: "REST v2", sub: "Shared Services" },
        { title: "Clerk + i18n", sub: "Multi-Locale" },
      ]}
    />
  );
}

const SEAT_BASE = [
  "open", "busy", "busy", "open", "open", "open",
  "busy", "open", "busy", "busy", "open", "busy",
  "open", "busy", "open", "open", "busy", "open",
] as const;

function InteractiveSeatMap() {
  const [selected, setSelected] = useState(4);
  const openCount = SEAT_BASE.filter((s) => s === "open").length;

  return (
    <div className="grid gap-3 rounded-sm border border-white/[0.08] bg-black/50 p-4 backdrop-blur-xs max-sm:p-3 max-sm:backdrop-blur-none">
      <div className={`${READOUT_CLASS} flex flex-wrap items-center justify-between gap-2 text-[10px]`}>
        <span className="text-ink-2">FLOOR A · SILENT HALL SEAT MAP</span>
        <span className="text-accent">{openCount}/18 OPEN · TAP A SEAT</span>
      </div>
      <div className="grid grid-cols-6 gap-1.5 font-mono text-[10px] max-sm:gap-1">
        {SEAT_BASE.map((st, idx) => {
          const label = `${String.fromCharCode(65 + Math.floor(idx / 6))}${(idx % 6) + 1}`;
          const isMine = idx === selected;
          const isBusy = st === "busy";
          const cls = isMine
            ? "border-accent bg-accent/25 text-ink font-semibold shadow-[0_0_16px_color-mix(in_oklab,var(--brand-accent)_28%,transparent)]"
            : isBusy
            ? "cursor-not-allowed border-white/[0.06] bg-white/[0.03] text-ink-4"
            : "cursor-pointer border-white/20 bg-black/45 text-ink-2 hover:border-accent/60 hover:text-ink";
          return (
            <button
              key={label}
              className={`pointer-events-auto relative grid place-items-center border py-2 transition-all max-sm:py-2.5 ${cls}`}
              disabled={isBusy}
              onClick={() => setSelected(idx)}
              type="button"
            >
              {isMine && (
                <span aria-hidden="true" className="project-pulse-soft absolute top-1 right-1 size-1 rounded-full bg-accent" />
              )}
              {label}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-2 font-mono text-[10px] text-ink-3">
        <span>
          SELECTED:{" "}
          <strong className="text-accent">
            {String.fromCharCode(65 + Math.floor(selected / 6))}
            {(selected % 6) + 1}
          </strong>{" "}
          · REDIS HOLD 120S
        </span>
        <span className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <i className="size-1.5 border border-white/30 bg-transparent" /> Open
          </span>
          <span className="flex items-center gap-1">
            <i className="size-1.5 bg-accent" /> Active
          </span>
        </span>
      </div>
    </div>
  );
}

function NearestLibraryShowcase({ slot }: { slot: number }) {
  if (slot === 0) return <InteractiveSeatMap />;
  if (slot === 1) {
    return (
      <MetricBars
        rows={[
          { label: "Paying Libraries Onboarded", value: "10+ Tenants", pct: 88, accent: true },
          { label: "Peak Daily Seat Occupancy", value: "91%", pct: 91 },
          { label: "Student Fee & Attendance Sync", value: "Real-Time", pct: 95 },
        ]}
      />
    );
  }
  if (slot === 2) {
    return (
      <NodePipeline
        badge="ZERO APP-STORE REBUILD REQUIRED"
        nodes={[
          { title: "Admin Console", sub: "Select Theme" },
          { title: "Firebase Host", sub: "Rive Vector CDN", active: true },
          { title: "Expo Client", sub: "Live Render", active: true },
        ]}
      />
    );
  }
  return (
    <NodePipeline
      badge="BOOKING CONFIRMED < 180MS VIA REDIS + FCM"
      nodes={[
        { title: "JWT Secure", sub: "Expo Store" },
        { title: "Redis Lock", sub: "120s Hold", active: true },
        { title: "FCM + Twilio", sub: "Instant Alert" },
        { title: "Gemini AI", sub: "Study Insights" },
      ]}
    />
  );
}

function BrainrotShowcase({ slot }: { slot: number }) {
  if (slot === 0) {
    return (
      <MetricBars
        rows={[
          { label: "Instagram Reels Swipes", value: "38 / 45 Cap", pct: 84, accent: true },
          { label: "YouTube Shorts Swipes", value: "14 / 25 Cap", pct: 56 },
          { label: "Snapchat Spotlight", value: "6 / 20 Cap", pct: 30 },
        ]}
      />
    );
  }
  if (slot === 1) {
    return (
      <div className="flex items-center gap-5 rounded-sm border border-white/[0.08] bg-black/50 p-4 backdrop-blur-xs max-sm:flex-col max-sm:items-start max-sm:gap-3 max-sm:p-3 max-sm:backdrop-blur-none">
        <svg aria-hidden="true" className="size-20 shrink-0" viewBox="0 0 64 64">
          <circle cx="32" cy="32" fill="none" r="25" stroke="rgba(255,255,255,0.1)" strokeWidth="5.5" />
          <circle
            cx="32"
            cy="32"
            fill="none"
            r="25"
            stroke="var(--brand-accent)"
            strokeDasharray="157"
            strokeDashoffset="41"
            strokeLinecap="round"
            strokeWidth="5.5"
            style={{ filter: "drop-shadow(0 0 6px color-mix(in oklab, var(--brand-accent) 65%, transparent))" }}
            transform="rotate(-90 32 32)"
          />
          <text fill="#f7f7f7" fontFamily="monospace" fontSize="13" fontWeight="600" textAnchor="middle" x="32" y="36">
            74%
          </text>
        </svg>
        <div className="grid gap-1.5">
          <span className={`${READOUT_CLASS} text-[10px] text-accent`}>BRAINROT DRAIN METER</span>
          <span className="font-body text-[14px] leading-snug text-ink-2">
            Real-time dopamine fatigue gauge alerts before passive doomscrolling locks in.
          </span>
        </div>
      </div>
    );
  }
  if (slot === 2) {
    return (
      <TerminalPanel
        header="GUARD_POLICY // ANDROID"
        status="ENFORCED"
        lines={[
          { tag: "IG ", text: "REELS GUARD — HARD STOP AT 30M [ON]", highlight: true },
          { tag: "YT ", text: "SHORTS NUDGE — BREATH PAUSE [ACTIVE]" },
          { tag: "PKG", text: "com.shivam.brainrot · Google Play" },
        ]}
      />
    );
  }
  const bars = [45, 62, 54, 78, 86, 92, 95];
  const days = ["M", "T", "W", "T", "F", "S", "S"];
  return (
    <div className="grid gap-3 rounded-sm border border-white/[0.08] bg-black/50 p-4 backdrop-blur-xs max-sm:p-3 max-sm:backdrop-blur-none">
      <div className={`${READOUT_CLASS} flex flex-wrap justify-between gap-2 text-[10px]`}>
        <span className="text-ink-2">WEEKLY RECLAIMED FOCUS</span>
        <span className="text-accent">14-DAY STREAK</span>
      </div>
      <div className="grid h-20 grid-cols-7 items-end gap-2.5 pt-1">
        {bars.map((pct, i) => (
          <div key={days[i] + i} className="grid justify-items-center gap-1.5">
            <div
              className="relative w-full overflow-hidden"
              style={{
                height: `${Math.round(pct * 0.56)}px`,
                background:
                  i >= 5
                    ? "linear-gradient(180deg, var(--brand-accent), color-mix(in oklab, var(--brand-accent) 40%, transparent))"
                    : "linear-gradient(180deg, rgba(232,236,239,0.75), rgba(232,236,239,0.22))",
                boxShadow: i >= 5 ? "0 0 12px color-mix(in oklab, var(--brand-accent) 40%, transparent)" : undefined,
              }}
            >
              {i >= 5 && (
                <span
                  aria-hidden="true"
                  className="project-bar-shimmer absolute inset-0"
                  style={{
                    background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.45), transparent)",
                  }}
                />
              )}
            </div>
            <span className="font-mono text-[9px] text-ink-3">{days[i]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function StrikesShowcase({ slot }: { slot: number }) {
  if (slot === 0) {
    return (
      <TerminalPanel
        header="STRIKE ARENA // JUDGE0 BATCH"
        status="14/14 PASSED"
        lines={[
          { tag: "RUN", text: "Executing batched suite [14 cases] in single container..." },
          {
            tag: "OK ",
            text: "5,000+ active learners solving DSA & full-stack assessments · +70% completion.",
            highlight: true,
          },
        ]}
      />
    );
  }
  if (slot === 1) {
    return (
      <MetricBars
        rows={[
          { label: "Judge0 Token Reduction (Batched Suites)", value: "-60% Cost", pct: 85, accent: true },
          { label: "Core Portal Load Speedup", value: "+40% Faster", pct: 76 },
          { label: "Overall Platform Throughput", value: "+50% Gain", pct: 82 },
        ]}
      />
    );
  }
  if (slot === 2) {
    return (
      <NodePipeline
        badge="TP STREAM API · 800+ CONCURRENT HD STREAMS"
        nodes={[
          { title: "Instructor Feed", sub: "ABR Encode" },
          { title: "TP Stream", sub: "Edge CDN", active: true },
          { title: "800+ Students", sub: "0.4s Buffer", active: true },
        ]}
      />
    );
  }
  return (
    <NodePipeline
      badge="DOCKERIZED MICROSERVICES · 94% CACHE HIT"
      nodes={[
        { title: "Nginx Proxy", sub: "Rate Limit" },
        { title: "Redis Cache", sub: "94% Hit", active: true },
        { title: "Node Cluster", sub: "Docker Swarm" },
      ]}
    />
  );
}

export function ProjectVisualShowcase({ projectId, slot }: { projectId: ProjectMeta["id"]; slot: number }) {
  if (projectId === "shoro") return <ShoroShowcase slot={slot} />;
  if (projectId === "nearest-library") return <NearestLibraryShowcase slot={slot} />;
  if (projectId === "brainrot") return <BrainrotShowcase slot={slot} />;
  return <StrikesShowcase slot={slot} />;
}
