import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { durationOf } from "@/lib/ephys/types";
import { useBench, type FilterSettings } from "@/lib/ephys/store";
import { BinaryDialog } from "./BinaryDialog";
import { ChannelRail } from "./ChannelRail";
import { SignalPanel } from "./SignalPanel";
import { TopBar } from "./TopBar";
import { TraceStage } from "./TraceStage";
import { SweepProvider } from "./useSweep";

export function Bench() {
  return <BenchShell />;
}

function BenchShell() {
  const [dragging, setDragging] = useState(false);
  const [splitView, setSplitView] = useState(false);
  const [comparisonFilters, setComparisonFilters] = useState<FilterSettings | null>(null);
  const [channelsCollapsed, setChannelsCollapsed] = useState(false);
  const [signalCollapsed, setSignalCollapsed] = useState(false);
  const [headerCollapsed, setHeaderCollapsed] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(104);
  const expandedHeaderHeight = useRef(104);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState<string | null>(null);
  const viewsRef = useRef<HTMLDivElement>(null);

  const toggleHeader = () => {
    if (headerCollapsed) {
      setHeaderHeight(expandedHeaderHeight.current);
      setHeaderCollapsed(false);
    } else {
      expandedHeaderHeight.current = headerHeight;
      setHeaderHeight(56);
      setHeaderCollapsed(true);
    }
  };

  const resizeHeader = (event: PointerEvent<HTMLDivElement>) => {
    const header = event.currentTarget.parentElement;
    if (!header) return;
    const next = Math.max(72, Math.min(280, event.clientY - header.getBoundingClientRect().top));
    setHeaderHeight(next);
    expandedHeaderHeight.current = next;
  };

  useEffect(() => {
    useBench.getState().boot();
  }, []);

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(document.fullscreenElement === viewsRef.current);
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => document.removeEventListener("fullscreenchange", updateFullscreen);
  }, []);

  useEffect(() => {
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const bench = useBench.getState();
      if (!bench.playing) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const dur = durationOf(bench.recording);
      const win = Math.min(bench.windowSec, Math.max(dur, 0.05));
      const max = Math.max(0, dur - win);
      const next = bench.startSec + dt * bench.playSpeed;
      if (next >= max - 1e-4) {
        bench.setStart(max);
        bench.setPlaying(false);
        return;
      }
      bench.setStart(next);
      raf = requestAnimationFrame(tick);
    };
    const stop = useBench.subscribe((state, prev) => {
      if (state.playing && !prev.playing) {
        last = performance.now();
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(tick);
      }
      if (!state.playing && prev.playing) cancelAnimationFrame(raf);
    });
    if (useBench.getState().playing) raf = requestAnimationFrame(tick);
    return () => {
      stop();
      cancelAnimationFrame(raf);
    };
  }, []);

  const toggleSplitView = () => {
    if (splitView) {
      setSplitView(false);
      return;
    }
    const state = useBench.getState();
    setComparisonFilters({
      removeMean: state.removeMean,
      hamming: state.hamming,
      bandOn: state.bandOn,
      lowHz: state.lowHz,
      highHz: state.highHz,
      order: state.order,
      notch: state.notch,
      notchQ: state.notchQ,
      outliers: state.outliers,
      outlierFactor: state.outlierFactor,
      outlierMs: state.outlierMs,
    });
    setSplitView(true);
  };

  const toggleFullscreen = async () => {
    setFullscreenError(null);
    const views = viewsRef.current;
    if (!views) return;
    try {
      if (document.fullscreenElement === views) {
        await document.exitFullscreen();
      } else {
        if (document.fullscreenElement) await document.exitFullscreen();
        await views.requestFullscreen();
      }
    } catch (error) {
      setFullscreenError(
        error instanceof Error ? error.message : "The browser rejected the request.",
      );
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, select, button, a"))
        return;
      const bench = useBench.getState();
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        bench.nudge(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        bench.nudge(1);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        bench.nudgeGain(1);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        bench.nudgeGain(-1);
      } else if (event.key === " ") {
        event.preventDefault();
        bench.setPlaying(!bench.playing);
      } else if (event.key === "Home") {
        bench.setStart(0);
      } else if (event.key === "End") {
        const dur = durationOf(bench.recording);
        bench.setStart(Math.max(0, dur - bench.windowSec));
      } else if (event.key === "m" || event.key === "M") {
        bench.setMarkMode(!bench.markMode);
      } else if (event.key === "[") {
        bench.setWindow(bench.windowSec / 1.25);
      } else if (event.key === "]") {
        bench.setWindow(bench.windowSec * 1.25);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const over = (event: DragEvent) => {
      if (![...(event.dataTransfer?.types ?? [])].includes("Files")) return;
      event.preventDefault();
      setDragging(true);
    };
    const leave = (event: DragEvent) => {
      if (event.relatedTarget == null) setDragging(false);
    };
    const drop = (event: DragEvent) => {
      if (![...(event.dataTransfer?.types ?? [])].includes("Files")) return;
      event.preventDefault();
      setDragging(false);
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length) void useBench.getState().openFiles(files);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);

  return (
    <main
      className={`bench${channelsCollapsed ? " channels-collapsed" : ""}${signalCollapsed ? " signal-collapsed" : ""}`}
      style={{ "--bench-header-height": `${headerHeight}px` } as CSSProperties}
    >
      <TopBar
        headerHeight={headerHeight}
        collapsed={headerCollapsed}
        onToggleCollapsed={toggleHeader}
        onResizePointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          resizeHeader(event);
        }}
        onResizePointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) resizeHeader(event);
        }}
        onResizePointerUp={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onResizeBy={(amount) => {
          const next = Math.max(72, Math.min(280, headerHeight + amount));
          setHeaderHeight(next);
          expandedHeaderHeight.current = next;
        }}
        splitView={splitView}
        onToggleSplit={toggleSplitView}
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => void toggleFullscreen()}
        fullscreenError={fullscreenError}
      />
      <ChannelRail
        collapsed={channelsCollapsed}
        onToggleCollapsed={() => setChannelsCollapsed((value) => !value)}
      />
      <div ref={viewsRef} className={`bench-views${splitView ? " bench-views-split" : ""}`}>
        {splitView && comparisonFilters ? (
          <>
            <SweepProvider>
              <TraceStage
                label="VIEW A · REFERENCE"
                isFullscreen={isFullscreen}
                onToggleFullscreen={() => void toggleFullscreen()}
              />
            </SweepProvider>
            <SweepProvider filters={comparisonFilters} reportWarning={false}>
              <TraceStage
                label="VIEW B · COMPARISON"
                filters={comparisonFilters}
                showControls={false}
              />
            </SweepProvider>
          </>
        ) : (
          <SweepProvider>
            <TraceStage
              isFullscreen={isFullscreen}
              onToggleFullscreen={() => void toggleFullscreen()}
            />
          </SweepProvider>
        )}
      </div>
      <SignalPanel
        collapsed={signalCollapsed}
        onToggleCollapsed={() => setSignalCollapsed((value) => !value)}
        comparisonFilters={splitView ? (comparisonFilters ?? undefined) : undefined}
        onComparisonFiltersChange={(partial) =>
          setComparisonFilters((current) => (current ? { ...current, ...partial } : current))
        }
      />
      <BinaryDialog />
      {dragging && (
        <div className="pointer-events-none fixed inset-3 z-30 flex items-center justify-center border-2 border-dashed border-amber bg-ink/80">
          <p className="text-lg font-medium text-fg">Drop a .cnt, .bin, .npy, or .dat</p>
        </div>
      )}
    </main>
  );
}
