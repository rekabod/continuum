import * as Dialog from "@radix-ui/react-dialog";
import { useMemo, useState } from "react";
import { dtypeBytes, type DType, type Layout } from "@/lib/ephys/types";
import { useBench, type PendingBinary } from "@/lib/ephys/store";

const COMMON = [1, 4, 8, 16, 20, 24, 32, 48, 64, 96, 128, 256];

function fits(size: number, header: number, bytes: number, channels: number): number | null {
  const payload = size - Math.max(0, Math.floor(header));
  const frame = channels * bytes;
  if (frame <= 0 || payload < frame * 2) return null;
  if (payload % frame !== 0) return null;
  return payload / frame;
}

export function BinaryDialog() {
  const pending = useBench((s) => s.pending);
  const error = useBench((s) => s.error);
  if (!pending) return null;
  return <BinaryForm key={`${pending.file.name}:${pending.file.size}:${pending.kind}`} pending={pending} error={error} />;
}

function BinaryForm({ pending, error }: { pending: PendingBinary; error: string | null }) {
  const preferred = useBench((s) => s.preferredRate);
  const [channels, setChannels] = useState(pending.kind === "bin" ? "24" : "16");
  const [rate, setRate] = useState(String(preferred || 20000));
  const [dtype, setDtype] = useState<DType>("int16");
  const [little, setLittle] = useState(true);
  const [layout, setLayout] = useState<Layout>("sample-major");
  const [header, setHeader] = useState("0");

  const headerN = Number(header);
  const rateN = Number(rate);
  const bytes = dtypeBytes(dtype);
  const suggestions = useMemo(() => {
    return COMMON.flatMap((n) => {
      const samples = fits(pending.file.size, Number.isFinite(headerN) ? headerN : 0, bytes, n);
      if (samples == null) return [];
      const seconds = rateN > 0 ? samples / rateN : 0;
      return [{ n, samples, seconds }];
    });
  }, [pending.file.size, headerN, bytes, rateN]);

  const submit = () => {
    const nChannels = Number(channels);
    const sampleRate = Number(rate);
    const headerBytes = Number(header);
    useBench.getState().confirmBinary({
      nChannels,
      sampleRate,
      dtype,
      littleEndian: little,
      layout,
      headerBytes: Number.isFinite(headerBytes) ? headerBytes : 0,
    });
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) useBench.getState().dismissPending();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/80" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-[min(36rem,calc(100vw-1.5rem))] -translate-x-1/2 -translate-y-1/2 overflow-auto border border-line bg-panel p-4 text-fg shadow-none">
          <Dialog.Title className="text-lg font-medium">
            {pending.kind === "bin" ? "BIN layout" : "DAT layout"}
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-muted">
            {pending.file.name} · {pending.file.size.toLocaleString()} bytes. Raw files do not store a channel count.
            Converter BIN parts are int16, little-endian, and sample-major — one row of every channel per time point.
          </Dialog.Description>

          <form
            className="mt-4 flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <label className="grid gap-1">
              <span className="text-sm text-muted">Channels</span>
              <input
                className="field"
                inputMode="numeric"
                value={channels}
                required
                onChange={(event) => setChannels(event.target.value)}
              />
            </label>
            {suggestions.length > 0 && (
              <div className="flex flex-col gap-2">
                <p className="text-xs text-muted">Counts that divide this file evenly</p>
                <div className="flex flex-wrap gap-2">
                  {suggestions.map((guess) => (
                    <button
                      key={guess.n}
                      type="button"
                      className="btn"
                      aria-pressed={Number(channels) === guess.n}
                      onClick={() => setChannels(String(guess.n))}
                    >
                      {guess.n} ch · {formatSeconds(guess.seconds)}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <label className="grid gap-1">
              <span className="text-sm text-muted">Sample rate (Hz)</span>
              <input className="field" inputMode="decimal" value={rate} onChange={(event) => setRate(event.target.value)} />
            </label>
            <div className="flex flex-wrap gap-2">
              {(["int16", "int32", "float32", "float64", "uint16"] as const).map((item) => (
                <button key={item} type="button" className="btn" aria-pressed={dtype === item} onClick={() => setDtype(item)}>
                  {item}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn" aria-pressed={little} onClick={() => setLittle(true)}>
                Little-endian
              </button>
              <button type="button" className="btn" aria-pressed={!little} onClick={() => setLittle(false)}>
                Big-endian
              </button>
              <button
                type="button"
                className="btn"
                aria-pressed={layout === "sample-major"}
                onClick={() => setLayout("sample-major")}
              >
                Sample-major
              </button>
              <button
                type="button"
                className="btn"
                aria-pressed={layout === "channel-major"}
                onClick={() => setLayout("channel-major")}
              >
                Channel-major
              </button>
            </div>
            <label className="grid gap-1">
              <span className="text-sm text-muted">Header bytes to skip</span>
              <input className="field" inputMode="numeric" value={header} onChange={(event) => setHeader(event.target.value)} />
            </label>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <button type="submit" className="btn">
                Open sweep
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => useBench.getState().dismissPending()}>
                Cancel
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function formatSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  if (seconds < 90) return `${seconds.toFixed(1)} s`;
  const minutes = seconds / 60;
  if (minutes < 90) return `${minutes.toFixed(1)} min`;
  return `${(minutes / 60).toFixed(2)} h`;
}
