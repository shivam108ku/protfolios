import { type ProjectMeta, READOUT_CLASS } from "../data/projects";

function MetricBars({
  rows,
}: {
  rows: { label: string; value: string; pct: number; accent?: boolean }[];
}) {
  return (
    <div className="grid gap-2.5">
      {rows.map((r) => (
        <div key={r.label} className="grid gap-1">
          <div className={`${READOUT_CLASS} flex justify-between text-[10px]`}>
            <span className="text-ink-2">{r.label}</span>
            <span className={r.accent ? "text-accent" : "text-ink"}>{r.value}</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden bg-white/10">
            <div
              className={r.accent ? "h-full bg-accent" : "h-full bg-white/75"}
              style={{ width: `${Math.min(100, Math.max(4, r.pct))}%` }}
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
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {nodes.map((n, idx) => (
          <div key={n.title} className="flex items-center gap-2">
            <div
              className={`border px-2.5 py-2 ${
                n.active ? "border-accent/60 bg-accent/15 text-ink" : "border-white/20 bg-black/50 text-ink-2"
              }`}
            >
              <div className={`${READOUT_CLASS} text-[10px]`}>{n.title}</div>
              <div className="font-mono text-[10px] text-ink-3">{n.sub}</div>
            </div>
            {idx < nodes.length - 1 && <span className="font-mono text-[12px] text-accent">→</span>}
          </div>
        ))}
      </div>
      <div className={`${READOUT_CLASS} border-t border-white/10 pt-2 text-[10px] text-accent`}>{badge}</div>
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
      <div className="grid gap-2 border border-white/15 bg-black/60 p-3 font-mono text-[11px]">
        <div className="flex items-center justify-between text-ink-3">
          <span>TUTOR_STREAM // MEM0_ACTIVE</span>
          <span className="text-accent">MASTERY 84%</span>
        </div>
        <div className="text-ink-2">Q: Explain Constitutional Amendment process under Article 368.</div>
        <div className="border-l-2 border-accent/70 pl-2.5 text-ink">
          Streaming concise rubric breakdown + weak-topic recall flashcards pinned to learner history.
        </div>
      </div>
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

const SEAT_STATUS = [
  "open", "busy", "busy", "open", "mine", "open",
  "busy", "open", "busy", "busy", "open", "busy",
  "open", "busy", "open", "open", "busy", "open",
] as const;

function NearestLibraryShowcase({ slot }: { slot: number }) {
  if (slot === 0) {
    return (
      <div className="grid gap-2.5 border border-white/15 bg-black/60 p-3">
        <div className={`${READOUT_CLASS} flex justify-between text-[10px]`}>
          <span className="text-ink-2">FLOOR A · SILENT HALL SEAT MAP</span>
          <span className="text-accent">10/18 OPEN · LIVE</span>
        </div>
        <div className="grid grid-cols-6 gap-1.5 font-mono text-[10px]">
          {SEAT_STATUS.map((st, idx) => {
            const label = `${String.fromCharCode(65 + Math.floor(idx / 6))}${(idx % 6) + 1}`;
            const cls =
              st === "mine"
                ? "border-accent bg-accent/25 text-ink font-semibold"
                : st === "busy"
                ? "border-white/10 bg-white/5 text-ink-4"
                : "border-white/25 bg-black/50 text-ink-2";
            return (
              <div key={label} className={`grid place-items-center border py-1.5 ${cls}`}>
                {label}
              </div>
            );
          })}
        </div>
      </div>
    );
  }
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
      <div className="flex items-center gap-4 border border-white/15 bg-black/60 p-3">
        <svg aria-hidden="true" className="size-16 shrink-0" viewBox="0 0 64 64">
          <circle cx="32" cy="32" fill="none" r="25" stroke="rgba(255,255,255,0.12)" strokeWidth="6" />
          <circle
            cx="32"
            cy="32"
            fill="none"
            r="25"
            stroke="#ff2a3c"
            strokeDasharray="157"
            strokeDashoffset="41"
            strokeLinecap="round"
            strokeWidth="6"
            transform="rotate(-90 32 32)"
          />
          <text fill="#f7f7f7" fontFamily="monospace" fontSize="13" textAnchor="middle" x="32" y="36">
            74%
          </text>
        </svg>
        <div className="grid gap-1">
          <span className={`${READOUT_CLASS} text-[10px] text-accent`}>BRAINROT DRAIN METER</span>
          <span className="font-body text-[13px] text-ink-2">
            Real-time dopamine fatigue gauge alerts before passive doomscrolling locks in.
          </span>
        </div>
      </div>
    );
  }
  if (slot === 2) {
    return (
      <div className="grid gap-2 border border-white/15 bg-black/60 p-3 font-mono text-[11px]">
        <div className="flex justify-between">
          <span className="text-ink-2">REELS GUARD</span>
          <span className="text-accent">HARD STOP AT 30M [ON]</span>
        </div>
        <div className="flex justify-between">
          <span className="text-ink-2">SHORTS NUDGE</span>
          <span className="text-ink">BREATH PAUSE [ACTIVE]</span>
        </div>
        <div className="flex justify-between">
          <span className="text-ink-2">PLAY STORE PKG</span>
          <span className="text-ink-3">com.shivam.brainrot</span>
        </div>
      </div>
    );
  }
  const bars = [45, 62, 54, 78, 86, 92, 95];
  const days = ["M", "T", "W", "T", "F", "S", "S"];
  return (
    <div className="grid gap-2 border border-white/15 bg-black/60 p-3">
      <div className={`${READOUT_CLASS} flex justify-between text-[10px]`}>
        <span className="text-ink-2">WEEKLY RECLAIMED FOCUS</span>
        <span className="text-accent">14-DAY STREAK</span>
      </div>
      <div className="grid h-14 grid-cols-7 items-end gap-2 pt-1">
        {bars.map((pct, i) => (
          <div key={days[i] + i} className="grid justify-items-center gap-1">
            <div className="w-full bg-accent/80" style={{ height: `${Math.round(pct * 0.42)}px` }} />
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
      <div className="grid gap-2 border border-white/15 bg-black/60 p-3 font-mono text-[11px]">
        <div className="flex justify-between text-ink-3">
          <span>STRIKES ARENA // NODE + REACT</span>
          <span className="text-accent">14/14 PASSED</span>
        </div>
        <div className="border-l-2 border-accent/70 pl-2.5 text-ink-2">
          5,000+ active students solving DSA & full-stack assessments with 70% higher completion.
        </div>
      </div>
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
