import type { Frame } from "./types.ts";

type Listener = (frame: Frame | null) => void;

let current: Frame | null = null;
const listeners = new Set<Listener>();

export function publishFrame(frame: Frame | null) {
  current = frame;
  for (const listener of listeners) listener(frame);
}

export function getFrame(): Frame | null {
  return current;
}

export function subscribeFrame(listener: Listener): () => void {
  listeners.add(listener);
  listener(current);
  return () => listeners.delete(listener);
}

let exportPng: (() => void) | null = null;

export function registerPngExporter(fn: () => void): () => void {
  exportPng = fn;
  return () => {
    if (exportPng === fn) exportPng = null;
  };
}

export function requestPng() {
  exportPng?.();
}
