/** Small synthetic files so the bench can be tried without a recording on disk. */

function clamp16(v: number): number {
  return Math.max(-32768, Math.min(32767, Math.round(v)));
}

function writeAscii(buf: Uint8Array, offset: number, text: string, len: number) {
  for (let i = 0; i < len && i < text.length; i++) buf[offset + i] = text.charCodeAt(i);
}

export interface CntSampleOpts {
  nChannels: number;
  seconds: number;
  sampleRate: number;
  name: string;
}

export function makeSampleCnt(opts: CntSampleOpts): File {
  const { nChannels, seconds, sampleRate, name } = opts;
  const nSamples = Math.round(seconds * sampleRate);
  const dataOffset = 900 + 75 * nChannels;
  const nEvents = 3;
  const eventBytes = 9 + nEvents * 8;
  const total = dataOffset + nSamples * nChannels * 2 + eventBytes;
  const buf = new Uint8Array(total);
  const view = new DataView(buf.buffer);
  view.setUint16(370, nChannels, true);
  view.setUint16(376, sampleRate, true);
  const eventPos = dataOffset + nSamples * nChannels * 2;
  view.setInt32(886, eventPos, true);
  writeAscii(buf, 121, "Continuum", 20);
  writeAscii(buf, 205, nChannels >= 48 ? "48ch thumbs" : "sample cnt", 20);
  writeAscii(buf, 225, "2026/03/14", 10);
  writeAscii(buf, 235, "14:02:00", 12);

  for (let ch = 0; ch < nChannels; ch++) {
    const base = 900 + ch * 75;
    const thumb = ch < 24 ? 1 : 2;
    const local = ch < 24 ? ch + 1 : ch - 23;
    const label = nChannels >= 48 ? `T${thumb}-${String(local).padStart(2, "0")}` : `Ch${ch + 1}`;
    writeAscii(buf, base, label, 10);
    const bad = ch === 2 || ch === nChannels - 1;
    view.setUint8(base + 14, bad ? 1 : 0);
    view.setInt16(base + 47, 0, true);
    view.setFloat32(base + 59, 1, true);
    view.setFloat32(base + 71, 0.30518 * 204.8, true);
  }

  let offset = dataOffset;
  for (let i = 0; i < nSamples; i++) {
    const t = i / sampleRate;
    const burst = t > seconds * 0.45 && t < seconds * 0.62 ? 1 : 0;
    for (let c = 0; c < nChannels; c++) {
      let v = Math.sin(2 * Math.PI * (5.5 + (c % 6) * 0.35) * t + c * 0.4) * (90 + (c % 5) * 18);
      if (c % 9 === 0) {
        const period = 0.42 + (c % 3) * 0.05;
        const phase = (t + c * 0.02) % period;
        if (phase < 0.0022) {
          const k = phase / 0.0022;
          v += (k < 0.25 ? -180 : 520) * Math.exp(-((k - 0.3) ** 2) / 0.02);
        }
      }
      if (c === nChannels - 1) v += Math.sin(2 * Math.PI * 50 * t) * 280;
      else if (c % 17 === 0) v += Math.sin(2 * Math.PI * 50 * t) * 40;
      if (burst) v += Math.sin(i * 12.9898 + c * 78.233) * 420;
      view.setInt16(offset, clamp16(v), true);
      offset += 2;
    }
  }

  view.setUint8(eventPos, 1);
  view.setInt32(eventPos + 1, nEvents * 8, true);
  const stamps = [0.4, seconds * 0.5, seconds * 0.82];
  for (let e = 0; e < nEvents; e++) {
    const base = eventPos + 9 + e * 8;
    view.setUint16(base, e === 1 ? 2 : 1, true);
    view.setInt32(base + 4, Math.round(stamps[e] * sampleRate), true);
  }

  return new File([buf], name, { type: "application/octet-stream" });
}

export function makeSampleBin(): File {
  const nChannels = 8;
  const sampleRate = 2000;
  const nSamples = sampleRate * 3;
  const buf = new Uint8Array(nSamples * nChannels * 2);
  const view = new DataView(buf.buffer);
  let offset = 0;
  for (let i = 0; i < nSamples; i++) {
    const t = i / sampleRate;
    for (let c = 0; c < nChannels; c++) {
      const v = Math.sin(2 * Math.PI * (8 + c) * t) * 120 + (c === 7 ? Math.sin(2 * Math.PI * 60 * t) * 80 : 0);
      view.setInt16(offset, clamp16(v), true);
      offset += 2;
    }
  }
  return new File([buf], "thumb_part1.bin", { type: "application/octet-stream" });
}

export function makeSampleNpy(): File {
  const nChannels = 4;
  const nSamples = 2000 * 3;
  const dict = "{'descr': '<f4', 'fortran_order': False, 'shape': (6000, 4), }";
  const preamble = 10;
  const unpadded = dict.length + 1;
  const extra = (64 - ((preamble + unpadded) % 64)) % 64;
  const header = `${dict}${" ".repeat(extra)}\n`;
  const head = new Uint8Array(preamble + header.length);
  head.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0]);
  const hv = new DataView(head.buffer);
  hv.setUint16(8, header.length, true);
  for (let i = 0; i < header.length; i++) head[10 + i] = header.charCodeAt(i);
  const data = new Uint8Array(nSamples * nChannels * 4);
  const view = new DataView(data.buffer);
  let o = 0;
  for (let i = 0; i < nSamples; i++) {
    const t = i / 2000;
    for (let c = 0; c < nChannels; c++) {
      const v = Math.sin(2 * Math.PI * (4 + c * 3) * t) * (20 + c * 8);
      view.setFloat32(o, v, true);
      o += 4;
    }
  }
  return new File([head, data], "array_samples_x_channels.npy", { type: "application/octet-stream" });
}
