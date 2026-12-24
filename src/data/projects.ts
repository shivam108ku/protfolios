export type ShapeId = "shoro" | "nearestLibrary" | "brainrot" | "strikes";

export interface ProjectMeta {
  id: "shoro" | "nearest-library" | "brainrot" | "strikes";
  title: string;
  kind: "Work" | "Startup" | "Play Store" | "Internship";
  shape: ShapeId;
  accent: string;
  accentSecondary: string;
  accentMode: [number, number, number, number];
}

export interface ProjectDetailCopy {
  headline: string;
  line: string;
  highlights: string[];
  tags: string[];
  captions: string[];
  metrics: { value: string; label: string }[];
  client?: string;
  role: string;
  year: string;
  what: string;
  live?: string;
}

export interface MediaClip {
  kind: "video" | "image";
  width: number;
  height: number;
  duration: number;
}

export const SITE_AUTHOR = "Shivam Kumar";
export const SITE_OWNER = SITE_AUTHOR;

export function preloadAllProjectsMedia() {
  if (typeof document === "undefined") return;
  for (const [key, item] of Object.entries(MEDIA_CLIPS)) {
    if (item.kind === "video") {
      const link = document.createElement("link");
      link.rel = "prefetch";
      link.as = "video";
      link.href = `/media/${key}.mp4`;
      document.head.appendChild(link);
    }
  }
}

export const PROJECTS: ProjectMeta[] = [
  {
    id: "shoro",
    title: "SHORO AI",
    kind: "Work",
    shape: "shoro",
    accent: "#38e8ff",
    accentSecondary: "#6e7dff",
    accentMode: [1, 0, 0, 0],
  },
  {
    id: "nearest-library",
    title: "NEAREST LIBRARY",
    kind: "Startup",
    shape: "nearestLibrary",
    accent: "#2ee6a6",
    accentSecondary: "#f2bd66",
    accentMode: [0, 1, 0, 0],
  },
  {
    id: "brainrot",
    title: "BRAINROT",
    kind: "Play Store",
    shape: "brainrot",
    accent: "#ff2a3c",
    accentSecondary: "#ff7a52",
    accentMode: [0, 0, 1, 0],
  },
  {
    id: "strikes",
    title: "STRIKES",
    kind: "Internship",
    shape: "strikes",
    accent: "#ffae24",
    accentSecondary: "#8cc8ff",
    accentMode: [0, 0, 0, 1],
  },
];

export const PROJECT_COPY: Record<ProjectMeta["id"], ProjectDetailCopy> = {
  shoro: {
    headline: "MCP AI agents & sub-3s Agentic RAG at Shoro AI.",
    line: "MCP tool-calling agent workflows, sub-3s Agentic RAG & Next.js 15 edge platform on Cloudflare Workers.",
    highlights: [
      "MCP AI Agents — Multi-step tool calling, context retrieval & adaptive study coaching.",
      "Sub-3s Agentic RAG — LangChain, Pinecone & OpenAI query rewriting pipeline.",
      "Mem0 AI Tutor — Persistent memory layer powering real-time streaming adaptive quizzes.",
      "Dual API Edge — REST + Apollo GraphQL (20+ resolvers) across 50K+ localized routes.",
    ],
    tags: ["MCP & AI Agents", "Agentic RAG", "Next.js 15 · Workers", "GraphQL · Mem0"],
    captions: ["MCP Multi-Agent Runtime", "Sub-3s Agentic RAG Mesh", "Mem0 Adaptive AI Tutor", "Dual REST + GraphQL Edge"],
    metrics: [
      { value: "<3s", label: "RAG Latency" },
      { value: "50K+", label: "Edge Routes" },
      { value: "20+", label: "GQL Resolvers" },
    ],
    client: "Shoro AI (Canada · Remote)",
    role: "Full Stack Engineer (Current)",
    year: "Apr 2026 – Now",
    what: "Work Exp · MCP & Agents",
    live: "https://www.shoro.ai/us",
  },
  "nearest-library": {
    headline: "Multi-tenant SaaS & live seat-map engine for real study spaces.",
    line: "Live Play Store SaaS built with React Native, Expo, Node.js, MongoDB, Redis & Gemini AI for 10+ libraries.",
    highlights: [
      "Live Production SaaS — Shipped on Google Play & web; 10+ paying libraries onboarded.",
      "Multi-Tenant Admin — Role console for seat allocations, fees, registrations & attendance.",
      "Real-Time Seat Engine — One-tap grid booking backed by Firebase FCM & Twilio SMS alerts.",
      "OTA Rive System — Zero-rebuild festival banners via Firebase Hosting, Redis & Gemini AI.",
    ],
    tags: ["Own Startup", "React Native · Expo", "Multi-Tenant SaaS", "Play Store"],
    captions: ["Interactive Seat-Map Engine", "Multi-Tenant Super Admin", "OTA Rive Festival System", "JWT + Redis + Gemini Core"],
    metrics: [
      { value: "10+", label: "Paying Hubs" },
      { value: "91%", label: "Peak Fill" },
      { value: "<180ms", label: "Seat Lock" },
    ],
    client: "Own Startup",
    role: "Founder · Full Stack Mobile",
    year: "Aug 2026 – Now",
    what: "Own Startup · SaaS",
    live: "https://www.nearestlibrary.in/",
  },
  brainrot: {
    headline: "Stop doomscrolling with a live swipe counter & habit meter.",
    line: "Android app on Google Play (com.shivam.brainrot) tracking Reels, Shorts & TikTok swipes in real time.",
    highlights: [
      "Live Swipe Tracker — Counts Instagram Reels, YT Shorts, TikTok & Spotlight swipes live.",
      "Brainrot Drain Meter — Real-time focus gauge visualizing passive scroll fatigue.",
      "Smart Daily Caps — Custom limits with auto cooldown alerts before endless scroll loops.",
      "Focus Habit Streaks — Daily, weekly & monthly screen analytics to reclaim deep focus.",
    ],
    tags: ["Google Play", "Android", "Habit Tracker", "Digital Wellbeing"],
    captions: ["Live Swipe Counter", "Real-Time Brainrot Meter", "Daily Caps & Smart Alerts", "Focus Analytics & Streaks"],
    metrics: [
      { value: "LIVE", label: "Google Play" },
      { value: "4", label: "Apps Tracked" },
      { value: "14D", label: "Focus Streak" },
    ],
    client: "Google Play Release",
    role: "Creator · Mobile Engineer",
    year: "2026",
    what: "Play Store App",
    live: "https://play.google.com/store/apps/details?id=com.shivam.brainrot",
  },
  strikes: {
    headline: "High-concurrency EdTech portal, batched Judge0 & live video.",
    line: "Built at Coder Army with React.js, Node.js, Docker & TP Stream API for 5,000+ learners.",
    highlights: [
      "+70% Engagement — Led React.js & Node.js platform build onboarding 800+ active learners.",
      "-60% Judge0 Cost — Batched test-case execution cutting API token consumption.",
      "800+ Live Streams — Microservices backend integrating TP Stream API for low-latency video.",
      "5,000+ Learners — Docker + multi-layer caching delivering 40% faster page loads.",
    ],
    tags: ["React.js · Node.js", "Microservices", "Judge0 · Docker", "5,000+ Users"],
    captions: ["Strikes Learning Platform", "Batched Judge0 Runner", "TP Stream Microservices", "Docker + Multi-Layer Cache"],
    metrics: [
      { value: "5K+", label: "Learners" },
      { value: "-60%", label: "Judge0 Cost" },
      { value: "800+", label: "Live Streams" },
    ],
    client: "Coder Army (Remote)",
    role: "Full Stack Developer Intern",
    year: "Aug 2025 – Now",
    what: "Work Exp · Internship",
    live: "https://strikes.in/",
  },
};

export const MEDIA_CLIPS: Record<string, MediaClip> = {};

export const EXPERIENCE_ITEMS = [
  {
    company: "Shoro AI",
    url: "https://www.shoro.ai/us",
    role: "Full Stack Engineer",
    period: "Apr 2026 – Present",
    location: "Canada (Remote)",
    bullets: PROJECT_COPY.shoro.highlights,
  },
  {
    company: "Coder Army (Strikes)",
    url: "https://strikes.in/",
    role: "Full Stack Developer Intern",
    period: "Aug 2025 – Present",
    location: "Remote",
    bullets: PROJECT_COPY.strikes.highlights,
  },
];

export const RESUME_PROJECTS = [
  {
    title: "Nearest Library [Own Startup]",
    stack: "React Native, Expo, Node.js, Express, MongoDB, Firebase",
    period: "Aug 2026 – Present",
    url: "https://www.nearestlibrary.in/",
    bullets: PROJECT_COPY["nearest-library"].highlights,
  },
  {
    title: "BrainRot: Stop Doomscrolling [Google Play]",
    stack: "Android · Accessibility & Usage Analytics · Smart Limit Engine",
    period: "2026 · com.shivam.brainrot",
    url: "https://play.google.com/store/apps/details?id=com.shivam.brainrot",
    bullets: PROJECT_COPY.brainrot.highlights,
  },
];

export const ABOUT_COPY = {
  headline: "Shipping full-stack AI systems, mobile SaaS & 3D web.",
  intro:
    "Full Stack & AI Engineer (Varanasi, India) building MCP agents, sub-3s RAG, mobile SaaS & 3D web.",
  bio: [
    "Full Stack & AI Engineer (MCA, AKTU · 80%) specializing in MCP agent workflows, Agentic RAG, React Native SaaS, and real-time WebGPU.",
    "Building MCP + AI agents at Shoro AI, scaling Strikes at Coder Army, and shipping Nearest Library & BrainRot on Google Play.",
  ],
  availability: "Available for Full Stack & AI Engineering roles",
  email: "shivam108ku@gmail.com",
  phone: "+91 9355225925",
  location: "Varanasi, Uttar Pradesh, India",
  education: {
    degree: "Master of Computer Applications (MCA)",
    score: "80%",
    school: "Dr. A.P.J. Abdul Kalam Technical University (AKTU)",
    period: "2025 – 2027",
    location: "Uttar Pradesh, India",
  },
  links: [
    ["LinkedIn", "https://www.linkedin.com/in/shivam-kumar108"],
    ["GitHub", "https://github.com/shivam108ku"],
    ["Nearest Library", "https://www.nearestlibrary.in/"],
    ["BrainRot · Play Store", "https://play.google.com/store/apps/details?id=com.shivam.brainrot"],
    ["Shoro AI", "https://www.shoro.ai/us"],
    ["Strikes", "https://strikes.in/"],
  ] as const,
  skills: [
    ["Languages", ["JavaScript", "TypeScript", "Python", "HTML / CSS"]],
    ["Frontend", ["Next.js 15", "React 19", "React Native", "Expo", "Redux Toolkit", "Tailwind CSS", "NativeWind", "Framer Motion", "Socket.io", "Three.js / WebGPU"]],
    ["Backend", ["Node.js", "Express.js", "GraphQL", "Apollo Server", "REST APIs", "Microservices"]],
    ["AI / ML", ["LangChain", "Pinecone", "OpenAI API", "Gemini AI", "Agentic RAG Pipelines", "Mem0"]],
    ["Databases & Cloud", ["MongoDB", "Mongoose", "Redis", "Cloudflare Workers", "Firebase (FCM & Hosting)", "Docker"]],
    ["Tools & Practices", ["Git & GitHub", "Clerk Auth", "EAS Build", "Postman", "Multi-Tenant SaaS", "System Design", "CI/CD"]],
  ] as [string, string[]][],
};

export const READOUT_CLASS =
  "font-readout text-[11px] leading-[1.5] font-medium tracking-[0.08em] uppercase";
export const DISPLAY_LINE_CLASS =
  "font-display leading-[0.9] font-extralight tracking-[-0.02em] whitespace-nowrap";
export const TEXT_TRIM_CLASS =
  "[text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:py-[5px]";
export const padIndex = (index: number) => String(index + 1).padStart(2, "0");
