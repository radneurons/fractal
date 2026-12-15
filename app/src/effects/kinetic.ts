// Shared machinery for the kinetic-typography effects (SPIRAL, SCHEMATIC, MANIFESTO, CUBE, ANAMORPH): lyric words
// with their landing times, small words grouped into two-up stacks or turned up the side, justified rows set to a
// measure, a keyframed camera, motion-smear and slam entrances, letters that rise out of their baseline, and words
// drawn letter by letter onto planes in 3D (each letter gets its own affine map, so perspective holds along a word).
import { type Ctx2D, clamp01, cleanDisplay, easeOutQuint, graphemes, applyCase } from '../render/textkit.ts';
import { font, sizeForCap, scratchCtx } from '../render/sdf.ts';
import { maskFill } from './common.ts';
import { type V3, type Cam, add, mul, project } from './kit3d.ts';
import type { GlobalSettings, Lyrics } from '../types.ts';

/** a lyric word for the kinetic layouts */
export interface KW { text: string; li: number; k: number; land: number; end: number; hero: boolean; small: boolean; backing: boolean; concept?: string }

/** the words of line `li`, with small words (short connectives, ad-libs) marked */
export function lineWords(ly: Lyrics, li: number, s: GlobalSettings): KW[] {
  const antic = s.anticipationMs / 1000, out: KW[] = [];
  for (const wi of ly.lines[li].words) {
    const w = ly.words[wi], text = cleanDisplay(w, s.caseMode);
    if (!text) continue;
    out.push({ text, li, k: out.length, land: w.start - antic, end: w.end, hero: w.role === 'hero' && !w.backing, small: !!w.backing || (w.role === 'connective' && text.length <= 4) || text.length <= 2, backing: !!w.backing, concept: w.concept });
  }
  if (out.length && out.every((w) => w.small)) for (const w of out) w.small = false;
  return out;
}

/** the song title as kinetic words landing one after another from t0 (li = -1) */
export function titleWords(title: string, s: GlobalSettings, t0: number, step = 0.32): KW[] {
  const parts = applyCase(title, s.caseMode).split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const longest = parts.reduce((b, p, i) => (p.length > parts[b].length ? i : b), 0);
  return parts.map((text, k) => ({ text, li: -1, k, land: t0 + k * step, end: t0 + k * step + 0.4, hero: k === longest, small: parts.length > 1 && text.length <= 2, backing: false }));
}

/** width of `text` per unit of cap height (cached) */
const UCACHE = new Map<string, number>();
export function uw(text: string, key: string): number {
  const id = key + '\u0000' + text;
  let v = UCACHE.get(id);
  if (v === undefined) { const g = scratchCtx(); g.font = font(key, sizeForCap(key, 100)); v = g.measureText(text).width / 100; UCACHE.set(id, v); }
  return v;
}

/** each grapheme's x offset and advance per unit of cap (prefix widths, so kerning is kept) */
const LCACHE = new Map<string, { ch: string[]; xs: number[]; ws: number[] }>();
export function letters(text: string, key: string): { ch: string[]; xs: number[]; ws: number[] } {
  const id = key + '\u0000' + text;
  let v = LCACHE.get(id);
  if (!v) {
    const ch = graphemes(text), xs: number[] = [], ws: number[] = [];
    let pre = '';
    for (const c of ch) { xs.push(uw(pre, key)); ws.push(uw(c, key)); pre += c; }
    v = { ch, xs, ws };
    LCACHE.set(id, v);
  }
  return v;
}

export type UnitKind = 'word' | 'stack' | 'vert';
export interface Unit { kind: UnitKind; ws: number[]; pre: boolean }
/** words → chunks for row breaking. A run of small words becomes stacks of up to two (or sideways columns when
 *  `vert` says so); each stack leans on the word after it (a trailing one on the word before) and stays with it. */
export function chunks(ws: KW[], vert: (i: number) => boolean): Unit[][] {
  const units: Unit[] = [];
  let run: number[] = [];
  const flush = () => {
    while (run.length) {
      const take = run.splice(0, 2);
      units.push({ kind: vert(take[0]) && take.every((i) => ws[i].text.length <= 7) ? 'vert' : 'stack', ws: take, pre: true });
    }
  };
  ws.forEach((w, i) => { if (w.small) run.push(i); else { flush(); units.push({ kind: 'word', ws: [i], pre: false }); } });
  flush();
  const out: Unit[][] = [];
  let pre: Unit[] = [];
  for (const u of units) { if (u.kind === 'word') { out.push([...pre, u]); pre = []; } else pre.push(u); }
  if (pre.length) { for (const u of pre) u.pre = false; if (out.length) out[out.length - 1].push(...pre); else out.push(pre); }
  return out;
}

/** where a word sits: text origin (ox, oy) — the baseline start; for a sideways word the text runs up from there and
 *  the glyphs lie to its left — its cap height, advance, and box [x0, y0, x1, y1] */
export interface Slot { i: number; ox: number; oy: number; cap: number; len: number; vert: boolean; box: [number, number, number, number]; row: number }
export interface JRow { base: number; cap: number; w: number; x0: number; slots: number[] }
export interface JOpts {
  /** the measure */ B: number;
  /** most cap-units of natural width per row */ maxNat: number;
  /** largest cap */ capMax: number;
  /** space after a row, in caps */ lead: number;
  /** small-word size, in caps of the row */ small: number;
  /** space between words, in caps */ gap: number;
  key: (i: number) => string;
  /** extra space after a row (in caps), e.g. for a parade of icons */ below?: (slots: number[]) => number;
  /** most words in a row */ maxWords?: number;
}
const unitNat = (u: Unit, ws: KW[], o: JOpts): number => {
  if (u.kind === 'word') return uw(ws[u.ws[0]].text, o.key(u.ws[0]));
  if (u.kind === 'stack') return Math.max(...u.ws.map((i) => uw(ws[i].text, o.key(i)))) * o.small;
  return u.ws.reduce((s, i) => s + Math.min(o.small, 0.96 / uw(ws[i].text, o.key(i))), 0) + 0.06 * (u.ws.length - 1);
};
const chunkNat = (c: Unit[], ws: KW[], o: JOpts) => c.reduce((s, u) => s + unitNat(u, ws, o), 0) + (c.length - 1) * o.gap * 0.6;

/** justified rows: every row is scaled so it spans the measure exactly (up to capMax) */
export function justify(ws: KW[], ch: Unit[][], o: JOpts): { slots: Slot[]; rows: JRow[]; h: number } {
  const rowsC: Unit[][][] = [[]];
  let nat = 0, words = 0;
  for (const c of ch) {
    const cn = chunkNat(c, ws, o), row = rowsC[rowsC.length - 1];
    if (row.length && (nat + o.gap + cn > o.maxNat || words >= (o.maxWords ?? 3))) { rowsC.push([c]); nat = cn; words = 1; }
    else { row.push(c); nat += (row.length > 1 ? o.gap : 0) + cn; words++; }
  }
  const slots: Slot[] = new Array(ws.length);
  const rows: JRow[] = [];
  let y = 0;
  rowsC.forEach((rc, ri) => {
    const n = rc.reduce((s, c) => s + chunkNat(c, ws, o), 0) + (rc.length - 1) * o.gap;
    const cap = Math.min(o.capMax, o.B / Math.max(1e-6, n)), x0 = (o.B - n * cap) / 2, base = y + cap;
    let x = x0;
    const ids: number[] = [];
    rc.forEach((c, ci) => {
      if (ci) x += o.gap * cap;
      c.forEach((u, ui) => {
        if (ui) x += o.gap * 0.6 * cap;
        const wN = unitNat(u, ws, o) * cap;
        if (u.kind === 'word') {
          const i = u.ws[0], len = uw(ws[i].text, o.key(i)) * cap;
          slots[i] = { i, ox: x, oy: base, cap, len, vert: false, box: [x, base - cap, x + len, base], row: ri }; ids.push(i);
        } else if (u.kind === 'stack') {
          const sc = cap * o.small;
          u.ws.forEach((i, j) => {
            const len = uw(ws[i].text, o.key(i)) * sc;
            const oy = u.ws.length === 1 ? base - (cap - sc) / 2 : j === 0 ? base - cap + sc : base;
            const ox = u.pre ? x + wN - len : x;
            slots[i] = { i, ox, oy, cap: sc, len, vert: false, box: [ox, oy - sc, ox + len, oy], row: ri }; ids.push(i);
          });
        } else {
          let xc = x;
          u.ws.forEach((i) => {
            const k = Math.min(o.small, 0.96 / uw(ws[i].text, o.key(i))), sc = k * cap, len = uw(ws[i].text, o.key(i)) * sc;
            const oy = base - (cap - len) / 2;
            slots[i] = { i, ox: xc + sc, oy, cap: sc, len, vert: true, box: [xc, oy - len, xc + sc, oy], row: ri }; ids.push(i);
            xc += sc + 0.06 * cap;
          });
        }
        x += wN;
      });
    });
    rows.push({ base, cap, w: n * cap, x0, slots: ids });
    y = base + (o.lead + (o.below ? o.below(ids) : 0)) * cap;
  });
  const last = rows[rows.length - 1];
  return { slots, rows, h: last ? last.base + (o.below ? o.below(last.slots) : 0) * last.cap : 0 };
}

export const inOut = (u: number) => { u = clamp01(u); return u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2; };
export const outCubic = (u: number) => 1 - (1 - clamp01(u)) ** 3;

/** a keyframed vector: each key eases from wherever the track was when the key began */
export class TrackN {
  private keys: { t: number; dur: number; to: number[]; ease: (u: number) => number }[] = [];
  private from: number[][] = [];
  constructor(private init: number[]) {}
  key(t: number, dur: number, to: number[], ease: (u: number) => number = inOut): void { this.keys.push({ t, dur, to, ease }); }
  done(): this {
    this.keys.sort((a, b) => a.t - b.t);
    this.from = [];
    for (let i = 0; i < this.keys.length; i++) this.from.push(i ? this.ev(i - 1, this.keys[i].t) : this.init);
    return this;
  }
  private ev(i: number, t: number): number[] {
    const k = this.keys[i], u = k.dur > 0 ? clamp01((t - k.t) / k.dur) : 1, e = k.ease(u), a = this.from[i];
    return k.to.map((v, j) => a[j] + (v - a[j]) * e);
  }
  at(t: number): number[] {
    let lo = 0, hi = this.keys.length - 1, i = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (this.keys[m].t <= t) { i = m; lo = m + 1; } else hi = m - 1; }
    return i < 0 ? this.init.slice() : this.ev(i, t);
  }
}

/** 2D camera as [x, y, ln zoom, roll]: what is at (x, y) sits mid-screen, turned by -roll */
export type C2 = [number, number, number, number];
export function applyCam2(g: Ctx2D, c: readonly number[], W: number, H: number): void {
  const z = Math.exp(c[2]);
  g.translate(W / 2, H / 2); g.rotate(-c[3]); g.scale(z, z); g.translate(-c[0], -c[1]);
}
/** the camera that shows box b of a frame at (ox, oy) turned by rot, filling fx × fy of the screen */
export function frame2(ox: number, oy: number, rot: number, b: [number, number, number, number], W: number, H: number, fx: number, fy: number): C2 {
  const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, c = Math.cos(rot), s = Math.sin(rot);
  const z = Math.min((W * fx) / Math.max(1e-6, b[2] - b[0]), (H * fy) / Math.max(1e-6, b[3] - b[1]));
  return [ox + cx * c - cy * s, oy + cx * s + cy * c, Math.log(z), rot];
}
/** a world-space box seen with the camera turned by rot */
export function frameWorld(b: [number, number, number, number], rot: number, W: number, H: number, fx: number, fy: number): C2 {
  const c = Math.cos(rot), s = Math.sin(rot);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]]) { const lx = x * c + y * s, ly = -x * s + y * c; x0 = Math.min(x0, lx); x1 = Math.max(x1, lx); y0 = Math.min(y0, ly); y1 = Math.max(y1, ly); }
  return frame2(0, 0, rot, [x0, y0, x1, y1], W, H, fx, fy);
}
/** grow a box to at least w × h about its centre */
export function minBox(b: [number, number, number, number], w: number, h: number): [number, number, number, number] {
  const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, hw = Math.max(w, b[2] - b[0]) / 2, hh = Math.max(h, b[3] - b[1]) / 2;
  return [cx - hw, cy - hh, cx + hw, cy + hh];
}
export function union(a: [number, number, number, number] | null, b: [number, number, number, number]): [number, number, number, number] {
  return a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : [b[0], b[1], b[2], b[3]];
}

/** a word at a slot in the current transform (sideways words turned a quarter) */
export function slotText(g: Ctx2D, text: string, key: string, s: Slot, fill: string, dx = 0, dy = 0): void {
  g.save();
  g.translate(s.ox + dx, s.oy + dy);
  if (s.vert) g.rotate(-Math.PI / 2);
  g.font = font(key, sizeForCap(key, s.cap)); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillStyle = fill; g.fillText(text, 0, 0);
  g.restore();
}

/** motion-smear entrance: the item slides in from (dx, dy) over `dur`, trailing fading copies of itself */
export function smear(g: Ctx2D, age: number, dur: number, dx: number, dy: number, copies: number, mask: boolean, draw: (ox: number, oy: number) => void): void {
  const off = (a: number) => 1 - easeOutQuint(a / dur);
  if (!mask && copies > 0 && age < dur + copies * 0.025) {
    const ga = g.globalAlpha;
    for (let j = copies; j >= 1; j--) {
      const a = age - j * 0.022;
      if (a < 0) continue;
      const k = off(a);
      if (k < 0.004) continue;
      g.globalAlpha = ga * 0.26 * (1 - j / (copies + 1));
      draw(dx * k, dy * k);
    }
    g.globalAlpha = ga;
  }
  const k = off(age);
  draw(dx * k, dy * k);
}

/** slam entrance: the item drops from `from`× scale about (cx, cy) with trailing scaled copies */
export function slam(g: Ctx2D, age: number, dur: number, from: number, cx: number, cy: number, copies: number, mask: boolean, draw: () => void): void {
  const sc = (a: number) => 1 + (from - 1) * (1 - easeOutQuint(a / dur));
  const one = (k: number) => { g.save(); g.translate(cx, cy); g.scale(k, k); g.translate(-cx, -cy); draw(); g.restore(); };
  if (!mask && copies > 0 && age < dur + copies * 0.025) {
    const ga = g.globalAlpha;
    for (let j = copies; j >= 1; j--) { const a = age - j * 0.025; if (a < 0) continue; const k = sc(a); if (k < 1.003) continue; g.globalAlpha = ga * 0.22 * (1 - j / (copies + 1)); one(k); }
    g.globalAlpha = ga;
  }
  one(sc(age));
}

/** letters rising out of the baseline one after another (origin at the baseline start; clipped at the baseline) */
export function riseText(g: Ctx2D, text: string, key: string, cap: number, age: number, reduce: boolean, fill: string, mask: boolean, stagger = 0.03, dur = 0.34): void {
  g.font = font(key, sizeForCap(key, cap)); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillStyle = mask ? maskFill(age) : fill;
  const L = letters(text, key), n = L.ch.length;
  if (reduce) { const ga = g.globalAlpha; g.globalAlpha = ga * clamp01(age / 0.25); g.fillText(text, 0, 0); g.globalAlpha = ga; return; }
  if (age >= (n - 1) * stagger + dur) { g.fillText(text, 0, 0); return; }
  g.save();
  g.beginPath(); g.rect(-cap * 0.3, -cap * 1.5, (L.xs[n - 1] + L.ws[n - 1] + 0.6) * cap, cap * 1.54); g.clip();
  for (let i = 0; i < n; i++) {
    const a = age - i * stagger;
    if (a <= 0) continue;
    g.fillText(L.ch[i], L.xs[i] * cap, (1 - easeOutQuint(a / dur)) * cap * 1.2);
  }
  g.restore();
}

/** a radial vignette background */
export function vignette(g: Ctx2D, W: number, H: number, inner: string, outer: string, cx = W / 2, cy = H / 2): void {
  const r = Math.hypot(W, H) * 0.62, gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
  gr.addColorStop(0, inner); gr.addColorStop(1, outer);
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
}

export interface LetterFx { dx: number; dy: number; s: number; a: number }
/** a word drawn letter by letter on a plane in 3D: baseline start at `o`, `r` along the baseline and `dn` down the
 *  glyphs (unit vectors), cap height in world units. `fx` may move (in caps), scale or fade a letter, or skip it.
 *  Letters seen from behind are skipped. */
export function word3D(g: Ctx2D, cam: Cam, text: string, key: string, cap: number, o: V3, r: V3, dn: V3, fill: string, mask: boolean, age: number, alpha = 1, fx?: (i: number, n: number, xc: number) => LetterFx | null): void {
  const L = letters(text, key), n = L.ch.length, S = 100;
  g.font = font(key, sizeForCap(key, S)); g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.fillStyle = mask ? maskFill(age) : fill;
  for (let i = 0; i < n; i++) {
    const xc = L.xs[i] + L.ws[i] / 2;
    const e = fx ? fx(i, n, xc) : null;
    if (fx && !e) continue;
    const C = add(add(o, mul(r, (xc + (e?.dx ?? 0)) * cap)), mul(dn, (-0.5 + (e?.dy ?? 0)) * cap));
    const p0 = project(cam, C);
    if (!p0) continue;
    const pr = project(cam, add(C, mul(r, cap * 0.5))), pd = project(cam, add(C, mul(dn, cap * 0.5)));
    if (!pr || !pd) continue;
    const k = (e?.s ?? 1) / (S * 0.5);
    const a = (pr.x - p0.x) * k, b = (pr.y - p0.y) * k, c = (pd.x - p0.x) * k, d = (pd.y - p0.y) * k;
    if (a * d - b * c <= 0) continue;
    if (Math.abs(a) + Math.abs(b) > 60) continue;  // absurdly close: skip rather than flood the frame
    g.globalAlpha = alpha * (e?.a ?? 1);
    g.setTransform(a, b, c, d, p0.x, p0.y);
    g.fillText(L.ch[i], 0, S * 0.5);
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
}

/** an icon (from render/icons) standing on a plane in 3D, centred at c, spanned by r and dn, radius rad */
export function plane3D(g: Ctx2D, cam: Cam, c: V3, r: V3, dn: V3, rad: number, draw: (g: Ctx2D, R: number) => void): boolean {
  const p0 = project(cam, c), pr = project(cam, add(c, mul(r, rad))), pd = project(cam, add(c, mul(dn, rad)));
  if (!p0 || !pr || !pd) return false;
  const R = 50, k = 1 / R;
  g.setTransform((pr.x - p0.x) * k, (pr.y - p0.y) * k, (pd.x - p0.x) * k, (pd.y - p0.y) * k, p0.x, p0.y);
  draw(g, R);
  g.setTransform(1, 0, 0, 1, 0, 0);
  return true;
}
