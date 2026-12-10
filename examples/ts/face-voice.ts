/**
 * A short spoken line made from scratch (CC0): a glottal pulse through
 * three vowel resonances with stops, nasals and fricatives, 16 kHz mono.
 * It stands in for a real recording in CI, and because it is synthesized
 * the exact time of every sound is known, so the face's mouth can be
 * checked against it per viseme.
 *
 * "Hello, Bob. Five more apples? Oh, we knew!"
 */

export const RATE = 16000;
export const TEXT = "Hello, Bob. Five more apples? Oh, we knew!";

type Ph = { f: [number, number, number]; bw: [number, number, number]; voice: number; hiss: number; amp: number; hissF?: [number, number] };
const vowel = (f1: number, f2: number, f3: number, amp = 1): Ph => ({ f: [f1, f2, f3], bw: [90, 110, 160], voice: 1, hiss: 0, amp });
const quiet: Ph["f"] = [500, 1500, 2600];
const PH: Record<string, Ph> = {
  a: vowel(850, 1250, 2800),
  ae: vowel(820, 1950, 2850),
  e: vowel(600, 2050, 2900),
  i: vowel(340, 2650, 3250, 0.85),
  o: vowel(560, 950, 2750),
  u: vowel(380, 950, 2650, 0.85),
  w: vowel(330, 720, 2600, 0.5),
  l: { f: [380, 1350, 2900], bw: [90, 150, 230], voice: 1, hiss: 0, amp: 0.45 },
  r: { f: [460, 1250, 1750], bw: [90, 150, 230], voice: 1, hiss: 0, amp: 0.55 },
  m: { f: [270, 1150, 2400], bw: [60, 300, 400], voice: 1, hiss: 0, amp: 0.2 },
  n: { f: [280, 1650, 2600], bw: [60, 300, 400], voice: 1, hiss: 0, amp: 0.22 },
  b: { f: [220, 900, 2200], bw: [60, 300, 400], voice: 1, hiss: 0, amp: 0.05 },
  p: { f: quiet, bw: [200, 200, 200], voice: 0, hiss: 0, amp: 0 },
  f: { f: quiet, bw: [200, 200, 200], voice: 0, hiss: 0.05, amp: 0, hissF: [3800, 4500] },
  v: { f: [300, 1200, 2400], bw: [80, 200, 300], voice: 1, hiss: 0.035, amp: 0.18, hissF: [3500, 4500] },
  s: { f: quiet, bw: [200, 200, 200], voice: 0, hiss: 0.12, amp: 0, hissF: [6200, 2200] },
  h: { f: quiet, bw: [300, 300, 300], voice: 0, hiss: 0.04, amp: 0, hissF: [1800, 3000] },
  _: { f: quiet, bw: [200, 200, 200], voice: 0, hiss: 0, amp: 0 },
};

/** Which mouth shape a sound calls for, for checking the face per viseme. */
export const VISEME: Record<string, string> = {
  m: "M/B/P", b: "M/B/P", p: "M/B/P",
  f: "F/V", v: "F/V",
  o: "O/U", u: "O/U", w: "O/U",
  a: "A/E", ae: "A/E", e: "A/E",
};

// [sound, seconds, pitch in semitones from 210 Hz, word]
const line: [string, number, number, string][] = [
  ["_", 0.45, 0, ""],
  ["h", 0.07, 2, "hello"], ["e", 0.09, 2, "hello"], ["l", 0.07, 1, "hello"], ["o", 0.3, -1, "hello"],
  ["_", 0.2, -1, ""],
  ["b", 0.08, 1, "Bob"], ["a", 0.22, 0, "Bob"], ["b", 0.1, -2, "Bob"],
  ["_", 0.5, -2, ""],
  ["f", 0.11, 3, "five"], ["a", 0.13, 3, "five"], ["i", 0.1, 2, "five"], ["v", 0.08, 2, "five"],
  ["m", 0.08, 1, "more"], ["o", 0.17, 1, "more"], ["r", 0.1, 0, "more"],
  ["ae", 0.2, 0, "apples"], ["p", 0.1, 1, "apples"], ["l", 0.08, 3, "apples"], ["s", 0.13, 5, "apples"],
  ["_", 0.5, 4, ""],
  ["o", 0.36, 3, "oh"],
  ["_", 0.18, 0, ""],
  ["w", 0.08, 2, "we"], ["i", 0.18, 2, "we"],
  ["n", 0.07, 1, "knew"], ["u", 0.34, -2, "knew"],
  ["_", 0.5, -3, ""],
];

export const DURATION = line.reduce((s, [, d]) => s + d, 0);

/** Every sound with its time span, the ground truth for checks. */
export const phones = (() => {
  let t = 0;
  return line.map(([phone, d, , word]) => {
    const p = { phone, word, start: Math.round(t * 1000) / 1000, end: Math.round((t + d) * 1000) / 1000, viseme: VISEME[phone] ?? null };
    t += d;
    return p;
  });
})();

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function speak(): Float32Array {
  const n = Math.round(DURATION * RATE);
  const out = new Float32Array(n);
  let seed = 0x1b873593;
  const noise = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return ((seed >>> 0) / 4294967296) * 2 - 1;
  };
  const res = () => ({ y1: 0, y2: 0 });
  const step = (st: { y1: number; y2: number }, x: number, f: number, bw: number) => {
    const T = 1 / RATE;
    const c = -Math.exp(-2 * Math.PI * bw * T);
    const b = 2 * Math.exp(-Math.PI * bw * T) * Math.cos(2 * Math.PI * f * T);
    const y = (1 - b - c) * x + b * st.y1 + c * st.y2;
    st.y2 = st.y1;
    st.y1 = y;
    return y;
  };
  const formants = [res(), res(), res()];
  const hissRes = res();
  const burstRes = res();
  let phase = 0;
  let glottal0 = 0;
  let hp = 0;
  let seg = 0;
  let segStart = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    while (seg < line.length - 1 && t >= segStart + line[seg][1]) {
      segStart += line[seg][1];
      seg++;
    }
    const [ph, dur, pitch] = line[seg];
    const prevPh = seg > 0 ? line[seg - 1][0] : "_";
    const prev = PH[prevPh];
    const cur = PH[ph];
    const into = t - segStart;
    const k = smooth(0, cur.amp === 0 || prev.amp === 0 ? 0.035 : 0.05, into);
    const mix = (a: number, b: number) => a + (b - a) * k;
    // Pitch glides from one sound's target to the next, with a slow waver.
    const prevPitch = seg > 0 ? line[seg - 1][2] : pitch;
    const st = prevPitch + (pitch - prevPitch) * smooth(0, Math.min(0.12, dur), into);
    const f0 = 210 * 2 ** (st / 12) * (1 + 0.012 * Math.sin(2 * Math.PI * 4.1 * t));
    phase += f0 / RATE;
    if (phase >= 1) phase -= 1;
    const T1 = 0.45;
    const T2 = 0.18;
    const g = phase < T1 ? 0.5 * (1 - Math.cos((Math.PI * phase) / T1)) : phase < T1 + T2 ? Math.cos((Math.PI * (phase - T1)) / (2 * T2)) : 0;
    const src = g - glottal0;
    glottal0 = g;
    // Vowels swell and fade a little within themselves, like stressed syllables.
    const shape = cur.amp === 1 ? 0.8 + 0.2 * Math.sin(Math.PI * Math.min(1, into / dur)) : 1;
    const voice = mix(prev.voice * prev.amp, cur.voice * cur.amp) * shape;
    let x = (src * 6 + 0.03 * noise()) * voice;
    for (let f = 0; f < 3; f++) x = step(formants[f], x, mix(prev.f[f], cur.f[f]), mix(prev.bw[f], cur.bw[f]));
    const w = noise();
    let h = 0;
    const hiss = mix(prev.hiss, cur.hiss);
    if (hiss > 1e-4) {
      const hf = cur.hissF ?? prev.hissF ?? [5000, 3000];
      h = step(hissRes, w - hp, hf[0], hf[1]) * hiss;
    }
    // A stop releases with a short burst of noise.
    if ((prevPh === "p" || prevPh === "b") && into < 0.02) h += step(burstRes, w - hp, 2500, 3500) * 0.12 * (1 - into / 0.02);
    hp = w;
    const tail = Math.min(1, (DURATION - t) / 0.05);
    out[i] = (x * 0.9 + h) * tail;
  }
  let peak = 0;
  for (const s of out) peak = Math.max(peak, Math.abs(s));
  for (let i = 0; i < n; i++) out[i] = (out[i] / peak) * 0.8;
  return out;
}

export function wav(samples: Float32Array, rate = RATE): Uint8Array {
  const data = samples.length * 2;
  const b = new DataView(new ArrayBuffer(44 + data));
  const str = (o: number, s: string) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  b.setUint32(4, 36 + data, true);
  str(8, "WAVE");
  str(12, "fmt ");
  b.setUint32(16, 16, true);
  b.setUint16(20, 1, true);
  b.setUint16(22, 1, true);
  b.setUint32(24, rate, true);
  b.setUint32(28, rate * 2, true);
  b.setUint16(32, 2, true);
  b.setUint16(34, 16, true);
  str(36, "data");
  b.setUint32(40, data, true);
  samples.forEach((s, i) => b.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, s)) * 32767), true));
  return new Uint8Array(b.buffer);
}
