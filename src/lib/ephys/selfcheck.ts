import assert from "node:assert/strict";
import {
  blankOutliers,
  designButterworth,
  designNotch,
  hammingSmooth,
  responseAt,
  sosfiltfilt,
} from "./dsp.ts";

function sine(freq: number, fs: number, n: number, amp = 1): Float32Array {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin((2 * Math.PI * freq * i) / fs);
  return x;
}

function rms(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
}

function corr(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let sa = 0;
  let sb = 0;
  let sab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    sa += a[i];
    sb += b[i];
  }
  sa /= n;
  sb /= n;
  for (let i = 0; i < n; i++) {
    const da = a[i] - sa;
    const db = b[i] - sb;
    sab += da * db;
    aa += da * da;
    bb += db * db;
  }
  return sab / Math.sqrt(aa * bb);
}

function run() {
  const fs = 2000;
  const n = fs * 2;
  const lp = designButterworth("lp", 4, fs, null, 30);
  const magPass = responseAt(lp, fs, 10);
  const magStop = responseAt(lp, fs, 200);
  assert.ok(Math.abs(magPass - 1) < 0.05, `lowpass passband ${magPass}`);
  assert.ok(magStop < 0.05, `lowpass stopband ${magStop}`);

  const kept = sosfiltfilt(lp, sine(10, fs, n));
  const killed = sosfiltfilt(lp, sine(200, fs, n));
  const ref = sine(10, fs, n);
  // filtfilt squares the magnitude response; passband stays near 1.
  assert.ok(rms(kept) > 0.6, `kept rms ${rms(kept)}`);
  assert.ok(rms(killed) < 0.02, `killed rms ${rms(killed)}`);
  assert.ok(corr(kept, ref) > 0.98, `phase corr ${corr(kept, ref)}`);

  const hp = designButterworth("hp", 4, fs, 5, null);
  assert.ok(responseAt(hp, fs, 1) < 0.05, `hp stop ${responseAt(hp, fs, 1)}`);
  assert.ok(Math.abs(responseAt(hp, fs, 40) - 1) < 0.08, `hp pass ${responseAt(hp, fs, 40)}`);

  const bp = designButterworth("bp", 4, fs, 1, 30);
  assert.ok(responseAt(bp, fs, 0.2) < 0.2, `bp low ${responseAt(bp, fs, 0.2)}`);
  assert.ok(Math.abs(responseAt(bp, fs, 10) - 1) < 0.15, `bp mid ${responseAt(bp, fs, 10)}`);
  assert.ok(responseAt(bp, fs, 200) < 0.05, `bp high ${responseAt(bp, fs, 200)}`);
  const bpOut = sosfiltfilt(bp, sine(8, fs, n));
  assert.ok(corr(bpOut, sine(8, fs, n)) > 0.95, `bp phase ${corr(bpOut, sine(8, fs, n))}`);

  const notch = [designNotch(50, 30, fs)];
  const hum = sosfiltfilt(notch, sine(50, fs, n));
  const tone = sosfiltfilt(notch, sine(10, fs, n));
  const mid = (x: Float32Array) => {
    const a = Math.floor(x.length * 0.25);
    const b = Math.floor(x.length * 0.75);
    return rms(x.subarray(a, b));
  };
  assert.ok(mid(hum) < 0.02, `notch residual ${mid(hum)}`);
  assert.ok(mid(tone) > 0.6, `notch pass ${mid(tone)}`);

  const spatial = new Map([
    [4, new Float32Array([0])],
    [5, new Float32Array([100])],
    [6, new Float32Array([0])],
  ]);
  const smoothed = hammingSmooth(spatial, 1);
  assert.equal(smoothed.get(5)?.[0], 54);
  assert.equal(smoothed.get(4)?.[0], 23);
  assert.equal(smoothed.get(6)?.[0], 23);
  assert.ok(Math.abs((hammingSmooth(spatial, 2).get(5)?.[0] ?? 0) - 39.74) < 1e-5);

  const messy = new Float32Array(1000);
  for (let i = 0; i < messy.length; i++) messy[i] = Math.sin(i / 10);
  messy[400] = 80;
  const blanked = blankOutliers(messy, 1.5, 5);
  assert.equal(blanked[400], 0);
  assert.equal(blanked[396], 0);
  assert.notEqual(blanked[100], 0);

  // Low cutoff at a high native rate (the 20 kHz, 1 Hz case).
  const slow = designButterworth("bp", 2, 2000, 1, 40);
  assert.ok(Math.abs(responseAt(slow, 2000, 8) - 1) < 0.2, `slow mid ${responseAt(slow, 2000, 8)}`);

  console.log("ephys dsp selfcheck ok");
}

run();
