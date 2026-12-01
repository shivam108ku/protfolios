import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three/webgpu";
import {
  abs,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  dot,
  float,
  fract,
  length,
  max,
  mix,
  mrt,
  mx_noise_float,
  normalize,
  normalWorld,
  output,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  sin,
  smoothstep,
  time,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { revealTrack } from "../state/controls";
import { quality } from "../state/quality";
import {
  aboutPointScan,
  atriumWorldBox,
  createEdgeOverlayGeometry,
  edgeOverlayMaterialBase,
  fogTransmittance,
  registerProbeHidden,
  revealSurfaceMask,
  roomEdgeIntensity,
  SHADER_UNIFORMS,
  TRAIL_UNIFORMS,
  trailPointBoost,
  treeWorldBox,
  WAVE_UNIFORMS,
  waveDistance,
} from "./nodes";
import { useFrame } from "@react-three/fiber";

/** Compute a multi-shader emissive accent factor synced to the active MCP / AI Agent preset. */
function backgroundPresetSignal(pos: any, radialDist: any) {
  const m = SHADER_UNIFORMS.modeMix;
  const waveY = pow(sin(pos.y.mul(0.85).sub(time.mul(2.4))).mul(0.5).add(0.5), 10);
  const packetGrid = pow(sin(pos.y.mul(1.8).sub(time.mul(3.8)).add(pos.x.mul(0.45))).mul(0.5).add(0.5), 14);
  const scanDiag = pow(sin(pos.y.mul(1.25).add(pos.x.mul(0.75)).sub(time.mul(3.2))).mul(0.5).add(0.5), 16);
  const pulseRadial = pow(sin(radialDist.mul(0.42).sub(time.mul(2.1))).mul(0.5).add(0.5), 9);

  return m.x
    .mul(waveY.mul(0.35))
    .add(m.y.mul(packetGrid.mul(0.95).add(waveY.mul(0.25))))
    .add(m.z.mul(scanDiag.mul(1.15)))
    .add(m.w.mul(pulseRadial.mul(1.1).add(waveY.mul(0.4))));
}

/** Custom shader infinite dark obsidian floor with radial MCP bus rings and crimson wave pulses. */
function HorizonShaderFloor() {
  const mat = useMemo(() => {
    const wp = positionWorld;
    const xz = vec2(wp.x.add(6), wp.z.add(6));
    const dist = length(xz);

    // Concentric radial circuit rings + fine Cartesian architectural ticks
    const ringBand = abs(fract(dist.mul(0.28)).sub(0.5));
    const majorRing = smoothstep(0.035, 0.004, ringBand).mul(smoothstep(5.2, 7.5, dist));

    const minorGrid = max(
      smoothstep(0.015, 0.002, abs(fract(xz.x.mul(0.5)).sub(0.5))),
      smoothstep(0.015, 0.002, abs(fract(xz.y.mul(0.5)).sub(0.5)))
    );

    const pulseSig = backgroundPresetSignal(wp, dist);
    const arcPulse = pow(sin(dist.mul(0.55).sub(time.mul(1.9))).mul(0.5).add(0.5), 12);

    const baseDark = vec3(0.014, 0.018, 0.028);
    const coolSteel = vec3(0.42, 0.52, 0.72);
    const crimson = vec3(1.0, 0.12, 0.22);

    const gridCol = mix(coolSteel.mul(0.18), crimson.mul(0.95), clamp(pulseSig.add(arcPulse.mul(0.45)), 0, 1));
    const col = baseDark
      .add(minorGrid.mul(coolSteel).mul(0.07))
      .add(majorRing.mul(gridCol).mul(0.68));

    const edgeFade = smoothstep(58, 12, dist);
    const waveD = waveDistance(wp);
    const rev = revealSurfaceMask(wp, WAVE_UNIFORMS.revealSurface);
    const edgePulse = roomEdgeIntensity(wp, waveD, float(0.5));
    const shockWave = max(rev.y.mul(WAVE_UNIFORMS.bandGlow.mul(0.65)), edgePulse.mul(2.4));
    const waveGlow = WAVE_UNIFORMS.bandColor.rgb.mul(shockWave).mul(edgeFade);

    const outCol = col.mul(edgeFade).add(waveGlow).mul(fogTransmittance(wp));

    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    m.fog = false;
    m.colorNode = vec4(outCol, edgeFade.mul(0.92));
    m.mrtNode = mrt({ output, emissive: majorRing.mul(crimson).mul(arcPulse).mul(0.55).mul(edgeFade).add(waveGlow.mul(1.8)) });
    return m;
  }, []);

  useEffect(() => () => mat.dispose(), [mat]);

  return (
    <mesh material={mat} position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <circleGeometry args={[62, 96]} />
    </mesh>
  );
}

interface PillarSpec {
  x: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rotY: number;
  phase: number;
}

function buildMonolithArc(): PillarSpec[] {
  const pillars: PillarSpec[] = [];
  const count = 11;
  // Semicircular arc behind chamber center in camera (-X, -Z) direction
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1) - 0.5; // -0.5..0.5
    const ang = Math.PI * 1.25 + t * Math.PI * 1.12;
    const radius = 14.5 + (i % 2) * 3.4;
    const h = 15 + ((i * 5) % 9) * 1.15;
    pillars.push({
      x: Math.cos(ang) * radius,
      z: Math.sin(ang) * radius,
      w: 1.55 + (i % 3) * 0.45,
      h,
      d: 1.45 + ((i + 1) % 3) * 0.35,
      rotY: -ang + Math.PI * 0.5,
      phase: i * 0.67,
    });
  }
  return pillars;
}

/** Towering procedural obsidian monolith sanctuary with animated vertical MCP conduit shaders. */
function MonolithSanctuary() {
  const pillars = useMemo(buildMonolithArc, []);
  const meshRefs = useRef<(THREE.Mesh | null)[]>([]);

  const mat = useMemo(() => {
    const wp = positionWorld;
    const lp = positionLocal;
    const nW = normalWorld;
    const vDir = positionViewDirection;
    const fresnel = pow(float(1).sub(clamp(dot(nW, vDir), 0, 1)), 3.2);

    // Anodized vertical fluting micro-detail along each monolith face
    const flute = sin(lp.x.mul(18).add(lp.z.mul(18))).mul(0.5).add(0.5);
    const grain = mx_noise_float(wp.mul(0.45)).mul(0.5).add(0.5);

    // Crisp vertical glowing data conduit line + upward pulse packets
    const edgeBandX = smoothstep(0.49, 0.45, abs(uv().x.sub(0.5)));
    const edgeSlit = smoothstep(0.43, 0.465, abs(uv().x.sub(0.5))).mul(edgeBandX);
    const centerConduit = smoothstep(0.025, 0.004, abs(uv().x.sub(0.5))).mul(smoothstep(0.06, 0.25, uv().y));

    const sig = backgroundPresetSignal(wp, length(vec2(wp.x.add(6), wp.z.add(6))));
    const streamWave = pow(sin(wp.y.mul(1.15).sub(time.mul(2.8)).add(wp.x.mul(0.3))).mul(0.5).add(0.5), 8);

    const obsidian = vec3(0.032, 0.038, 0.055).add(vec3(0.015, 0.02, 0.032).mul(flute).mul(grain));
    const steelRim = vec3(0.55, 0.68, 0.88).mul(fresnel).mul(0.32);
    const crimson = vec3(1.0, 0.14, 0.24);
    const coolPulse = vec3(0.76, 0.86, 1.0);

    const m = SHADER_UNIFORMS.modeMix;
    const conduitTint = mix(coolPulse, crimson, clamp(m.y.add(m.z).add(m.w).mul(0.95), 0, 1));
    const activeLine = max(edgeSlit.mul(0.55), centerConduit.mul(0.95)).mul(streamWave.add(0.18));

    const waveD = waveDistance(wp);
    const rev = revealSurfaceMask(wp, WAVE_UNIFORMS.revealSurface);
    const pulseEdge = roomEdgeIntensity(wp, waveD, float(0.35));
    const shockGlow = WAVE_UNIFORMS.bandColor.rgb.mul(max(rev.y.mul(WAVE_UNIFORMS.bandGlow), pulseEdge.mul(2.2))).mul(fogTransmittance(wp));

    const foggedBase = obsidian.add(steelRim).mul(fogTransmittance(wp)).mul(rev.x);
    const glowLine = conduitTint.mul(activeLine).mul(float(1.1).add(sig.mul(1.5))).mul(fogTransmittance(wp)).mul(rev.x);

    const nodeMat = new THREE.MeshBasicNodeMaterial({ transparent: true });
    nodeMat.fog = false;
    nodeMat.colorNode = vec4(foggedBase.add(glowLine).add(shockGlow), 1);
    nodeMat.mrtNode = mrt({ output, emissive: glowLine.mul(1.35).add(shockGlow) });
    return nodeMat;
  }, []);

  const edgeGeos = useMemo(
    () =>
      pillars.map((p) => {
        const box = new THREE.BoxGeometry(p.w, p.h, p.d);
        const e = createEdgeOverlayGeometry(box, 12);
        box.dispose();
        return e;
      }),
    [pillars]
  );

  useEffect(
    () => () => {
      mat.dispose();
      for (const e of edgeGeos) e.dispose();
    },
    [mat, edgeGeos]
  );

  useLayoutEffect(() => {
    const cleanups: (() => void)[] = [];
    for (const m of meshRefs.current) {
      if (m) cleanups.push(registerProbeHidden(m));
    }
    return () => {
      for (const fn of cleanups) fn();
    };
  }, []);

  useFrame(() => {
    const vis = revealTrack.live.waveSurface > 0.001;
    for (const m of meshRefs.current) {
      if (m) m.visible = vis;
    }
  });

  return (
    <group>
      {pillars.map((p, i) => (
        <group key={i} position={[p.x, p.h * 0.5 - 0.5, p.z]} rotation={[0, p.rotY, 0]}>
          <mesh
            ref={(el) => {
              meshRefs.current[i] = el;
            }}
            material={mat}
          >
            <boxGeometry args={[p.w, p.h, p.d]} />
          </mesh>
          <lineSegments geometry={edgeGeos[i]} material={edgeOverlayMaterialBase} />
        </group>
      ))}
    </group>
  );
}

/** Monumental tilted titanium orbital rings behind the chamber streaming shader telemetry pulses. */
function OrbitalArchRings() {
  const ringARef = useRef<THREE.Mesh | null>(null);
  const ringBRef = useRef<THREE.Mesh | null>(null);

  const mat = useMemo(() => {
    const wp = positionWorld;
    const rev = revealSurfaceMask(wp, WAVE_UNIFORMS.revealSurface);
    const sig = backgroundPresetSignal(wp, float(14));
    const dash = pow(sin(uv().x.mul(Math.PI * 12).sub(time.mul(1.6))).mul(0.5).add(0.5), 6);

    const titanium = vec3(0.08, 0.1, 0.14);
    const pulseCol = mix(vec3(0.75, 0.85, 0.98), vec3(1.0, 0.16, 0.26), clamp(SHADER_UNIFORMS.modeMix.y.add(SHADER_UNIFORMS.modeMix.z).add(SHADER_UNIFORMS.modeMix.w), 0, 1));
    const line = pulseCol.mul(dash).mul(float(0.65).add(sig.mul(1.25)));

    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    m.fog = false;
    m.colorNode = vec4(titanium.add(line).mul(fogTransmittance(wp)).mul(rev.x), 0.72);
    m.mrtNode = mrt({ output, emissive: line.mul(fogTransmittance(wp)).mul(rev.x).mul(1.2) });
    return m;
  }, []);

  useEffect(() => () => mat.dispose(), [mat]);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (ringARef.current) ringARef.current.rotation.z = t * 0.04;
    if (ringBRef.current) ringBRef.current.rotation.z = -t * 0.03;
  });

  return (
    <group position={[-8.5, 6.2, -8.5]} rotation={[0.42, 0.65, 0.18]}>
      <mesh ref={ringARef} material={mat}>
        <torusGeometry args={[12.5, 0.08, 16, 128]} />
      </mesh>
      <mesh ref={ringBRef} material={mat} rotation={[0.55, -0.35, 0]}>
        <torusGeometry args={[15.5, 0.055, 16, 128]} />
      </mesh>
    </group>
  );
}

/** Interactive 3D Quantum Gyro-Lotus & Pulsar Core (playable on loader via cursor + illuminated on /about). */
export function NeuralConstellationPoints() {
  const { geo, mat } = useMemo(() => {
    const scale = quality.tier <= 1 ? 0.55 : quality.tier === 2 ? 0.78 : 1;
    const count = Math.max(6000, Math.floor(18000 * scale));
    const pos = new Float32Array(count * 3);
    const rnd = new Float32Array(count);

    const cx = -5.0;
    const cy = 2.95;
    const cz = -2.2;
    const coreCut = Math.floor(count * 0.36);
    const ringsCut = Math.floor(count * 0.72);
    const golden = Math.PI * (3 - Math.sqrt(5));

    for (let i = 0; i < count; i++) {
      let x = 0;
      let y = 0;
      let z = 0;
      if (i < coreCut) {
        // Fibonacci spherical pulsar core + organic shimmer shell
        const k = i / coreCut;
        const py = 1 - k * 2;
        const r = Math.sqrt(Math.max(0, 1 - py * py));
        const th = golden * i;
        const rad = (i % 5 === 0 ? 0.52 : 0.92) + Math.sin(th * 3 + py * 5) * 0.08;
        x = cx + Math.cos(th) * r * rad;
        y = cy + py * rad;
        z = cz + Math.sin(th) * r * rad;
      } else if (i < ringsCut) {
        // Three canted interlocking kinetic gyroscope orbital rings
        const ringIdx = (i - coreCut) % 3;
        const th = ((i - coreCut) / (ringsCut - coreCut)) * Math.PI * 2 * 23;
        const ringR = (ringIdx === 0 ? 1.55 : ringIdx === 1 ? 1.98 : 2.38) + Math.sin(th * 6) * 0.05;
        const rx = Math.cos(th) * ringR;
        const rz = Math.sin(th) * ringR;
        const ry = Math.cos(th * 3) * 0.04;
        const ax = ringIdx === 0 ? 0.58 : ringIdx === 1 ? -0.64 : 0.14;
        const az = ringIdx === 0 ? 0.35 : ringIdx === 1 ? -0.45 : 0.92;
        const y1 = ry * Math.cos(ax) - rz * Math.sin(ax);
        const z1 = ry * Math.sin(ax) + rz * Math.cos(ax);
        const x2 = rx * Math.cos(az) - y1 * Math.sin(az);
        const y2 = rx * Math.sin(az) + y1 * Math.cos(az);
        x = cx + x2;
        y = cy + y2;
        z = cz + z1;
      } else {
        // Double helical flux ribbons gracefully crowning the pedestal and top
        const u = (i - ringsCut) / Math.max(1, count - ringsCut);
        const strand = i % 2;
        const ang = u * Math.PI * 8 + strand * Math.PI;
        const flare = 0.35 + Math.sin(u * Math.PI) * 1.45;
        x = cx + Math.cos(ang) * flare + Math.sin(i * 12.9898) * 0.06;
        y = 0.35 + u * 5.2 + Math.cos(i * 78.233) * 0.05;
        z = cz + Math.sin(ang) * flare + Math.sin(i * 39.425) * 0.06;
      }

      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z;
      rnd[i] = Math.abs(Math.sin(i * 91.3458));
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute("aRandom", new THREE.BufferAttribute(rnd, 1));

    const wp = positionWorld;
    const randAttr = attribute("aRandom", "float");

    // Interactive cursor repulsion & crimson plasma ignite playable on the entry loader screen!
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1));
    const ndc = clip.xy.div(max(clip.w, 1e-4));
    const scr = vec2(ndc.x.mul(0.5).add(0.5).mul(TRAIL_UNIFORMS.size.x), float(0.5).sub(ndc.y.mul(0.5)));
    const curDist = length(scr.sub(TRAIL_UNIFORMS.pointer));
    const playField = smoothstep(0.28, 0.02, curDist);

    const centerLocal = vec3(cx, cy, cz);
    const outDir = normalize(positionLocal.sub(centerLocal).add(vec3(0.001, 0.001, 0.001)));
    const swirlVec = vec3(outDir.z.negate(), sin(randAttr.mul(6.28).add(time.mul(2.5))).mul(0.35), outDir.x);
    const idleFloat = vec3(
      sin(time.mul(0.9).add(randAttr.mul(6.28))).mul(0.04),
      sin(time.mul(1.25).add(positionLocal.x)).mul(0.05),
      sin(time.mul(0.8).add(positionLocal.z)).mul(0.04)
    );
    const animatedPos = positionLocal.add(idleFloat).add(outDir.add(swirlVec.mul(0.55)).mul(playField.mul(0.75)));

    const scan = aboutPointScan(wp, float(0.15));
    const tBoost = trailPointBoost(wp, TRAIL_UNIFORMS.treeWork);
    const pulse = pow(sin(wp.y.mul(1.8).sub(time.mul(2.2)).add(randAttr.mul(6.28))).mul(0.5).add(0.5), 5);

    const crimson = vec3(1.0, 0.14, 0.24);
    const pearl = vec3(0.92, 0.96, 1.0);
    const baseCol = mix(pearl, crimson, clamp(pulse.mul(0.55).add(tBoost.boost.mul(0.85)).add(playField.mul(1.1)), 0, 1));

    const vis = clamp(
      scan.x.mul(0.98).add(tBoost.boost.mul(0.85)).add(tBoost.reveal.mul(0.6)),
      0,
      1
    );
    const m = new THREE.PointsNodeMaterial({
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      sizeAttenuation: true,
    });
    m.fog = false;
    m.positionNode = animatedPos;
    m.sizeNode = float(0.058).add(tBoost.swell.mul(0.04)).add(playField.mul(0.05));
    m.colorNode = vec4(baseCol.mul(vis), vis.mul(0.88));
    m.mrtNode = mrt({ output, emissive: baseCol.mul(vis).mul(float(0.75).add(playField.mul(0.85))) });

    return { geo: geometry, mat: m };
  }, []);

  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat]
  );

  return <points geometry={geo} material={mat} />;
}

/** Brand-new custom procedural obsidian & neural-conduit architectural shader environment replacing Brice's Atrium. */
export function CyberSanctuaryBackground() {
  useLayoutEffect(() => {
    atriumWorldBox.set(new THREE.Vector3(-28, -2, -28), new THREE.Vector3(16, 22, 16));
    treeWorldBox.set(new THREE.Vector3(-13.5, 0, -10.5), new THREE.Vector3(-8.5, 6.2, -5.5));
    return () => {
      atriumWorldBox.makeEmpty();
      treeWorldBox.makeEmpty();
    };
  }, []);

  return (
    <group>
      <HorizonShaderFloor />
      <MonolithSanctuary />
      <OrbitalArchRings />
    </group>
  );
}
