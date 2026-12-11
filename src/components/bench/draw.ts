import { periodogram } from "@/lib/ephys/dsp";
import { niceScale } from "@/lib/ephys/pipeline";
import { formatClock, type Frame, type Mark } from "@/lib/ephys/types";

export const TRACE_COLORS = [
  "#e36414",
  "#2a9d8f",
  "#e9c46a",
  "#4c8dbe",
  "#e07a5f",
  "#81b29a",
  "#c1666b",
  "#f2cc8f",
];

export interface Geom {
  plotL: number;
  plotT: number;
  plotW: number;
  plotH: number;
  laneH: number;
}

export interface SweepDraw {
  frame: Frame;
  names: string[];
  bad: boolean[];
  selected: number;
  gain: number;
  monochrome: boolean;
  marks: Mark[];
  pendingMark: number | null;
  eventTimes: number[];
  hover: { x: number; y: number } | null;
  width: number;
  height: number;
}

function themeColor(name: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

export function formatSig(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a !== 0 && (a < 0.01 || a >= 10000)) return n.toExponential(2);
  if (a >= 100) return n.toFixed(1);
  if (a >= 10) return n.toFixed(2);
  return n.toFixed(2);
}

function robustPeak(traces: Float32Array[]): number {
  const pick: number[] = [];
  for (const trace of traces) {
    const step = Math.max(1, Math.floor(trace.length / 280));
    for (let i = 0; i < trace.length; i += step) pick.push(Math.abs(trace[i]));
  }
  if (!pick.length) return 1;
  pick.sort((a, b) => a - b);
  const value = pick[Math.min(pick.length - 1, Math.floor(pick.length * 0.98))] ?? 1;
  return Math.max(value, 1e-9);
}

export function drawSweep(ctx: CanvasRenderingContext2D, input: SweepDraw): Geom {
  const { frame, width, height } = input;
  const n = frame.channels.length;
  const gutter = width < 480 ? 44 : 84;
  const axisH = 26;
  const plotL = gutter;
  const plotT = 8;
  const plotW = Math.max(1, width - gutter - 8);
  const plotH = Math.max(1, height - axisH - plotT);
  const laneH = n > 0 ? plotH / n : plotH;
  const geom: Geom = { plotL, plotT, plotW, plotH, laneH };

  const paper = input.monochrome;
  const bg = paper ? themeColor("--color-paper", "#f3efe6") : themeColor("--color-scope", "#070a08");
  const grid = paper ? "#ddd4c6" : "#1c2a23";
  const label = paper ? themeColor("--color-paper-ink", "#0f4c5c") : themeColor("--color-muted", "#9fb2a6");
  const muted = paper ? "#7d7468" : "#7f9488";
  const amber = themeColor("--color-amber", "#e36414");
  const danger = themeColor("--color-danger", "#e15a52");

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const trace0 = frame.traces[0];
  if (n === 0 || !trace0 || trace0.length < 2) {
    ctx.fillStyle = label;
    ctx.font = "500 14px IBM Plex Sans, sans-serif";
    ctx.textBaseline = "top";
    ctx.fillText(n === 0 ? "Every channel is hidden." : "Nothing in this window.", plotL, plotT + 12);
    return geom;
  }

  const peak = robustPeak(frame.traces);
  const pxPerUnit = (Math.max(10, laneH) * 0.4 * Math.max(0.05, input.gain)) / peak;
  const tStart = frame.t0;
  const span = Math.max(1e-9, trace0.length * frame.dt);
  const tEnd = tStart + span;
  const xOf = (t: number) => plotL + ((t - tStart) / span) * plotW;

  ctx.save();
  ctx.beginPath();
  ctx.rect(plotL, plotT, plotW, plotH);
  ctx.clip();

  for (const mark of input.marks) {
    const x0 = xOf(mark.t0);
    const x1 = xOf(mark.t1);
    ctx.fillStyle = paper ? "rgba(225, 90, 82, 0.16)" : "rgba(225, 90, 82, 0.28)";
    ctx.fillRect(x0, plotT, Math.max(1, x1 - x0), plotH);
  }
  if (input.pendingMark != null) {
    const x = xOf(input.pendingMark);
    ctx.strokeStyle = danger;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(x, plotT);
    ctx.lineTo(x, plotT + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const selLane = frame.channels.indexOf(input.selected);
  if (selLane >= 0) {
    ctx.fillStyle = paper ? "rgba(227, 100, 20, 0.08)" : "rgba(255, 255, 255, 0.045)";
    ctx.fillRect(plotL, plotT + selLane * laneH, plotW, laneH);
  }

  const step = niceScale(span / 6);
  ctx.strokeStyle = grid;
  ctx.lineWidth = 1;
  const first = Math.ceil((tStart + step * 0.05) / step) * step;
  for (let t = first; t < tEnd - step * 0.05; t += step) {
    const x = Math.round(xOf(t)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, plotT);
    ctx.lineTo(x, plotT + plotH);
    ctx.stroke();
  }

  for (const t of input.eventTimes) {
    if (t < tStart || t > tEnd) continue;
    const x = xOf(t);
    ctx.fillStyle = amber;
    ctx.beginPath();
    ctx.moveTo(x, plotT + 2);
    ctx.lineTo(x - 4, plotT + 10);
    ctx.lineTo(x + 4, plotT + 10);
    ctx.closePath();
    ctx.fill();
  }

  const cols = Math.max(1, Math.floor(plotW));
  const len = trace0.length;
  for (let i = 0; i < n; i++) {
    const trace = frame.traces[i];
    if (!trace) continue;
    const ch = frame.channels[i] ?? i;
    const color = paper ? amber : TRACE_COLORS[ch % TRACE_COLORS.length];
    const mid = plotT + (i + 0.5) * laneH;
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.globalAlpha = input.bad[ch] ? 0.4 : 0.95;
    ctx.lineWidth = laneH < 16 ? 1 : 1.15;
    let started = false;
    for (let col = 0; col < cols; col++) {
      const a = Math.floor((col / cols) * len);
      let b = Math.floor(((col + 1) / cols) * len);
      if (b <= a) b = a + 1;
      let lo = Infinity;
      let hi = -Infinity;
      for (let k = a; k < b && k < trace.length; k++) {
        const v = trace[k] ?? 0;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (!Number.isFinite(lo)) continue;
      const yHi = mid - hi * pxPerUnit;
      const yLo = mid - lo * pxPerUnit;
      const x = plotL + col + 0.5;
      if (!started) {
        ctx.moveTo(x, yHi);
        started = true;
      } else {
        ctx.lineTo(x, yHi);
      }
      if (yLo - yHi > 0.8) ctx.lineTo(x, yLo);
    }
    ctx.stroke();
  }
  ctx.restore();
  ctx.globalAlpha = 1;

  ctx.font = `${laneH < 16 ? 10 : 12}px IBM Plex Mono, ui-monospace, monospace`;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  const labelEvery = laneH >= 13 ? 1 : Math.max(1, Math.ceil(14 / Math.max(laneH, 4)));
  for (let i = 0; i < n; i++) {
    const ch = frame.channels[i] ?? 0;
    if (i % labelEvery !== 0 && ch !== input.selected) continue;
    const name = input.names[ch] || `Ch ${ch + 1}`;
    const text = width < 480 ? String(ch + 1) : `${String(ch + 1).padStart(2, "0")} ${name}`.slice(0, 14);
    const mid = plotT + (i + 0.5) * laneH;
    const selected = ch === input.selected;
    ctx.fillStyle = input.bad[ch] ? danger : selected ? amber : label;
    ctx.fillText(text, plotL - 6, mid);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = muted;
  for (let t = first; t < tEnd - step * 0.05; t += step) {
    ctx.fillText(formatClock(t), xOf(t), plotT + plotH + 6);
  }

  let nice = niceScale(Math.min(48, laneH * 0.5) / pxPerUnit);
  let bar = nice * pxPerUnit;
  if (bar > laneH * 0.85) {
    nice = niceScale((laneH * 0.4) / pxPerUnit);
    bar = nice * pxPerUnit;
  }
  const bx = plotL + 10;
  const by = plotT + plotH - 8;
  ctx.strokeStyle = paper ? label : amber;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(bx, by - bar);
  ctx.moveTo(bx - 3, by);
  ctx.lineTo(bx + 3, by);
  ctx.moveTo(bx - 3, by - bar);
  ctx.lineTo(bx + 3, by - bar);
  ctx.stroke();
  ctx.fillStyle = paper ? label : amber;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(`${formatSig(nice)} ${frame.unit}`, bx + 6, by - 2);

  const hover = input.hover;
  if (
    hover &&
    hover.x >= plotL &&
    hover.x <= plotL + plotW &&
    hover.y >= plotT &&
    hover.y <= plotT + plotH &&
    laneH > 0
  ) {
    const lane = Math.min(n - 1, Math.max(0, Math.floor((hover.y - plotT) / laneH)));
    const trace = frame.traces[lane];
    if (trace && trace.length > 1) {
      const frac = (hover.x - plotL) / plotW;
      const idx = Math.min(trace.length - 1, Math.max(0, Math.round(frac * (trace.length - 1))));
      const t = frame.t0 + idx * frame.dt;
      const ch = frame.channels[lane] ?? lane;
      const text = `${formatClock(t)}  ${input.names[ch] || `Ch ${ch + 1}`}  ${formatSig(trace[idx] ?? 0)} ${frame.unit}`;
      ctx.strokeStyle = muted;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(hover.x) + 0.5, plotT);
      ctx.lineTo(Math.round(hover.x) + 0.5, plotT + plotH);
      ctx.stroke();
      ctx.font = "12px IBM Plex Mono, ui-monospace, monospace";
      const pad = 6;
      const tw = ctx.measureText(text).width;
      const boxW = tw + pad * 2;
      const boxH = 22;
      let boxX = plotL + plotW - boxW - 8;
      const boxY = plotT + 8;
      if (hover.x > boxX - 8) boxX = plotL + 8;
      ctx.fillStyle = paper ? "rgba(243, 239, 230, 0.92)" : "rgba(7, 10, 8, 0.88)";
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeStyle = paper ? "#ddd4c6" : "#314038";
      ctx.strokeRect(boxX + 0.5, boxY + 0.5, boxW, boxH);
      ctx.fillStyle = label;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, boxX + pad, boxY + boxH / 2);
    }
  }

  return geom;
}

export function drawSpectrum(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  trace: Float32Array | null,
  fs: number,
  monochrome: boolean,
): void {
  const paper = monochrome;
  const bg = paper ? themeColor("--color-paper", "#f3efe6") : themeColor("--color-scope", "#070a08");
  const amber = themeColor("--color-amber", "#e36414");
  const muted = paper ? "#7d7468" : "#7f9488";
  const ink = paper ? themeColor("--color-paper-ink", "#0f4c5c") : amber;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  ctx.font = "11px IBM Plex Mono, ui-monospace, monospace";
  if (!trace || trace.length < 32 || !(fs > 0)) {
    ctx.fillStyle = muted;
    ctx.textBaseline = "middle";
    ctx.fillText(trace ? "Spectrum needs a longer window." : "Selected channel is hidden.", 12, height / 2);
    return;
  }
  const { freq, db } = periodogram(trace, fs);
  if (!freq.length) return;
  const fMax = Math.min(fs * 0.5, fs >= 400 ? 160 : fs * 0.5);
  const padL = 36;
  const padR = 8;
  const padT = 8;
  const padB = 18;
  const plotW = Math.max(1, width - padL - padR);
  const plotH = Math.max(1, height - padT - padB);
  let max = -Infinity;
  const bins: { f: number; db: number }[] = [];
  for (let i = 1; i < freq.length; i++) {
    const f = freq[i] ?? 0;
    if (f > fMax) break;
    const p = db[i] ?? -200;
    bins.push({ f, db: p });
    if (p > max) max = p;
  }
  if (!bins.length || !Number.isFinite(max)) return;
  const floor = max - 55;
  const xOf = (f: number) => padL + (f / fMax) * plotW;
  const yOf = (p: number) => padT + ((max - Math.max(floor, p)) / 55) * plotH;

  ctx.strokeStyle = paper ? "#ddd4c6" : "#1c2a23";
  ctx.beginPath();
  ctx.moveTo(padL, padT + 0.5);
  ctx.lineTo(padL + plotW, padT + 0.5);
  ctx.moveTo(padL, padT + plotH + 0.5);
  ctx.lineTo(padL + plotW, padT + plotH + 0.5);
  ctx.stroke();

  for (const mark of [50, 60]) {
    if (mark >= fMax) continue;
    const x = xOf(mark);
    ctx.strokeStyle = paper ? "rgba(225, 90, 82, 0.45)" : "rgba(225, 90, 82, 0.55)";
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.beginPath();
  bins.forEach((bin, i) => {
    const x = xOf(bin.f);
    const y = yOf(bin.db);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.lineWidth = 1;

  ctx.fillStyle = muted;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillText("0", padL, height - 4);
  ctx.textAlign = "right";
  ctx.fillText(`${Math.round(fMax)} Hz`, padL + plotW, height - 4);
  ctx.textAlign = "left";
  ctx.fillText("dB", 6, padT + 10);
}
