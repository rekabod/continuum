import { create } from "zustand";
import { makeDemoRecording } from "./demo.ts";
import {
  defaultDecimation,
  parseCnt,
  recordingFromBinary,
  recordingFromNpy,
  sniffKind,
  sniffNpy,
  type BinaryOptions,
  type TimeAxis,
} from "./parse.ts";
import { durationOf, formatChannelSpec, parseChannelSpec, type Mark, type Recording } from "./types.ts";

export interface PendingBinary {
  file: File;
  kind: "bin" | "dat";
}

export interface FilterSettings {
  removeMean: boolean;
  hamming: 0 | 1 | 2;
  bandOn: boolean;
  lowHz: string;
  highHz: string;
  order: 2 | 4 | 6 | 8;
  notch: 0 | 50 | 60;
  notchQ: number;
  outliers: boolean;
  outlierFactor: number;
  outlierMs: number;
}

interface Prefs extends FilterSettings {
  windowSec: number;
  gainMul: number;
  monochrome: boolean;
  fastScroll: boolean;
  antiAlias: boolean;
  scaleMode: "raw" | "flat" | "header";
  flatUv: number;
  playSpeed: number;
  splitThumbs: boolean;
}

const PREF_KEY = "continuum.prefs.v1";

function loadPrefs(): Partial<Prefs> {
  if (typeof window === "undefined") return {};
  try {
    const raw = JSON.parse(localStorage.getItem(PREF_KEY) || "{}") as Partial<Prefs>;
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function pickPrefs(s: Bench): Prefs {
  return {
    windowSec: s.windowSec,
    gainMul: s.gainMul,
    monochrome: s.monochrome,
    fastScroll: s.fastScroll,
    antiAlias: s.antiAlias,
    removeMean: s.removeMean,
    scaleMode: s.scaleMode,
    flatUv: s.flatUv,
    hamming: s.hamming,
    bandOn: s.bandOn,
    lowHz: s.lowHz,
    highHz: s.highHz,
    order: s.order,
    notch: s.notch,
    notchQ: s.notchQ,
    outliers: s.outliers,
    outlierFactor: s.outlierFactor,
    outlierMs: s.outlierMs,
    playSpeed: s.playSpeed,
    splitThumbs: s.splitThumbs,
  };
}

export interface Bench extends Prefs {
  recording: Recording | null;
  pending: PendingBinary | null;
  preferredRate: number;
  error: string | null;
  warning: string | null;
  busy: boolean;
  booted: boolean;
  startSec: number;
  hiddenText: string;
  solo: number | null;
  selected: number;
  markMode: boolean;
  pendingMark: number | null;
  marks: Mark[];
  playing: boolean;
  decimation: number;
  boot: () => void;
  openFiles: (files: File[]) => Promise<void>;
  confirmBinary: (opts: BinaryOptions) => void;
  dismissPending: () => void;
  loadDemo: () => void;
  setSampleRate: (hz: number) => void;
  setCntBytes: (bytes: 2 | 4) => Promise<void>;
  flipNpy: () => Promise<void>;
  setStart: (t: number) => void;
  setWindow: (w: number) => void;
  nudge: (dir: -1 | 1) => void;
  setGainMul: (g: number) => void;
  nudgeGain: (dir: -1 | 1) => void;
  setDecimation: (d: number) => void;
  setHiddenText: (text: string) => void;
  toggleChannel: (index: number) => void;
  setSolo: (index: number | null) => void;
  selectChannel: (index: number) => void;
  applyPreset: (preset: "all" | "thumb1" | "thumb2" | "invitro" | "invivo" | "both") => void;
  patch: (partial: Partial<Prefs>) => void;
  setMarkMode: (on: boolean) => void;
  addMarkPoint: (t: number) => void;
  removeMark: (id: string) => void;
  clearMarks: () => void;
  setPlaying: (on: boolean) => void;
  setWarning: (warning: string | null) => void;
  dismissError: () => void;
  exportMarks: () => void;
  exportView: () => void;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong opening that file.";
}

function adopt(rec: Recording, prev: Bench): Partial<Bench> {
  let scaleMode = prev.scaleMode;
  if (rec.kind === "demo") scaleMode = "header";
  else if (rec.kind === "cnt") scaleMode = rec.uvPerCount ? "header" : scaleMode === "header" ? "raw" : scaleMode;
  else if (scaleMode === "header") scaleMode = "raw";
  const dur = durationOf(rec);
  const windowSec = Math.min(Math.max(0.1, prev.windowSec), Math.max(dur, 0.1));
  return {
    recording: rec,
    pending: null,
    error: null,
    warning: null,
    busy: false,
    startSec: 0,
    windowSec,
    decimation: defaultDecimation(rec.sampleRate),
    hiddenText: "",
    solo: null,
    selected: 0,
    markMode: false,
    pendingMark: null,
    marks: [],
    playing: false,
    splitThumbs: rec.nChannels >= 48,
    scaleMode,
    preferredRate: rec.kind === "demo" ? prev.preferredRate : rec.sampleRate,
  };
}

export const useBench = create<Bench>((set, get) => ({
  recording: null,
  pending: null,
  preferredRate: 20000,
  error: null,
  warning: null,
  busy: false,
  booted: false,
  startSec: 0,
  windowSec: 10,
  gainMul: 1,
  monochrome: true,
  fastScroll: false,
  antiAlias: true,
  removeMean: true,
  scaleMode: "raw",
  flatUv: 0.30518,
  hamming: 0,
  bandOn: false,
  lowHz: "1",
  highHz: "30",
  order: 4,
  notch: 0,
  notchQ: 30,
  outliers: false,
  outlierFactor: 1.5,
  outlierMs: 200,
  playSpeed: 1,
  splitThumbs: false,
  decimation: 1,
  hiddenText: "",
  solo: null,
  selected: 0,
  markMode: false,
  pendingMark: null,
  marks: [],
  playing: false,

  boot: () => {
    if (get().booted) return;
    const prefs = loadPrefs();
    const demo = makeDemoRecording();
    const merged: Prefs = {
      windowSec: prefs.windowSec ?? 10,
      gainMul: prefs.gainMul ?? 1,
      monochrome: prefs.monochrome ?? true,
      fastScroll: prefs.fastScroll ?? false,
      antiAlias: prefs.antiAlias ?? true,
      removeMean: prefs.removeMean ?? true,
      scaleMode: "header",
      flatUv: prefs.flatUv ?? 0.30518,
      hamming: prefs.hamming ?? 0,
      bandOn: prefs.bandOn ?? false,
      lowHz: prefs.lowHz ?? "1",
      highHz: prefs.highHz ?? "30",
      order: prefs.order ?? 4,
      notch: prefs.notch ?? 0,
      notchQ: prefs.notchQ ?? 30,
      outliers: prefs.outliers ?? false,
      outlierFactor: prefs.outlierFactor ?? 1.5,
      outlierMs: prefs.outlierMs ?? 200,
      playSpeed: prefs.playSpeed ?? 1,
      splitThumbs: false,
    };
    set({
      ...merged,
      recording: demo,
      booted: true,
      startSec: 0,
      hiddenText: "",
      solo: null,
      selected: 0,
      marks: [],
      pending: null,
      playing: false,
      error: null,
    });
  },

  openFiles: async (files) => {
    const file = files[0];
    if (!file) return;
    const kind = sniffKind(file);
    if (!kind) {
      set({ error: "Use a .cnt, .bin, .npy, or .dat file." });
      return;
    }
    set({ busy: true, error: null });
    try {
      if (kind === "cnt") {
        const rec = await parseCnt(file);
        set({ ...adopt(rec, get()), busy: false });
      } else if (kind === "npy") {
        const info = await sniffNpy(file);
        const rec = recordingFromNpy(file, info, get().preferredRate, "auto");
        set({ ...adopt(rec, get()), busy: false });
      } else {
        set({ busy: false, pending: { file, kind }, error: null });
      }
    } catch (err) {
      set({ busy: false, error: message(err) });
    }
    if (files.length > 1) {
      set({ warning: "Opened the first file. Drop recordings one at a time." });
    }
  },

  confirmBinary: (opts) => {
    const pending = get().pending;
    if (!pending) return;
    set({ error: null });
    try {
      const rec = recordingFromBinary(pending.file, pending.kind, opts);
      set(adopt(rec, get()));
    } catch (err) {
      set({ error: message(err) });
    }
  },

  dismissPending: () => set({ pending: null }),

  loadDemo: () => {
    const demo = makeDemoRecording();
    set(adopt(demo, get()));
  },

  setSampleRate: (hz) => {
    const rec = get().recording;
    if (!rec || !(hz > 0) || hz > 1_000_000) return;
    set({
      recording: { ...rec, sampleRate: hz },
      preferredRate: rec.kind === "demo" ? get().preferredRate : hz,
      decimation: defaultDecimation(hz),
    });
  },

  setCntBytes: async (bytes) => {
    const rec = get().recording;
    if (!rec?.file || rec.kind !== "cnt") return;
    set({ busy: true, error: null });
    try {
      const next = await parseCnt(rec.file, bytes);
      set({ ...adopt(next, get()), busy: false });
    } catch (err) {
      set({ busy: false, error: message(err) });
    }
  },

  flipNpy: async () => {
    const rec = get().recording;
    if (!rec?.file || !rec.npy || rec.npy.shape.length < 2) return;
    set({ busy: true, error: null });
    try {
      const info = await sniffNpy(rec.file);
      const axis: TimeAxis = rec.npy.timeAxis === 0 ? "channels-samples" : "samples-channels";
      const next = recordingFromNpy(rec.file, info, rec.sampleRate, axis);
      set({ ...adopt(next, get()), busy: false, splitThumbs: false });
    } catch (err) {
      set({ busy: false, error: message(err) });
    }
  },

  setStart: (t) => {
    const dur = durationOf(get().recording);
    const win = Math.min(get().windowSec, Math.max(dur, 0.05));
    const max = Math.max(0, dur - win);
    const next = Math.min(max, Math.max(0, t));
    if (Math.abs(next - get().startSec) < 1e-4) return;
    set({ startSec: next });
  },

  setWindow: (w) => {
    const dur = durationOf(get().recording);
    const win = Math.min(Math.max(0.05, w), Math.max(dur, 0.05));
    const max = Math.max(0, dur - win);
    set({ windowSec: win, startSec: Math.min(get().startSec, max) });
  },

  nudge: (dir) => {
    const { windowSec, fastScroll, startSec } = get();
    const step = fastScroll ? windowSec : windowSec * 0.2;
    get().setStart(startSec + dir * step);
  },

  setGainMul: (g) => set({ gainMul: Math.min(80, Math.max(0.05, g)) }),
  nudgeGain: (dir) => get().setGainMul(get().gainMul * (dir > 0 ? 1.25 : 1 / 1.25)),
  setDecimation: (d: number) => set({ decimation: Math.min(1000, Math.max(1, Math.round(d) || 1)) }),

  setHiddenText: (text) => set({ hiddenText: text, solo: null }),

  toggleChannel: (index) => {
    const rec = get().recording;
    if (!rec) return;
    const hidden = parseChannelSpec(get().hiddenText, rec.nChannels);
    if (hidden.has(index)) hidden.delete(index);
    else hidden.add(index);
    set({ hiddenText: formatChannelSpec(hidden), solo: null });
  },

  setSolo: (index) => set({ solo: get().solo === index ? null : index }),

  selectChannel: (index) => set({ selected: index }),

  applyPreset: (preset) => {
    const n = get().recording?.nChannels ?? 0;
    if (!n) return;
    let text = "";
    if (preset === "thumb1" && n >= 48) text = formatChannelSpec(range(24, n));
    else if (preset === "thumb2" && n >= 48) text = formatChannelSpec(range(0, 24));
    else if (preset === "invitro") text = n > 3 ? "1-3" : "";
    else if (preset === "invivo") text = String(n);
    else if (preset === "both") text = n === 48 ? "1-3, 48" : n > 3 ? `1-3, ${n}` : String(n);
    set({ hiddenText: text, solo: null, splitThumbs: preset === "all" ? n >= 48 : get().splitThumbs });
  },

  patch: (partial) => set(partial),

  setMarkMode: (on) => set({ markMode: on, pendingMark: on ? get().pendingMark : null }),

  addMarkPoint: (t) => {
    if (!Number.isFinite(t)) return;
    const pending = get().pendingMark;
    if (pending == null) {
      set({ pendingMark: t, markMode: true });
      return;
    }
    const t0 = Math.min(pending, t);
    const t1 = Math.max(pending, t);
    if (t1 - t0 < 0.005) {
      set({ pendingMark: null });
      return;
    }
    set({
      pendingMark: null,
      marks: [...get().marks, { id: crypto.randomUUID(), t0, t1 }],
    });
  },

  removeMark: (id) => set({ marks: get().marks.filter((m) => m.id !== id) }),
  clearMarks: () => set({ marks: [], pendingMark: null }),

  setPlaying: (on) => set({ playing: on }),

  setWarning: (warning) => {
    if (warning === get().warning) return;
    set({ warning });
  },

  dismissError: () => set({ error: null }),

  exportMarks: () => downloadText(marksCsv(get()), `${stem(get().recording)}_noisy.csv`, "text/csv"),
  exportView: () => downloadText(JSON.stringify(viewJson(get()), null, 2), `${stem(get().recording)}_view.json`, "application/json"),
}));

function range(from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = from; i < to; i++) out.push(i);
  return out;
}

function stem(rec: Recording | null): string {
  const name = rec?.name ?? "sweep";
  return name.replace(/\.[^.]+$/, "") || "sweep";
}

function marksCsv(s: Bench): string {
  const lines = ["start_s,end_s", ...s.marks.map((m) => `${m.t0.toFixed(4)},${m.t1.toFixed(4)}`)];
  return lines.join("\n");
}

function viewJson(s: Bench) {
  const rec = s.recording;
  return {
    file: rec?.name ?? null,
    kind: rec?.kind ?? null,
    sample_rate: rec?.sampleRate ?? null,
    channels: rec?.nChannels ?? null,
    start_s: s.startSec,
    window_s: s.windowSec,
    hidden_channels: s.hiddenText,
    solo: s.solo,
    scale: s.scaleMode,
    flat_uv_per_count: s.flatUv,
    decimation: s.decimation,
    filters: {
      remove_mean: s.removeMean,
      boxcar_before_downsample: s.antiAlias,
      hamming_passes: s.hamming,
      bandpass: s.bandOn,
      low_hz: s.lowHz,
      high_hz: s.highHz,
      order: s.order,
      notch_hz: s.notch,
      notch_q: s.notchQ,
      blank_outliers: s.outliers,
    },
    noisy_intervals: s.marks.map((m) => ({ start_s: m.t0, end_s: m.t1 })),
  };
}

function downloadText(body: string, filename: string, type: string) {
  const blob = new Blob([body], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

let persistTimer = 0;
if (typeof window !== "undefined") {
  useBench.subscribe((state, prev) => {
    if (!state.booted || pickPrefs(state) === pickPrefs(prev)) return;
    const a = pickPrefs(state);
    const b = pickPrefs(prev);
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    window.clearTimeout(persistTimer);
    persistTimer = window.setTimeout(() => {
      localStorage.setItem(PREF_KEY, JSON.stringify(a));
    }, 200);
  });
}
