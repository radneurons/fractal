// SCHEMATIC — the song is set as a technical poster on deep navy, Swiss style. Lines run down columns that wrap into
// tiers; big words carry the line and small words sit stacked two-up beside them. Letters rise out of their baselines
// one after another, hairline rules draw themselves under each line and link the lines of a column, a dot runs along
// the current rule as the line is sung, a cluster of orange bars beside each line pulses with the music's loudness,
// and choruses get a blueprint panel with a fine grid that wipes in behind them. The camera makes straight, smooth
// pans from line to line (no roll); breaks and the ending pull back to show the whole poster. No labels, no numbers.
// Reduce motion: letters fade in place, rules appear without drawing on, slower pans.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, toggle, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { type Ctx2D, clamp01, subtitle, lineAt } from '../render/textkit.ts';
import { hash01, sample } from '../analysis/dsp.ts';
import { type KW, type C2, lineWords, titleWords, chunks, uw, TrackN, frame2, applyCam2, minBox, union, riseText, vignette, inOut, outCubic } from './kinetic.ts';

interface Pal { bg: [string, string]; ink: string; rule: string; panel: string; grid: string; acc: string }
const PALS: Record<string, Pal> = {
  Navy: { bg: ['#142034', '#09111C'], ink: '#EFE7D5', rule: 'rgba(239,231,213,0.42)', panel: '#1F4B69', grid: 'rgba(239,231,213,0.10)', acc: '#E4672C' },
  Graphite: { bg: ['#262626', '#0E0E0E'], ink: '#EDEDED', rule: 'rgba(237,237,237,0.4)', panel: '#33393F', grid: 'rgba(237,237,237,0.09)', acc: '#F2C230' },
  Midnight: { bg: ['#17132E', '#08060F'], ink: '#ECE8F6', rule: 'rgba(236,232,246,0.4)', panel: '#2C2560', grid: 'rgba(236,232,246,0.1)', acc: '#FF4F7B' },
};
type Box = [number, number, number, number];
const CHORUS = new Set(['chorus', 'drop', 'hook']);

interface XW { w: KW; key: string; ox: number; oy: number; cap: number; vert: boolean; box: Box; row: number }
interface XRule { x0: number; x1: number; y: number; t: number }
interface XBlock { li: number; col: number; x: number; y: number; h: number; words: XW[]; rules: XRule[]; rule: XRule; start: number; end: number; lastLand: number; meter: { x: number; base: number; h: number }; posterBB: Box; colStart: boolean }
interface Panel { bb: Box; t: number }

export class Schematic extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'schematic', name: 'Schematic', kind: '2d',
    description: 'A Swiss technical poster on deep navy: letters rise out of their baselines, hairline rules draw themselves between lines, blueprint panels wipe in behind choruses and orange bars pulse with the music; smooth straight pans, then the whole poster.',
    affinity: aff(0.45, 0.7, 0.9, 0.65, 0.65, 0.55, 0.5, 0.45),
    supportsTransparent: false, ownsTitle: true,
    params: [
      select('palette', 'Palette', 'Look', 'Navy', ['Navy', 'Graphite', 'Midnight']),
      toggle('meters', 'Level bars', 'Look', true),
      toggle('panels', 'Blueprint panels', 'Look', true),
    ],
  };
  readonly meta = Schematic.meta;
  private blocks: XBlock[] = [];
  private panels: Panel[] = [];
  private cam = new TrackN([0, 0, 0, 0]);
  private P: Pal = PALS.Navy;
  private C = 1200;

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const ly = this.ly, s = this.s, a = this.a, portrait = this.H > this.W;
    this.P = PALS[this.str('palette')] ?? PALS.Navy;
    const C = (this.C = portrait ? 820 : 1200), GUT = 340, COLH = portrait ? 2300 : 1500;
    this.blocks = []; this.panels = [];
    const seq: { ws: KW[]; li: number; section: number; end: number }[] = [];
    const title = s.title || ly.meta?.title || '', first = ly.lines[0]?.start ?? a.duration;
    if (title && first > 2.4) { const ws = titleWords(title, s, 0.6, 0.4); if (ws.length) { for (const w of ws) w.hero = true; seq.push({ ws, li: -1, section: ly.lines[0]?.section ?? 0, end: ws[ws.length - 1].land + 0.8 }); } }
    ly.lines.forEach((line, li) => { const ws = lineWords(ly, li, s); if (ws.length) seq.push({ ws, li, section: line.section, end: line.end }); });
    const lays = seq.map((q) => this.layout(q.ws, q.li, C, CHORUS.has(a.sections[q.section]?.label ?? '') && q.li >= 0));
    // how many columns the song needs, so the tiers can wrap into a poster the shape of the screen
    let nCols = 1, yy = 0, any = false;
    seq.forEach((q, qi) => { if (any && ((qi > 0 && q.section !== seq[qi - 1].section) || yy + lays[qi].h > COLH)) { nCols++; yy = 0; } any = true; yy += lays[qi].h + 150; });
    const PER = Math.max(portrait ? 1 : 2, Math.min(nCols, Math.round(Math.sqrt((nCols * COLH * 0.75 * this.W) / ((C + GUT) * this.H)))));
    let col = 0, y = 0, tierTop = 0, tierBottom = 0, colHasBlocks = false;
    let poster: Box | null = null, panelBB: Box | null = null, panelT = 0, panelKey = '';
    const closePanel = () => { if (panelBB) this.panels.push({ bb: panelBB, t: panelT }); panelBB = null; panelKey = ''; };
    seq.forEach((q, qi) => {
      const lay = lays[qi];
      const newSection = qi > 0 && q.section !== seq[qi - 1].section;
      if (colHasBlocks && (newSection || y + lay.h > COLH)) {
        col++; y = 0; colHasBlocks = false;
        if (col % PER === 0) { tierTop = tierBottom + 420; y = 0; }
      }
      const x = (col % PER) * (C + GUT), oy = tierTop + y;
      const words = lay.words.map((w) => ({ ...w, ox: w.ox + x, oy: w.oy + oy, box: [w.box[0] + x, w.box[1] + oy, w.box[2] + x, w.box[3] + oy] as Box }));
      const start = q.ws[0].land, lastLand = q.ws[q.ws.length - 1].land;
      const rules = lay.rules.map((r) => ({ x0: r.x0 + x, x1: r.x1 + x, y: r.y + oy, t: r.t }));
      const rule = { x0: x - 60, x1: x + C + 60, y: oy + lay.h, t: start };
      const bb: Box = [x - 150, oy - 20, x + C + 80, oy + lay.h + 30];
      poster = union(poster, bb);
      this.blocks.push({ li: q.li, col, x, y: oy, h: lay.h, words, rules, rule, start, end: q.end, lastLand, meter: { x: x - 140, base: oy + lay.meterBase, h: lay.meterH }, posterBB: [...poster] as Box, colStart: !colHasBlocks });
      // blueprint panel behind a chorus run within one column
      const chorus = q.li >= 0 && CHORUS.has(a.sections[q.section]?.label ?? '');
      const k = `${q.section}:${col}`;
      if (!chorus || k !== panelKey) closePanel();
      if (chorus) { if (!panelBB) { panelT = start - 0.4; panelKey = k; } panelBB = union(panelBB, [x - 190, oy - 90, x + C + 120, oy + lay.h + 90]); }
      colHasBlocks = true;
      y += lay.h + 150;
      tierBottom = Math.max(tierBottom, oy + lay.h);
    });
    closePanel();
    this.buildCamera();
  }

  /** a line as left-aligned rows: big words carry it, small words stack two-up beside the word they lean on;
   *  in a chorus a long hero may stand on end up the right-hand side */
  private layout(ws: KW[], li: number, C: number, chorus: boolean): { words: XW[]; rules: XRule[]; h: number; meterBase: number; meterH: number } {
    const h = (b: number, c = 0) => hash01(this.seed * 3 + li * 977 + 5, b, c);
    const keyOf = (w: KW) => (w.small ? 'barlowMed' : 'barlowSemi');
    const capOf = (w: KW) => { const c = w.hero ? (w.text.length <= 6 ? 270 : 220) : 128; return Math.min(c, (C * 0.98) / uw(w.text, keyOf(w))); };
    let vi = -1;
    if (chorus) { ws.forEach((w, i) => { if (w.hero && w.text.length >= 5 && (vi < 0 || w.text.length > ws[vi].text.length)) vi = i; }); if (vi >= 0 && h(3) > 0.5) vi = -1; }
    const capV = 150, flowW = vi >= 0 ? C - capV - 50 : C;
    const out: XW[] = new Array(ws.length);
    const rules: XRule[] = [];
    // rows of chunks; a chunk's height is its word's cap and its stacks take that height two-up
    const ch = chunks(ws, () => false).map((c) => c.filter((u) => !(u.kind === 'word' && u.ws[0] === vi))).filter((c) => c.length);
    type Item = { i: number; dx: number; cap: number; yOff: number };
    const rows: { items: Item[]; w: number; cap: number }[] = [];
    let row: { items: Item[]; w: number; cap: number } = { items: [], w: 0, cap: 0 };
    for (const c of ch) {
      const word = c.find((u) => u.kind === 'word');
      const wc = word ? capOf(ws[word.ws[0]]) : 128, sc = wc * 0.42;
      const items: Item[] = [];
      let cw = 0;
      c.forEach((u, ui) => {
        if (ui) cw += wc * 0.14;
        if (u.kind === 'word') { const i = u.ws[0]; items.push({ i, dx: cw, cap: wc, yOff: 0 }); cw += uw(ws[i].text, keyOf(ws[i])) * wc; }
        else {
          const smallCap = word ? sc : 72, sw = Math.max(...u.ws.map((i) => uw(ws[i].text, keyOf(ws[i])))) * smallCap;
          u.ws.forEach((i, j) => { const len = uw(ws[i].text, keyOf(ws[i])) * smallCap; items.push({ i, dx: cw + (u.pre ? sw - len : 0), cap: smallCap, yOff: u.ws.length === 2 && j === 0 ? -(wc - smallCap) : word ? -(wc - smallCap) / 2 * (u.ws.length === 1 ? 1 : 0) : 0 }); });
          cw += sw;
        }
      });
      const gap = row.items.length ? Math.max(row.cap, wc) * 0.2 : 0;
      if (row.items.length && row.w + gap + cw > flowW) { rows.push(row); row = { items: [], w: 0, cap: 0 }; }
      const x0 = row.items.length ? row.w + Math.max(row.cap, wc) * 0.2 : 0;
      for (const it of items) row.items.push({ ...it, dx: it.dx + x0 });
      row.w = x0 + cw; row.cap = Math.max(row.cap, wc);
    }
    if (row.items.length) rows.push(row);
    let y = 0, meterBase = 0, meterH = 0;
    rows.forEach((r, ri) => {
      const base = y + r.cap;
      for (const it of r.items) {
        const w = ws[it.i], oy = base + it.yOff, len = uw(w.text, keyOf(w)) * it.cap;
        out[it.i] = { w, key: keyOf(w), ox: it.dx, oy, cap: it.cap, vert: false, box: [it.dx, oy - it.cap, it.dx + len, oy], row: ri };
      }
      if (ri === 0 || r.cap > meterH) { meterBase = base; meterH = r.cap; }
      if (ri < rows.length - 1) rules.push({ x0: -20, x1: r.w + 40, y: base + r.cap * 0.2, t: ws[r.items[0].i].land });
      y = base + Math.max(60, r.cap * 0.42);
    });
    let hgt = rows.length ? y - Math.max(60, rows[rows.length - 1].cap * 0.42) + rows[rows.length - 1].cap * 0.24 : 0;
    if (vi >= 0) {
      const w = ws[vi], len = uw(w.text, 'barlowSemi') * capV;
      hgt = Math.max(hgt, len + 20);
      out[vi] = { w, key: 'barlowSemi', ox: C, oy: hgt - 10, cap: capV, vert: true, box: [C - capV, hgt - 10 - len, C, hgt - 10], row: -1 };
    }
    return { words: out, rules, h: hgt, meterBase, meterH };
  }

  private buildCamera(): void {
    const { W, H } = this, reduce = this.s.reduceMotion, FX = 0.82, FY = 0.62, C = this.C;
    const cam = new TrackN([0, 0, 0, 0]);
    let lastKey = -Infinity;
    const key = (t: number, dur: number, to: C2, ease = inOut) => { const tt = Math.max(t, lastKey + 0.02); cam.key(tt, dur, to, ease); lastKey = tt; };
    this.blocks.forEach((b, bi) => {
      let box: Box | null = [b.x - 150, b.y, b.x - 40, b.y + 10];
      b.words.forEach((xw, i) => {
        box = union(box, xw.box);
        // frame what has landed plus the rest of this row, so words landing further along it aren't cut off
        let view: Box = box;
        for (const o of b.words) if (o.row === xw.row && o.row >= 0) view = union(view, o.box);
        const to = frame2(0, 0, 0, minBox(view, C * 0.62, C * 0.3), W, H, FX, FY);
        if (bi === 0 && i === 0) cam.key(-1, 0, to, inOut);
        else if (i === 0) { const d = (b.colStart ? 1.0 : 0.6) * (reduce ? 1.5 : 1); key(xw.w.land - d * 0.75, d, to, inOut); }
        else key(xw.w.land - 0.25, reduce ? 0.8 : 0.45, to, outCubic);
      });
      const next = this.blocks[bi + 1];
      if (!next || next.start - b.end >= 4.5) key(Math.max(b.lastLand + 0.8, b.end + 0.8), 2.6, frame2(0, 0, 0, b.posterBB, W, H, 0.9, 0.86), inOut);
    });
    this.cam = cam.done();
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H, P } = this, reduce = this.s.reduceMotion;
    if (!mask) vignette(g, W, H, P.bg[0], P.bg[1]);
    const c = this.cam.at(t), z = Math.exp(c[2]);
    g.save();
    applyCam2(g, c, W, H);
    const vx0 = c[0] - W / 2 / z, vx1 = c[0] + W / 2 / z, vy0 = c[1] - H / 2 / z, vy1 = c[1] + H / 2 / z;
    const vis = (b: Box) => b[2] > vx0 && b[0] < vx1 && b[3] > vy0 && b[1] < vy1;
    const lw = 1.6 / z;
    if (!mask) {
      // blueprint panels
      if (this.bool('panels')) for (const p of this.panels) {
        if (t < p.t || !vis(p.bb)) continue;
        const u = reduce ? clamp01((t - p.t) / 0.4) : outCubic((t - p.t) / 0.7), x1 = p.bb[0] + (p.bb[2] - p.bb[0]) * u;
        g.save();
        if (reduce) g.globalAlpha = u;
        g.beginPath(); g.rect(p.bb[0], p.bb[1], (reduce ? p.bb[2] : x1) - p.bb[0], p.bb[3] - p.bb[1]); g.clip();
        g.fillStyle = P.panel; g.fillRect(p.bb[0], p.bb[1], p.bb[2] - p.bb[0], p.bb[3] - p.bb[1]);
        g.strokeStyle = P.grid; g.lineWidth = lw; g.beginPath();
        for (let x = p.bb[0] + 60; x < p.bb[2]; x += 60) { g.moveTo(x, p.bb[1]); g.lineTo(x, p.bb[3]); }
        for (let y = p.bb[1] + 60; y < p.bb[3]; y += 60) { g.moveTo(p.bb[0], y); g.lineTo(p.bb[2], y); }
        g.stroke();
        g.strokeStyle = P.rule; g.lineWidth = lw * 1.4; g.strokeRect(p.bb[0], p.bb[1], p.bb[2] - p.bb[0], p.bb[3] - p.bb[1]);
        g.restore();
      }
    }
    for (let bi = 0; bi < this.blocks.length; bi++) {
      const b = this.blocks[bi];
      if (b.start - 0.05 > t) break;
      if (!vis([b.x - 200, b.y - 300, b.x + this.C + 200, b.y + b.h + 200])) continue;
      if (!mask) this.furniture(g, b, this.blocks[bi - 1], t, lw);
      for (const xw of b.words) {
        const age = t - xw.w.land;
        if (age < 0) continue;
        g.save();
        g.translate(xw.ox, xw.oy);
        if (xw.vert) g.rotate(-Math.PI / 2);
        g.globalAlpha = xw.w.small && !mask ? 0.82 : 1;
        riseText(g, xw.w.text, xw.key, xw.cap, age, reduce, P.ink, mask);
        g.restore();
      }
    }
    g.restore();
    if (!mask) subtitle(g, this.ly.lines[lineAt(this.ly, t)], t, this.s, W, H, '#ffffff');
  }

  /** rules, the link down the column, the running dot and the level bars */
  private furniture(g: Ctx2D, b: XBlock, prev: XBlock | undefined, t: number, lw: number): void {
    const P = this.P, reduce = this.s.reduceMotion;
    const grow = (t0: number, d: number) => (reduce ? (t >= t0 ? 1 : 0) : outCubic((t - t0) / d));
    g.strokeStyle = P.rule; g.lineWidth = lw;
    g.beginPath();
    for (const r of b.rules) { const u = grow(r.t, 0.5); if (u > 0) { g.moveTo(r.x0, r.y); g.lineTo(r.x0 + (r.x1 - r.x0) * u, r.y); } }
    const u = grow(b.rule.t, 0.8);
    if (u > 0) { g.moveTo(b.rule.x0, b.rule.y); g.lineTo(b.rule.x0 + (b.rule.x1 - b.rule.x0) * u, b.rule.y); }
    // the link from the line above, down the right-hand edge
    if (prev && prev.col === b.col) {
      const v = grow(b.rule.t + 0.25, 0.6);
      if (v > 0) { const x = b.rule.x1, y0 = prev.rule.y; g.moveTo(x, y0); g.lineTo(x, y0 + (b.rule.y - y0) * v); }
    }
    g.stroke();
    // ticks and the running dot
    if (u >= 1) {
      g.fillStyle = P.ink;
      g.fillRect(b.rule.x1 - 2 * lw, b.rule.y - 14, 4 * lw, 28);
      g.fillRect(b.rule.x0 - 2 * lw, b.rule.y - 10, 4 * lw, 20);
    }
    if (b.li >= 0 && t >= b.start) {
      const p = clamp01((t - b.start) / Math.max(0.5, b.end - b.start));
      g.fillStyle = this.P.acc;
      g.beginPath(); g.arc(b.rule.x0 + (b.rule.x1 - b.rule.x0) * p * u, b.rule.y, 9, 0, Math.PI * 2); g.fill();
    }
    // level bars: live while the line is sung, then they hold
    if (this.bool('meters') && b.li >= 0 && b.meter.h > 0) {
      const tt = Math.min(t, b.end), live = t <= b.end + 0.3;
      g.fillStyle = P.acc; g.globalAlpha = live ? 1 : 0.55;
      for (let i = 0; i < 6; i++) {
        const lv = clamp01(sample(this.a.loud, Math.max(0, tt - i * 0.07)));
        const hh = b.meter.h * (0.12 + 0.88 * lv) * grow(b.start, 0.4);
        g.fillRect(b.meter.x + i * 18, b.meter.base - hh, 9, hh);
      }
      g.globalAlpha = 1;
    }
  }
}
registerEffect(Schematic);
