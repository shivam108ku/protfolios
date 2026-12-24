import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import {
  abs,
  attribute,
  clamp,
  cos,
  dot,
  float,
  fract,
  hash,
  instancedBufferAttribute,
  instanceIndex,
  length,
  max,
  mix,
  modelWorldMatrix,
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
import { quality } from "../state/quality";
import {
  atriumWorldBox,
  createEdgeOverlayGeometry,
  edgeOverlayMaterialBase,
  fogTransmittance,
  PROJECT_MOOD_UNIFORMS,
  registerProbeHidden,
  revealSurfaceMask,
  roomEdgeIntensity,
  SHADER_UNIFORMS,
  treeWorldBox,
  WAVE_UNIFORMS,
  waveDistance,
} from "./nodes";

// Align gallery frame exactly with the glass chamber & camera sightline.
// Atrium group sits at world (-6, -0.06, -6); chamber defaults sit at (1.965, 0, 3.019).
const CHAMBER_LOCAL_X = 1.965;
const CHAMBER_LOCAL_Z = 3.019;
const CAM_REL_X = 7.372 - (-6 + CHAMBER_LOCAL_X); // 11.407
const CAM_REL_Z = 8.605 - (-6 + CHAMBER_LOCAL_Z); // 11.586
const GALLERY_YAW = Math.atan2(CAM_REL_X, CAM_REL_Z); // +Z points toward camera, -Z straight behind chamber

function galleryLocalToWorld(lx: number, ly: number, lz: number): THREE.Vector3 {
  const c = Math.cos(GALLERY_YAW);
  const s = Math.sin(GALLERY_YAW);
  const ax = CHAMBER_LOCAL_X + lx * c + lz * s;
  const az = CHAMBER_LOCAL_Z - lx * s + lz * c;
  return new THREE.Vector3(-6 + ax, -0.06 + ly, -6 + az);
}

/** Shared project-synced traveling architectural pulse signal. */
function projectPulseSignal(wp: any, dist: any) {
  const m = SHADER_UNIFORMS.modeMix;
  const waveY = pow(sin(wp.y.mul(0.55).sub(time.mul(1.9))).mul(0.5).add(0.5), 10);
  const stepZ = pow(sin(dist.mul(0.32).sub(time.mul(1.55))).mul(0.5).add(0.5), 12);
  const scanX = pow(sin(wp.x.mul(0.45).add(wp.y.mul(0.35)).sub(time.mul(2.1))).mul(0.5).add(0.5), 14);
  const surge = pow(sin(wp.y.mul(0.9).sub(time.mul(2.6))).mul(0.5).add(0.5), 8);
  return m.x
    .mul(stepZ.mul(0.85).add(waveY.mul(0.35)))
    .add(m.y.mul(waveY.mul(0.95).add(stepZ.mul(0.25))))
    .add(m.z.mul(scanX.mul(1.05).add(waveY.mul(0.3))))
    .add(m.w.mul(surge.mul(1.15).add(stepZ.mul(0.45))));
}

/** Sculpted trapezoidal brutalist blade geometry with chamfered front profile. */
function createBrutalistBladeGeo(width: number, height: number, depth: number, taperTop = 0.72, bevel = 0.08): THREE.BufferGeometry {
  const hw = width * 0.5;
  const tw = hw * taperTop;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(tw, height);
  shape.lineTo(-tw * 0.86, height * 0.94);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 1,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/** Architectural obsidian-basalt plaza floor aligned to the chamber center. */
function ObsidianPlazaFloor() {
  const mat = useMemo(() => {
    const lp = positionLocal; // XY plane before -PI/2 X rotation -> local X, local Y(=-Z)
    const wp = positionWorld;
    const pl = vec2(lp.x, lp.y);
    const radial = length(pl);
    const boxDist = max(abs(pl.x), abs(pl.y));

    // Crisp architectural concrete slab seams + fine sub-ticks
    const majorSeam = max(
      smoothstep(0.028, 0.004, abs(fract(pl.x.div(4.0)).sub(0.5))),
      smoothstep(0.028, 0.004, abs(fract(pl.y.div(4.0)).sub(0.5)))
    );
    const minorSeam = max(
      smoothstep(0.012, 0.002, abs(fract(pl.x.div(1.0)).sub(0.5))),
      smoothstep(0.012, 0.002, abs(fract(pl.y.div(1.0)).sub(0.5)))
    );

    // Chamfered architectural court rings around the vitrine plinth
    const ringStep = abs(fract(boxDist.mul(0.16)).sub(0.5));
    const terraceLine = smoothstep(0.024, 0.003, ringStep).mul(smoothstep(4.2, 6.2, boxDist));
    // Perspective runway center guide strips stretching behind the chamber toward the portal
    const axisRail = smoothstep(0.06, 0.012, abs(abs(pl.x).sub(3.85)))
      .mul(smoothstep(4.2, 5.5, abs(pl.y)))
      .mul(smoothstep(34, 6, abs(pl.y)));

    const stoneGrain = mx_noise_float(vec3(pl.mul(0.32), float(0.0))).mul(0.5).add(0.5);
    const fineGrain = mx_noise_float(vec3(pl.mul(1.9), float(1.7))).mul(0.5).add(0.5);

    const accent = PROJECT_MOOD_UNIFORMS.accent.rgb;
    const secondary = PROJECT_MOOD_UNIFORMS.secondary.rgb;
    const pulse = projectPulseSignal(wp, radial);
    const travel = pow(sin(boxDist.mul(0.42).sub(time.mul(1.45))).mul(0.5).add(0.5), 14);
    const railSweep = pow(sin(pl.y.mul(0.52).sub(time.mul(2.1))).mul(0.5).add(0.5), 10);

    const baseStone = vec3(0.014, 0.017, 0.025).add(vec3(0.01, 0.013, 0.019).mul(stoneGrain.mul(0.65).add(fineGrain.mul(0.35))));
    const steelInk = vec3(0.34, 0.42, 0.56);

    const lineCol = mix(steelInk.mul(0.18), accent.mul(0.85), clamp(travel.mul(0.65).add(pulse.mul(0.28)), 0, 1));
    const railCol = mix(secondary.mul(0.25), accent.mul(1.15), railSweep);

    const col = baseStone
      .add(minorSeam.mul(steelInk).mul(0.032))
      .add(majorSeam.mul(steelInk).mul(0.085))
      .add(terraceLine.mul(lineCol).mul(0.58))
      .add(axisRail.mul(railCol).mul(0.85));

    const edgeFade = smoothstep(64, 14, radial);
    const waveD = waveDistance(wp);
    const rev = revealSurfaceMask(wp, WAVE_UNIFORMS.revealSurface);
    const edgePulse = roomEdgeIntensity(wp, waveD, float(0.5));
    const shock = max(rev.y.mul(WAVE_UNIFORMS.bandGlow.mul(0.55)), edgePulse.mul(2.2));
    const shockGlow = WAVE_UNIFORMS.bandColor.rgb.mul(shock).mul(edgeFade);

    const fogT = fogTransmittance(wp);
    const outCol = col.mul(edgeFade).mul(fogT).add(shockGlow.mul(fogT));
    const emi = terraceLine
      .mul(accent)
      .mul(travel)
      .mul(0.35)
      .add(axisRail.mul(railCol).mul(0.7))
      .mul(edgeFade)
      .add(shockGlow.mul(1.4))
      .mul(fogT);

    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    m.fog = false;
    m.colorNode = vec4(outCol, edgeFade.mul(0.95));
    m.mrtNode = mrt({ output, emissive: emi });
    return m;
  }, []);

  useEffect(() => () => mat.dispose(), [mat]);

  return (
    <mesh material={mat} position={[0, 0.008, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[140, 140, 1, 1]} />
    </mesh>
  );
}

/** Stepped architectural basalt plinth court directly beneath the glass chamber. */
function SteppedChamberTerrace() {
  const { bodyMat, trimMat, innerEdge, outerEdge } = useMemo(() => {
    const wp = positionWorld;
    const nW = normalWorld;
    const vDir = positionViewDirection;
    const fresnel = pow(float(1).sub(clamp(dot(nW, vDir), 0, 1)), 2.8);
    const grain = mx_noise_float(wp.mul(0.9)).mul(0.5).add(0.5);
    const rev = revealSurfaceMask(wp, WAVE_UNIFORMS.revealSurface);
    const fogT = fogTransmittance(wp);

    const base = vec3(0.025, 0.03, 0.042).add(vec3(0.012, 0.014, 0.02).mul(grain));
    const rim = vec3(0.5, 0.62, 0.82).mul(fresnel).mul(0.28);
    const waveGlow = WAVE_UNIFORMS.bandColor.rgb.mul(rev.y.mul(WAVE_UNIFORMS.bandGlow.mul(0.55)));

    const bMat = new THREE.MeshBasicNodeMaterial({ transparent: true });
    bMat.fog = false;
    bMat.colorNode = vec4(base.add(rim).mul(rev.x).add(waveGlow).mul(fogT), 1);
    bMat.mrtNode = mrt({ output, emissive: waveGlow.mul(fogT) });

    // Razor-thin project-accent light strip inlaid around the podium lip
    const accent = PROJECT_MOOD_UNIFORMS.accent.rgb;
    const breathe = sin(time.mul(1.8).add(wp.x.mul(0.45))).mul(0.25).add(0.75);
    const strip = accent.mul(breathe).mul(1.35).mul(rev.x).mul(fogT);
    const tMat = new THREE.MeshBasicNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    tMat.fog = false;
    tMat.colorNode = vec4(strip, 1);
    tMat.mrtNode = mrt({ output, emissive: strip.mul(1.25) });

    const b1 = new THREE.BoxGeometry(8.1, 0.09, 8.1);
    const b2 = new THREE.BoxGeometry(10.6, 0.045, 10.6);
    const e1 = createEdgeOverlayGeometry(b1, 15);
    const e2 = createEdgeOverlayGeometry(b2, 15);
    b1.dispose();
    b2.dispose();
    return { bodyMat: bMat, trimMat: tMat, innerEdge: e1, outerEdge: e2 };
  }, []);

  useEffect(
    () => () => {
      bodyMat.dispose();
      trimMat.dispose();
      innerEdge.dispose();
      outerEdge.dispose();
    },
    [bodyMat, trimMat, innerEdge, outerEdge]
  );

  return (
    <group position={[0, 0.01, 0]}>
      {/* Outer wide basalt apron */}
      <mesh material={bodyMat} position={[0, 0.022, 0]}>
        <boxGeometry args={[10.6, 0.045, 10.6]} />
      </mesh>
      <lineSegments geometry={outerEdge} material={edgeOverlayMaterialBase} position={[0, 0.022, 0]} />

      {/* Inner raised vitrine plinth deck */}
      <mesh material={bodyMat} position={[0, 0.068, 0]}>
        <boxGeometry args={[8.1, 0.09, 8.1]} />
      </mesh>
      <lineSegments geometry={innerEdge} material={edgeOverlayMaterialBase} position={[0, 0.068, 0]} />

      {/* Crisp inlaid light perimeter rails */}
      {([-1, 1] as const).map((s) => (
        <mesh key={`x-${s}`} material={trimMat} position={[0, 0.115, s * 4.02]}>
          <boxGeometry args={[8.06, 0.016, 0.032]} />
        </mesh>
      ))}
      {([-1, 1] as const).map((s) => (
        <mesh key={`z-${s}`} material={trimMat} position={[s * 4.02, 0.115, 0]}>
          <boxGeometry args={[0.032, 0.016, 8.06]} />
        </mesh>
      ))}
    </group>
  );
}

interface BladeSpec {
  x: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rotY: number;
  tiltZ: number;
  slitOffset: number;
}

function buildColonnadeWings(): BladeSpec[] {
  const blades: BladeSpec[] = [];
  const perSide = 6;
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < perSide; i++) {
      const t = i / (perSide - 1); // 0 front -> 1 rear near portal
      const z = -6.8 - i * 2.55;
      const x = side * (9.2 + Math.sin(t * Math.PI * 0.72) * 3.8 + t * 1.4);
      const h = 13.5 + t * 10.5 + (i % 2) * 1.1;
      const w = 0.85 + (1 - t) * 0.35;
      const d = 3.2 + (i % 2) * 0.65;
      blades.push({
        x,
        z,
        w,
        h,
        d,
        rotY: side * (0.28 + t * 0.14),
        tiltZ: side * -0.055,
        slitOffset: side * -0.45,
      });
    }
  }
  return blades;
}

/** Sweeping cantilevered brutalist concrete blade colonnade framing the chamber. */
function BrutalistColonnade() {
  const blades = useMemo(buildColonnadeWings, []);
  const meshRefs = useRef<(THREE.Mesh | null)[]>([]);

  const { bladeMat, slitMat, bladeGeos, edgeGeos } = useMemo(() => {
    const wp = positionWorld;
    const lp = positionLocal;
    const nW = normalWorld;
    const vDir = positionViewDirection;
    const fresnel = pow(float(1).sub(clamp(dot(nW, vDir), 0, 1)), 2.6);

    // Architectural concrete board-form fluting + micro weathering noise
    const boardLine = sin(lp.y.mul(5.8)).mul(0.5).add(0.5);
    const fineFlute = sin(lp.z.mul(16.0)).mul(0.5).add(0.5);
    const stone = mx_noise_float(wp.mul(0.38)).mul(0.5).add(0.5);

    const obsidian = vec3(0.014, 0.018, 0.026).add(vec3(0.009, 0.011, 0.017).mul(boardLine.mul(0.35).add(fineFlute.mul(0.25)).add(stone.mul(0.4))));
    const topLight = smoothstep(0.0, 20.0, wp.y).mul(vec3(0.035, 0.05, 0.08));
    const accent = PROJECT_MOOD_UNIFORMS.accent.rgb;
    const secondary = PROJECT_MOOD_UNIFORMS.secondary.rgb;
    const rimTint = mix(vec3(0.42, 0.54, 0.72), accent, float(0.32));
    const rim = rimTint.mul(fresnel).mul(0.32);

    const waveD = waveDistance(wp);
    const rev = revealSurfaceMask(wp, WAVE_UNIFORMS.revealSurface);
    const edgePulse = roomEdgeIntensity(wp, waveD, float(0.35));
    const fogT = fogTransmittance(wp);
    const shock = WAVE_UNIFORMS.bandColor.rgb.mul(max(rev.y.mul(WAVE_UNIFORMS.bandGlow.mul(0.55)), edgePulse.mul(2.1))).mul(fogT);

    const bMat = new THREE.MeshBasicNodeMaterial({ transparent: true });
    bMat.fog = false;
    bMat.colorNode = vec4(obsidian.add(topLight).add(rim).mul(rev.x).mul(fogT).add(shock), 1);
    bMat.mrtNode = mrt({ output, emissive: rim.mul(0.22).mul(rev.x).mul(fogT).add(shock) });

    // Vertical recessed architectural light-slits pulsing gently in project palette
    const sig = projectPulseSignal(wp, length(vec2(wp.x, wp.z)));
    const upWave = pow(sin(wp.y.mul(0.35).sub(time.mul(1.65)).add(wp.x.mul(0.18))).mul(0.5).add(0.5), 6);
    const vFade = smoothstep(0.0, 1.8, wp.y).mul(smoothstep(22.0, 12.0, wp.y));
    const sCol = mix(secondary, accent, clamp(upWave.mul(0.85).add(0.15), 0, 1));
    const sGlow = sCol.mul(float(0.65).add(upWave.mul(1.1)).add(sig.mul(0.5))).mul(vFade).mul(rev.x).mul(fogT);

    const sMat = new THREE.MeshBasicNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    sMat.fog = false;
    sMat.colorNode = vec4(sGlow, 1);
    sMat.mrtNode = mrt({ output, emissive: sGlow.mul(1.35) });

    const geos = blades.map((b) => createBrutalistBladeGeo(b.w, b.h, b.d, 0.76, 0.06));
    const edges = geos.map((g) => createEdgeOverlayGeometry(g, 18));
    return { bladeMat: bMat, slitMat: sMat, bladeGeos: geos, edgeGeos: edges };
  }, [blades]);

  useEffect(
    () => () => {
      bladeMat.dispose();
      slitMat.dispose();
      for (const g of bladeGeos) g.dispose();
      for (const e of edgeGeos) e.dispose();
    },
    [bladeMat, slitMat, bladeGeos, edgeGeos]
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

  const lastVisRef = useRef<boolean | null>(null);
  useFrame(() => {
    const vis = revealTrack.live.waveSurface > 0.001;
    if (lastVisRef.current === vis) return;
    lastVisRef.current = vis;
    for (const m of meshRefs.current) {
      if (m) m.visible = vis;
    }
  });

  // Overhead brutalist lintel gantry beams framing the upper colonnade
  const lintelGeoA = useMemo(() => new THREE.BoxGeometry(25.5, 0.7, 1.3), []);
  const lintelGeoB = useMemo(() => new THREE.BoxGeometry(28.5, 0.55, 1.0), []);
  const lintelEdgeA = useMemo(() => createEdgeOverlayGeometry(lintelGeoA, 15), [lintelGeoA]);
  const lintelEdgeB = useMemo(() => createEdgeOverlayGeometry(lintelGeoB, 15), [lintelGeoB]);
  useEffect(
    () => () => {
      lintelGeoA.dispose();
      lintelGeoB.dispose();
      lintelEdgeA.dispose();
      lintelEdgeB.dispose();
    },
    [lintelGeoA, lintelGeoB, lintelEdgeA, lintelEdgeB]
  );

  return (
    <group>
      {blades.map((b, i) => (
        <group key={i} position={[b.x, 0, b.z]} rotation={[0, b.rotY, b.tiltZ]}>
          <mesh
            ref={(el) => {
              meshRefs.current[i] = el;
            }}
            geometry={bladeGeos[i]}
            material={bladeMat}
          />
          <lineSegments geometry={edgeGeos[i]} material={edgeOverlayMaterialBase} />
          {/* Crisp vertical light slit tucked cleanly along the blade's leading inner edge */}
          <mesh material={slitMat} position={[b.slitOffset * 0.45, b.h * 0.48, b.d * 0.51]}>
            <boxGeometry args={[0.055, b.h * 0.88, 0.06]} />
          </mesh>
        </group>
      ))}

      {/* Upper cantilevered architectural cross-beams */}
      <group position={[0, 15.8, -11.8]}>
        <mesh geometry={lintelGeoA} material={bladeMat} />
        <lineSegments geometry={lintelEdgeA} material={edgeOverlayMaterialBase} />
      </group>
      <group position={[0, 19.8, -16.8]}>
        <mesh geometry={lintelGeoB} material={bladeMat} />
        <lineSegments geometry={lintelEdgeB} material={edgeOverlayMaterialBase} />
      </group>
    </group>
  );
}

/**
 * Monumental Brutalist Vertical Sky-Portal (Tadao Ando / Turrell inspired).
 * Replaces the removed gyro-lotus sphere completely and serves as the dramatic focal point on /about.
 */
function HorizonLightPortal() {
  const { slabMat, coreLightMat, frameEdge, outerSlabGeo } = useMemo(() => {
    const wp = positionWorld;
    const nW = normalWorld;
    const vDir = positionViewDirection;
    const fresnel = pow(float(1).sub(clamp(dot(nW, vDir), 0, 1)), 3.0);
    const rev = revealSurfaceMask(wp, WAVE_UNIFORMS.revealSurface);
    const fogT = fogTransmittance(wp);
    const accent = PROJECT_MOOD_UNIFORMS.accent.rgb;
    const secondary = PROJECT_MOOD_UNIFORMS.secondary.rgb;

    const stone = mx_noise_float(wp.mul(0.32)).mul(0.5).add(0.5);
    const slabBase = vec3(0.011, 0.014, 0.02).add(vec3(0.006, 0.008, 0.012).mul(stone));
    const slabRim = mix(vec3(0.4, 0.5, 0.68), accent, float(0.38)).mul(fresnel).mul(0.38);

    const sMat = new THREE.MeshBasicNodeMaterial({ transparent: true });
    sMat.fog = false;
    sMat.colorNode = vec4(slabBase.add(slabRim).mul(rev.x).mul(fogT), 1);
    sMat.mrtNode = mrt({ output, emissive: slabRim.mul(0.24).mul(rev.x).mul(fogT) });

    // Subtle atmospheric framing light — dark recessed center directly behind the sculpture
    // so the centerpiece pearl 3D form pops with museum-grade contrast instead of white-on-white!
    const vNorm = uv().y;
    const hNorm = abs(uv().x.sub(0.5)).mul(2);
    const edgeGlow = smoothstep(0.55, 0.96, hNorm).mul(smoothstep(1.0, 0.88, hNorm));
    const softCenterHalo = pow(smoothstep(1.0, 0.0, hNorm), 2.0).mul(0.14);
    const heightGrad = smoothstep(0.0, 0.22, vNorm).mul(smoothstep(1.0, 0.72, vNorm));
    const scanBand = pow(sin(vNorm.mul(22.0).sub(time.mul(1.8))).mul(0.5).add(0.5), 14).mul(0.35);
    const gradCol = mix(secondary, accent, clamp(vNorm.mul(0.75).add(0.2), 0, 1));
    const portalTint = mix(gradCol, vec3(0.95, 0.98, 1.0), edgeGlow.mul(0.28));
    const portalIntensity = edgeGlow.mul(1.15).add(softCenterHalo).add(scanBand.mul(edgeGlow)).mul(heightGrad).mul(0.85);

    const revealLit = max(revealSurfaceMask(wp, WAVE_UNIFORMS.revealSurface).x, float(0.22));
    // Stay luminously visible even during /about surface dimming, gated smoothly during initial reveal
    const lMat = new THREE.MeshBasicNodeMaterial({
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      transparent: true,
    });
    lMat.fog = false;
    lMat.colorNode = vec4(portalTint.mul(portalIntensity).mul(revealLit).mul(fogT), 1);
    lMat.mrtNode = mrt({ output, emissive: portalTint.mul(portalIntensity).mul(revealLit).mul(1.05).mul(fogT) });

    const slabGeo = createBrutalistBladeGeo(4.8, 24.5, 2.2, 0.88, 0.08);
    const fEdge = createEdgeOverlayGeometry(slabGeo, 14);
    return { slabMat: sMat, coreLightMat: lMat, frameEdge: fEdge, outerSlabGeo: slabGeo };
  }, []);

  useEffect(
    () => () => {
      slabMat.dispose();
      coreLightMat.dispose();
      frameEdge.dispose();
      outerSlabGeo.dispose();
    },
    [slabMat, coreLightMat, frameEdge, outerSlabGeo]
  );

  return (
    <group position={[0, 0, -21.5]}>
      {/* Towering left & right brutalist flank monoliths forming the canyon light slit */}
      <group position={[-4.1, 0, 0]}>
        <mesh geometry={outerSlabGeo} material={slabMat} />
        <lineSegments geometry={frameEdge} material={edgeOverlayMaterialBase} />
      </group>
      <group position={[4.1, 0, 0]}>
        <mesh geometry={outerSlabGeo} material={slabMat} />
        <lineSegments geometry={frameEdge} material={edgeOverlayMaterialBase} />
      </group>

      {/* Recessed stepped depth threshold behind the portal slit */}
      <mesh material={slabMat} position={[0, 12.2, -3.2]}>
        <boxGeometry args={[14.5, 25.5, 0.8]} />
      </mesh>
      <mesh material={slabMat} position={[0, 23.6, 0.4]}>
        <boxGeometry args={[13.2, 2.2, 3.0]} />
      </mesh>

      {/* Atmospheric edge-lit backdrop plane: dark dead-center behind sculpture, luminous flanking edges */}
      <mesh material={coreLightMat} position={[0, 11.4, -2.45]}>
        <planeGeometry args={[5.4, 21.8]} />
      </mesh>
      {/* Razor-sharp inner flanking front edge slits */}
      <mesh material={coreLightMat} position={[-1.78, 11.2, -0.15]}>
        <boxGeometry args={[0.07, 21.5, 0.07]} />
      </mesh>
      <mesh material={coreLightMat} position={[1.78, 11.2, -0.15]}>
        <boxGeometry args={[0.07, 21.5, 0.07]} />
      </mesh>
    </group>
  );
}

interface SkylineTowerSpec {
  x: number;
  z: number;
  w: number;
  h: number;
  d: number;
}

function buildSkylineTowers(): SkylineTowerSpec[] {
  const towers: SkylineTowerSpec[] = [];
  for (let i = 0; i < 14; i++) {
    const t = i / 13 - 0.5; // -0.5..0.5
    const x = t * 88;
    // Leave clean breathing gap right behind the central horizon portal
    if (Math.abs(x) < 9) continue;
    const z = -29 - (i % 3) * 8.5 - Math.abs(t) * 6;
    const h = 16 + ((i * 7) % 11) * 2.1;
    const w = 3.2 + (i % 3) * 1.6;
    const d = 2.8 + ((i + 1) % 2) * 1.4;
    towers.push({ x, z, w, h, d });
  }
  return towers;
}

/** Distant atmospheric megastructure tower silhouettes adding huge depth & parallax. */
function HorizonSkylineFrames() {
  const towers = useMemo(buildSkylineTowers, []);

  const mat = useMemo(() => {
    const wp = positionWorld;
    const rev = revealSurfaceMask(wp, WAVE_UNIFORMS.revealSurface);
    const fogT = fogTransmittance(wp);
    const accent = PROJECT_MOOD_UNIFORMS.accent.rgb;

    const strata = smoothstep(0.92, 0.985, sin(wp.y.mul(2.15)).mul(0.5).add(0.5));
    const flicker = pow(sin(wp.x.mul(0.7).add(wp.y.mul(0.35)).sub(time.mul(0.6))).mul(0.5).add(0.5), 6);
    const body = vec3(0.018, 0.024, 0.036);
    const windows = mix(vec3(0.28, 0.36, 0.52), accent, float(0.45)).mul(strata).mul(flicker).mul(0.45);

    const m = new THREE.MeshBasicNodeMaterial({ transparent: true });
    m.fog = false;
    m.colorNode = vec4(body.add(windows).mul(rev.x).mul(fogT), 1);
    m.mrtNode = mrt({ output, emissive: windows.mul(0.65).mul(rev.x).mul(fogT) });
    return m;
  }, []);

  useEffect(() => () => mat.dispose(), [mat]);

  return (
    <group>
      {towers.map((t, i) => (
        <mesh key={i} material={mat} position={[t.x, t.h * 0.5 - 0.5, t.z]}>
          <boxGeometry args={[t.w, t.h, t.d]} />
        </mesh>
      ))}
    </group>
  );
}

/** Ultra-sparse rising skylight dust motes strictly inside the far horizon portal canyon (never behind the chamber bars on landing). */
function PortalAtmosphericMotes() {
  const count = Math.round(360 * quality.moteScale);

  const mat = useMemo(() => {
    const seeds = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      seeds.set([Math.random() - 0.5, Math.random(), Math.random()], i * 3);
    }
    const seedAttr = instancedBufferAttribute(new THREE.InstancedBufferAttribute(seeds, 3), "vec3");
    const spd = hash(instanceIndex.add(13)).mul(0.5).add(0.45);
    const ph = hash(instanceIndex.add(29)).mul(6.283);
    const rise = fract(seedAttr.y.add(time.mul(0.028).mul(spd)));

    const lPos = vec3(
      seedAttr.x.mul(14.0).add(sin(time.mul(0.35).mul(spd).add(ph)).mul(0.55)),
      rise.mul(18.0).add(0.6),
      float(-16.5).sub(seedAttr.z.mul(5.5)).add(cos(time.mul(0.28).add(ph)).mul(0.4))
    );

    const wPos = modelWorldMatrix.mul(vec4(lPos, 1)).xyz;
    const disc = smoothstep(0.5, 0.08, length(uv().sub(0.5)));
    const yFade = smoothstep(0.0, 0.14, rise).mul(smoothstep(1.0, 0.78, rise));
    const twinkle = pow(sin(time.mul(1.8).mul(spd).add(ph.mul(2.1))).mul(0.5).add(0.5), 4).mul(0.75).add(0.25);
    const col = mix(vec3(0.84, 0.9, 1.0), PROJECT_MOOD_UNIFORMS.accent.rgb, float(0.48));
    const alpha = disc.mul(yFade).mul(twinkle).mul(0.52).mul(fogTransmittance(wPos));

    const m = new THREE.SpriteNodeMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    m.fog = false;
    m.sizeAttenuation = true;
    m.positionNode = lPos;
    m.scaleNode = mix(float(0.032), float(0.085), hash(instanceIndex.add(47)));
    m.colorNode = vec4(col.mul(alpha), 1);
    m.mrtNode = mrt({ output, emissive: col.mul(alpha).mul(0.75) });
    return m;
  }, [count]);

  useEffect(() => () => mat.dispose(), [mat]);

  return <sprite count={count} frustumCulled={false} material={mat} renderOrder={2} />;
}

/**
 * Brand-new Brutalist Horizon Gallery architectural environment.
 * Completely replaces the old atrium boxes, torus arch rings, and removed gyro-lotus particle orb.
 */
export function BrutalistGalleryBackground() {
  useLayoutEffect(() => {
    atriumWorldBox.set(new THREE.Vector3(-46, -2, -46), new THREE.Vector3(24, 28, 24));
    // Point /about camera framing cleanly toward the monumental Horizon Light Portal
    const portalCenter = galleryLocalToWorld(0, 6.2, -18.5);
    treeWorldBox.set(
      new THREE.Vector3(portalCenter.x - 2.6, 0, portalCenter.z - 2.6),
      new THREE.Vector3(portalCenter.x + 2.6, 12.5, portalCenter.z + 2.6)
    );
    return () => {
      atriumWorldBox.makeEmpty();
      treeWorldBox.makeEmpty();
    };
  }, []);

  return (
    <group position={[CHAMBER_LOCAL_X, 0, CHAMBER_LOCAL_Z]} rotation={[0, GALLERY_YAW, 0]}>
      <ObsidianPlazaFloor />
      <SteppedChamberTerrace />
      <BrutalistColonnade />
      <HorizonLightPortal />
      <HorizonSkylineFrames />
      <PortalAtmosphericMotes />
    </group>
  );
}
