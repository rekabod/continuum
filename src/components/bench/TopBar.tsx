import { memo, useRef } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { makeSampleBin, makeSampleCnt, makeSampleNpy } from "@/lib/ephys/samples";
import { useBench } from "@/lib/ephys/store";
import { durationOf, formatClock } from "@/lib/ephys/types";
import type { PointerEvent, KeyboardEvent } from "react";

export const TopBar = memo(function TopBar({
  headerHeight,
  collapsed,
  onToggleCollapsed,
  onResizePointerDown,
  onResizePointerMove,
  onResizePointerUp,
  onResizeBy,
  splitView,
  onToggleSplit,
  isFullscreen,
  onToggleFullscreen,
  fullscreenError,
}: {
  headerHeight: number;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onResizePointerDown: (event: PointerEvent<HTMLDivElement>) => void;
  onResizePointerMove: (event: PointerEvent<HTMLDivElement>) => void;
  onResizePointerUp: (event: PointerEvent<HTMLDivElement>) => void;
  onResizeBy: (amount: number) => void;
  splitView: boolean;
  onToggleSplit: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  fullscreenError: string | null;
}) {
  const rec = useBench((s) => s.recording);
  const busy = useBench((s) => s.busy);
  const error = useBench((s) => s.error);
  const inputRef = useRef<HTMLInputElement>(null);
  const dur = durationOf(rec);

  return (
    <header
      className={`bench-top flex flex-col gap-2 px-2 py-2${collapsed ? " bench-top-collapsed" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <img src="/favicon.svg" alt="" width={28} height={28} />
          <div className="min-w-0">
            <p className="font-mono text-xs tracking-widest text-amber-text">CONTINUUM</p>
            {!collapsed && (
              <h1 className="text-lg leading-tight font-medium">Electrophysiology bench</h1>
            )}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-icon btn-quiet"
          aria-label={collapsed ? "Expand header" : "Collapse header"}
          aria-expanded={!collapsed}
          onClick={onToggleCollapsed}
        >
          {collapsed ? (
            <ChevronDown className="size-8" aria-hidden="true" />
          ) : (
            <ChevronUp className="size-8" aria-hidden="true" />
          )}
        </button>
        <div className={`flex flex-wrap gap-1.5 sm:ml-auto${collapsed ? " hidden" : ""}`}>
          <button
            type="button"
            className="btn btn-quiet"
            aria-pressed={splitView}
            onClick={onToggleSplit}
          >
            {splitView ? "Single view" : "Split view"}
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            aria-pressed={isFullscreen}
            onClick={onToggleFullscreen}
          >
            {isFullscreen ? "Exit fullscreen" : "Fullscreen overview"}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            {busy ? "Reading header" : "Open"}
          </button>
          {!collapsed && (
            <>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => useBench.getState().loadDemo()}
              >
                Demo
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  const file = makeSampleCnt({
                    nChannels: 8,
                    seconds: 6,
                    sampleRate: 2000,
                    name: "sample-8ch.cnt",
                  });
                  void useBench.getState().openFiles([file]);
                }}
              >
                CNT
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  const file = makeSampleBin();
                  void useBench
                    .getState()
                    .openFiles([file])
                    .then(() => {
                      if (!useBench.getState().pending) return;
                      useBench.getState().confirmBinary({
                        nChannels: 8,
                        sampleRate: 2000,
                        dtype: "int16",
                        littleEndian: true,
                        layout: "sample-major",
                        headerBytes: 0,
                      });
                    });
                }}
              >
                BIN
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  const before = useBench.getState().recording?.id;
                  void useBench
                    .getState()
                    .openFiles([makeSampleNpy()])
                    .then(() => {
                      const next = useBench.getState().recording;
                      if (next && next.id !== before && next.kind === "npy")
                        useBench.getState().setSampleRate(2000);
                    });
                }}
              >
                NPY
              </button>
            </>
          )}
          <input
            ref={inputRef}
            className="sr-only"
            type="file"
            accept=".cnt,.bin,.npy,.dat,application/octet-stream"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = "";
              if (files.length) void useBench.getState().openFiles(files);
            }}
          />
        </div>
      </div>
      {!collapsed && rec && (
        <p className="truncate font-mono text-sm text-fg tabular-nums">
          <span className="text-amber-text">{rec.kind.toUpperCase()}</span> {rec.name}
          {" · "}
          {rec.nChannels} ch · {rec.sampleRate.toLocaleString()} Hz · {formatClock(dur)}
          {rec.patient ? ` · ${rec.patient}` : ""}
          {rec.sessionLabel ? ` · ${rec.sessionLabel}` : ""}
          {rec.sessionDate ? ` · ${rec.sessionDate}` : ""}
        </p>
      )}
      {!collapsed && error && (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-3 border border-danger/50 bg-ink-raised px-3 py-2 text-sm"
        >
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" className="btn" onClick={() => useBench.getState().dismissError()}>
            Dismiss
          </button>
        </p>
      )}
      {!collapsed && fullscreenError && (
        <p role="alert" className="border border-danger/50 bg-ink-raised px-3 py-2 text-sm">
          Could not change fullscreen mode: {fullscreenError}
        </p>
      )}
      {!collapsed && (
        <div
          className="bench-top-resize"
          role="separator"
          aria-label="Resize header"
          aria-orientation="horizontal"
          aria-valuemin={20}
          aria-valuemax={100}
          aria-valuenow={headerHeight}
          tabIndex={0}
          onPointerDown={onResizePointerDown}
          onPointerMove={onResizePointerMove}
          onPointerUp={onResizePointerUp}
          onPointerCancel={onResizePointerUp}
          onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              onResizeBy(12);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              onResizeBy(-12);
            }
          }}
        />
      )}
    </header>
  );
});
