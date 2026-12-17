import { store, stored } from './socket.ts';

// Procedural wood-and-brass sounds with Web Audio: nothing to download, nothing to license.
let ctx: AudioContext | null = null;
const SOUND_KEY = 'fenco_sound';
let enabled = stored<boolean>(SOUND_KEY) ?? true;

export const soundOn = () => enabled;
export function setSoundOn(on: boolean): void {
  enabled = on;
  store(SOUND_KEY, on);
}

function audio(): AudioContext | null {
  if (!enabled) return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

// A short filtered noise burst: the knock of wood on wood.
function knock(ac: AudioContext, at: number, freq: number, gain: number, length: number): void {
  const buffer = ac.createBuffer(1, Math.ceil(ac.sampleRate * length), ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = 4;
  const g = ac.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(ac.destination);
  src.start(at);
}

function tone(ac: AudioContext, at: number, freq: number, gain: number, length: number, type: OscillatorType = 'sine'): void {
  const osc = ac.createOscillator();
  osc.type = type;
  osc.frequency.value = freq;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(g).connect(ac.destination);
  osc.start(at);
  osc.stop(at + length + 0.02);
}

export function playMove(): void {
  const ac = audio();
  if (!ac) return;
  knock(ac, ac.currentTime, 1800, 0.9, 0.06);
  tone(ac, ac.currentTime, 520, 0.12, 0.09, 'triangle');
}

export function playWall(): void {
  const ac = audio();
  if (!ac) return;
  knock(ac, ac.currentTime, 420, 1.4, 0.14);
  tone(ac, ac.currentTime, 110, 0.25, 0.22);
}

export function playWin(): void {
  const ac = audio();
  if (!ac) return;
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(ac, ac.currentTime + i * 0.11, f, 0.18, 0.6, 'triangle'));
}

export function playTurn(): void {
  const ac = audio();
  if (!ac) return;
  tone(ac, ac.currentTime, 880, 0.08, 0.25);
}
