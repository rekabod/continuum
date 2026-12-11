import type { Recording } from "./types.ts";

/** Seeded RNG so the demo sweep is the same on every load. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeDemoRecording(): Recording {
  const fs = 2000;
  const seconds = 24;
  const nCh = 8;
  const n = fs * seconds;
  const data = new Float32Array(n * nCh);
  const rand = mulberry32(0xc0ffee);
  const gauss = () => {
    const u = Math.max(1e-9, rand());
    const v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const names = ["CA1-a", "CA1-b", "CA3-a", "CA3-b", "CTX-a", "CTX-b", "EMG", "Hum"];
  for (let s = 0; s < n; s++) {
    const t = s / fs;
    for (let c = 0; c < nCh; c++) {
      let v = 0;
      v += Math.sin(2 * Math.PI * (6.2 + c * 0.17) * t + c * 0.6) * (38 + c * 4);
      if (c < 6) {
        const burst = 0.45 + 0.55 * Math.sin(2 * Math.PI * 0.35 * t + c);
        v += Math.sin(2 * Math.PI * (42 + c * 4) * t) * 7 * Math.max(0, burst);
        const period = 0.37 + c * 0.08;
        const phase = (t + c * 0.05) % period;
        if (phase < 0.0018) {
          const k = phase / 0.0018;
          const spike = Math.exp(-((k - 0.22) ** 2) / 0.012);
          v += spike * (k < 0.28 ? -70 : 210);
        }
      }
      if (c >= 6) v += Math.sin(2 * Math.PI * 50 * t) * (c === 7 ? 55 : 22);
      if (t > 12.2 && t < 14.8) v += gauss() * (c === 7 ? 180 : 90);
      else v += gauss() * 3.2;
      data[s * nCh + c] = v;
    }
  }
  return {
    id: "demo-continuum",
    name: "Synthetic sweep",
    kind: "demo",
    nChannels: nCh,
    sampleRate: fs,
    nSamples: n,
    channelNames: names,
    uvPerCount: Array.from({ length: nCh }, () => 1),
    baselines: Array.from({ length: nCh }, () => 0),
    bad: Array.from({ length: nCh }, () => false),
    dataOffset: 0,
    dtype: "float32",
    littleEndian: true,
    strideSample: nCh,
    strideChannel: 1,
    file: null,
    memory: data,
    sessionLabel: "Demo",
    sessionDate: "",
    patient: "",
    events: [
      { sample: Math.round(4.5 * fs), code: 1 },
      { sample: Math.round(9 * fs), code: 2 },
      { sample: Math.round(18.25 * fs), code: 1 },
    ],
    notes: [
      "Synthetic 8-channel sweep at 2 kHz, already in µV.",
      "Spikes ride a theta rhythm. Channel Hum is mostly 50 Hz.",
      "A noisy epoch sits between 12.2 s and 14.8 s — try marking it.",
      "Drop a .cnt, .bin, .npy, or .dat anywhere to replace this.",
    ],
  };
}
