import { memo, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requestPng } from "@/lib/ephys/frameBus";
import { useBench, type FilterSettings } from "@/lib/ephys/store";

export const SignalPanel = memo(function SignalPanel({
  collapsed,
  onToggleCollapsed,
  comparisonFilters,
  onComparisonFiltersChange,
}: {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  comparisonFilters?: FilterSettings;
  onComparisonFiltersChange?: (partial: Partial<FilterSettings>) => void;
}) {
  const rec = useBench((s) => s.recording);
  const scaleMode = useBench((s) => s.scaleMode);
  const flatUv = useBench((s) => s.flatUv);
  const gainMul = useBench((s) => s.gainMul);
  const decimation = useBench((s) => s.decimation);
  const antiAlias = useBench((s) => s.antiAlias);
  const removeMean = useBench((s) => s.removeMean);
  const hamming = useBench((s) => s.hamming);
  const bandOn = useBench((s) => s.bandOn);
  const lowHz = useBench((s) => s.lowHz);
  const highHz = useBench((s) => s.highHz);
  const order = useBench((s) => s.order);
  const notch = useBench((s) => s.notch);
  const notchQ = useBench((s) => s.notchQ);
  const outliers = useBench((s) => s.outliers);
  const outlierFactor = useBench((s) => s.outlierFactor);
  const outlierMs = useBench((s) => s.outlierMs);
  const fastScroll = useBench((s) => s.fastScroll);

  const patch = useBench((s) => s.patch);
  const displayHz = rec ? rec.sampleRate / Math.max(1, decimation) : 0;
  const filters: FilterSettings = {
    removeMean,
    hamming,
    bandOn,
    lowHz,
    highHz,
    order,
    notch,
    notchQ,
    outliers,
    outlierFactor,
    outlierMs,
  };

  return (
    <aside className="bench-signal scroll" aria-label="Processing">
      {collapsed ? (
        <button
          type="button"
          className="btn btn-icon m-1"
          aria-label="Expand processing panel"
          onClick={onToggleCollapsed}
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
        </button>
      ) : (
        <div className="flex flex-col gap-3 p-2">
          <div className="flex items-center justify-between">
            <h2 className="font-mono text-xs tracking-widest text-muted">PROCESSING</h2>
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Collapse processing panel"
              onClick={onToggleCollapsed}
            >
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          </div>
          <section className="flex flex-col gap-2">
            <h2 className="font-mono text-xs tracking-widest text-muted">CLOCK</h2>
            {rec && (
              <label className="grid gap-1">
                <span className="text-sm text-muted">Sample rate (Hz)</span>
                <RateField id={rec.id} rate={rec.sampleRate} />
              </label>
            )}
            <p className="text-xs text-muted">
              Only the window on screen is read from the file. A multi-gigabyte CNT stays on disk.
            </p>
            {rec?.kind === "cnt" && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn"
                  aria-pressed={rec.dtype === "int16"}
                  onClick={() => void useBench.getState().setCntBytes(2)}
                >
                  16-bit
                </button>
                <button
                  type="button"
                  className="btn"
                  aria-pressed={rec.dtype === "int32"}
                  onClick={() => void useBench.getState().setCntBytes(4)}
                >
                  32-bit
                </button>
              </div>
            )}
            {rec?.npy && rec.npy.shape.length > 1 && (
              <button
                type="button"
                className="btn"
                onClick={() => void useBench.getState().flipNpy()}
              >
                {rec.npy.timeAxis === 0 ? "Rows are time" : "Columns are time"} — swap
              </button>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-amber"
                checked={fastScroll}
                onChange={(event) => patch({ fastScroll: event.target.checked })}
              />
              Fast scroll (full window per step)
            </label>
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="font-mono text-xs tracking-widest text-muted">AMPLITUDE</h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn"
                aria-pressed={scaleMode === "raw"}
                onClick={() => patch({ scaleMode: "raw" })}
              >
                ADC
              </button>
              <button
                type="button"
                className="btn"
                aria-pressed={scaleMode === "flat"}
                onClick={() => patch({ scaleMode: "flat" })}
              >
                Flat µV
              </button>
              <button
                type="button"
                className="btn"
                aria-pressed={scaleMode === "header"}
                disabled={!rec?.uvPerCount}
                onClick={() => patch({ scaleMode: "header" })}
              >
                Header µV
              </button>
            </div>
            {scaleMode === "flat" && (
              <NumberField
                label="µV per count"
                value={flatUv}
                min={1e-6}
                max={1e6}
                onCommit={(value) => patch({ flatUv: value })}
                hint="0.30518 is the old notebook’s int16 constant."
              />
            )}
            {!rec?.uvPerCount && rec?.kind === "cnt" && (
              <p className="text-xs text-muted">
                Header calibration looked empty or implausible, so ADC counts stay available.
              </p>
            )}
            <label className="grid gap-1">
              <span className="text-sm text-muted">Gain ×{gainMul.toFixed(2)}</span>
              <input
                className="scrub"
                type="range"
                min={0.2}
                max={8}
                step={0.05}
                value={Math.min(8, Math.max(0.2, gainMul))}
                aria-label="Display gain"
                onChange={(event) => useBench.getState().setGainMul(Number(event.target.value))}
              />
            </label>
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="font-mono text-xs tracking-widest text-muted">FILTERS</h2>
            <FilterControls value={filters} onChange={(partial) => patch(partial)} />
          </section>

          {comparisonFilters && onComparisonFiltersChange && (
            <section className="flex flex-col gap-2 border-t border-line pt-3">
              <h2 className="font-mono text-xs tracking-widest text-muted">VIEW B FILTERS</h2>
              <FilterControls value={comparisonFilters} onChange={onComparisonFiltersChange} />
            </section>
          )}

          <section className="flex flex-col gap-2">
            <h2 className="font-mono text-xs tracking-widest text-muted">DOWNSAMPLE</h2>
            <p className="font-mono text-sm tabular-nums text-fg">
              {rec ? `${Math.round(displayHz).toLocaleString()} Hz on screen` : "—"}
            </p>
            <div className="flex flex-wrap gap-2">
              {[1, 4, 10, 20].map((factor) => (
                <button
                  key={factor}
                  type="button"
                  className="btn"
                  aria-pressed={decimation === factor}
                  onClick={() => useBench.getState().setDecimation(factor)}
                >
                  ÷{factor}
                </button>
              ))}
            </div>
            <NumberField
              label="Factor"
              value={decimation}
              min={1}
              max={1000}
              onCommit={(value) => useBench.getState().setDecimation(value)}
            />
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-amber"
                checked={antiAlias}
                onChange={(event) => patch({ antiAlias: event.target.checked })}
              />
              Boxcar before decimation
            </label>
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="font-mono text-xs tracking-widest text-muted">EXPORT</h2>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn" onClick={() => requestPng()}>
                Snapshot PNG
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => useBench.getState().exportMarks()}
              >
                Noisy CSV
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => useBench.getState().exportView()}
              >
                View JSON
              </button>
            </div>
          </section>

          {rec && rec.notes.length > 0 && (
            <section className="flex flex-col gap-1">
              <h2 className="font-mono text-xs tracking-widest text-muted">FILE</h2>
              <ul className="flex flex-col gap-1 text-sm text-muted">
                {rec.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </aside>
  );
});

function FilterControls({
  value,
  onChange,
}: {
  value: FilterSettings;
  onChange: (partial: Partial<FilterSettings>) => void;
}) {
  return (
    <>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-amber"
          checked={value.removeMean}
          onChange={(event) => onChange({ removeMean: event.target.checked })}
        />
        Remove mean in the window
      </label>
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          className="btn"
          onClick={() => onChange({ bandOn: true, lowHz: "1", highHz: "30", order: 4 })}
        >
          1–30 Hz
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => onChange({ notch: value.notch === 50 ? 0 : 50, notchQ: 30 })}
        >
          50 Hz
        </button>
        <button type="button" className="btn" onClick={() => onChange({ hamming: 2 })}>
          Spatial ×2
        </button>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => onChange({ bandOn: false, notch: 0, hamming: 0, outliers: false })}
        >
          Reset
        </button>
      </div>
      <p className="text-xs text-muted">
        Spatial Hamming mixes each channel with its neighbors (23% / 54% / 23%) before the
        Butterworth filter.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {([0, 1, 2] as const).map((passes) => (
          <button
            key={passes}
            type="button"
            className="btn"
            aria-pressed={value.hamming === passes}
            onClick={() => onChange({ hamming: passes })}
          >
            {passes === 0 ? "Spatial off" : passes === 1 ? "Spatial ×1" : "Spatial ×2"}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-amber"
          checked={value.bandOn}
          onChange={(event) => onChange({ bandOn: event.target.checked })}
        />
        Butterworth
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1">
          <span className="text-sm text-muted">Low (Hz)</span>
          <input
            className="field"
            inputMode="decimal"
            value={value.lowHz}
            onChange={(event) => onChange({ lowHz: event.target.value })}
          />
        </label>
        <label className="grid gap-1">
          <span className="text-sm text-muted">High (Hz)</span>
          <input
            className="field"
            inputMode="decimal"
            value={value.highHz}
            onChange={(event) => onChange({ highHz: event.target.value })}
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {([2, 4, 6, 8] as const).map((order) => (
          <button
            key={order}
            type="button"
            className="btn"
            aria-pressed={value.order === order}
            onClick={() => onChange({ order })}
          >
            Order {order}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {([0, 50, 60] as const).map((notch) => (
          <button
            key={notch}
            type="button"
            className="btn"
            aria-pressed={value.notch === notch}
            onClick={() => onChange({ notch })}
          >
            {notch === 0 ? "Notch off" : `${notch} Hz`}
          </button>
        ))}
      </div>
      {value.notch !== 0 && (
        <NumberField
          label="Notch Q"
          value={value.notchQ}
          min={1}
          max={200}
          onCommit={(notchQ) => onChange({ notchQ })}
        />
      )}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-amber"
          checked={value.outliers}
          onChange={(event) => onChange({ outliers: event.target.checked })}
        />
        Blank outlier neighborhoods
      </label>
      {value.outliers && (
        <div className="grid grid-cols-2 gap-2">
          <NumberField
            label="Factor"
            value={value.outlierFactor}
            min={0.2}
            max={20}
            onCommit={(outlierFactor) => onChange({ outlierFactor })}
          />
          <NumberField
            label="Half window (ms)"
            value={value.outlierMs}
            min={0}
            max={5000}
            onCommit={(outlierMs) => onChange({ outlierMs })}
          />
        </div>
      )}
    </>
  );
}

function RateField({ id, rate }: { id: string; rate: number }) {
  const [text, setText] = useState(String(rate));
  useEffect(() => setText(String(rate)), [id, rate]);
  return (
    <input
      className="field"
      inputMode="decimal"
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        const next = Number(text);
        if (next > 0 && next <= 1_000_000) useBench.getState().setSampleRate(next);
        else setText(String(useBench.getState().recording?.sampleRate ?? rate));
      }}
    />
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  onCommit,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
  hint?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <label className="grid gap-1">
      <span className="text-sm text-muted">{label}</span>
      <input
        className="field"
        inputMode="decimal"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          const next = Number(text);
          if (Number.isFinite(next) && next >= min && next <= max) onCommit(next);
          else setText(String(value));
        }}
      />
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}
