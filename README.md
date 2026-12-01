# Shivam Kumar — Full Stack, AI & 3D Web Portfolio

Interactive WebGPU / Three.js TSL 3D portfolio built with React 19, TypeScript, Vite, and TanStack Router. Showcases full-stack AI engineering work, production mobile SaaS, procedural obsidian monolith shaders, and real-time 3D web experiences.

## Highlights & Featured Work

- **Shoro AI** (`/work/shoro`) — Full Stack Engineer (Canada · Remote): MCP tool-calling AI agents, sub-3s Agentic RAG (`LangChain` + `Pinecone` + `OpenAI`), `Mem0` adaptive study memory, and dual REST + Apollo GraphQL edge platform on `Next.js 15` & `Cloudflare Workers`.
- **Nearest Library** (`/work/nearest-library`) — Founder · Own Startup ([nearestlibrary.in](https://www.nearestlibrary.in/)): Multi-tenant study library seat-map SaaS on Google Play & web built with `React Native`, `Expo`, `Node.js`, `MongoDB`, `Redis`, `Firebase`, and `Gemini AI`.
- **BrainRot: Stop Doomscrolling** (`/work/brainrot`) — Creator ([Google Play](https://play.google.com/store/apps/details?id=com.shivam.brainrot)): Android wellbeing app tracking live short-form video swipes, focus drain meter, smart daily caps, and habit streaks.
- **Coder Army — Strikes** (`/work/strikes`) — Full Stack Developer Intern ([strikes.in](https://strikes.in/)): High-concurrency EdTech portal (`React.js`, `Node.js`, `Docker`, batched `Judge0`, `TP Stream API`) serving 5,000+ learners.

## Tech Stack

- **Framework & Routing:** React 19, TypeScript, Vite 6, TanStack Router
- **3D & Graphics:** Three.js (`0.186.0`), `@react-three/fiber`, custom procedural TSL shaders & obsidian atrium scene, WebGPU/WebGL camera & post-processing
- **Motion & Styling:** Tailwind CSS v4, Anime.js v4, Lenis smooth scroll

## Routes

- `/` — Interactive 3D Atrium & project showcase
- `/work/$slug` — Project deep-dive (`shoro`, `nearest-library`, `brainrot`, `strikes`)
- `/about` — Experience, projects, skills, and contact

## Getting Started

```bash
# Install dependencies
pnpm install

# Start development server
pnpm run dev

# Type-check
pnpm run typecheck

# Production build & preview
pnpm run build
pnpm run preview
```

## Project Structure

```text
├── public/                 # Fonts, favicon, SEO/AI Search metadata (llms.txt, robots.txt, sitemap.xml, og-shivam.jpg)
├── src/
│   ├── components/         # UI overlays, About page, Project pages, Loader
│   ├── data/               # Portfolio & project metadata (projects.ts)
│   ├── motion/             # Anime.js UI motion helpers
│   ├── scene/              # Three.js / R3F 3D Atrium, Chamber, CustomBackground, Camera & Scene setup
│   ├── state/              # Navigation, controls, marks & quality state
│   ├── styles/             # Tailwind CSS & global styles
│   └── App.tsx             # Router & experience shell
├── index.html              # SEO, OpenGraph & JSON-LD structured data
├── package.json
└── vite.config.ts
```

## Connect

- **GitHub:** [@shivam108ku](https://github.com/shivam108ku)
- **LinkedIn:** [shivam-kumar108](https://www.linkedin.com/in/shivam-kumar108)
- **Email:** shivam108ku@gmail.com
