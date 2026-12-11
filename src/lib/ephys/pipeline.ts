import {
  blankOutliers,
  designButterworth,
  designNotch,
  downsample,
  hammingSmooth,
  meanOf,
  sosfiltfilt,
  subtractMean,
  type Biquad,
} from "./dsp.ts";
import { readChannels } from "./read.ts";
import { durationOf, visibleChannelIndexes, type Frame, type Recording } from "./types.ts";

export interface ProcessSettings {
  decimation: number;
  antiAlias: boolean;
  removeMean: boolean;
  scaleMode: "raw" | "flat" | "header";
  flatUv: number;
  hamming: 0 | 1 | 2;
  bandOn: boolean;
  lowHz: number | null;
  highHz: number | null;
  order: 2 | 4 | 6 | 8;
  notch: 0 | 50 | 60;
  notchQ: number;
  outliers: boolean;
  outlierFactor: number;
  outlierMs: number;
  hiddenText: string;
  solo: number | null;
}

export function parseHz(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export async function buildFrame(rec: Recording, startSec: number, windowSec: number, cfg: ProcessSettings): Promise<Frame> {
  const warnings: string[] = [];
  const channels = visibleChannelIndexes(rec, cfg.hiddenText, cfg.solo);
  if (channels.length === 0) {
    return { channels, traces: [], means: [], t0: startSec, dt: 1, fs: rec.sampleRate, unit: "ADC", warnings };
  }
  const processingChannels =
    cfg.hamming > 0
      ? [...new Set(channels.flatMap((channel) => {
          const nearby: number[] = [];
          for (let neighbor = Math.max(0, channel - cfg.hamming); neighbor <= Math.min(rec.nChannels - 1, channel + cfg.hamming); neighbor++) {
            nearby.push(neighbor);
          }
          return nearby;
        }))].sort((a, b) => a - b)
      : channels;
  const dec = Math.max(1, Math.round(cfg.decimation));
  const fs = rec.sampleRate;
  const fsOut = fs / dec;
  let padOut = Math.max(48, Math.ceil(0.45 * fsOut));
  if (cfg.notch) {
    const ring = Math.ceil((5 * cfg.notchQ) / (Math.PI * cfg.notch) * fsOut);
    padOut = Math.max(padOut, Math.min(ring, Math.ceil(2 * fsOut)));
  }
  const padNative = padOut * dec;
  const dur = durationOf(rec);
  const win = Math.min(Math.max(0.05, windowSec), Math.max(dur, 0.05));
  let start = Math.max(0, startSec);
  if (start + win > dur) start = Math.max(0, dur - win);

  const startNative = Math.floor((start * fs) / dec) * dec;
  const nWinNative = Math.max(dec, Math.floor((win * fs) / dec) * dec);
  const readStart = startNative - padNative;
  const readCount = nWinNative + padNative * 2;

  const values = readCount * processingChannels.length;
  if (values > 24_000_000) {
    throw new Error("That window is too wide for the current downsample. Shorten it or raise the downsample factor.");
  }

  const raw = await readChannels(rec, readStart, readCount, processingChannels);
  const unit = unitFor(rec, cfg);
  const traces: Float32Array[] = [];
  const means: number[] = [];

  let sos: Biquad[] | null = null;
  if (cfg.bandOn && (cfg.lowHz != null || cfg.highHz != null)) {
    try {
      const kind = cfg.lowHz != null && cfg.highHz != null ? "bp" : cfg.highHz != null ? "lp" : "hp";
      sos = designButterworth(kind, cfg.order, fsOut, cfg.lowHz, cfg.highHz);
    } catch (err) {
      warnings.push(err instanceof Error ? err.message : "Band filter failed.");
    }
  }
  let notch: Biquad[] | null = null;
  if (cfg.notch) {
    try {
      notch = [designNotch(cfg.notch, cfg.notchQ, fsOut)];
    } catch (err) {
      warnings.push(err instanceof Error ? err.message : "Notch filter failed.");
    }
  }

  const processed = new Map<number, Float32Array>();
  for (let ci = 0; ci < processingChannels.length; ci++) {
    const ch = processingChannels[ci];
    let x = downsample(raw[ci], dec, cfg.antiAlias);
    x = scaleChannel(x, rec, ch, cfg);
    if (cfg.outliers) {
      const half = Math.round((cfg.outlierMs / 1000) * fsOut);
      x = blankOutliers(x, cfg.outlierFactor, half);
    }
    if (notch) x = sosfiltfilt(notch, x);
    processed.set(ch, x);
  }
  const spatiallyFiltered = cfg.hamming ? hammingSmooth(processed, cfg.hamming) : processed;

  for (const ch of channels) {
    let x = spatiallyFiltered.get(ch);
    if (!x) throw new Error(`Could not process channel ${ch + 1}.`);
    if (sos) x = sosfiltfilt(sos, x);
    const cropFrom = Math.min(padOut, x.length);
    const cropTo = Math.min(x.length, cropFrom + Math.floor(nWinNative / dec));
    const view = x.subarray(cropFrom, cropTo);
    traces.push(Float32Array.from(view));
    means.push(meanOf(view));
  }

  const t0 = startNative / fs;
  return {
    channels,
    traces,
    means,
    t0,
    dt: 1 / fsOut,
    fs: fsOut,
    unit,
    warnings,
  };
}

function unitFor(rec: Recording, cfg: ProcessSettings): string {
  if (cfg.scaleMode === "flat") return "µV";
  if (cfg.scaleMode === "header" && rec.uvPerCount) return "µV";
  return "ADC";
}

function scaleChannel(x: Float32Array, rec: Recording, ch: number, cfg: ProcessSettings): Float32Array {
  if (cfg.scaleMode === "flat") {
    const g = cfg.flatUv;
    if (g === 1) return x;
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) y[i] = x[i] * g;
    return y;
  }
  if (cfg.scaleMode === "header" && rec.uvPerCount) {
    const g = rec.uvPerCount[ch] ?? 1;
    const b = rec.baselines?.[ch] ?? 0;
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) y[i] = (x[i] - b) * g;
    return y;
  }
  return x;
}

export function sliceFrame(frame: Frame, startSec: number, windowSec: number, removeMean: boolean): Frame | null {
  if (frame.channels.length === 0) {
    return { ...frame, traces: [], means: [], t0: startSec };
  }
  const src = frame.traces[0];
  if (!src || src.length === 0) return null;
  const i0 = Math.round((startSec - frame.t0) / frame.dt);
  const n = Math.max(1, Math.round(windowSec / frame.dt));
  if (i0 < 0 || i0 + n > src.length) return null;
  const traces: Float32Array[] = [];
  const means: number[] = [];
  for (const t of frame.traces) {
    const view = t.subarray(i0, i0 + n);
    if (removeMean) {
      const centered = subtractMean(view);
      traces.push(centered.data);
      means.push(centered.mean);
    } else {
      traces.push(view);
      means.push(meanOf(view));
    }
  }
  return {
    ...frame,
    traces,
    means,
    t0: frame.t0 + i0 * frame.dt,
  };
}

export function niceScale(span: number): number {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const exp = Math.floor(Math.log10(span));
  const base = 10 ** exp;
  const n = span / base;
  const m = n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10;
  return m * base;
}
