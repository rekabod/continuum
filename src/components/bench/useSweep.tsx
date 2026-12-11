import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { meanOf, subtractMean } from "@/lib/ephys/dsp";
import { buildFrame, parseHz, type ProcessSettings } from "@/lib/ephys/pipeline";
import { useBench, type FilterSettings } from "@/lib/ephys/store";
import { durationOf, type Frame, type Recording } from "@/lib/ephys/types";

interface SweepValue {
  frame: Frame | null;
  reading: boolean;
  warning: string | null;
}

const SweepContext = createContext<SweepValue>({ frame: null, reading: false, warning: null });

export function useSweepFrame(): SweepValue {
  return useContext(SweepContext);
}

function cacheKey(rec: Recording, cfg: ProcessSettings): string {
  return [
    rec.id,
    rec.sampleRate,
    rec.nSamples,
    rec.dataOffset,
    rec.dtype,
    cfg.decimation,
    cfg.antiAlias ? 1 : 0,
    cfg.scaleMode,
    cfg.flatUv,
    cfg.hamming,
    cfg.bandOn ? 1 : 0,
    cfg.lowHz ?? "",
    cfg.highHz ?? "",
    cfg.order,
    cfg.notch,
    cfg.notchQ,
    cfg.outliers ? 1 : 0,
    cfg.outlierFactor,
    cfg.outlierMs,
    cfg.hiddenText,
    cfg.solo ?? "",
  ].join("|");
}

function cropFrame(frame: Frame, startSec: number, windowSec: number, removeMean: boolean): Frame | null {
  if (frame.channels.length === 0) {
    return { ...frame, traces: [], means: [], t0: startSec };
  }
  const src = frame.traces[0];
  if (!src || src.length < 2 || !(frame.dt > 0)) return null;
  let i0 = Math.round((startSec - frame.t0) / frame.dt);
  let n = Math.max(2, Math.round(windowSec / frame.dt));
  if (i0 < -2 || i0 + n > src.length + 2) return null;
  i0 = Math.max(0, Math.min(i0, src.length - 2));
  n = Math.min(n, src.length - i0);
  if (n < 2) return null;
  const traces: Float32Array[] = [];
  const means: number[] = [];
  for (const trace of frame.traces) {
    const view = trace.subarray(i0, i0 + n);
    if (removeMean) {
      const centered = subtractMean(view);
      traces.push(centered.data);
      means.push(centered.mean);
    } else {
      traces.push(view);
      means.push(meanOf(view));
    }
  }
  return { ...frame, traces, means, t0: frame.t0 + i0 * frame.dt };
}

function requestSpan(start: number, win: number, dur: number): { start: number; wide: number } {
  const w = Math.min(Math.max(0.05, win), Math.max(dur, 0.05));
  const wide = Math.min(Math.max(dur, 0.05), Math.max(w, w * 3));
  let s = Math.max(0, start - w);
  if (s + wide > dur) s = Math.max(0, dur - wide);
  return { start: s, wide };
}

export function SweepProvider({
  children,
  filters,
  reportWarning = true,
}: {
  children: ReactNode;
  filters?: FilterSettings;
  reportWarning?: boolean;
}) {
  const rec = useBench((s) => s.recording);
  const startSec = useBench((s) => s.startSec);
  const windowSec = useBench((s) => s.windowSec);
  const decimation = useBench((s) => s.decimation);
  const antiAlias = useBench((s) => s.antiAlias);
  const storedRemoveMean = useBench((s) => s.removeMean);
  const scaleMode = useBench((s) => s.scaleMode);
  const flatUv = useBench((s) => s.flatUv);
  const storedHamming = useBench((s) => s.hamming);
  const storedBandOn = useBench((s) => s.bandOn);
  const storedLowText = useBench((s) => s.lowHz);
  const storedHighText = useBench((s) => s.highHz);
  const storedOrder = useBench((s) => s.order);
  const storedNotch = useBench((s) => s.notch);
  const storedNotchQ = useBench((s) => s.notchQ);
  const storedOutliers = useBench((s) => s.outliers);
  const storedOutlierFactor = useBench((s) => s.outlierFactor);
  const storedOutlierMs = useBench((s) => s.outlierMs);
  const hiddenText = useBench((s) => s.hiddenText);
  const solo = useBench((s) => s.solo);

  const removeMean = filters?.removeMean ?? storedRemoveMean;
  const hamming = filters?.hamming ?? storedHamming;
  const bandOn = filters?.bandOn ?? storedBandOn;
  const lowText = filters?.lowHz ?? storedLowText;
  const highText = filters?.highHz ?? storedHighText;
  const order = filters?.order ?? storedOrder;
  const notch = filters?.notch ?? storedNotch;
  const notchQ = filters?.notchQ ?? storedNotchQ;
  const outliers = filters?.outliers ?? storedOutliers;
  const outlierFactor = filters?.outlierFactor ?? storedOutlierFactor;
  const outlierMs = filters?.outlierMs ?? storedOutlierMs;

  const cfg = useMemo<ProcessSettings>(
    () => ({
      decimation,
      antiAlias,
      removeMean,
      scaleMode,
      flatUv,
      hamming,
      bandOn,
      lowHz: parseHz(lowText),
      highHz: parseHz(highText),
      order,
      notch,
      notchQ,
      outliers,
      outlierFactor,
      outlierMs,
      hiddenText,
      solo,
    }),
    [
      decimation,
      antiAlias,
      removeMean,
      scaleMode,
      flatUv,
      hamming,
      bandOn,
      lowText,
      highText,
      order,
      notch,
      notchQ,
      outliers,
      outlierFactor,
      outlierMs,
      hiddenText,
      solo,
    ],
  );

  const [frame, setFrame] = useState<Frame | null>(null);
  const [reading, setReading] = useState(false);
  const [warning, setSweepWarning] = useState<string | null>(null);
  const cacheRef = useRef<{ key: string; frame: Frame } | null>(null);
  const jobRef = useRef<{ key: string; dead: boolean } | null>(null);
  const viewRef = useRef({ startSec, windowSec, removeMean });
  viewRef.current = { startSec, windowSec, removeMean };

  useEffect(() => {
    return () => {
      const job = jobRef.current;
      if (job) job.dead = true;
    };
  }, []);

  useEffect(() => {
    if (!rec) {
      setFrame(null);
      setReading(false);
      setSweepWarning(null);
      return;
    }
    const key = cacheKey(rec, cfg);
    const view = viewRef.current;
    const cached = cacheRef.current;
    if (cached && cached.key === key) {
      const cropped = cropFrame(cached.frame, view.startSec, view.windowSec, view.removeMean);
      if (cropped) {
        setFrame(cropped);
        const warn = cropped.warnings[0] ?? null;
        setSweepWarning(warn);
        if (reportWarning) useBench.getState().setWarning(warn);
        setReading(false);
        return;
      }
    }
    const inflight = jobRef.current;
    if (inflight && inflight.key === key && !inflight.dead) return;
    if (inflight) inflight.dead = true;
    const job = { key, dead: false };
    jobRef.current = job;
    setReading(true);
    setSweepWarning(null);

    void (async () => {
      try {
        for (let attempt = 0; attempt < 3 && !job.dead; attempt++) {
          const now = viewRef.current;
          const hit = cacheRef.current;
          if (hit && hit.key === key) {
            const cropped = cropFrame(hit.frame, now.startSec, now.windowSec, now.removeMean);
            if (cropped) {
              if (job.dead) return;
              setFrame(cropped);
              const warn = cropped.warnings[0] ?? null;
              setSweepWarning(warn);
              if (reportWarning) useBench.getState().setWarning(warn);
              setReading(false);
              return;
            }
          }
          const dur = durationOf(rec);
          const span = requestSpan(now.startSec, now.windowSec, dur);
          let built: Frame;
          try {
            built = await buildFrame(rec, span.start, span.wide, cfg);
          } catch {
            built = await buildFrame(rec, now.startSec, now.windowSec, cfg);
          }
          if (job.dead) return;
          cacheRef.current = { key, frame: built };
        }
        const now = viewRef.current;
        const last = cacheRef.current;
        const cropped =
          last && last.key === key
            ? (cropFrame(last.frame, now.startSec, now.windowSec, now.removeMean) ?? last.frame)
            : null;
        if (!job.dead && cropped) {
          setFrame(cropped);
          const warn = cropped.warnings[0] ?? null;
          setSweepWarning(warn);
          if (reportWarning) useBench.getState().setWarning(warn);
        }
        if (!job.dead) setReading(false);
      } catch (err) {
        if (job.dead) return;
        setReading(false);
        const warn = err instanceof Error ? err.message : "Could not read that window.";
        setSweepWarning(warn);
        if (reportWarning) useBench.getState().setWarning(warn);
      } finally {
        if (jobRef.current === job) jobRef.current = null;
      }
    })();
  }, [rec, startSec, windowSec, cfg, reportWarning]);

  return <SweepContext.Provider value={{ frame, reading, warning }}>{children}</SweepContext.Provider>;
}
