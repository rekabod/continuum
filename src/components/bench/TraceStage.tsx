import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  Pause,
  Play,
  Plus,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { registerPngExporter } from "@/lib/ephys/frameBus";
import { useBench, type FilterSettings } from "@/lib/ephys/store";
import { durationOf, formatClock } from "@/lib/ephys/types";
import { drawSpectrum, drawSweep, type Geom } from "./draw";
import { useSweepFrame } from "./useSweep";

export function TraceStage({
  label,
  filters,
  showControls = true,
  isFullscreen = false,
  onToggleFullscreen,
}: {
  label?: string;
  filters?: FilterSettings;
  showControls?: boolean;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
} = {}) {
  const { frame, reading, warning } = useSweepFrame();
  const rec = useBench((s) => s.recording);
  const startSec = useBench((s) => s.startSec);
  const windowSec = useBench((s) => s.windowSec);
  const gainMul = useBench((s) => s.gainMul);
  const monochrome = useBench((s) => s.monochrome);
  const marks = useBench((s) => s.marks);
  const pendingMark = useBench((s) => s.pendingMark);
  const markMode = useBench((s) => s.markMode);
  const playing = useBench((s) => s.playing);
  const playSpeed = useBench((s) => s.playSpeed);
  const selected = useBench((s) => s.selected);
  const bandOn = useBench((s) => s.bandOn);
  const lowHz = useBench((s) => s.lowHz);
  const highHz = useBench((s) => s.highHz);
  const notch = useBench((s) => s.notch);
  const hamming = useBench((s) => s.hamming);
  const removeMean = useBench((s) => s.removeMean);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const specRef = useRef<HTMLCanvasElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const geomRef = useRef<Geom | null>(null);
  const dragRef = useRef<{ x: number; origin: number; moved: boolean } | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [layout, setLayout] = useState(0);
  const [showSpectrum, setShowSpectrum] = useState(true);

  const frameRef = useRef(frame);
  frameRef.current = frame;

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const plot = plotRef.current;
    if (!canvas || !plot) return;
    const w = plot.clientWidth;
    const h = plot.clientHeight;
    if (w < 2 || h < 2) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!frame || !rec) {
      ctx.fillStyle = monochrome ? "#f3efe6" : "#070a08";
      ctx.fillRect(0, 0, w, h);
      geomRef.current = null;
      return;
    }
    geomRef.current = drawSweep(ctx, {
      frame,
      names: rec.channelNames,
      bad: rec.bad,
      selected,
      gain: gainMul,
      monochrome,
      marks,
      pendingMark,
      eventTimes: rec.events.map((event) => event.sample / rec.sampleRate),
      hover,
      width: w,
      height: h,
    });
  }, [frame, rec, selected, gainMul, monochrome, marks, pendingMark, hover, layout]);

  useLayoutEffect(() => {
    const canvas = specRef.current;
    if (!canvas || !showSpectrum) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w < 2 || h < 2) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const lane = frame?.channels.indexOf(selected) ?? -1;
    const trace = lane >= 0 ? (frame?.traces[lane] ?? null) : null;
    drawSpectrum(ctx, w, h, trace, frame?.fs ?? 0, monochrome);
  }, [frame, selected, monochrome, showSpectrum, layout]);

  useEffect(() => {
    const plot = plotRef.current;
    const spec = specRef.current;
    if (!plot && !spec) return;
    const observer = new ResizeObserver(() => setLayout((n) => n + 1));
    if (plot) observer.observe(plot);
    if (spec) observer.observe(spec);
    return () => observer.disconnect();
  }, [showSpectrum]);

  useEffect(() => {
    const plot = plotRef.current;
    if (!plot) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const bench = useBench.getState();
      if (bench.playing) bench.setPlaying(false);
      if (event.shiftKey) bench.setWindow(bench.windowSec * (event.deltaY > 0 ? 1.2 : 1 / 1.2));
      else if (event.altKey || event.ctrlKey || event.metaKey)
        bench.nudgeGain(event.deltaY > 0 ? -1 : 1);
      else {
        const step =
          (bench.fastScroll ? bench.windowSec : bench.windowSec * 0.15) *
          Math.sign(event.deltaY || 1);
        bench.setStart(bench.startSec + step);
      }
    };
    plot.addEventListener("wheel", onWheel, { passive: false });
    return () => plot.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    if (!showControls) return;
    return registerPngExporter(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.toBlob((blob) => {
        if (!blob) return;
        const bench = useBench.getState();
        const stem = (bench.recording?.name ?? "sweep").replace(/\.[^.]+$/, "");
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${stem}_${bench.startSec.toFixed(2)}s.png`;
        link.click();
        URL.revokeObjectURL(url);
      });
    });
  }, [showControls]);

  const dur = durationOf(rec);
  const maxStart = Math.max(0, dur - Math.min(windowSec, dur));
  const summary = filterSummary(
    filters ?? {
      bandOn,
      lowHz,
      highHz,
      notch,
      hamming,
      removeMean,
    },
  );

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const bench = useBench.getState();
    if (bench.playing) bench.setPlaying(false);
    dragRef.current = { x: event.clientX, origin: bench.startSec, moved: false };
  };

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    setHover({ x, y });
    const drag = dragRef.current;
    if (!drag) return;
    const dx = event.clientX - drag.x;
    if (Math.abs(dx) > 4) drag.moved = true;
    const geom = geomRef.current;
    if (!geom || geom.plotW <= 0) return;
    const bench = useBench.getState();
    bench.setStart(drag.origin - (dx / geom.plotW) * bench.windowSec);
  };

  const onPointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.moved) return;
    const geom = geomRef.current;
    const shown = frameRef.current;
    if (!geom || !shown?.traces[0]) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    if (y < geom.plotT || y > geom.plotT + geom.plotH || geom.laneH <= 0) return;
    const lane = Math.min(
      shown.channels.length - 1,
      Math.max(0, Math.floor((y - geom.plotT) / geom.laneH)),
    );
    const ch = shown.channels[lane];
    if (ch == null) return;
    const bench = useBench.getState();
    bench.selectChannel(ch);
    if (!bench.markMode || x < geom.plotL || x > geom.plotL + geom.plotW) return;
    const frac = (x - geom.plotL) / geom.plotW;
    const n = shown.traces[0].length;
    bench.addMarkPoint(shown.t0 + frac * n * shown.dt);
  };

  return (
    <section className="bench-stage" aria-label="Sweep">
      {label && (
        <div className="flex items-center justify-between border-b border-line px-2 py-1">
          <h2 className="font-mono text-xs tracking-widest text-muted">{label}</h2>
          <span className="font-mono text-xs text-amber-text">{summary || "No filters"}</span>
        </div>
      )}
      <div
        ref={plotRef}
        className={`plot-frame relative ${monochrome ? "bg-paper" : "bg-scope"} ${markMode ? "cursor-crosshair" : "cursor-ew-resize"}`}
      >
        <canvas
          ref={canvasRef}
          className="h-full w-full touch-none"
          aria-label={
            rec
              ? `${rec.name}, ${rec.nChannels} channels, window starting at ${formatClock(startSec)}`
              : "Waveform display"
          }
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={() => {
            if (!dragRef.current) setHover(null);
          }}
        />
        {reading && (
          <p className="pointer-events-none absolute top-2 left-2 bg-ink/80 px-2 py-1 font-mono text-xs text-amber-text">
            Reading window
          </p>
        )}
      </div>

      {showControls && (
        <div className="border-t border-line px-2 pt-1">
          <div className="relative h-2">
            <div className="absolute inset-0 bg-ink-raised" />
            {dur > 0 && (
              <div
                className="absolute inset-y-0 bg-amber/35"
                style={{
                  left: `${(startSec / dur) * 100}%`,
                  width: `${(Math.min(windowSec, dur) / dur) * 100}%`,
                }}
              />
            )}
            {rec?.events.map((event) => (
              <span
                key={`${event.sample}-${event.code}`}
                className="absolute top-0 h-full w-px bg-amber"
                style={{ left: `${(event.sample / rec.sampleRate / Math.max(dur, 1e-6)) * 100}%` }}
              />
            ))}
            {marks.map((mark) => (
              <span
                key={mark.id}
                className="absolute top-0 h-full bg-danger/70"
                style={{
                  left: `${(mark.t0 / Math.max(dur, 1e-6)) * 100}%`,
                  width: `${Math.max(0.4, ((mark.t1 - mark.t0) / Math.max(dur, 1e-6)) * 100)}%`,
                }}
              />
            ))}
          </div>
          <input
            className="scrub"
            type="range"
            min={0}
            max={maxStart}
            step={Math.min(0.05, Math.max(0.001, dur / 4000))}
            value={Math.min(startSec, maxStart)}
            aria-label="Position in recording"
            disabled={!rec || dur <= 0}
            onChange={(event) => {
              const bench = useBench.getState();
              if (bench.playing) bench.setPlaying(false);
              bench.setStart(Number(event.target.value));
            }}
          />
        </div>
      )}

      {showControls && (
        <div className="bench-transport-row flex items-center gap-1.5 px-2 pb-2">
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Jump to start"
            onClick={() => useBench.getState().setStart(0)}
          >
            <SkipBack className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Scroll backward"
            onClick={() => useBench.getState().nudge(-1)}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-pressed={playing}
            aria-label={playing ? "Pause" : "Play"}
            onClick={() => useBench.getState().setPlaying(!playing)}
          >
            {playing ? (
              <Pause className="size-4" aria-hidden="true" />
            ) : (
              <Play className="size-4" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Scroll forward"
            onClick={() => useBench.getState().nudge(1)}
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Jump to end"
            onClick={() => useBench.getState().setStart(maxStart)}
          >
            <SkipForward className="size-4" aria-hidden="true" />
          </button>
          <p className="shrink-0 whitespace-nowrap font-mono text-sm text-fg tabular-nums">
            {formatClock(startSec)} – {formatClock(Math.min(dur, startSec + windowSec))}
            <span className="text-muted"> / {formatClock(dur)}</span>
          </p>
          <span className="bench-control-separator" aria-hidden="true" />
          {[1, 2, 5, 10, 30].map((sec) => (
            <button
              key={sec}
              type="button"
              className="btn shrink-0"
              aria-pressed={Math.abs(windowSec - sec) < 0.05}
              onClick={() => useBench.getState().setWindow(sec)}
            >
              {sec}s
            </button>
          ))}
          <span className="bench-control-separator" aria-hidden="true" />
          {[0.5, 1, 2, 4, 8].map((speed) => (
            <button
              key={speed}
              type="button"
              className="btn shrink-0"
              aria-pressed={playSpeed === speed}
              onClick={() => useBench.getState().patch({ playSpeed: speed })}
            >
              {speed === 0.5 ? "0.5×" : `${speed}×`}
            </button>
          ))}
          <span className="bench-control-separator" aria-hidden="true" />
          <button
            type="button"
            className="btn shrink-0"
            aria-pressed={markMode}
            onClick={() => useBench.getState().setMarkMode(!markMode)}
          >
            {pendingMark != null ? "Mark end" : "Mark noise"}
          </button>
          <button
            type="button"
            className="btn btn-quiet shrink-0"
            aria-pressed={!monochrome}
            onClick={() => useBench.getState().patch({ monochrome: !monochrome })}
          >
            {monochrome ? "Color" : "Ink"}
          </button>
          <button
            type="button"
            className="btn btn-quiet shrink-0"
            onClick={() => setShowSpectrum((open) => !open)}
            aria-pressed={showSpectrum}
          >
            Spectrum
          </button>
          {isFullscreen && onToggleFullscreen && (
            <button type="button" className="btn shrink-0" onClick={onToggleFullscreen}>
              Exit fullscreen
            </button>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Decrease gain"
              onClick={() => useBench.getState().nudgeGain(-1)}
            >
              <Minus className="size-4" aria-hidden="true" />
            </button>
            <span className="w-14 text-center font-mono text-sm tabular-nums">
              ×{gainMul.toFixed(2)}
            </span>
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Increase gain"
              onClick={() => useBench.getState().nudgeGain(1)}
            >
              <Plus className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {summary && !label && (
        <p className="px-2 pb-1 font-mono text-xs text-amber-text">{summary}</p>
      )}

      {warning && (
        <p
          className="mx-2 mb-2 border border-line bg-panel px-2 py-1 text-sm text-fg"
          role="status"
        >
          {warning}
        </p>
      )}

      {showControls && marks.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-2 pb-2">
          {marks.map((mark) => (
            <li key={mark.id}>
              <button
                type="button"
                className="btn"
                onClick={() => useBench.getState().removeMark(mark.id)}
              >
                {formatClock(mark.t0)}–{formatClock(mark.t1)} remove
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => useBench.getState().clearMarks()}
            >
              Clear marks
            </button>
          </li>
        </ul>
      )}

      {showSpectrum && (
        <div className={`h-24 border-t border-line ${monochrome ? "bg-paper" : "bg-scope"}`}>
          <canvas
            ref={specRef}
            className="h-full w-full"
            aria-label="Power spectrum of the selected channel"
          />
        </div>
      )}

      {showControls && (
        <p className="px-2 py-1 text-xs text-muted">
          Drag or scroll the sweep. Shift-scroll changes the window, alt-scroll the gain. Arrows
          move, up and down scale, space plays, M marks a noisy span.
        </p>
      )}
    </section>
  );
}

function filterSummary(input: {
  bandOn: boolean;
  lowHz: string;
  highHz: string;
  notch: 0 | 50 | 60;
  hamming: 0 | 1 | 2;
  removeMean: boolean;
}): string {
  const parts: string[] = [];
  if (input.removeMean) parts.push("mean removed");
  if (input.hamming === 1) parts.push("Spatial Hamming");
  if (input.hamming === 2) parts.push("Spatial Hamming ×2");
  if (input.bandOn) {
    const lo = input.lowHz.trim();
    const hi = input.highHz.trim();
    if (lo && hi) parts.push(`${lo}–${hi} Hz`);
    else if (hi) parts.push(`lowpass ${hi} Hz`);
    else if (lo) parts.push(`highpass ${lo} Hz`);
    else parts.push("band on");
  }
  if (input.notch) parts.push(`notch ${input.notch} Hz`);
  return parts.join(" · ");
}
