import { useSyncExternalStore } from "react";

const MUTE_STORAGE_KEY = "sk_portfolio_audio_muted";
const HOVER_MIN_GAP_MS = 38;
const PENTATONIC_HZ = [440, 493.88, 554.37, 659.25, 739.99, 880];
const HOVER_NOTES_HZ = [987.77, 1108.73, 1174.66, 1318.51, 1479.98];

interface AmbientNodes {
  stop: () => void;
  shimmerTimer: number;
}

let ctx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let bgmGain: GainNode | null = null;
let sfxGain: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let ambient: AmbientNodes | null = null;

let muted = readStoredMute();
let unlocked = false;
let ambientRequested = false;
let lastHoverAt = 0;
let lastHoverTarget: Element | null = null;
let lastHoldBucket = -1;
let installedListeners = false;
let hoverSeq = 0;

const listeners = new Set<() => void>();

function readStoredMute(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(MUTE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeStoredMute(next: boolean) {
  try {
    window.localStorage.setItem(MUTE_STORAGE_KEY, next ? "1" : "0");
  } catch {
    // Ignore storage quota / privacy mode restrictions
  }
}

function notify() {
  for (const fn of listeners) fn();
}

export function subscribeAudio(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function getAudioState() {
  return { muted, unlocked };
}

let cachedSnapshot = getAudioState();
function getSnapshot() {
  if (cachedSnapshot.muted !== muted || cachedSnapshot.unlocked !== unlocked) {
    cachedSnapshot = { muted, unlocked };
  }
  return cachedSnapshot;
}

export function useAudioState() {
  return useSyncExternalStore(subscribeAudio, getSnapshot);
}

function ensureContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (!ctx) {
    ctx = new AudioCtx();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-14, ctx.currentTime);
    compressor.knee.setValueAtTime(18, ctx.currentTime);
    compressor.ratio.setValueAtTime(4, ctx.currentTime);
    compressor.attack.setValueAtTime(0.004, ctx.currentTime);
    compressor.release.setValueAtTime(0.18, ctx.currentTime);

    masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(muted ? 0 : 1, ctx.currentTime);

    bgmGain = ctx.createGain();
    bgmGain.gain.setValueAtTime(0.16, ctx.currentTime);

    sfxGain = ctx.createGain();
    sfxGain.gain.setValueAtTime(0.32, ctx.currentTime);

    bgmGain.connect(compressor);
    sfxGain.connect(compressor);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);
  }
  return ctx;
}

function getNoiseBuffer(ac: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ac.sampleRate) return noiseBuffer;
  const length = ac.sampleRate * 2;
  const buf = ac.createBuffer(1, length, ac.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.04 * white) / 1.04;
    data[i] = last * 2.4;
  }
  noiseBuffer = buf;
  return buf;
}

function unlockContext(): boolean {
  const ac = ensureContext();
  if (!ac) return false;
  if (ac.state === "suspended") {
    void ac.resume().then(() => {
      if (!unlocked) {
        unlocked = true;
        notify();
      }
      if (ambientRequested && !ambient) startAmbientBed();
    });
  } else if (!unlocked) {
    unlocked = true;
    notify();
  }
  return ac.state === "running";
}

function spawnShimmerNote(ac: AudioContext, delayBus: GainNode) {
  if (!bgmGain || muted || document.hidden || ac.state !== "running") return;
  const now = ac.currentTime;
  const freq = PENTATONIC_HZ[Math.floor(Math.random() * PENTATONIC_HZ.length)];

  const osc = ac.createOscillator();
  const env = ac.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, now);

  env.gain.setValueAtTime(0.0001, now);
  env.gain.linearRampToValueAtTime(0.055, now + 0.22);
  env.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);

  osc.connect(env);
  env.connect(bgmGain);
  env.connect(delayBus);
  osc.start(now);
  osc.stop(now + 2.5);
}

function startAmbientBed() {
  const ac = ensureContext();
  if (!ac || !bgmGain || ambient || ac.state !== "running") return;

  const now = ac.currentTime;
  const bus = ac.createGain();
  bus.gain.setValueAtTime(0.0001, now);
  bus.gain.linearRampToValueAtTime(1, now + 2.4);
  bus.connect(bgmGain);

  // Sub-obsidian A1 dual-detuned drone
  const subFilter = ac.createBiquadFilter();
  subFilter.type = "lowpass";
  subFilter.frequency.setValueAtTime(145, now);

  const subA = ac.createOscillator();
  subA.type = "sine";
  subA.frequency.setValueAtTime(55, now);

  const subB = ac.createOscillator();
  subB.type = "triangle";
  subB.frequency.setValueAtTime(55.22, now);

  const subGain = ac.createGain();
  subGain.gain.setValueAtTime(0.28, now);
  subA.connect(subFilter);
  subB.connect(subFilter);
  subFilter.connect(subGain);
  subGain.connect(bus);

  // Warm breathing fifth/ninth pad (A2 + E3 + B3)
  const padFilter = ac.createBiquadFilter();
  padFilter.type = "lowpass";
  padFilter.frequency.setValueAtTime(340, now);
  padFilter.Q.setValueAtTime(1.8, now);

  const padLfo = ac.createOscillator();
  padLfo.type = "sine";
  padLfo.frequency.setValueAtTime(0.065, now);
  const padLfoGain = ac.createGain();
  padLfoGain.gain.setValueAtTime(150, now);
  padLfo.connect(padLfoGain);
  padLfoGain.connect(padFilter.frequency);

  const padGain = ac.createGain();
  padGain.gain.setValueAtTime(0.11, now);
  padFilter.connect(padGain);
  padGain.connect(bus);

  const padFreqs: [number, OscillatorType][] = [
    [110, "sine"],
    [164.81, "triangle"],
    [246.94, "sine"],
  ];
  const padOscs = padFreqs.map(([hz, type]) => {
    const osc = ac.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(hz, now);
    osc.connect(padFilter);
    osc.start(now);
    return osc;
  });

  // Airy stereo chamber texture
  const airSrc = ac.createBufferSource();
  airSrc.buffer = getNoiseBuffer(ac);
  airSrc.loop = true;

  const airFilter = ac.createBiquadFilter();
  airFilter.type = "bandpass";
  airFilter.frequency.setValueAtTime(480, now);
  airFilter.Q.setValueAtTime(1.2, now);

  const airPan = ac.createStereoPanner();
  const airLfo = ac.createOscillator();
  airLfo.type = "sine";
  airLfo.frequency.setValueAtTime(0.09, now);
  const airLfoGain = ac.createGain();
  airLfoGain.gain.setValueAtTime(0.45, now);
  airLfo.connect(airLfoGain);
  airLfoGain.connect(airPan.pan);

  const airGain = ac.createGain();
  airGain.gain.setValueAtTime(0.09, now);
  airSrc.connect(airFilter);
  airFilter.connect(airGain);
  airGain.connect(airPan);
  airPan.connect(bus);

  // Gentle feedback delay bus for rare crystalline overtones
  const delay = ac.createDelay(1);
  delay.delayTime.setValueAtTime(0.32, now);
  const delayFb = ac.createGain();
  delayFb.gain.setValueAtTime(0.32, now);
  const delayFilter = ac.createBiquadFilter();
  delayFilter.type = "lowpass";
  delayFilter.frequency.setValueAtTime(1400, now);
  const delayBus = ac.createGain();
  delayBus.gain.setValueAtTime(0.55, now);

  delayBus.connect(delay);
  delay.connect(delayFilter);
  delayFilter.connect(delayFb);
  delayFb.connect(delay);
  delayFilter.connect(bus);

  subA.start(now);
  subB.start(now);
  padLfo.start(now);
  airSrc.start(now);
  airLfo.start(now);

  const shimmerTimer = window.setInterval(() => {
    if (ctx && !muted && !document.hidden) spawnShimmerNote(ctx, delayBus);
  }, 5200);

  ambient = {
    shimmerTimer,
    stop: () => {
      window.clearInterval(shimmerTimer);
      try {
        subA.stop();
        subB.stop();
        padLfo.stop();
        airSrc.stop();
        airLfo.stop();
        for (const o of padOscs) o.stop();
      } catch {
        // Ignore already-stopped nodes
      }
      bus.disconnect();
    },
  };
}

export function startAmbient() {
  ambientRequested = true;
  if (unlockContext()) startAmbientBed();
}

export function setAudioMuted(next: boolean) {
  muted = next;
  writeStoredMute(next);
  const ac = ensureContext();
  if (ac && masterGain) {
    masterGain.gain.setTargetAtTime(next ? 0 : document.hidden ? 0.05 : 1, ac.currentTime, 0.08);
  }
  if (!next) {
    ambientRequested = true;
    if (unlockContext()) startAmbientBed();
  }
  notify();
}

export function toggleAudioMuted(): boolean {
  const next = !muted;
  setAudioMuted(next);
  if (!next) playClick();
  return next;
}

export function playHover(variant?: number) {
  if (muted) return;
  const nowMs = performance.now();
  if (nowMs - lastHoverAt < HOVER_MIN_GAP_MS) return;
  lastHoverAt = nowMs;

  const ac = ensureContext();
  if (!ac || !sfxGain || ac.state !== "running") return;

  const t = ac.currentTime;
  const idx = variant !== undefined ? Math.abs(variant) % HOVER_NOTES_HZ.length : hoverSeq++ % HOVER_NOTES_HZ.length;
  const baseHz = HOVER_NOTES_HZ[idx] * (0.985 + Math.random() * 0.03);

  // Subtle crystalline sine ping
  const osc = ac.createOscillator();
  const env = ac.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(baseHz, t);
  osc.frequency.exponentialRampToValueAtTime(baseHz * 0.88, t + 0.045);

  env.gain.setValueAtTime(0.0001, t);
  env.gain.linearRampToValueAtTime(0.16, t + 0.003);
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);

  osc.connect(env);
  env.connect(sfxGain);
  osc.start(t);
  osc.stop(t + 0.065);

  // Micro air transient for glass tactile snap
  const tick = ac.createBufferSource();
  tick.buffer = getNoiseBuffer(ac);
  const bp = ac.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.setValueAtTime(3400, t);
  bp.Q.setValueAtTime(2.6, t);
  const tickEnv = ac.createGain();
  tickEnv.gain.setValueAtTime(0.11, t);
  tickEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.014);

  tick.connect(bp);
  bp.connect(tickEnv);
  tickEnv.connect(sfxGain);
  tick.start(t);
  tick.stop(t + 0.02);
}

export function playClick() {
  if (muted) return;
  const ac = ensureContext();
  if (!ac || !sfxGain || ac.state !== "running") return;
  const t = ac.currentTime;

  const body = ac.createOscillator();
  const bodyEnv = ac.createGain();
  body.type = "triangle";
  body.frequency.setValueAtTime(185, t);
  body.frequency.exponentialRampToValueAtTime(68, t + 0.055);
  bodyEnv.gain.setValueAtTime(0.24, t);
  bodyEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);
  body.connect(bodyEnv);
  bodyEnv.connect(sfxGain);
  body.start(t);
  body.stop(t + 0.075);

  const chirp = ac.createOscillator();
  const chirpEnv = ac.createGain();
  chirp.type = "sine";
  chirp.frequency.setValueAtTime(740, t);
  chirp.frequency.exponentialRampToValueAtTime(1180, t + 0.042);
  chirpEnv.gain.setValueAtTime(0.11, t);
  chirpEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  chirp.connect(chirpEnv);
  chirpEnv.connect(sfxGain);
  chirp.start(t);
  chirp.stop(t + 0.06);
}

export function playSwitch(direction = 1) {
  if (muted) return;
  const ac = ensureContext();
  if (!ac || !sfxGain || ac.state !== "running") return;
  const t = ac.currentTime;

  // Air sweep
  const src = ac.createBufferSource();
  src.buffer = getNoiseBuffer(ac);
  const bp = ac.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.setValueAtTime(3.2, t);
  bp.frequency.setValueAtTime(direction >= 0 ? 320 : 880, t);
  bp.frequency.exponentialRampToValueAtTime(direction >= 0 ? 880 : 320, t + 0.14);

  const env = ac.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.linearRampToValueAtTime(0.22, t + 0.025);
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);

  src.connect(bp);
  bp.connect(env);
  env.connect(sfxGain);
  src.start(t);
  src.stop(t + 0.18);

  // Subtle melodic confirm
  const chime = ac.createOscillator();
  const chimeEnv = ac.createGain();
  chime.type = "sine";
  chime.frequency.setValueAtTime(direction >= 0 ? 659.25 : 554.37, t);
  chimeEnv.gain.setValueAtTime(0.09, t);
  chimeEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
  chime.connect(chimeEnv);
  chimeEnv.connect(sfxGain);
  chime.start(t);
  chime.stop(t + 0.16);
}

export function playHoldProgress(progress: number) {
  if (muted) return;
  const bucket = Math.floor(Math.max(0, Math.min(1, progress)) * 10);
  if (bucket <= lastHoldBucket || bucket === 0) return;
  lastHoldBucket = bucket;

  const ac = ensureContext();
  if (!ac || !sfxGain || ac.state !== "running") return;
  const t = ac.currentTime;

  const osc = ac.createOscillator();
  const env = ac.createGain();
  osc.type = "sine";
  const freq = 220 + bucket * 38;
  osc.frequency.setValueAtTime(freq, t);
  env.gain.setValueAtTime(0.08, t);
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
  osc.connect(env);
  env.connect(sfxGain);
  osc.start(t);
  osc.stop(t + 0.08);
}

export function resetHoldProgress() {
  lastHoldBucket = -1;
}

export function playEnterLab() {
  startAmbient();
  if (muted) return;
  const ac = ensureContext();
  if (!ac || !sfxGain || ac.state !== "running") return;
  const t = ac.currentTime;

  // Sub-bass chamber resonance drop
  const sub = ac.createOscillator();
  const subEnv = ac.createGain();
  sub.type = "sine";
  sub.frequency.setValueAtTime(118, t);
  sub.frequency.exponentialRampToValueAtTime(42, t + 0.55);
  subEnv.gain.setValueAtTime(0.32, t);
  subEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.65);
  sub.connect(subEnv);
  subEnv.connect(sfxGain);
  sub.start(t);
  sub.stop(t + 0.7);

  // Obsidian harmonic chord bloom (A3, E4, A4, E5)
  for (const [idx, hz] of [220, 329.63, 440, 659.25].entries()) {
    const osc = ac.createOscillator();
    const env = ac.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(hz, t + idx * 0.04);
    env.gain.setValueAtTime(0.0001, t + idx * 0.04);
    env.gain.linearRampToValueAtTime(0.085, t + idx * 0.04 + 0.08);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 1.15);
    osc.connect(env);
    env.connect(sfxGain);
    osc.start(t + idx * 0.04);
    osc.stop(t + 1.25);
  }
}

const INTERACTIVE_SELECTOR = 'button, a, [role="button"], [data-sound-hover]';

export function installGlobalUiAudio(): () => void {
  if (typeof document === "undefined" || installedListeners) return () => {};
  installedListeners = true;

  const onFirstGesture = () => {
    if (!muted && ambientRequested) startAmbient();
    else unlockContext();
  };

  const onPointerOver = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    const target = e.target instanceof Element ? e.target.closest(INTERACTIVE_SELECTOR) : null;
    if (!target) {
      lastHoverTarget = null;
      return;
    }
    if (target === lastHoverTarget) return;
    if (e.relatedTarget instanceof Node && target.contains(e.relatedTarget)) return;
    lastHoverTarget = target;
    playHover();
  };

  const onPointerDown = (e: PointerEvent) => {
    if (!muted) {
      unlockContext();
      if (ambientRequested && !ambient) startAmbientBed();
    }
    const target = e.target instanceof Element ? e.target.closest(INTERACTIVE_SELECTOR) : null;
    if (target && target.getAttribute("data-audio-toggle") !== "1") {
      playClick();
    }
  };

  const onVisibility = () => {
    if (!ctx || !masterGain) return;
    const targetGain = muted ? 0 : document.hidden ? 0.04 : 1;
    masterGain.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.18);
  };

  window.addEventListener("pointerdown", onFirstGesture, { passive: true });
  window.addEventListener("keydown", onFirstGesture, { passive: true });
  document.addEventListener("pointerover", onPointerOver, { passive: true });
  document.addEventListener("pointerdown", onPointerDown, { passive: true });
  document.addEventListener("visibilitychange", onVisibility);

  return () => {
    installedListeners = false;
    window.removeEventListener("pointerdown", onFirstGesture);
    window.removeEventListener("keydown", onFirstGesture);
    document.removeEventListener("pointerover", onPointerOver);
    document.removeEventListener("pointerdown", onPointerDown);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
