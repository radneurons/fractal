// SPIRAL — kinetic typography in the classic style. Every lyric line is a lock-up of justified rows (big words
// stretched to the measure, small words stacked two-up or turned up the side), and all of them are set on one
// enormous page: each new lock-up is laid against the last — under it, or turned a quarter to run up or down its
// side — and the camera follows word by word, rolling a quarter turn whenever the path does, so the whole screen
// spins. Words smash in with motion smears; red marks the word that matters. Each section starts a fresh page with
// the colours flipped (black ↔ white); instrumental breaks and the ending pull back to show the whole map of words.
// Reduce motion: no smears, slams or sway; words fade in and quarter turns ease over a second.
import { Canvas2DEffect, type EffectContext, type EffectMeta, range, select, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { type Ctx2D, clamp01, subtitle, lineAt } from '../render/textkit.ts';
import { hash01 } from '../analysis/dsp.ts';
import { maskFill } from './common.ts';
import { type KW, type Slot, type C2, lineWords, titleWords, chunks, justify, TrackN, frame2, frameWorld, applyCam2, minBox, union, slotText, smear, slam, vignette, inOut, outCubic } from './kinetic.ts';

interface Pal { dark: [string, string]; darkInk: string; light: [string, string]; lightInk: string; red: string }
const PALS: Record<string, Pal> = {
  Classic: { dark: ['#3C3C3C', '#0A0A0A'], darkInk: '#EDEDE9', light: ['#FFFFFF', '#D9D9D9'], lightInk: '#0A0A0A', red: '#E2141C' },
  Ember: { dark: ['#40291D', '#0D0705'], darkInk: '#F6E8D5', light: ['#F8F0E4', '#DACBB5'], lightInk: '#1B100A', red: '#F2581B' },
  Ice: { dark: ['#1F3242', '#05090E'], darkInk: '#E9F4FA', light: ['#F9FCFE', '#D2E1EA'], lightInk: '#08141E', red: '#0FA3E6' },
};
const RED = new Set(['fire', 'heart', 'crown', 'shock']);
const DIRS: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1]];
type Box = [number, number, number, number];

interface SW { w: KW; key: string; s: Slot; red: boolean; dir: number; slam: boolean }
interface Block { li: number; page: number; ox: number; oy: number; rot: number; w: number; h: number; words: SW[]; start: number; end: number; bb: Box; pageBB: Box }
interface Page { dark: boolean; blocks: number[]; bb: Box | null }

export class Spiral extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'spiral', name: 'Spiral', kind: '2d',
    description: 'Kinetic typography on one huge page: each line is a justified lock-up laid against the last — below it or turned a quarter up its side — and the camera spins to follow; words smash in with motion smears and every section flips black and white.',
    affinity: aff(0.7, 0.5, 0.85, 0.7, 0.55, 0.6, 0.55, 0.65),
    supportsTransparent: false, ownsTitle: true,
    params: [
      select('palette', 'Palette', 'Look', 'Classic', ['Classic', 'Ember', 'Ice']),
      range('turns', 'Quarter turns', 'Motion', 0.6, 0, 1, 0.01),
      range('blur', 'Motion smear', 'Motion', 1, 0, 2, 0.01),
    ],
  };
  readonly meta = Spiral.meta;
  private blocks: Block[] = [];
  private pages: Page[] = [];
  private starts: number[] = [];
  private cam = new TrackN([0, 0, 0, 0]);
  private P: Pal = PALS.Classic;

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const ly = this.ly, s = this.s;
    this.P = PALS[this.str('palette')] ?? PALS.Classic;
    this.blocks = []; this.pages = [];
    // the title opens the first page when there is room before the first line
    const seq: { ws: KW[]; li: number; section: number; end: number }[] = [];
    const title = s.title || ly.meta?.title || '', first = ly.lines[0]?.start ?? this.a.duration;
    if (title && first > 2.4) { const ws = titleWords(title, s, 0.5); if (ws.length) seq.push({ ws, li: -1, section: ly.lines[0]?.section ?? 0, end: ws[ws.length - 1].land + 0.6 }); }
    ly.lines.forEach((line, li) => { const ws = lineWords(ly, li, s); if (ws.length) seq.push({ ws, li, section: line.section, end: line.end }); });
    const G = 42;
    seq.forEach((q, qi) => {
      const lay = this.layout(q.ws, q.li);
      const prev = this.blocks[this.blocks.length - 1];
      let page = this.pages[this.pages.length - 1];
      let spot: { ox: number; oy: number; rot: number; bb: Box } | null = null;
      if (prev && page && q.section === seq[qi - 1].section && page.blocks.length < 12) {
        for (const c of this.candidates(prev, lay.w, lay.h, q.li, G)) {
          if (!page.blocks.some((k) => overlap(this.blocks[k].bb, c.bb, G * 0.5))) { spot = c; break; }
        }
      }
      if (!spot) {
        page = { dark: this.pages.length % 2 === 0, blocks: [], bb: null };
        this.pages.push(page);
        const ox = (this.pages.length - 1) * 1e6;
        spot = { ox, oy: 0, rot: 0, bb: [ox, 0, ox + lay.w, lay.h] };
      }
      page.bb = union(page.bb, spot.bb);
      page.blocks.push(this.blocks.length);
      this.blocks.push({ li: q.li, page: this.pages.length - 1, ...spot, w: lay.w, h: lay.h, words: lay.words, start: q.ws[0].land, end: q.end, pageBB: [...page.bb] as Box });
    });
    this.starts = this.blocks.map((b) => b.start);
    this.buildCamera();
  }

  /** where the next lock-up can go: under the last one, or turned a quarter to run up or down its side */
  private candidates(P: Block, w: number, h: number, li: number, G: number): { ox: number; oy: number; rot: number; bb: Box }[] {
    const c = Math.cos(P.rot), s = Math.sin(P.rot), r = [c, s], d = [-s, c];
    const mk = (ox: number, oy: number, rot: number) => ({ ox, oy, rot, bb: aabb(ox, oy, rot, w, h) });
    const cont = mk(P.ox + d[0] * (P.h + G), P.oy + d[1] * (P.h + G), P.rot);
    const ccw = mk(P.ox + r[0] * (P.w + G) + d[0] * P.h, P.oy + r[1] * (P.w + G) + d[1] * P.h, P.rot - Math.PI / 2);
    const cw = mk(P.ox + d[0] * (P.h + G) + r[0] * h, P.oy + d[1] * (P.h + G) + r[1] * h, P.rot + Math.PI / 2);
    const hh = (b: number) => hash01(this.seed * 7 + li * 131 + 17, b, 0);
    // turn back towards upright more often than further round
    const turns = (P.rot > 0.1 ? hh(10) < 0.75 : P.rot < -0.1 ? hh(10) < 0.25 : hh(10) < 0.5) ? [ccw, cw] : [cw, ccw];
    return hh(9) < this.num('turns') ? [...turns, cont] : [cont, ...turns];
  }

  private layout(ws: KW[], li: number): { words: SW[]; w: number; h: number } {
    const h = (b: number, c = 0) => hash01(this.seed * 7 + li * 131 + 17, b, c);
    const B = 1000 * (0.82 + 0.36 * h(7));
    const tw = h(3), twist = tw < 0.16 ? 'stencil' : tw < 0.3 ? 'caslon' : 'montserrat';
    const keys = ws.map((w) => (w.small ? 'montserrat600' : w.hero && w.text.length >= 4 ? 'barlowCondIt' : twist));
    const J = justify(ws, chunks(ws, (i) => h(11, i) < 0.42), { B, maxNat: 6.4, capMax: 0.46 * B, lead: 0.1, small: 0.4, gap: 0.17, key: (i) => keys[i] });
    // the word that matters goes red
    let hi = -1;
    ws.forEach((w, i) => {
      if (!w.hero) return;
      const red = RED.has(w.concept ?? ''), cur = hi >= 0 && RED.has(ws[hi].concept ?? '');
      if (hi < 0 || (red && !cur) || (red === cur && w.text.length > ws[hi].text.length)) hi = i;
    });
    const redOn = hi >= 0 && (RED.has(ws[hi].concept ?? '') || h(5) < 0.6);
    const words = ws.map((w, i) => ({ w, key: keys[i], s: J.slots[i], red: redOn && i === hi, dir: Math.floor(h(13, i) * 4), slam: !w.small && J.slots[i].cap > 0.22 * B && h(17, i) < 0.75 }));
    return { words, w: B, h: J.h };
  }

  private buildCamera(): void {
    const { W, H } = this, reduce = this.s.reduceMotion, FX = 0.8, FY = 0.7;
    const cam = new TrackN([0, 0, 0, 0]);
    let prevPage = -1, lastKey = -Infinity;
    const key = (t: number, dur: number, to: C2, ease = inOut) => { const tt = Math.max(t, lastKey + 0.02); cam.key(tt, dur, to, ease); lastKey = tt; };
    this.blocks.forEach((b, bi) => {
      let box: Box | null = null;
      b.words.forEach((sw, i) => {
        box = union(box, sw.s.box);
        const to = frame2(b.ox, b.oy, b.rot, minBox(box, b.w * 0.5, b.w * 0.26), W, H, FX, FY);
        if (i === 0 && b.page !== prevPage) {
          // a new page: cut straight in, a little close, and settle
          const close: C2 = [to[0], to[1], to[2] + 0.22, to[3]];
          if (bi === 0) cam.key(-1, 0, close, inOut); else key(sw.w.land - 0.001, 0, close);
          key(sw.w.land, 0.45, to, outCubic);
        } else if (i === 0) {
          const d = reduce ? 1.0 : 0.55;
          key(sw.w.land - d * 0.7, d, to, inOut);
        } else key(sw.w.land - 0.04, 0.34, to, outCubic);
      });
      prevPage = b.page;
      const next = this.blocks[bi + 1], lastLand = b.words[b.words.length - 1].w.land;
      // a break (or the end): pull back to the whole map so far
      if (!next || next.start - b.end >= 4.5) {
        key(Math.max(lastLand + 0.6, b.end + 0.8), 2.4, frameWorld(b.pageBB, b.rot, W, H, 0.86, 0.8), inOut);
      }
    });
    this.cam = cam.done();
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H, P } = this;
    let lo = 0, hi = this.starts.length - 1, bi = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (this.starts[m] <= t + 1e-4) { bi = m; lo = m + 1; } else hi = m - 1; }
    const page = this.pages[bi >= 0 ? this.blocks[bi].page : 0];
    const dark = page ? page.dark : true, ink = dark ? P.darkInk : P.lightInk;
    if (!mask) vignette(g, W, H, dark ? P.dark[0] : P.light[0], dark ? P.dark[1] : P.light[1]);
    if (page) {
      const c = this.cam.at(t);
      if (!this.s.reduceMotion) { c[3] += 0.012 * Math.sin(t * 0.45); c[2] += 0.012 * Math.sin(t * 0.31 + 1); }
      g.save();
      applyCam2(g, c, W, H);
      const R = Math.hypot(W, H) / 2 / Math.exp(c[2]);
      for (const k of page.blocks) {
        const b = this.blocks[k];
        if (b.start - 0.05 > t) break;
        if (b.bb[2] < c[0] - R || b.bb[0] > c[0] + R || b.bb[3] < c[1] - R || b.bb[1] > c[1] + R) continue;
        this.drawBlock(g, b, t, mask, ink);
      }
      g.restore();
    }
    if (!mask) subtitle(g, this.ly.lines[lineAt(this.ly, t)], t, this.s, W, H, dark ? '#ffffff' : '#111111');
  }

  private drawBlock(g: Ctx2D, b: Block, t: number, mask: boolean, ink: string): void {
    const reduce = this.s.reduceMotion, copies = reduce ? 0 : Math.round(3 * this.num('blur'));
    g.save();
    g.translate(b.ox, b.oy); g.rotate(b.rot);
    for (const sw of b.words) {
      const age = t - sw.w.land;
      if (age < 0) continue;
      const s = sw.s, fill = mask ? maskFill(age) : sw.red ? this.P.red : ink;
      const draw = (dx: number, dy: number) => slotText(g, sw.w.text, sw.key, s, fill, dx, dy);
      g.globalAlpha = sw.w.small && !mask ? 0.92 : 1;
      if (reduce) { g.globalAlpha *= clamp01(age / 0.18); draw(0, 0); }
      else if (sw.slam) slam(g, age, 0.2, 1.8, (s.box[0] + s.box[2]) / 2, (s.box[1] + s.box[3]) / 2, copies, mask, () => draw(0, 0));
      else {
        const [ux, uy] = s.vert ? [0, 1] : DIRS[sw.dir];
        const dist = (s.vert ? s.len : Math.max(s.len, s.cap * 2.2)) * 1.1;
        smear(g, age, 0.22, ux * dist, uy * dist, copies, mask, draw);
      }
    }
    g.globalAlpha = 1;
    g.restore();
  }
}

function aabb(ox: number, oy: number, rot: number, w: number, h: number): Box {
  const c = Math.cos(rot), s = Math.sin(rot);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]]) { const X = ox + x * c - y * s, Y = oy + x * s + y * c; x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y); }
  return [x0, y0, x1, y1];
}
const overlap = (a: Box, b: Box, m: number) => a[0] < b[2] + m && b[0] < a[2] + m && a[1] < b[3] + m && b[1] < a[3] + m;

registerEffect(Spiral);
