import "three/webgpu";
import "three/tsl";

declare module "three/examples/jsm/tsl/display/BloomNode.js" {
  export function bloom(node: any, strength?: any, radius?: any, threshold?: any): any;
}

declare module "three/examples/jsm/tsl/display/TRAANode.js" {
  export function traa(beautyNode: any, depthNode: any, velocityNode: any, camera: any): any;
}

declare module "three/tsl" {
  export const time: any;
  export const modelWorldMatrix: any;
  export const cameraViewMatrix: any;
  export const cameraProjectionMatrix: any;
  export const cameraWorldMatrix: any;
  export const positionWorld: any;
  export const positionLocal: any;
  export const positionView: any;
  export const positionWorldDirection: any;
  export const positionViewDirection: any;
  export const screenCoordinate: any;
  export const screenSize: any;
  export const screenUV: any;

  export function attribute(name: string, type?: string): any;
  export function instancedBufferAttribute(attr: any, type?: string): any;
  export function texture(value: any, uvNode?: any, levelNode?: any): any;
  export function reflector(parameters?: any): any;
  export function mrt(outputs: Record<string, any>): any;
  export function uniform(value: any, type?: string): any;
  export function uniformArray(values: any[], type?: string): any;
  export function instancedArray(count: number, type: string): any;
  export function dot(a: any, b: any): any;
  export function length(x: any): any;
  export function normalize(x: any): any;
  export function acos(x: any): any;
  export function exp(x: any): any;
  export function max(...args: any[]): any;
  export function min(...args: any[]): any;
  export function clamp(x: any, minVal: any, maxVal: any): any;
  export function mix(x: any, y: any, a: any): any;
  export function step(edge: any, x: any): any;
  export function smoothstep(low: any, high: any, x: any): any;
  export function vec2(...args: any[]): any;
  export function vec3(...args: any[]): any;
  export function vec4(...args: any[]): any;
  export function float(x?: any): any;
  export function int(x?: any): any;
  export function uint(x?: any): any;
  export function abs(x: any): any;
  export function pow(x: any, y: any): any;
  export function sin(x: any): any;
  export function cos(x: any): any;
  export function atan(y: any, x?: any): any;
  export function floor(x: any): any;
  export function fract(x: any): any;
  export function hash(x: any): any;
  export function dFdx(x: any): any;
  export function dFdy(x: any): any;
  export function bitXor(a: any, b: any): any;
  export function sRGBTransferEOTF(col: any): any;
  export function sRGBTransferOETF(col: any): any;
  export function textureBicubicLevel(tex: any, lod: any): any;
  export function Discard(conditional?: any): any;
}
