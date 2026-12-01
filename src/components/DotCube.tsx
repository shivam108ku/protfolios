import { useEffect, useMemo, useRef } from "react";
import { createTimeline, prefersReducedMotion } from "../motion/ui";

export interface DotPoint {
  i: number;
  j: number;
  k: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  shell: number;
  edges: number;
  midX: boolean;
  midY: boolean;
  midZ: boolean;
  axes: number;
  random: number;
}

export const DOT_SHAPES = {
  core: (d: DotPoint) => d.radius < 0.4,
  ball: (d: DotPoint) => d.radius < 0.72,
  sphere: (d: DotPoint) => d.radius > 0.55 && d.radius < 0.85,
  surface: (d: DotPoint) => d.edges >= 1,
  wireframe: (d: DotPoint) => d.edges >= 2,
  corners: (d: DotPoint) => d.edges === 3,
  cross: (d: DotPoint) => d.axes >= 2,
};

export const DOT_WAVES = {
  diagonal: (d: DotPoint) => (d.x + d.y + d.z + 3) / 6,
  up: (d: DotPoint) => (d.y + 1) / 2,
  down: (d: DotPoint) => 1 - (d.y + 1) / 2,
  outward: (d: DotPoint) => d.radius,
  inward: (d: DotPoint) => 1 - d.radius,
  random: (d: DotPoint) => d.random,
  none: () => 0,
};

const hash = (v: number) => {
  const s = Math.sin(v * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

function buildLattice(steps: number, heightSteps: number): DotPoint[] {
  const nx = Math.max(1, Math.round(steps)) - 1;
  const ny = Math.max(1, Math.round(heightSteps)) - 1;
  const hx = nx / 2;
  const hy = ny / 2;
  const norm = (v: number, half: number) => (half === 0 ? 0 : (v - half) / half);
  const onEdge = (v: number, max: number) => v === 0 || v === max;
  const onMid = (v: number, half: number) => Math.abs(v - half) <= 0.5;

  const list: DotPoint[] = [];
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= ny; j++) {
      for (let k = 0; k <= nx; k++) {
        const x = norm(i, hx);
        const y = norm(j, hy);
        const z = norm(k, hx);
        const midX = onMid(i, hx);
        const midY = onMid(j, hy);
        const midZ = onMid(k, hx);
        list.push({
          i,
          j,
          k,
          x,
          y,
          z,
          radius: Math.hypot(x, y, z) / Math.sqrt(3),
          shell: Math.max(Math.abs(x), Math.abs(y), Math.abs(z)),
          edges: [onEdge(i, nx), onEdge(j, ny), onEdge(k, nx)].filter(Boolean).length,
          midX,
          midY,
          midZ,
          axes: [midX, midY, midZ].filter(Boolean).length,
          random: hash(i * 31 + j * 131 + k * 517),
        });
      }
    }
  }
  return list;
}

function projectLattice(
  dots: DotPoint[],
  width: number,
  height: number,
  tiltX: number,
  tiltY: number,
  pad: number
) {
  const rx = (tiltX * Math.PI) / 180;
  const ry = (tiltY * Math.PI) / 180;
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const hw = width / 2;
  const hh = height / 2;

  const projected = dots.map((dot) => {
    const px = hw * dot.x;
    const py = hh * dot.y;
    const pz = hw * dot.z;
    const x = px * cy + pz * sy;
    const z1 = pz * cy - px * sy;
    return {
      dot,
      depth: py * sx + z1 * cx,
      x,
      y: py * cx - z1 * sx,
    };
  });
  projected.sort((a, b) => a.depth - b.depth);

  const halfPad = pad / 2;
  let maxX = 0;
  let maxY = 0;
  for (const p of projected) {
    maxX = Math.max(maxX, Math.abs(p.x) + halfPad);
    maxY = Math.max(maxY, Math.abs(p.y) + halfPad);
  }
  return {
    dots: projected.map((p) => p.dot),
    points: projected.map((p) => ({ x: p.x, y: p.y })),
    halfWidth: Math.ceil(maxX),
    halfHeight: Math.ceil(maxY),
  };
}

function runVesselSimulation(
  ctx: CanvasRenderingContext2D,
  dots: DotPoint[],
  points: { x: number; y: number }[],
  bounds: { halfWidth: number; halfHeight: number },
  style: { activeOpacity: number; activeScale: number; dotSize: number; ink: string; restOpacity: number; round: boolean },
  vessel: { fill: number; hover: boolean }
) {
  const heights = dots.map((d) => (1 - d.y) / 2);
  const maxJ = dots.reduce((m, d) => Math.max(m, d.j), 0);
  const maxI = dots.reduce((m, d) => Math.max(m, d.i), 0);
  const stepH = 1 / Math.max(1, maxJ);
  const indexMap = new Map(dots.map((d, idx) => [`${d.i},${d.j},${d.k}`, idx]));
  const alphas = new Float32Array(dots.length);
  const scales = new Float32Array(dots.length);
  const drops: { i: number; k: number; h: number; v: number }[] = [];
  const ripples: { x: number; z: number; age: number }[] = [];
  const TAU = Math.PI * 2;
  const reduced = prefersReducedMotion();

  let hoverSmooth = 0;
  let elapsed = 0;
  let idleMix = 1;
  let nextDrop = 0.4;
  let prevTime = performance.now();
  let raf = 0;

  const lookup = (i: number, k: number, h: number) =>
    indexMap.get(`${i},${Math.round((1 - h) * maxJ)},${k}`);

  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - prevTime) / 1000);
    prevTime = now;
    elapsed += dt;
    hoverSmooth += ((vessel.hover ? 1 : 0) - hoverSmooth) * Math.min(1, dt * 8);

    const appear = Math.min(1, elapsed / 0.5);
    const fill = Math.min(1, Math.max(0, vessel.fill));
    const sloshing = fill > 0 && fill < 1;
    idleMix += ((fill === 0 ? 1 : 0) - idleMix) * Math.min(1, dt * 6);

    const scanMod = elapsed % 2.6;
    const scanY = scanMod < 1.1 ? -0.2 + (scanMod / 1.1) * 1.4 : -1;
    const waterLevel = (x: number, z: number) =>
      sloshing ? fill + 0.025 * Math.sin(x * 2.6 + elapsed * 3.1) * Math.cos(z * 2.2 + elapsed * 2.3) : fill;

    nextDrop -= dt;
    if (nextDrop <= 0 && fill < 0.95) {
      nextDrop = (0.9 + (0.4 - 0.9) * hoverSmooth) * (0.6 + Math.random() * 0.8);
      const randCoord = () => 1 + Math.floor(Math.random() * Math.max(1, maxI - 1));
      drops.push({ i: randCoord(), k: randCoord(), h: 1, v: 0 });
    }

    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i];
      d.v += 2.6 * dt;
      d.h -= d.v * dt;
      const nx = (d.i / maxI) * 2 - 1;
      const nz = (d.k / maxI) * 2 - 1;
      if (d.h <= waterLevel(nx, nz)) {
        ripples.push({ x: nx, z: nz, age: 0 });
        drops.splice(i, 1);
      }
    }

    for (let i = ripples.length - 1; i >= 0; i--) {
      ripples[i].age += dt;
      if (ripples[i].age > 0.7) ripples.splice(i, 1);
    }

    for (let idx = 0; idx < dots.length; idx++) {
      const d = dots[idx];
      const h = heights[idx];
      let a = (d.edges >= 2 ? 0.3 + 0.7 * hoverSmooth : style.restOpacity * (1 + 2 * hoverSmooth)) * appear;
      let sc = d.edges >= 2 ? 1 + 0.5 * hoverSmooth : 1;

      if (d.edges >= 2 && scanY > -1) {
        const pulse = Math.exp(-(((h - scanY) / 0.2) ** 2)) * idleMix * appear;
        a += 0.75 * pulse;
        sc += 0.7 * pulse;
      }

      const wl = waterLevel(d.x, d.z);
      const atSurface = Math.abs(h - wl) < stepH / 2;
      if (fill > 0 && d.edges >= 1 && h < wl) {
        a = Math.max(a, style.activeOpacity * 0.7);
        sc = Math.max(sc, style.activeScale * 0.85);
      }
      if (fill > 0 && atSurface) {
        a = Math.max(a, 1);
        sc = Math.max(sc, style.activeScale * 1.1);
      }
      if (atSurface || (fill === 0 && d.j === maxJ)) {
        for (const r of ripples) {
          const dist = Math.hypot(d.x - r.x, d.z - r.z);
          const fade = 1 - r.age / 0.7;
          const ring = Math.exp(-((dist - r.age * 2.4) ** 2) * 18) * fade;
          a += 0.7 * ring;
          sc += 0.6 * ring;
        }
      }
      alphas[idx] = Math.min(1, a);
      scales[idx] = sc;
    }

    for (const d of drops) {
      const head = lookup(d.i, d.k, d.h);
      const tail = lookup(d.i, d.k, d.h + stepH);
      if (head !== undefined) {
        alphas[head] = 1;
        scales[head] = style.activeScale * 1.1;
      }
      if (tail !== undefined) alphas[tail] = Math.max(alphas[tail], 0.35);
    }

    const { halfWidth, halfHeight } = bounds;
    ctx.clearRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2);
    ctx.fillStyle = style.ink;
    for (let i = 0; i < points.length; i++) {
      if (alphas[i] < 0.004) continue;
      const p = points[i];
      const sz = style.dotSize * scales[i];
      ctx.globalAlpha = alphas[i];
      if (style.round) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, sz / 2, 0, TAU);
        ctx.fill();
      } else {
        ctx.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
      }
    }
    ctx.globalAlpha = 1;
    if (!reduced) raf = requestAnimationFrame(frame);
  };

  if (reduced) elapsed = 0.5;
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}

export interface DotCubeProps {
  activeOpacity?: number;
  activeScale?: number;
  color?: string;
  dotSize?: number;
  ease?: string;
  height?: number;
  heightSteps?: number;
  overlap?: number;
  restOpacity?: number;
  restScale?: number;
  round?: boolean;
  shapes?: Array<(d: DotPoint) => boolean>;
  size?: number;
  spread?: number;
  stepDuration?: number;
  steps?: number;
  tiltX?: number;
  tiltY?: number;
  vessel?: { fill: number; hover: boolean };
  wave?: (d: DotPoint) => number;
}

export function DotCube({
  activeOpacity = 1,
  activeScale = 0.5,
  color = "currentColor",
  dotSize = 3,
  ease = "outCubic",
  height,
  heightSteps,
  overlap = 0.45,
  restOpacity = 0.1,
  restScale = 1,
  round = true,
  shapes = [DOT_SHAPES.wireframe, DOT_SHAPES.surface],
  size = 200,
  spread = 0.9,
  stepDuration = 0.45,
  steps = 7,
  tiltX = -35.264,
  tiltY = 45,
  vessel,
  wave = DOT_WAVES.inward,
}: DotCubeProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const h = height ?? size;
  const hSteps = heightSteps ?? steps;

  const layout = useMemo(
    () => projectLattice(buildLattice(steps, hSteps), size, h, tiltX, tiltY, dotSize * Math.max(activeScale, restScale)),
    [activeScale, dotSize, restScale, size, steps, h, hSteps, tiltX, tiltY]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const { dots, halfHeight, halfWidth, points } = layout;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(halfWidth * 2 * dpr);
    canvas.height = Math.round(halfHeight * 2 * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, halfWidth * dpr, halfHeight * dpr);
    const ink = color === "currentColor" ? getComputedStyle(canvas).color : color;

    if (vessel !== undefined) {
      return runVesselSimulation(ctx, dots, points, { halfHeight, halfWidth }, {
        activeOpacity,
        activeScale,
        dotSize,
        ink,
        restOpacity,
        round,
      }, vessel);
    }

    const state = dots.map(() => ({ opacity: restOpacity, scale: restScale }));
    const TAU = Math.PI * 2;
    const draw = () => {
      ctx.clearRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2);
      ctx.fillStyle = ink;
      for (let i = 0; i < points.length; i++) {
        const { opacity, scale } = state[i];
        if (opacity < 0.004 || scale <= 0) continue;
        const p = points[i];
        const sz = dotSize * scale;
        ctx.globalAlpha = opacity;
        if (round) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, sz / 2, 0, TAU);
          ctx.fill();
        } else {
          ctx.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
        }
      }
      ctx.globalAlpha = 1;
    };

    draw();
    if (prefersReducedMotion()) return;

    const durMs = stepDuration * 1000;
    const spreadMs = spread * 1000;
    const gap = (durMs + spreadMs) * (1 - Math.min(0.9, Math.max(0, overlap)));
    const tl = createTimeline({ defaults: { duration: durMs, ease }, loop: true, onUpdate: draw });
    const addStep = (at: number, pred?: (d: DotPoint) => boolean) => {
      const test = (d: DotPoint) => pred !== undefined && pred(d);
      tl.add(
        state,
        {
          delay: (_target: unknown, i = 0) => wave(dots[i]) * spreadMs,
          opacity: (_target: unknown, i = 0) => (test(dots[i]) ? activeOpacity : restOpacity),
          scale: (_target: unknown, i = 0) => (test(dots[i]) ? activeScale : restScale),
        },
        at
      );
    };
    shapes.forEach((pred, idx) => addStep(idx * gap, pred));
    addStep(shapes.length * gap);

    return () => {
      tl.revert();
    };
  }, [activeOpacity, activeScale, color, dotSize, ease, overlap, layout, restOpacity, restScale, round, shapes, spread, stepDuration, vessel, wave]);

  return (
    <canvas
      ref={canvasRef}
      className="block"
      style={{ color, height: layout.halfHeight * 2, width: layout.halfWidth * 2 }}
    />
  );
}
