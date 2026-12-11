import { dtypeBytes, type DType, type Recording } from "./types.ts";

function readValue(view: DataView, offset: number, dtype: DType, le: boolean): number {
  switch (dtype) {
    case "int8":
      return view.getInt8(offset);
    case "uint8":
      return view.getUint8(offset);
    case "int16":
      return view.getInt16(offset, le);
    case "uint16":
      return view.getUint16(offset, le);
    case "int32":
      return view.getInt32(offset, le);
    case "float32":
      return view.getFloat32(offset, le);
    case "float64":
      return view.getFloat64(offset, le);
  }
}

async function getBytes(rec: Recording, byteStart: number, byteLen: number): Promise<ArrayBuffer> {
  if (byteLen <= 0) return new ArrayBuffer(0);
  if (rec.memory) {
    const bytes = new Uint8Array(rec.memory.buffer, rec.memory.byteOffset, rec.memory.byteLength);
    const start = Math.max(0, byteStart);
    const end = Math.min(bytes.byteLength, byteStart + byteLen);
    const slice = bytes.subarray(start, end);
    const copy = new Uint8Array(byteLen);
    if (end > start) copy.set(slice, start - byteStart);
    return copy.buffer;
  }
  if (!rec.file) throw new Error("Recording has no data.");
  const fileStart = Math.max(0, byteStart);
  const fileEnd = Math.min(rec.file.size, byteStart + byteLen);
  const buf = await rec.file.slice(fileStart, fileEnd).arrayBuffer();
  if (fileStart === byteStart && buf.byteLength === byteLen) return buf;
  const copy = new Uint8Array(byteLen);
  copy.set(new Uint8Array(buf), fileStart - byteStart);
  return copy.buffer;
}

/**
 * Read `count` samples starting at `start` (may be negative or past the end).
 * Out-of-range samples are edge-held so filters can be padded.
 * Returns one Float32Array per requested channel, raw file units.
 */
export async function readChannels(
  rec: Recording,
  start: number,
  count: number,
  channels: number[],
): Promise<Float32Array[]> {
  if (count <= 0 || channels.length === 0) return channels.map(() => new Float32Array(0));
  const out = channels.map(() => new Float32Array(count));
  const validStart = Math.max(0, start);
  const validEnd = Math.min(rec.nSamples, start + count);
  const validCount = Math.max(0, validEnd - validStart);
  const left = validStart - start;
  if (validCount > 0) {
    const raw = await readValid(rec, validStart, validCount, channels);
    for (let ci = 0; ci < channels.length; ci++) {
      out[ci].set(raw[ci], left);
    }
  }
  for (let ci = 0; ci < channels.length; ci++) {
    const row = out[ci];
    const holdL = validCount > 0 ? row[left] : 0;
    const holdR = validCount > 0 ? row[left + validCount - 1] : 0;
    for (let i = 0; i < left; i++) row[i] = holdL;
    for (let i = left + validCount; i < count; i++) row[i] = holdR;
  }
  return out;
}

async function readValid(
  rec: Recording,
  start: number,
  count: number,
  channels: number[],
): Promise<Float32Array[]> {
  const bpe = dtypeBytes(rec.dtype);
  const out = channels.map(() => new Float32Array(count));

  const contiguousSampleMajor =
    rec.strideChannel === 1 && rec.strideSample === rec.nChannels && channels.length > 0;

  if (rec.memory && rec.dtype === "float32") {
    const mem = rec.memory;
    for (let ci = 0; ci < channels.length; ci++) {
      const ch = channels[ci];
      const row = out[ci];
      for (let s = 0; s < count; s++) {
        row[s] = mem[(start + s) * rec.strideSample + ch * rec.strideChannel] ?? 0;
      }
    }
    return out;
  }

  if (contiguousSampleMajor) {
    const byteStart = rec.dataOffset + start * rec.nChannels * bpe;
    const byteLen = count * rec.nChannels * bpe;
    const buf = await getBytes(rec, byteStart, byteLen);
    const view = new DataView(buf);
    for (let s = 0; s < count; s++) {
      for (let ci = 0; ci < channels.length; ci++) {
        const off = (s * rec.nChannels + channels[ci]) * bpe;
        out[ci][s] = off + bpe <= view.byteLength ? readValue(view, off, rec.dtype, rec.littleEndian) : 0;
      }
    }
    return out;
  }

  const channelContiguous = rec.strideSample === 1;
  if (channelContiguous) {
    for (let ci = 0; ci < channels.length; ci++) {
      const ch = channels[ci];
      const elem = start * rec.strideSample + ch * rec.strideChannel;
      const byteStart = rec.dataOffset + elem * bpe;
      const buf = await getBytes(rec, byteStart, count * bpe);
      const view = new DataView(buf);
      for (let s = 0; s < count; s++) {
        out[ci][s] =
          (s + 1) * bpe <= view.byteLength ? readValue(view, s * bpe, rec.dtype, rec.littleEndian) : 0;
      }
    }
    return out;
  }

  // General strided read (unusual .npy). Pull the bounding byte range once if it is modest.
  let minElem = Infinity;
  let maxElem = 0;
  for (const ch of channels) {
    for (const edge of [start, start + count - 1]) {
      const elem = edge * rec.strideSample + ch * rec.strideChannel;
      minElem = Math.min(minElem, elem);
      maxElem = Math.max(maxElem, elem);
    }
  }
  const span = (maxElem - minElem + 1) * bpe;
  if (span > 0 && span < 64 * 1024 * 1024) {
    const byteStart = rec.dataOffset + minElem * bpe;
    const buf = await getBytes(rec, byteStart, span);
    const view = new DataView(buf);
    for (let ci = 0; ci < channels.length; ci++) {
      const ch = channels[ci];
      for (let s = 0; s < count; s++) {
        const elem = (start + s) * rec.strideSample + ch * rec.strideChannel;
        const off = (elem - minElem) * bpe;
        out[ci][s] = readValue(view, off, rec.dtype, rec.littleEndian);
      }
    }
    return out;
  }

  throw new Error("This array’s strides are too scattered to window efficiently. Save it C-order, samples × channels.");
}
