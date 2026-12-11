import { memo } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { makeSampleCnt } from "@/lib/ephys/samples";
import { useBench } from "@/lib/ephys/store";
import { parseChannelSpec } from "@/lib/ephys/types";

export const ChannelRail = memo(function ChannelRail({
  collapsed,
  onToggleCollapsed,
}: {
  collapsed: boolean;
  onToggleCollapsed: () => void;
}) {
  const rec = useBench((s) => s.recording);
  const hiddenText = useBench((s) => s.hiddenText);
  const solo = useBench((s) => s.solo);
  const selected = useBench((s) => s.selected);
  if (collapsed) {
    return (
      <aside className="bench-channels flex min-h-0 flex-col">
        <button type="button" className="btn btn-icon m-1" aria-label="Expand channels panel" onClick={onToggleCollapsed}>
          <ChevronRight className="size-4" aria-hidden="true" />
        </button>
      </aside>
    );
  }
  if (!rec) {
    return (
      <aside className="bench-channels flex min-h-0 flex-col">
        <div className="flex items-center justify-between p-2">
          <h2 className="font-mono text-xs tracking-widest text-muted">CHANNELS</h2>
          <button type="button" className="btn btn-icon" aria-label="Collapse channels panel" onClick={onToggleCollapsed}>
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
        </div>
      </aside>
    );
  }

  const hidden = parseChannelSpec(hiddenText, rec.nChannels);
  const wide = rec.nChannels >= 48;

  return (
    <aside className="bench-channels flex min-h-0 flex-col" aria-label="Channels">
      <div className="flex flex-col gap-2 p-2">
        <div className="flex items-center justify-between">
          <h2 className="font-mono text-xs tracking-widest text-muted">CHANNELS</h2>
          <button type="button" className="btn btn-icon" aria-label="Collapse channels panel" onClick={onToggleCollapsed}>
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
        </div>
        <label className="grid gap-1">
          <span className="text-sm text-muted">Hide</span>
          <input
            className="field"
            value={hiddenText}
            placeholder="1-3, 48"
            spellCheck={false}
            aria-describedby="hide-hint"
            onChange={(event) => useBench.getState().setHiddenText(event.target.value)}
          />
          <span id="hide-hint" className="text-xs text-muted">
            1-based, same as the old hidden-channels box. Commas and ranges.
          </span>
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={() => useBench.getState().applyPreset("all")}>
            All
          </button>
          <button type="button" className="btn" disabled={!wide} onClick={() => useBench.getState().applyPreset("thumb1")}>
            Thumb 1
          </button>
          <button type="button" className="btn" disabled={!wide} onClick={() => useBench.getState().applyPreset("thumb2")}>
            Thumb 2
          </button>
          <button type="button" className="btn" onClick={() => useBench.getState().applyPreset("invitro")}>
            In vitro
          </button>
          <button type="button" className="btn" onClick={() => useBench.getState().applyPreset("invivo")}>
            In vivo
          </button>
          <button type="button" className="btn" onClick={() => useBench.getState().applyPreset("both")}>
            Both cuts
          </button>
        </div>
        <p className="text-xs text-muted">
          {wide
            ? "48 channels split the way the converter did: thumb 1 is 1–24, thumb 2 is 25–48. In vitro drops 1–3, in vivo drops the last channel."
            : "Thumb 1 / 2 appear on 48-channel NeuroScan files."}
        </p>
        {!wide && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              const file = makeSampleCnt({
                nChannels: 48,
                seconds: 4,
                sampleRate: 2000,
                name: "sample-48ch.cnt",
              });
              void useBench.getState().openFiles([file]);
            }}
          >
            Load 48-channel CNT
          </button>
        )}
        {solo != null && (
          <button type="button" className="btn" onClick={() => useBench.getState().setSolo(null)}>
            Clear solo {solo + 1}
          </button>
        )}
      </div>
      <ul className="channel-scroll scroll border-t border-line">
        {rec.channelNames.map((name, index) => {
          const isHidden = hidden.has(index);
          const isSolo = solo === index;
          const isSelected = selected === index;
          return (
            <li key={`${rec.id}-${index}`} className="flex border-b border-line">
              <button
                type="button"
                className={`flex h-9 min-w-0 flex-1 items-center gap-2 px-2 text-left text-sm ${
                  isSelected ? "bg-ink-raised text-amber-text" : "text-fg"
                } ${isHidden ? "line-through opacity-50" : ""}`}
                onClick={() => useBench.getState().selectChannel(index)}
              >
                <span className="w-8 shrink-0 font-mono tabular-nums">{index + 1}</span>
                <span className="truncate">{name}</span>
                {rec.bad[index] && <span className="text-xs text-danger">bad</span>}
              </button>
              <button
                type="button"
                className="btn btn-quiet rounded-none border-y-0"
                aria-pressed={isHidden}
                aria-label={isHidden ? `Show channel ${index + 1}` : `Hide channel ${index + 1}`}
                onClick={() => useBench.getState().toggleChannel(index)}
              >
                {isHidden ? "Show" : "Hide"}
              </button>
              <button
                type="button"
                className="btn btn-quiet rounded-none border-y-0 border-l border-line"
                aria-pressed={isSolo}
                aria-label={`Solo channel ${index + 1}`}
                onClick={() => useBench.getState().setSolo(index)}
              >
                Solo
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
});
