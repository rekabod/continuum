export type DType = "int8" | "uint8" | "int16" | "uint16" | "int32" | "float32" | "float64";

export type Layout = "sample-major" | "channel-major";

export interface CntEvent {
  sample: number;
  code: number;
}

export interface Recording {
  id: string;
  name: string;
  kind: "cnt" | "bin" | "npy" | "dat" | "demo";
  nChannels: number;
  sampleRate: number;
  nSamples: number;
  channelNames: string[];
  /** µV per raw count, when the header calibration looks sane. */
  uvPerCount: number[] | null;
  baselines: number[] | null;
  bad: boolean[];
  dataOffset: number;
  dtype: DType;
  littleEndian: boolean;
  /**
   * Element strides into the payload (not bytes).
   * sample-major interleaved: strideSample = nChannels, strideChannel = 1.
   * channel-major: strideSample = 1, strideChannel = nSamples.
   */
  strideSample: number;
  strideChannel: number;
  file: File | null;
  /** In-memory float32 payload, addressed with the same strides. Raw units. */
  memory: Float32Array | null;
  sessionLabel: string;
  sessionDate: string;
  patient: string;
  events: CntEvent[];
  notes: string[];
  /** Present when the source is a .npy, so orientation can be flipped. */
  npy?: {
    shape: number[];
    timeAxis: 0 | 1;
    fortran: boolean;
    descr: string;
  };
}

export interface Mark {
  id: string;
  t0: number;
  t1: number;
}

export interface Frame {
  channels: number[];
  traces: Float32Array[];
  means: number[];
  /** Time of traces[i][0], seconds. */
  t0: number;
  dt: number;
  fs: number;
  unit: string;
  warnings: string[];
}

export function dtypeBytes(dtype: DType): number {
  switch (dtype) {
    case "int8":
    case "uint8":
      return 1;
    case "int16":
    case "uint16":
      return 2;
    case "int32":
    case "float32":
      return 4;
    case "float64":
      return 8;
  }
}

export function durationOf(rec: Recording | null): number {
  if (!rec || rec.sampleRate <= 0) return 0;
  return rec.nSamples / rec.sampleRate;
}

export function formatClock(sec: number): string {
  if (!Number.isFinite(sec)) return "—";
  const sign = sec < 0 ? "−" : "";
  const a = Math.abs(sec);
  const h = Math.floor(a / 3600);
  const m = Math.floor((a % 3600) / 60);
  const s = a % 60;
  const whole = Math.floor(s);
  const frac = Math.floor((s - whole) * 100);
  const ss = `${String(whole).padStart(2, "0")}.${String(frac).padStart(2, "0")}`;
  if (h > 0) return `${sign}${h}:${String(m).padStart(2, "0")}:${ss}`;
  return `${sign}${m}:${ss}`;
}

export function formatChannelSpec(hiddenZero: Iterable<number>): string {
  const hs = [...hiddenZero].filter((n) => n >= 0).sort((a, b) => a - b);
  const ranges: string[] = [];
  let i = 0;
  while (i < hs.length) {
    let j = i;
    while (j + 1 < hs.length && hs[j + 1] === hs[j] + 1) j++;
    const a = hs[i] + 1;
    const b = hs[j] + 1;
    ranges.push(a === b ? String(a) : `${a}-${b}`);
    i = j + 1;
  }
  return ranges.join(", ");
}

/** 1-indexed channel list, same grammar as the old hidden-channels box. */
export function parseChannelSpec(spec: string, nChannels: number): Set<number> {
  const hidden = new Set<number>();
  for (const part of spec.split(",")) {
    const p = part.trim();
    if (!p) continue;
    if (p.includes("-")) {
      const [as, bs] = p.split("-");
      const a = Number(as.trim());
      const b = Number(bs.trim());
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      const lo = Math.max(1, Math.min(a, b));
      const hi = Math.min(nChannels, Math.max(a, b));
      for (let c = lo; c <= hi; c++) hidden.add(c - 1);
    } else {
      const v = Number(p);
      if (Number.isFinite(v) && v >= 1 && v <= nChannels) hidden.add(v - 1);
    }
  }
  return hidden;
}

export function visibleChannelIndexes(rec: Recording, hiddenSpec: string, solo: number | null): number[] {
  if (solo != null && solo >= 0 && solo < rec.nChannels) return [solo];
  const hidden = parseChannelSpec(hiddenSpec, rec.nChannels);
  const out: number[] = [];
  for (let i = 0; i < rec.nChannels; i++) if (!hidden.has(i)) out.push(i);
  return out;
}
