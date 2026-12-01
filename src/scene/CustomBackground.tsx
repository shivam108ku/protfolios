import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three/webgpu";
import {
  abs,
  clamp,
  dot,
  float,
  fract,
  length,
  max,
  mix,
  mrt,
  mx_noise_float,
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
import {
  atriumWorldBox,
  createEdgeOverlayGeometry,
  edgeOverlayMaterialBase,
  fogTransmittance,
  registerProbeHidden,
  revealSurfaceMask,
  roomEdgeIntensity,
  SHADER_UNIFORMS,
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
