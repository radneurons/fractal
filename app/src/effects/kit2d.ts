// Shared helpers for the type-driven 2D effects (EDITORIAL, COLD SNAP, FOUNDRY, ZINE PUNK): word tokens with
// measured widths, fitting a line into a box, landings, the "punch" scale, text with RGB split / stroke / stretch,
// a per-line scene clock with instrumental breaks, and helper canvases that rasterise in software for exports.
import { softCanvas } from './types.ts';
import { maskFill } from './common.ts';
import { type Ctx2D, clamp01, easeOutBack, cleanDisplay, lineAt } from '../render/textkit.ts';
import { font, sizeForCap, scratchCtx, makeCanvas } from '../render/sdf.ts';
import type { GlobalSettings, Line, Lyrics, Word } from '../types.ts';

/** width of `text` per unit of cap height */
export function unit(text: string, key: string): number {
  const g = scratchCtx();
  g.font = font(key, sizeForCap(key, 100));
  return g.measureText(text).width / 100;
}

export interface Tok { w: Word; text: string; raw: string; hero: boolean; u: number; scale: number; row: number; x: number }

export function tokens(ly: Lyrics, line: Line, s: GlobalSettings, key: string): Tok[] {
  return line.words.map((i) => ly.words[i]).map((w) => {
    const text = cleanDisplay(w, s.caseMode);
    return { w, text, raw: w.display, hero: w.role === 'hero' && !w.backing, u: unit(text, key), scale: w.backing ? 0.55 : w.role === 'hero' ? 1.12 : 1, row: 0, x: 0 };
  });
}

export interface Fit { cap: number; rows: number; rowW: number[] }
/** greedy rows at a cap, shrinking the cap until the words fit `bw × bh` in at most `maxRows` rows */
export function fit(toks: Tok[], bw: number, bh: number, maxRows: number, pitch = 1.16, gap = 0.28): Fit {
  const flow = (cap: number) => {
    let row = 0, x = 0; const rowW = [0];
    for (const p of toks) {
      const wd = p.u * cap * p.scale;
      if (x > 0 && x + wd > bw) { row++; x = 0; rowW.push(0); }
      p.row = row; p.x = x; x += wd + cap * gap; rowW[row] = x - cap * gap;
    }
    return { rows: row + 1, rowW };
  };
  let cap = bh / Math.max(1, Math.min(maxRows, toks.length)) / pitch, f = flow(cap);
  for (let i = 0; i < 48; i++) {
    const fits = f.rows * cap * pitch <= bh * 1.02 && Math.max(...f.rowW) <= bw * 1.001;
    if (fits && (f.rows <= maxRows || cap < bh * 0.1)) break;
    cap *= 0.93; f = flow(cap);
  }
  return { cap, rows: f.rows, rowW: f.rowW };
}

/** the latest landed word (index), optionally skipping connectives and backing vocals */
export function landed(toks: Tok[], t: number, antic: number, skipWeak = false): { i: number; t: number } | null {
  let best: { i: number; t: number } | null = null;
  toks.forEach((p, i) => {
    const land = p.w.start - antic;
    if (land > t) return;
    if (skipWeak && (p.w.role === 'connective' || p.w.backing)) return;
    if (!best || land >= best.t) best = { i, t: land };
  });
  return best;
}

/** landing scale: pops from just under size to an overshoot, then settles (1 under reduce motion) */
export function punch(age: number, reduce: boolean, strength = 1, dur = 0.2): number {
  if (age < 0) return 0;
  if (reduce) return 1;
  return 0.8 + 0.2 * easeOutBack(age / dur, 2.4 * strength);
}

export interface TextOpts { key?: string; stroke?: string; sw?: number; split?: number; splitA?: string; splitB?: string; align?: CanvasTextAlign; sx?: number; sy?: number }
/** a word with its baseline at (x, y); stretch, RGB split and stroke; in mask mode only its coverage */
export function drawText(g: Ctx2D, text: string, x: number, y: number, cap: number, fill: string, mask: boolean, age: number, o: TextOpts = {}): void {
  const key = o.key ?? 'bebas';
  g.save();
  g.translate(x, y);
  if (o.sx !== undefined || o.sy !== undefined) g.scale(o.sx ?? 1, o.sy ?? 1);
  g.font = font(key, sizeForCap(key, cap));
  g.textAlign = o.align ?? 'left'; g.textBaseline = 'alphabetic';
  if (mask) { g.fillStyle = maskFill(age); g.fillText(text, 0, 0); g.restore(); return; }
  const sp = o.split ?? 0;
  if (sp > 0.5) {
    const ga = g.globalAlpha;
    g.globalAlpha = ga * 0.9;
    g.fillStyle = o.splitA ?? '#ff2a6d'; g.fillText(text, -sp, -sp * 0.25);
    g.fillStyle = o.splitB ?? '#2ad4ff'; g.fillText(text, sp, sp * 0.25);
    g.globalAlpha = ga;
  }
  if (o.stroke) { g.lineJoin = 'round'; g.lineWidth = o.sw ?? cap * 0.08; g.strokeStyle = o.stroke; g.strokeText(text, 0, 0); }
  g.fillStyle = fill; g.fillText(text, 0, 0);
  g.restore();
}

/** a helper canvas that rasterises in software when exporting (cached art must equal fresh art) */
export function helperCanvas(w: number, h: number): { c: HTMLCanvasElement | OffscreenCanvas; g: Ctx2D } {
  const c = makeCanvas(w, h);
  return { c, g: c.getContext('2d', { willReadFrequently: softCanvas() }) as Ctx2D };
}

export interface Clock { li: number; brk: { from: number; to: number; intro: boolean } | null; t0: number; age: number }
/** which line's scene is on at t (switching just before its first word lands), or an intro / instrumental break */
export function sceneClock(ly: Lyrics, t: number, lead: number, duration: number, gap = 5): Clock {
  const li = lineAt(ly, t + lead);
  if (li < 0) { const to = ly.lines[0] ? ly.lines[0].start - lead : duration; return { li, brk: { from: 0, to, intro: true }, t0: 0, age: t }; }
  const line = ly.lines[li], next = ly.lines[li + 1]?.start ?? Infinity;
  if (next - line.end >= gap && t > line.end + 1.2) { const from = line.end + 1.2; return { li, brk: { from, to: next - lead, intro: false }, t0: from, age: t - from }; }
  const t0 = line.start - lead;
  return { li, brk: null, t0, age: t - t0 };
}

/** decaying impact offset for an event at time `e` (index `k` seeds the direction) */
export function impact(t: number, e: number | undefined, k: number, amp: number, h: (a: number, b: number) => number): [number, number] {
  if (e === undefined || t < e || t - e > 0.35) return [0, 0];
  const f = Math.exp(-(t - e) / 0.06) * amp;
  return [(h(k, 1) - 0.5) * 2 * f, (h(k, 2) - 0.5) * 2 * f];
}

export const clamp = clamp01;

// ---------- shared by the second wave of effects ----------

/** smooth deterministic value noise in 2D (0..1) */
export function noise2(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const h = (a: number, b: number) => { let n = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
}
export function fbm2(x: number, y: number, oct = 4): number {
  let a = 0.5, s = 0, f = 1;
  for (let i = 0; i < oct; i++) { s += a * noise2(x * f + i * 17.3, y * f - i * 9.1); f *= 2.03; a *= 0.5; }
  return s;
}

/** a lyric line laid out once for a box */
export interface RowLine { toks: Tok[]; f: Fit; start: number; end: number; seed: number; label: string; li: number; repeatOf?: number }
export function buildLines(ly: Lyrics, s: GlobalSettings, sections: { label: string }[], lineSection: (li: number) => number, key: string, bw: number, bh: number, maxRows: number, seed: number, pitch = 1.16): RowLine[] {
  return ly.lines.map((line, li) => {
    const toks = tokens(ly, line, s, key);
    const f = fit(toks, bw, bh, maxRows, pitch);
    return { toks, f, start: line.start, end: line.end, seed: (seed * 7919 + li * 104729) >>> 0, label: sections[lineSection(li)]?.label ?? 'verse', li, repeatOf: line.repeatOf };
  });
}

/** draw a line as centred rows, words punching in as they land; `style` can change colour / stroke per word */
export function drawRows(g: Ctx2D, L: RowLine, t: number, antic: number, mask: boolean, cx: number, cy: number, o: { key?: string; reduce: boolean; pitch?: number; colour: (p: Tok, age: number) => string; stroke?: (p: Tok) => string | undefined; sw?: number; split?: (age: number, cap: number) => number; alpha?: (p: Tok, age: number) => number; splitA?: string; splitB?: string }): void {
  const f = L.f, pitch = o.pitch ?? 1.16;
  const y0 = cy - (f.rows * f.cap * pitch - f.cap * (pitch - 1)) / 2;
  for (const p of L.toks) {
    const a0 = t - (p.w.start - antic);
    if (a0 < 0) continue;
    const al = o.alpha ? o.alpha(p, a0) : 1;
    if (al <= 0.003) continue;
    const cap = f.cap * p.scale, wd = p.u * cap;
    const x = cx - f.rowW[p.row] / 2 + p.x, base = y0 + p.row * f.cap * pitch + f.cap;
    const k = punch(a0, o.reduce, p.hero ? 1.1 : 0.7);
    g.save(); g.globalAlpha *= al; g.translate(x + wd / 2, base - cap / 2); g.scale(k, k); g.translate(-(x + wd / 2), -(base - cap / 2));
    drawText(g, p.text, x, base, cap, o.colour(p, a0), mask, a0, { key: o.key, stroke: o.stroke?.(p), sw: (o.sw ?? 0.07) * cap, split: o.split?.(a0, cap) ?? 0, splitA: o.splitA, splitB: o.splitB });
    g.restore();
  }
}

/** rasterise text into a coarse on/off grid (for pixel, brick and card-stunt letters) */
export function bitmap(text: string, rows: number, key = 'bebas'): { w: number; h: number; on: Uint8Array } {
  const cap = rows * 4, pad = 2;
  const wpx = Math.max(4, Math.ceil(unit(text, key) * cap) + pad * 2), hpx = Math.ceil(cap * 1.0) + pad * 2;
  const { c, g } = helperCanvas(wpx, hpx);
  g.fillStyle = '#fff'; g.font = font(key, sizeForCap(key, cap)); g.textBaseline = 'alphabetic'; g.fillText(text, pad, pad + cap);
  const data = g.getImageData(0, 0, wpx, hpx).data;
  const w = Math.max(1, Math.round(wpx / 4)), h = rows + 1, on = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) { const px = x * 4 + dx, py = y * 4 + dy - 1; if (px < wpx && py >= 0 && py < hpx) { s += data[(py * wpx + px) * 4 + 3]; n++; } }
    on[y * w + x] = n && s / n > 110 ? 1 : 0;
  }
  void c;
  return { w, h, on };
}
