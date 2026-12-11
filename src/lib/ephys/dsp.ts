export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

interface Complex {
  re: number;
  im: number;
}

function cadd(a: Complex, b: Complex): Complex {
  return { re: a.re + b.re, im: a.im + b.im };
}
function csub(a: Complex, b: Complex): Complex {
  return { re: a.re - b.re, im: a.im - b.im };
}
function cmul(a: Complex, b: Complex): Complex {
  return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
}
function cdiv(a: Complex, b: Complex): Complex {
  const d = b.re * b.re + b.im * b.im;
  return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
}
function cscale(a: Complex, s: number): Complex {
  return { re: a.re * s, im: a.im * s };
}
function csqrt(a: Complex): Complex {
  const r = Math.hypot(a.re, a.im);
  const re = Math.sqrt(Math.max(0, (r + a.re) / 2));
  const im = Math.sqrt(Math.max(0, (r - a.re) / 2));
  return { re, im: a.im < 0 ? -im : im };
}

function analogPoles(order: number): Complex[] {
  const poles: Complex[] = [];
  for (let k = 0; k < order; k++) {
    const phi = (Math.PI * (2 * k + 1)) / (2 * order);
    poles.push({ re: -Math.sin(phi), im: Math.cos(phi) });
  }
  return poles;
}

/** Bilinear with 2/T = 1, frequencies prewarped by tan(π f / fs). */
function bilinear(p: Complex): Complex {
  return cdiv({ re: 1 + p.re, im: p.im }, { re: 1 - p.re, im: -p.im });
}

function warp(freq: number, fs: number): number {
  return Math.tan((Math.PI * freq) / fs);
}

type Kind = "lp" | "hp" | "bp";

function biquadFromPair(p: Complex, q: Complex, kind: Kind): Biquad {
  const sum = cadd(p, q);
  const prod = cmul(p, q);
  const a1 = -sum.re;
  const a2 = prod.re;
  if (kind === "lp") return { b0: 1, b1: 2, b2: 1, a1, a2 };
  if (kind === "hp") return { b0: 1, b1: -2, b2: 1, a1, a2 };
  return { b0: 1, b1: 0, b2: -1, a1, a2 };
}

function sectionsFromPoles(poles: Complex[], kind: Kind): Biquad[] {
  const used = new Array(poles.length).fill(false);
  const sos: Biquad[] = [];
  for (let i = 0; i < poles.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    if (Math.abs(poles[i].im) < 1e-7) {
      const pr = poles[i].re;
      if (kind === "lp") sos.push({ b0: 1, b1: 1, b2: 0, a1: -pr, a2: 0 });
      else if (kind === "hp") sos.push({ b0: 1, b1: -1, b2: 0, a1: -pr, a2: 0 });
      else sos.push({ b0: 1, b1: -1, b2: 0, a1: -pr, a2: 0 });
      continue;
    }
    let best = -1;
    let bestScore = Infinity;
    for (let j = i + 1; j < poles.length; j++) {
      if (used[j]) continue;
      const score = Math.abs(poles[j].im + poles[i].im) + Math.abs(poles[j].re - poles[i].re);
      if (score < bestScore) {
        bestScore = score;
        best = j;
      }
    }
    if (best < 0 || bestScore > 1e-2) {
      throw new Error("Could not pair filter poles.");
    }
    used[best] = true;
    sos.push(biquadFromPair(poles[i], poles[best], kind));
  }
  return sos;
}

function evalBiquad(s: Biquad, z: Complex): Complex {
  const zi = cdiv({ re: 1, im: 0 }, z);
  const zi2 = cmul(zi, zi);
  const num = cadd(cadd({ re: s.b0, im: 0 }, cscale(zi, s.b1)), cscale(zi2, s.b2));
  const den = cadd(cadd({ re: 1, im: 0 }, cscale(zi, s.a1)), cscale(zi2, s.a2));
  return cdiv(num, den);
}

export function responseAt(sos: Biquad[], fs: number, freq: number): number {
  const w = (2 * Math.PI * freq) / fs;
  const z = { re: Math.cos(w), im: Math.sin(w) };
  let h: Complex = { re: 1, im: 0 };
  for (const s of sos) h = cmul(h, evalBiquad(s, z));
  return Math.hypot(h.re, h.im);
}

function normalize(sos: Biquad[], kind: Kind, fs: number, f1: number, f2: number): Biquad[] {
  const freq = kind === "lp" ? 0 : kind === "hp" ? fs * 0.5 * (1 - 1e-6) : Math.sqrt(Math.max(f1, 1e-6) * Math.max(f2, 1e-6));
  const mag = responseAt(sos, fs, freq);
  if (!(mag > 1e-18) || !Number.isFinite(mag)) {
    throw new Error("Filter passband gain collapsed. Check the cutoffs against the sample rate.");
  }
  const g = 1 / mag;
  const first = sos[0];
  if (!first) return sos;
  sos[0] = { ...first, b0: first.b0 * g, b1: first.b1 * g, b2: first.b2 * g };
  return sos;
}

/**
 * Butterworth SOS. `order` matches scipy.signal.butter: the prototype order.
 * Bandpass yields 2×order.
 */
export function designButterworth(
  kind: Kind,
  order: number,
  fs: number,
  low: number | null,
  high: number | null,
): Biquad[] {
  if (order < 1 || fs <= 0) throw new Error("Invalid filter order or sample rate.");
  const nyq = fs * 0.5;
  const proto = analogPoles(order);
  let poles: Complex[];
  if (kind === "lp") {
    if (high == null || !(high > 0)) throw new Error("Lowpass needs a high cutoff.");
    if (high >= nyq) throw new Error(`High cutoff ${high} Hz is at or above Nyquist (${nyq} Hz).`);
    const wc = warp(high, fs);
    poles = proto.map((p) => bilinear(cscale(p, wc)));
  } else if (kind === "hp") {
    if (low == null || !(low > 0)) throw new Error("Highpass needs a low cutoff.");
    if (low >= nyq) throw new Error(`Low cutoff ${low} Hz is at or above Nyquist (${nyq} Hz).`);
    const wc = warp(low, fs);
    poles = proto.map((p) => bilinear(cdiv({ re: wc, im: 0 }, p)));
  } else {
    if (low == null || high == null) throw new Error("Bandpass needs both cutoffs.");
    if (!(low > 0) || !(high > low)) throw new Error("Bandpass requires 0 < low < high.");
    if (high >= nyq) throw new Error(`High cutoff ${high} Hz is at or above Nyquist (${nyq} Hz).`);
    const w1 = warp(low, fs);
    const w2 = warp(high, fs);
    const w0 = Math.sqrt(w1 * w2);
    const bw = w2 - w1;
    poles = [];
    for (const p of proto) {
      const pB = cscale(p, bw);
      const disc = csub(cmul(pB, pB), { re: 4 * w0 * w0, im: 0 });
      const root = csqrt(disc);
      poles.push(bilinear(cscale(cadd(pB, root), 0.5)));
      poles.push(bilinear(cscale(csub(pB, root), 0.5)));
    }
  }
  for (const p of poles) {
    if (!Number.isFinite(p.re) || !Number.isFinite(p.im)) throw new Error("Filter design produced a non-finite pole.");
  }
  const sos = sectionsFromPoles(poles, kind);
  return normalize(sos, kind, fs, low ?? 0, high ?? 0);
}

export function designNotch(freq: number, q: number, fs: number): Biquad {
  if (!(freq > 0) || freq >= fs * 0.5) throw new Error(`Notch ${freq} Hz is outside 0–Nyquist.`);
  if (!(q > 0)) throw new Error("Notch Q must be positive.");
  const w0 = (2 * Math.PI * freq) / fs;
  const alpha = Math.sin(w0) / (2 * q);
  const b1 = -2 * Math.cos(w0);
  const a0 = 1 + alpha;
  return {
    b0: 1 / a0,
    b1: b1 / a0,
    b2: 1 / a0,
    a1: b1 / a0,
    a2: (1 - alpha) / a0,
  };
}

function sosfilt64(sos: Biquad[], x: Float64Array): Float64Array {
  let y = x;
  for (const s of sos) {
    const n = y.length;
    const out = new Float64Array(n);
    const gDen = 1 + s.a1 + s.a2;
    const g = Math.abs(gDen) > 1e-18 ? (s.b0 + s.b1 + s.b2) / gDen : 0;
    const x0 = y[0] ?? 0;
    let z1 = (g - s.b0) * x0;
    let z2 = (s.b2 - s.a2 * g) * x0;
    for (let i = 0; i < n; i++) {
      const xi = y[i];
      const yi = s.b0 * xi + z1;
      z1 = s.b1 * xi - s.a1 * yi + z2;
      z2 = s.b2 * xi - s.a2 * yi;
      out[i] = yi;
    }
    y = out;
  }
  return y;
}

function reverse64(x: Float64Array): Float64Array {
  const y = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[x.length - 1 - i];
  return y;
}

/** Zero-phase SOS filter (forward-backward), with edge reflection. */
export function sosfiltfilt(sos: Biquad[], input: Float32Array): Float32Array {
  const n = input.length;
  if (n === 0 || sos.length === 0) return input.slice();
  if (n < 8) return input.slice();
  const padlen = Math.min(n - 1, Math.max(1, 3 * (2 * sos.length + 1)));
  const padded = new Float64Array(n + padlen * 2);
  const first = input[0];
  const last = input[n - 1];
  for (let i = 0; i < padlen; i++) {
    padded[padlen - 1 - i] = 2 * first - input[Math.min(n - 1, i + 1)];
    padded[padlen + n + i] = 2 * last - input[Math.max(0, n - 2 - i)];
  }
  for (let i = 0; i < n; i++) padded[padlen + i] = input[i];
  let y = sosfilt64(sos, padded);
  y = sosfilt64(sos, reverse64(y));
  y = reverse64(y);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = y[padlen + i];
  return out;
}

/** Mix adjacent channel traces with the spatial Hamming kernel [0.23, 0.54, 0.23]. */
export function hammingSmooth(input: ReadonlyMap<number, Float32Array>, passes: number): Map<number, Float32Array> {
  let current = new Map<number, Float32Array>();
  for (const [channel, trace] of input) current.set(channel, trace.slice());
  for (let p = 0; p < passes; p++) {
    const next = new Map<number, Float32Array>();
    for (const [channel, center] of current) {
      const above = current.get(channel - 1) ?? center;
      const below = current.get(channel + 1) ?? center;
      const out = new Float32Array(center.length);
      for (let i = 0; i < center.length; i++) {
        out[i] = 0.23 * above[i] + 0.54 * center[i] + 0.23 * below[i];
      }
      next.set(channel, out);
    }
    current = next;
  }
  return current;
}

export function downsample(input: Float32Array, factor: number, average: boolean): Float32Array {
  if (factor <= 1) return input;
  const n = Math.floor(input.length / factor);
  const out = new Float32Array(n);
  if (average) {
    for (let i = 0; i < n; i++) {
      let s = 0;
      const b = i * factor;
      for (let k = 0; k < factor; k++) s += input[b + k];
      out[i] = s / factor;
    }
  } else {
    for (let i = 0; i < n; i++) out[i] = input[i * factor];
  }
  return out;
}

export function blankOutliers(input: Float32Array, factor: number, halfWindow: number): Float32Array {
  const n = input.length;
  if (n < 8 || halfWindow < 0) return input;
  const sorted = Array.from(input).sort((a, b) => a - b);
  const pct = (p: number) => {
    const idx = (sorted.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return sorted[lo] ?? 0;
    const w = idx - lo;
    return (sorted[lo] ?? 0) * (1 - w) + (sorted[hi] ?? 0) * w;
  };
  const p1 = pct(0.01);
  const p99 = pct(0.99);
  const span = p99 - p1;
  const loT = p1 - factor * span;
  const hiT = p99 + factor * span;
  const diff = new Int32Array(n + 1);
  const half = Math.max(0, Math.floor(halfWindow));
  for (let i = 0; i < n; i++) {
    const v = input[i];
    if (v < loT || v > hiT) {
      const a = Math.max(0, i - half);
      const b = Math.min(n, i + half + 1);
      diff[a] += 1;
      diff[b] -= 1;
    }
  }
  const out = new Float32Array(input);
  let run = 0;
  for (let i = 0; i < n; i++) {
    run += diff[i];
    if (run > 0) out[i] = 0;
  }
  return out;
}

export function meanOf(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i];
  return x.length ? s / x.length : 0;
}

export function stdOf(x: Float32Array, mean: number): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    const d = x[i] - mean;
    s += d * d;
  }
  return x.length ? Math.sqrt(s / x.length) : 0;
}

export function subtractMean(x: Float32Array): { data: Float32Array; mean: number } {
  const mean = meanOf(x);
  const data = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) data[i] = x[i] - mean;
  return { data, mean };
}

/** Real radix-2 magnitude spectrum in dB, Hann window, DC removed by the window. */
export function periodogram(input: Float32Array, fs: number, maxN = 4096): { freq: Float32Array; db: Float32Array } {
  let n = 2;
  const cap = Math.min(maxN, input.length);
  while (n * 2 <= cap) n *= 2;
  if (cap < 32) return { freq: new Float32Array(0), db: new Float32Array(0) };
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const offset = Math.floor((input.length - n) / 2);
  let wsum = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    re[i] = input[offset + i] * w;
    wsum += w * w;
  }
  // bit reversal
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      const half = len >> 1;
      for (let k = 0; k < half; k++) {
        const ur = re[i + k];
        const ui = im[i + k];
        const vr = re[i + k + half] * wr - im[i + k + half] * wi;
        const vi = re[i + k + half] * wi + im[i + k + half] * wr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + half] = ur - vr;
        im[i + k + half] = ui - vi;
        const nwr = wr * wlenRe - wi * wlenIm;
        wi = wr * wlenIm + wi * wlenRe;
        wr = nwr;
      }
    }
  }
  const bins = n >> 1;
  const freq = new Float32Array(bins);
  const db = new Float32Array(bins);
  const scale = 2 / (fs * wsum);
  for (let i = 0; i < bins; i++) {
    freq[i] = (i * fs) / n;
    const p = (re[i] * re[i] + im[i] * im[i]) * scale;
    db[i] = 10 * Math.log10(Math.max(p, 1e-20));
  }
  return { freq, db };
}
