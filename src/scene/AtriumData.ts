import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { fetchWithRetry, warmup } from "../state/quality";

export interface AtriumLightSpec {
  name: string;
  type: "AREA" | "SUN";
  position: [number, number, number];
  direction: [number, number, number];
  up: [number, number, number];
  color: [number, number, number];
  power: number;
  size?: [number, number];
  radiance?: number;
}

export interface AtriumSurfaceSpec {
  mesh: string;
  tileSize: number;
  roughnessTileSize: number;
  maps: { albedo: string; roughness: string; normal: string };
  lightMapRange: number;
  lightMapSize: number;
  directional: { file: string; range: number };
}

export interface VegetationPartSpec {
  mesh: string;
  maps: { albedo: string; normal: string };
  light: { width: number; rows: number; sides: number; file: string; perCard: boolean };
  alpha: boolean;
}

export interface VegetationSpec {
  glb: string;
  height: number;
  lightRange: number;
  instances: Array<{
    position: [number, number, number];
    quaternion: [number, number, number, number];
    scale: [number, number, number];
  }>;
  parts: {
    bark: VegetationPartSpec;
    leaves: VegetationPartSpec;
  };
}

export const ATRIUM_BASE_URL = "/models/atrium/";

export const ATRIUM_CONFIG: {
  glb: string;
  lights: AtriumLightSpec[];
  surfaces: Record<"floor" | "concrete" | "stained" | "pillar", AtriumSurfaceSpec>;
  unlit: {
    railings: { mesh: string; color: [number, number, number]; metalness: number; roughness: number; lightRange: number };
  };
  vegetation: Record<string, VegetationSpec>;
} = {
  glb: "scene.glb",
  lights: [
    { name: "Area.006", type: "AREA", position: [11.759, 1.3584, -8.4733], direction: [0, 1, 0], up: [0, 0, 1], color: [1, 0.8529, 0.803], power: 2000, size: [4.5894, 4.5894], radiance: 30.2252 },
    { name: "Area.010", type: "AREA", position: [-7.4963, 40.9933, -37.8178], direction: [0, -1, 0], up: [0, 0, -1], color: [1, 1, 1], power: 2000, size: [72.6049, 3.531], radiance: 2.4833 },
    { name: "Area.013", type: "AREA", position: [20.9927, 0.0079, -3.1954], direction: [0, 1, 0], up: [0, 0, -1], color: [1, 1, 1], power: 3000, size: [24.5829, 3.531], radiance: 11.0014 },
  ],
  surfaces: {
    floor: {
      mesh: "floor",
      tileSize: 2,
      roughnessTileSize: 1,
      maps: { albedo: "floor_albedo.webp", roughness: "floor_roughness.webp", normal: "floor_normal.webp" },
      lightMapRange: 5.25,
      lightMapSize: 2048,
      directional: { file: "lmdir_floor.webp", range: 6 },
    },
    concrete: {
      mesh: "concrete",
      tileSize: 1,
      roughnessTileSize: 1,
      maps: { albedo: "concrete_albedo.webp", roughness: "concrete_roughness.webp", normal: "concrete_normal.webp" },
      lightMapRange: 9,
      lightMapSize: 2048,
      directional: { file: "lmdir_concrete.webp", range: 6 },
    },
    stained: {
      mesh: "stained",
      tileSize: 1,
      roughnessTileSize: 1,
      maps: { albedo: "stained_albedo.webp", roughness: "stained_roughness.webp", normal: "stained_normal.webp" },
      lightMapRange: 16,
      lightMapSize: 2048,
      directional: { file: "lmdir_stained.webp", range: 6 },
    },
    pillar: {
      mesh: "pillar",
      tileSize: 1,
      roughnessTileSize: 1,
      maps: { albedo: "concrete_albedo.webp", roughness: "pillar_roughness.webp", normal: "pillar_normal.webp" },
      lightMapRange: 0.75,
      lightMapSize: 1024,
      directional: { file: "lmdir_pillar.webp", range: 6 },
    },
  },
  unlit: {
    railings: {
      mesh: "railings",
      color: [0.1435, 0.144, 0.1361],
      metalness: 0.597,
      roughness: 0.5752,
      lightRange: 4.5,
    },
  },
  vegetation: {
    juniperus: {
      glb: "veg_juniperus.glb",
      height: 7.481,
      lightRange: 2,
      instances: [{ position: [-7.8633, 1.8748, 7.5513], quaternion: [0, 0.870294, 0, 0.492532], scale: [1, 1, 1] }],
      parts: {
        bark: {
          mesh: "juniperus_bark",
          maps: { albedo: "veg_juniperus_bark_albedo.webp", normal: "veg_juniperus_bark_normal.webp" },
          light: { width: 4096, rows: 2, sides: 1, file: "veg_juniperus_bark_light.png", perCard: false },
          alpha: false,
        },
        leaves: {
          mesh: "juniperus_leaves",
          maps: { albedo: "veg_juniperus_leaves_albedo.webp", normal: "veg_juniperus_leaves_normal.webp" },
          light: { width: 4096, rows: 2, sides: 2, file: "veg_juniperus_leaves_light.png", perCard: true },
          alpha: true,
        },
      },
    },
    taxus: {
      glb: "veg_taxus.glb",
      height: 2.022,
      lightRange: 18.25,
      instances: [
        { position: [-9.7501, 0.9256, 8.6656], quaternion: [0, 0.494286, 0, 0.8693], scale: [1, 1, 1] },
        { position: [-9.0992, 0.9904, 7.0682], quaternion: [0, 0.494286, 0, 0.8693], scale: [0.880535, 0.880535, 0.880535] },
        { position: [-10.3903, 0.2987, 10.5735], quaternion: [0.174279, 0.764304, -0.138028, 0.605322], scale: [1.144023, 1.144023, 1.144023] },
        { position: [-8.0419, 0.2572, 8.8927], quaternion: [0.174279, 0.764304, -0.138028, 0.605322], scale: [0.970156, 0.970157, 0.970156] },
        { position: [-7.8674, 0.897, 10.581], quaternion: [-0.015522, -0.962328, 0.221775, 0.156526], scale: [0.745054, 0.745054, 0.745054] },
        { position: [-10.6693, 0.9073, 11.4371], quaternion: [0.010708, 0.688302, 0.05848, 0.722983], scale: [1.144023, 1.144023, 1.144023] },
        { position: [-12.5527, 0.9073, 11.4374], quaternion: [0.010708, 0.688302, 0.05848, 0.722983], scale: [1.468073, 1.468073, 1.468073] },
        { position: [-6.0938, -0.7729, 9.6222], quaternion: [-0.015522, -0.962328, 0.221775, 0.156526], scale: [1.276128, 1.276129, 1.276128] },
        { position: [-7.8682, 0.897, 11.6502], quaternion: [0.182871, 0.723403, -0.126425, 0.653654], scale: [0.745054, 0.745054, 0.745054] },
        { position: [-7.1104, -0.0638, 13.6636], quaternion: [0.07805, 0.967048, -0.208166, 0.124071], scale: [1.276128, 1.276129, 1.276128] },
        { position: [9.7601, 1.3166, -7.1493], quaternion: [0.077511, 0.967366, -0.208367, 0.121568], scale: [0.839748, 0.839748, 0.839748] },
        { position: [-14.1867, -0.1054, -3.9935], quaternion: [0.077511, 0.967366, -0.208367, 0.121568], scale: [0.839748, 0.839748, 0.839748] },
        { position: [5.7418, 15.7314, -34.5474], quaternion: [0.077511, 0.967366, -0.208367, 0.121568], scale: [0.839748, 0.839748, 0.839748] },
        { position: [12.1853, 0.7304, -6.6623], quaternion: [-0.015522, -0.962328, 0.221775, 0.156526], scale: [1.25292, 1.252921, 1.25292] },
        { position: [-11.7614, -0.6915, -3.5064], quaternion: [-0.015522, -0.962328, 0.221775, 0.156526], scale: [1.25292, 1.252921, 1.25292] },
        { position: [-33.9138, 15.6006, -35.2071], quaternion: [-0.015522, -0.962328, 0.221775, 0.156526], scale: [1.25292, 1.252921, 1.25292] },
        { position: [8.167, 15.1453, -34.0604], quaternion: [-0.015522, -0.962328, 0.221775, 0.156526], scale: [1.25292, 1.252921, 1.25292] },
        { position: [9.651, 0.5552, -6.6622], quaternion: [0.041695, -0.977804, -0.138415, 0.151667], scale: [1.25292, 1.252921, 1.25292] },
        { position: [-14.2957, -0.8668, -3.5064], quaternion: [0.041695, -0.977804, -0.138415, 0.151667], scale: [1.25292, 1.252921, 1.25292] },
        { position: [-36.4481, 15.4253, -35.2071], quaternion: [0.041695, -0.977804, -0.138415, 0.151667], scale: [1.25292, 1.252921, 1.25292] },
        { position: [5.6327, 14.97, -34.0604], quaternion: [0.041695, -0.977804, -0.138415, 0.151667], scale: [1.25292, 1.252921, 1.25292] },
        { position: [9.651, 0.5552, -9.9492], quaternion: [0.041695, -0.977804, -0.138415, 0.151667], scale: [1.25292, 1.252921, 1.25292] },
        { position: [-16.5967, 0.8766, -6.0987], quaternion: [-0.100643, 0.938129, 0.103771, 0.314669], scale: [1.503705, 1.503705, 1.503705] },
        { position: [5.6327, 14.97, -37.3473], quaternion: [0.041695, -0.977804, -0.138415, 0.151667], scale: [1.25292, 1.252921, 1.25292] },
        { position: [-19.718, 1.0874, -3.9217], quaternion: [0.043462, -0.994258, -0.044182, 0.087235], scale: [1.430401, 1.430401, 1.4304] },
        { position: [-17.1263, 1.0874, -3.9218], quaternion: [0.043462, -0.994258, -0.044182, 0.087235], scale: [1.041945, 1.041946, 1.041945] },
        { position: [6.9518, -0.7064, -6.6903], quaternion: [0.056836, -0.988607, -0.132917, 0.041939], scale: [1.552862, 1.552863, 1.552862] },
        { position: [6.9517, -0.5118, -9.38], quaternion: [0.056836, -0.988607, -0.132917, 0.041939], scale: [1.409208, 1.409208, 1.409207] },
        { position: [2.9334, 13.9031, -36.7781], quaternion: [0.056836, -0.988607, -0.132917, 0.041939], scale: [1.409208, 1.409208, 1.409207] },
      ],
      parts: {
        bark: {
          mesh: "taxus_bark",
          maps: { albedo: "veg_taxus_bark_albedo.webp", normal: "veg_taxus_bark_normal.webp" },
          light: { width: 154, rows: 1, sides: 1, file: "veg_taxus_bark_light.png", perCard: false },
          alpha: false,
        },
        leaves: {
          mesh: "taxus_leaves",
          maps: { albedo: "veg_taxus_leaves_albedo.webp", normal: "veg_taxus_leaves_normal.webp" },
          light: { width: 1859, rows: 1, sides: 2, file: "veg_taxus_leaves_light.png", perCard: true },
          alpha: true,
        },
      },
    },
    ivy: {
      glb: "veg_ivy.glb",
      height: -10.321,
      lightRange: 5.25,
      instances: [
        { position: [-13.3632, 21.7188, 10.218], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] },
        { position: [-37.8451, 47.0497, -2.632], quaternion: [0, -0.824282, 0, 0.566179], scale: [1, 1, 1] },
        { position: [-47.4144, 51.5351, -4.9941], quaternion: [0, 0.809889, 0, 0.586583], scale: [1, 1, 1] },
        { position: [3.1579, 40.7501, -42.7688], quaternion: [0, -0.949781, 0, 0.312916], scale: [1, 1.954807, 1] },
        { position: [-37.165, 16.353, -33.7384], quaternion: [0, 0.995653, 0, 0.093144], scale: [0.596717, 0.596717, 0.596717] },
        { position: [-47.928, 47.4562, -11.6569], quaternion: [0, -0.818359, 0, 0.574708], scale: [1, 1, 1] },
      ],
      parts: {
        bark: {
          mesh: "ivy_bark",
          maps: { albedo: "veg_ivy_bark_albedo.webp", normal: "veg_ivy_bark_normal.webp" },
          light: { width: 1905, rows: 1, sides: 1, file: "veg_ivy_bark_light.png", perCard: false },
          alpha: false,
        },
        leaves: {
          mesh: "ivy_leaves",
          maps: { albedo: "veg_ivy_leaves_albedo.webp", normal: "veg_ivy_leaves_normal.webp" },
          light: { width: 1013, rows: 1, sides: 2, file: "veg_ivy_leaves_light.png", perCard: true },
          alpha: true,
        },
      },
    },
    ivyhanging: {
      glb: "veg_ivyhanging.glb",
      height: -13.278,
      lightRange: 6,
      instances: [{ position: [-37.833, 34.8636, -3.9978], quaternion: [0, 0.707107, 0, 0.707107], scale: [1, 1, 1] }],
      parts: {
        bark: {
          mesh: "ivyhanging_bark",
          maps: { albedo: "veg_ivy_bark_albedo.webp", normal: "veg_ivy_bark_normal.webp" },
          light: { width: 4096, rows: 2, sides: 1, file: "veg_ivyhanging_bark_light.png", perCard: false },
          alpha: false,
        },
        leaves: {
          mesh: "ivyhanging_leaves",
          maps: { albedo: "veg_ivyhanging_leaves_albedo.webp", normal: "veg_ivyhanging_leaves_normal.webp" },
          light: { width: 1678, rows: 1, sides: 2, file: "veg_ivyhanging_leaves_light.png", perCard: true },
          alpha: true,
        },
      },
    },
  },
};

export const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
export const svgLoader = new SVGLoader();

const bitmapLoader = new THREE.ImageBitmapLoader().setOptions({
  colorSpaceConversion: "none",
  imageOrientation: "from-image",
  premultiplyAlpha: "none",
});

export async function loadBitmapTexture(url: string): Promise<THREE.Texture> {
  const bmp = await warmup.track(bitmapLoader.loadAsync(url));
  const tex = new THREE.Texture(bmp);
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

export function disposeTexture(tex: THREE.Texture) {
  const img = tex.image;
  tex.dispose();
  if (img instanceof ImageBitmap) img.close();
}

export function loadLtcTables(): Record<string, THREE.DataTexture> {
  const size = 64;
  const count = 16384;
  const makePair = () => {
    const f32 = new Float32Array(count);
    const f16 = new Uint16Array(count);
    const makeTex = (data: Float32Array | Uint16Array, type: any) =>
      new THREE.DataTexture(
        data,
        size,
        size,
        THREE.RGBAFormat,
        type,
        THREE.UVMapping,
        THREE.ClampToEdgeWrapping,
        THREE.ClampToEdgeWrapping,
        THREE.LinearFilter,
        THREE.NearestFilter,
        1
      );
    const floatTex = makeTex(f32, THREE.FloatType);
    const halfTex = makeTex(f16, THREE.HalfFloatType);
    return {
      float: floatTex,
      half: halfTex,
      fill(src: Float32Array) {
        f32.set(src);
        for (let i = 0; i < count; i++) f16[i] = THREE.DataUtils.toHalfFloat(src[i]);
        floatTex.needsUpdate = true;
        halfTex.needsUpdate = true;
      },
    };
  };

  const tables = [makePair(), makePair()];
  warmup
    .track(
      (async () => {
        const buf = await (await fetchWithRetry("/assets/Atrium.ltc.dat")).arrayBuffer();
        if (buf.byteLength !== tables.length * count * 4) {
          throw new Error(`Atrium.ltc.dat unexpected size ${buf.byteLength}`);
        }
        tables.forEach((t, idx) => t.fill(new Float32Array(buf, idx * count * 4, count)));
      })()
    )
    .catch((err) => console.error("Atrium LTC load failed:", err));

  return {
    LTC_FLOAT_1: tables[0].float,
    LTC_FLOAT_2: tables[1].float,
    LTC_HALF_1: tables[0].half,
    LTC_HALF_2: tables[1].half,
  };
}

export function decodeOctaNormal(ex: number, ey: number, out: Float32Array, offset: number) {
  let z = 1 - Math.abs(ex) - Math.abs(ey);
  const x = z < 0 ? (1 - Math.abs(ey)) * (ex >= 0 ? 1 : -1) : ex;
  const y = z < 0 ? (1 - Math.abs(ex)) * (ey >= 0 ? 1 : -1) : ey;
  const len = Math.hypot(x, y, z) || 1;
  out[offset] = x / len;
  out[offset + 1] = y / len;
  out[offset + 2] = z / len;
}

export async function loadPointsCloud(url: string, targetCount: number) {
  const buf = await warmup.track((await fetchWithRetry(encodeURI(url))).arrayBuffer());
  const view = new DataView(buf);
  const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
  const version = magic === "CPTS" ? view.getUint16(4, true) : 0;
  const count = [1, 2].includes(version) ? view.getUint32(8, true) : 0;
  if (count === 0) throw new Error(`Invalid CPTS points file: ${url}`);

  const headerSize = 12;
  const posArr = new Int16Array(buf, headerSize, count * 3);
  const normArr = new Int8Array(buf, headerSize + count * 6, count * 2);
  const shadeArr = version === 2 ? new Uint8Array(buf, headerSize + count * 8, count) : undefined;

  const points = new Float32Array(targetCount * 4);
  const normals = new Float32Array(targetCount * 4);
  const shade = shadeArr ? new Float32Array(targetCount) : undefined;

  for (let i = 0; i < targetCount; i++) {
    const src = i % count;
    points[i * 4] = posArr[src * 3] / 65534;
    points[i * 4 + 1] = posArr[src * 3 + 1] / 65534;
    points[i * 4 + 2] = posArr[src * 3 + 2] / 65534;
    points[i * 4 + 3] = Math.random();
    decodeOctaNormal(normArr[src * 2] / 127, normArr[src * 2 + 1] / 127, normals, i * 4);
    if (shade && shadeArr) shade[i] = shadeArr[src] / 255;
  }
  return { points, normals, shade };
}

export async function loadAtriumPointCloud(moteScale: number) {
  const url = `${ATRIUM_BASE_URL}atrium.points.dat`;
  const buf = await (await fetchWithRetry(url)).arrayBuffer();
  const view = new DataView(buf);
  const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
  if (magic !== "CPTS" || view.getUint16(4, true) !== 3) {
    throw new Error(`Invalid placed CPTS v3 cloud: ${url}`);
  }
  const total = view.getUint32(8, true);
  const [ox, oy, oz, extent] = [12, 16, 20, 24].map((o) => view.getFloat32(o, true));
  const used = Math.min(total, Math.round(total * moteScale));
  const raw = new Int16Array(buf, 28, used * 3);
  const out = new Float32Array(used * 3);
  const scale = extent / 65534;
  for (let i = 0; i < used * 3; i += 3) {
    out[i] = raw[i] * scale + ox;
    out[i + 1] = raw[i + 1] * scale + oy;
    out[i + 2] = raw[i + 2] * scale + oz;
  }
  return out;
}

export async function loadPointCloudWireSample(url: string, maxPoints = 6000) {
  const headerSize = 12;
  const buf = await (
    await fetchWithRetry(encodeURI(url), {
      headers: { Range: `bytes=0-${headerSize + maxPoints * 6 - 1}` },
    })
  ).arrayBuffer();
  const view = new DataView(buf);
  if (String.fromCharCode(...new Uint8Array(buf, 0, 4)) !== "CPTS") {
    throw new Error(`Invalid CPTS file: ${url}`);
  }
  const count = Math.min(maxPoints, view.getUint32(8, true), Math.floor((buf.byteLength - headerSize) / 6));
  const raw = new Int16Array(buf, headerSize, count * 3);
  return Float32Array.from(raw, (v) => v / 65534);
}
