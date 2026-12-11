import { dtypeBytes, type CntEvent, type DType, type Layout, type Recording } from "./types.ts";

const CNT_NCHAN = 370;
const CNT_RATE = 376;
const CNT_EVENT = 886;
const CNT_SETUP = 900;
const CNT_ELECT = 75;

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toLowerCase() : "";
}

function sanitize(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) {
    if (b === 0) break;
    if (b >= 32 && b < 127) s += String.fromCharCode(b);
  }
  return s.trim();
}

function readAscii(view: DataView, offset: number, len: number): string {
  const bytes = new Uint8Array(view.buffer, view.byteOffset + offset, len);
  return sanitize(bytes);
}

async function readSlice(file: File, start: number, len: number): Promise<ArrayBuffer> {
  const end = Math.min(file.size, start + len);
  return file.slice(start, end).arrayBuffer();
}

function fileId(file: File, salt: string): string {
  return `${file.name}:${file.size}:${file.lastModified}:${salt}`;
}

export function sniffKind(file: File): "cnt" | "bin" | "npy" | "dat" | null {
  const ext = extOf(file.name);
  if (ext === "cnt" || ext === "bin" || ext === "npy" || ext === "dat") return ext;
  return null;
}

interface CntHeader {
  nChannels: number;
  sampleRate: number;
  dataOffset: number;
  dataEnd: number;
  sampleBytes: 2 | 4;
  names: string[];
  baselines: number[];
  uvPerCount: number[] | null;
  bad: boolean[];
  patient: string;
  sessionLabel: string;
  sessionDate: string;
  events: CntEvent[];
  notes: string[];
}

function plausibleScale(v: number): boolean {
  return Number.isFinite(v) && Math.abs(v) > 1e-4 && Math.abs(v) < 1e3;
}

export async function parseCnt(file: File, forceBytes?: 2 | 4): Promise<Recording> {
  if (file.size < CNT_SETUP + 2) {
    throw new Error("File is too small to be a NeuroScan continuous recording.");
  }
  const headBuf = await readSlice(file, 0, Math.min(file.size, 4096));
  const head = new Uint8Array(headBuf);
  const magic = String.fromCharCode(head[0] ?? 0, head[1] ?? 0, head[2] ?? 0, head[3] ?? 0);
  if (magic === "RIFF") {
    throw new Error("This .cnt is an EEP/RIFF file, not a NeuroScan SETUP continuous file.");
  }
  const view = new DataView(headBuf);
  const nChannels = view.getUint16(CNT_NCHAN, true);
  const sampleRate = view.getUint16(CNT_RATE, true);
  if (nChannels < 1 || nChannels > 1024 || sampleRate < 1 || sampleRate > 100000) {
    throw new Error(
      `Header does not look like NeuroScan CNT (channels ${nChannels}, rate ${sampleRate}).`,
    );
  }
  const dataOffset = CNT_SETUP + CNT_ELECT * nChannels;
  if (dataOffset >= file.size) {
    throw new Error(`Channel block ends at byte ${dataOffset}, past the end of the file.`);
  }
  let eventPos = 0;
  if (headBuf.byteLength >= CNT_EVENT + 4) {
    eventPos = view.getInt32(CNT_EVENT, true);
  }
  let dataEnd = file.size;
  if (eventPos > dataOffset && eventPos <= file.size) dataEnd = eventPos;

  const payload = dataEnd - dataOffset;
  const frame16 = nChannels * 2;
  const frame32 = nChannels * 4;
  const ok16 = payload > 0 && payload % frame16 === 0;
  const ok32 = payload > 0 && payload % frame32 === 0;
  let sampleBytes: 2 | 4;
  if (forceBytes) sampleBytes = forceBytes;
  else if (ok16) sampleBytes = 2;
  else if (ok32) sampleBytes = 4;
  else sampleBytes = 2;

  const frame = nChannels * sampleBytes;
  const nSamples = Math.floor(payload / frame);
  if (nSamples < 2) {
    throw new Error("No sample frames found after the channel block.");
  }

  const electLen = CNT_ELECT * nChannels;
  const electBuf =
    dataOffset <= headBuf.byteLength ? headBuf.slice(CNT_SETUP, dataOffset) : await readSlice(file, CNT_SETUP, electLen);
  const elect = new DataView(electBuf);
  const names: string[] = [];
  const baselines: number[] = [];
  const scales: number[] = [];
  const bad: boolean[] = [];
  let sane = 0;
  for (let ch = 0; ch < nChannels; ch++) {
    const base = ch * CNT_ELECT;
    const name = readAscii(elect, base, 10);
    names.push(name || `Ch ${ch + 1}`);
    bad.push(elect.getUint8(base + 14) !== 0);
    baselines.push(elect.byteLength >= base + 49 ? elect.getInt16(base + 47, true) : 0);
    const sensitivity = elect.byteLength >= base + 63 ? elect.getFloat32(base + 59, true) : 0;
    const cal = elect.byteLength >= base + 75 ? elect.getFloat32(base + 71, true) : 0;
    const uv = (cal * sensitivity) / 204.8;
    scales.push(uv);
    if (plausibleScale(uv)) sane += 1;
  }
  const uvPerCount = sane >= Math.max(1, Math.ceil(nChannels * 0.5)) ? scales : null;

  const patient = readAscii(view, 121, 20);
  const sessionLabel = readAscii(view, 205, 20);
  const date = readAscii(view, 225, 10);
  const time = readAscii(view, 235, 12);
  const sessionDate = [date, time].filter(Boolean).join(" ");

  const events = await readCntEvents(file, eventPos, nChannels, sampleBytes, nSamples);
  const notes = [
    `NeuroScan CNT · data starts at byte ${dataOffset.toLocaleString()}`,
    `${sampleBytes * 8}-bit little-endian, multiplexed sample × channel`,
    events.length ? `${events.length} header events` : "No usable event table",
    uvPerCount ? "Per-channel header calibration looks usable" : "Header calibration missing or implausible — showing ADC counts unless you apply a flat µV scale",
  ];
  if (payload % frame !== 0) {
    notes.push(`Trimmed ${payload % frame} trailing bytes that did not fill a frame.`);
  }

  const header: CntHeader = {
    nChannels,
    sampleRate,
    dataOffset,
    dataEnd,
    sampleBytes,
    names,
    baselines,
    uvPerCount,
    bad,
    patient,
    sessionLabel,
    sessionDate,
    events,
    notes,
  };
  return recordingFromCntHeader(file, header);
}

function recordingFromCntHeader(file: File, h: CntHeader): Recording {
  const nSamples = Math.floor((h.dataEnd - h.dataOffset) / (h.nChannels * h.sampleBytes));
  return {
    id: fileId(file, `cnt${h.sampleBytes}`),
    name: file.name,
    kind: "cnt",
    nChannels: h.nChannels,
    sampleRate: h.sampleRate,
    nSamples,
    channelNames: h.names,
    uvPerCount: h.uvPerCount,
    baselines: h.baselines,
    bad: h.bad,
    dataOffset: h.dataOffset,
    dtype: h.sampleBytes === 4 ? "int32" : "int16",
    littleEndian: true,
    strideSample: h.nChannels,
    strideChannel: 1,
    file,
    memory: null,
    sessionLabel: h.sessionLabel,
    sessionDate: h.sessionDate,
    patient: h.patient,
    events: h.events,
    notes: h.notes,
  };
}

async function readCntEvents(
  file: File,
  eventPos: number,
  nChannels: number,
  sampleBytes: number,
  nSamples: number,
): Promise<CntEvent[]> {
  if (eventPos < 900 || eventPos + 9 >= file.size) return [];
  const buf = await readSlice(file, eventPos, Math.min(file.size - eventPos, 9 + 64));
  if (buf.byteLength < 9) return [];
  const view = new DataView(buf);
  const eventType = view.getUint8(0);
  const eventSize = view.getInt32(1, true);
  if (eventSize <= 0 || eventSize > file.size) return [];
  const stride = eventType === 1 ? 8 : eventType === 2 || eventType === 3 ? 19 : 0;
  if (!stride || eventSize % stride !== 0) return [];
  const count = eventSize / stride;
  if (count > 20000) return [];
  const table = await readSlice(file, eventPos + 9, count * stride);
  const tv = new DataView(table);
  const dataStart = CNT_SETUP + CNT_ELECT * nChannels;
  const bytesPerFrame = nChannels * sampleBytes;
  const asBytes: CntEvent[] = [];
  const asSamples: CntEvent[] = [];
  for (let i = 0; i < count; i++) {
    const base = i * stride;
    if (base + 8 > tv.byteLength) break;
    const code = tv.getUint16(base, true);
    const offset = tv.getInt32(base + 4, true);
    const sampleFromBytes = Math.floor((offset - dataStart) / bytesPerFrame);
    asBytes.push({ sample: sampleFromBytes, code });
    asSamples.push({ sample: offset, code });
  }
  const inside = (ev: CntEvent[]) => ev.filter((e) => e.sample >= 0 && e.sample < nSamples).length;
  const chosen = inside(asBytes) >= inside(asSamples) ? asBytes : asSamples;
  return chosen.filter((e) => e.sample >= 0 && e.sample < nSamples);
}

export interface NpyInfo {
  dataOffset: number;
  descr: string;
  fortran: boolean;
  shape: number[];
  dtype: DType;
  littleEndian: boolean;
}

export async function sniffNpy(file: File): Promise<NpyInfo> {
  const buf = await readSlice(file, 0, Math.min(file.size, 65536 + 16));
  return parseNpyHeader(buf);
}

export function parseNpyHeader(buf: ArrayBuffer): NpyInfo {
  const u8 = new Uint8Array(buf);
  const magic = [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59];
  if (u8.length < 12 || magic.some((b, i) => u8[i] !== b)) {
    throw new Error("Not a NumPy .npy file (missing magic header).");
  }
  const major = u8[6];
  const view = new DataView(buf);
  let headerLen = 0;
  let headerStart = 0;
  if (major === 1) {
    headerLen = view.getUint16(8, true);
    headerStart = 10;
  } else if (major === 2 || major === 3) {
    headerLen = view.getUint32(8, true);
    headerStart = 12;
  } else {
    throw new Error(`Unsupported .npy version ${major}.`);
  }
  if (headerStart + headerLen > u8.length) {
    throw new Error("NPY header is longer than the bytes that were read.");
  }
  const text = new TextDecoder("latin1").decode(u8.subarray(headerStart, headerStart + headerLen));
  const descrM = /'descr':\s*'([^']+)'/.exec(text);
  const fortM = /'fortran_order':\s*(True|False)/.exec(text);
  const shapeM = /'shape':\s*\(([^)]*)\)/.exec(text);
  if (!descrM || !fortM || !shapeM) throw new Error("Could not read the .npy header dictionary.");
  const shape = shapeM[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => Number(s));
  if (shape.some((d) => !Number.isInteger(d) || d < 0)) throw new Error(`Bad .npy shape (${shapeM[1]}).`);
  const descr = descrM[1];
  const parsed = dtypeFromDescr(descr);
  return {
    dataOffset: headerStart + headerLen,
    descr,
    fortran: fortM[1] === "True",
    shape,
    dtype: parsed.dtype,
    littleEndian: parsed.littleEndian,
  };
}

function dtypeFromDescr(descr: string): { dtype: DType; littleEndian: boolean } {
  const m = /^([<>=|])([iuf])(\d+)$/.exec(descr.replace(/\s/g, ""));
  if (!m) throw new Error(`Unsupported .npy descr “${descr}”.`);
  const endian = m[1] === ">" ? false : true;
  const kind = m[2];
  const bytes = Number(m[3]);
  const map: Record<string, DType | undefined> = {
    i1: "int8",
    u1: "uint8",
    i2: "int16",
    u2: "uint16",
    i4: "int32",
    f4: "float32",
    f8: "float64",
  };
  const dtype = map[`${kind}${bytes}`];
  if (!dtype) throw new Error(`Unsupported .npy dtype “${descr}”. Use int16, int32, float32, or float64.`);
  return { dtype, littleEndian: endian };
}

export type TimeAxis = "auto" | "samples-channels" | "channels-samples";

export function recordingFromNpy(file: File, info: NpyInfo, sampleRate: number, timeAxis: TimeAxis): Recording {
  if (info.shape.length === 0 || info.shape.length > 2) {
    throw new Error(`.npy has ${info.shape.length} dimensions. Continuum reads 1D or 2D arrays.`);
  }
  if (!(sampleRate > 0)) throw new Error("Sample rate must be positive.");
  let nSamples: number;
  let nChannels: number;
  let axis: 0 | 1;
  if (info.shape.length === 1) {
    nSamples = info.shape[0] ?? 0;
    nChannels = 1;
    axis = 0;
  } else {
    const d0 = info.shape[0] ?? 0;
    const d1 = info.shape[1] ?? 0;
    if (timeAxis === "samples-channels") axis = 0;
    else if (timeAxis === "channels-samples") axis = 1;
    else axis = d0 >= d1 ? 0 : 1;
    nSamples = axis === 0 ? d0 : d1;
    nChannels = axis === 0 ? d1 : d0;
  }
  if (nChannels < 1 || nChannels > 4096 || nSamples < 2) {
    throw new Error(`Array shape ${info.shape.join(" × ")} does not look like a recording.`);
  }
  const strides = elementStrides(info.shape, info.fortran);
  const strideSample = info.shape.length === 1 ? 1 : strides[axis];
  const strideChannel = info.shape.length === 1 ? 0 : strides[1 - axis];
  const expected = info.shape.reduce((a, b) => a * b, 1) * dtypeBytes(info.dtype);
  const notes = [
    `NumPy ${info.descr} ${info.fortran ? "Fortran" : "C"}-order · shape ${info.shape.join(" × ")}`,
    axis === 0 || info.shape.length === 1
      ? "Treating axis 0 as time (samples × channels)."
      : "Treating axis 1 as time (channels × samples).",
    "Sample rate is not stored in .npy — adjust it if the clock is wrong.",
  ];
  if (info.dataOffset + expected > file.size + dtypeBytes(info.dtype)) {
    notes.push("File is shorter than the header’s shape. The last window may be truncated.");
  }
  return {
    id: fileId(file, `npy${axis}${sampleRate}`),
    name: file.name,
    kind: "npy",
    nChannels,
    sampleRate,
    nSamples,
    channelNames: Array.from({ length: nChannels }, (_, i) => `Ch ${i + 1}`),
    uvPerCount: null,
    baselines: null,
    bad: Array.from({ length: nChannels }, () => false),
    dataOffset: info.dataOffset,
    dtype: info.dtype,
    littleEndian: info.littleEndian,
    strideSample,
    strideChannel,
    file,
    memory: null,
    sessionLabel: "",
    sessionDate: "",
    patient: "",
    events: [],
    notes,
    npy: { shape: info.shape, timeAxis: axis, fortran: info.fortran, descr: info.descr },
  };
}

function elementStrides(shape: number[], fortran: boolean): number[] {
  const strides = new Array(shape.length).fill(1);
  if (!fortran) {
    let s = 1;
    for (let i = shape.length - 1; i >= 0; i--) {
      strides[i] = s;
      s *= shape[i] || 1;
    }
  } else {
    let s = 1;
    for (let i = 0; i < shape.length; i++) {
      strides[i] = s;
      s *= shape[i] || 1;
    }
  }
  return strides;
}

export interface BinaryOptions {
  nChannels: number;
  sampleRate: number;
  dtype: DType;
  littleEndian: boolean;
  layout: Layout;
  headerBytes: number;
}

export function recordingFromBinary(file: File, kind: "bin" | "dat", opts: BinaryOptions): Recording {
  if (!Number.isInteger(opts.nChannels) || opts.nChannels < 1 || opts.nChannels > 4096) {
    throw new Error("Channel count must be an integer between 1 and 4096.");
  }
  if (!(opts.sampleRate > 0) || opts.sampleRate > 1_000_000) {
    throw new Error("Sample rate must be positive.");
  }
  const header = Math.max(0, Math.floor(opts.headerBytes));
  if (header >= file.size) throw new Error("Header skip is larger than the file.");
  const payload = file.size - header;
  const frame = opts.nChannels * dtypeBytes(opts.dtype);
  const nSamples = Math.floor(payload / frame);
  if (nSamples < 2) {
    throw new Error(
      `Only ${payload} bytes of payload — not enough for 2 frames of ${opts.nChannels} × ${dtypeBytes(opts.dtype)}-byte samples.`,
    );
  }
  const sampleMajor = opts.layout === "sample-major";
  const notes = [
    `${kind.toUpperCase()} · ${opts.dtype} ${opts.littleEndian ? "little-endian" : "big-endian"} · ${opts.layout}`,
    header ? `Skipped ${header} header bytes.` : "No header skip.",
    payload % frame !== 0 ? `Trimmed ${payload % frame} trailing bytes.` : "Payload divides evenly into frames.",
    kind === "bin"
      ? "Converter BIN parts are int16, little-endian, and sample-major — one row of channels per time point."
      : "Match dtype and layout to however this .dat was written.",
  ];
  return {
    id: fileId(file, `${kind}${opts.nChannels}${opts.dtype}${opts.layout}${header}`),
    name: file.name,
    kind,
    nChannels: opts.nChannels,
    sampleRate: opts.sampleRate,
    nSamples,
    channelNames: Array.from({ length: opts.nChannels }, (_, i) => `Ch ${i + 1}`),
    uvPerCount: null,
    baselines: null,
    bad: Array.from({ length: opts.nChannels }, () => false),
    dataOffset: header,
    dtype: opts.dtype,
    littleEndian: opts.littleEndian,
    strideSample: sampleMajor ? opts.nChannels : 1,
    strideChannel: sampleMajor ? 1 : nSamples,
    file,
    memory: null,
    sessionLabel: "",
    sessionDate: "",
    patient: "",
    events: [],
    notes,
  };
}

export function defaultDecimation(sampleRate: number): number {
  if (sampleRate >= 10000) return 10;
  if (sampleRate >= 4000) return 4;
  return 1;
}
