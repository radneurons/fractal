// SPLIT-FLAP — a station departure board. Each line is set into rows of flaps; as each word lands its characters
// riffle through the alphabet with real half-flap animation (the top flap falls, then the bottom) and settle exactly
// on the word's onset. A new line clears the board in a cascade; strong words are amber; status lights tick on the
// beat.
// Reduce motion: characters flip once, without riffling.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { maskFill } from './common.ts';
import { type Ctx2D, clamp01, cleanDisplay, subtitle, lineAt } from '../render/textkit.ts';
import { font, sizeForCap } from '../render/sdf.ts';
import { hash01, lowerBound } from '../analysis/dsp.ts';
import { sceneClock } from './kit2d.ts';

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const THEMES: Record<string, { board: string; cell: string; ink: string; hot: string }> = {
  Classic: { board: '#121314', cell: '#1E1F21', ink: '#F2F2EE', hot: '#FFB000' },
  Amber: { board: '#0E0B06', cell: '#1B160D', ink: '#FFC24A', hot: '#FFFFFF' },
  White: { board: '#D9D9D4', cell: '#F4F4F0', ink: '#151515', hot: '#D3141B' },
};
interface Slot { row: number; col: number; ch: string; land: number; flips: number; hot: boolean; word: number }
interface Board { slots: Slot[]; start: number }

export class SplitFlap extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'splitflap', name: 'Split-Flap', kind: '2d',
    description: 'A station departure board: every letter riffles through the alphabet on real split flaps and settles exactly on the beat of the word.',
    affinity: aff(0.6, 0.65, 0.85, 0.7, 0.55, 0.45, 0.65, 0.6),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('theme', 'Board', 'Look', 'Classic', ['Classic', 'Amber', 'White']),
      range('riffle', 'Riffle', 'Flaps', 1, 0, 2, 0.01),
    ],
  };
  readonly meta = SplitFlap.meta;
  private cols = 20;
  private rows = 5;
  private boards: Board[] = [];

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const { W, H } = this, ly = this.ly, antic = this.s.anticipationMs / 1000;
    const portrait = H > W;
    this.cols = portrait ? 12 : W / H > 1.5 ? 22 : 16;
    this.rows = portrait ? 8 : 5;
    const riffle = this.s.reduceMotion ? 0 : this.num('riffle');
    this.boards = ly.lines.map((line, li) => {
      const words = line.words.map((i) => ly.words[i]);
      // wrap words into rows of `cols` characters, centred, rows centred vertically
      const rowsW: { text: string; idx: number[] }[] = [{ text: '', idx: [] }];
      words.forEach((w, wi) => {
        const txt = cleanDisplay(w, 'upper').slice(0, this.cols);
        const cur = rowsW[rowsW.length - 1];
        if (cur.text && cur.text.length + 1 + txt.length > this.cols) rowsW.push({ text: '', idx: [] });
        const r = rowsW[rowsW.length - 1];
        r.text += (r.text ? ' ' : '') + txt; r.idx.push(wi);
      });
      const used = rowsW.slice(0, this.rows);
      const top = Math.floor((this.rows - used.length) / 2);
      const slots: Slot[] = [];
      used.forEach((r, ri) => {
        let col = Math.floor((this.cols - r.text.length) / 2);
        r.idx.forEach((wi, k) => {
          const w = words[wi], txt = cleanDisplay(w, 'upper').slice(0, this.cols);
          [...txt].forEach((ch, ci) => {
            slots.push({ row: top + ri, col: col + ci, ch, land: w.start - antic + ci * 0.012, flips: ch === ' ' ? 0 : Math.round((2 + 4 * hash01(li, wi * 31 + ci, 5)) * riffle), hot: w.role === 'hero', word: wi });
          });
          col += txt.length + (k < r.idx.length - 1 ? 1 : 0);
        });
      });
      return { slots, start: line.start - antic };
    });
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H } = this, ly = this.ly, antic = this.s.anticipationMs / 1000;
    const th = THEMES[this.str('theme')] ?? THEMES.Classic;
    const ck = sceneClock(ly, t, antic + 0.05, this.a.duration);
    const B = ck.brk ? null : this.boards[ck.li];
    const P = !ck.brk && ck.li > 0 ? this.boards[ck.li - 1] : null;
    // board geometry
    const gap = Math.max(2, W * 0.004);
    const cw = Math.min((W * 0.92 - gap * (this.cols - 1)) / this.cols, (H * 0.72 - gap * (this.rows - 1)) / this.rows / 1.45);
    const ch = cw * 1.45;
    const bw = this.cols * cw + (this.cols - 1) * gap, bh = this.rows * ch + (this.rows - 1) * gap;
    const x0 = (W - bw) / 2, y0 = (H - bh) / 2;
    if (!mask) {
      g.fillStyle = '#050505'; g.fillRect(0, 0, W, H);
      g.fillStyle = th.board; g.fillRect(x0 - cw * 0.5, y0 - ch * 0.5, bw + cw, bh + ch);
      // status lights tick on the beat
      const bi = lowerBound(this.a.beats, t + 1e-6);
      for (let i = 0; i < this.rows; i++) { g.fillStyle = (bi + i) % 4 === 0 ? '#3DFF6E' : '#1B3A22'; g.beginPath(); g.arc(x0 - cw * 0.25, y0 + i * (ch + gap) + ch / 2, cw * 0.09, 0, Math.PI * 2); g.fill(); }
    }
    const grid: (Slot | null)[] = new Array(this.rows * this.cols).fill(null);
    const old: (Slot | null)[] = new Array(this.rows * this.cols).fill(null);
    if (B) for (const s of B.slots) grid[s.row * this.cols + s.col] = s;
    if (P) for (const s of P.slots) old[s.row * this.cols + s.col] = s;
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) {
      const x = x0 + c * (cw + gap), y = y0 + r * (ch + gap);
      const s = grid[r * this.cols + c], o = old[r * this.cols + c];
      // what this flap shows: the previous line's character until the board clears (a cascade), then the new one
      let from = ' ', to = ' ', u = 1, hot = false, age = -1;
      const clearAt = B ? B.start - 0.25 + c * 0.012 + r * 0.02 : 0;
      if (s && t >= s.land - s.flips * 0.05 - 0.05) {
        const k = t - (s.land - s.flips * 0.05);
        const step = Math.floor(k / 0.05);
        const seq = (i: number) => (i >= s.flips ? s.ch : ABC[Math.floor(hash01(c * 13 + r, i, s.word) * ABC.length)]);
        to = seq(Math.max(0, step)); from = step <= 0 ? (o && t < clearAt ? o.ch : ' ') : seq(step - 1);
        u = step >= s.flips ? clamp01((t - s.land) / 0.05 + 1) : clamp01((k % 0.05) / 0.05);
        if (step < 0) { to = from; u = 1; }
        hot = s.hot && step >= s.flips; age = t - s.land;
      } else if (o && B && t < clearAt + 0.05) {
        from = o.ch; to = t >= clearAt ? ' ' : o.ch; u = t >= clearAt ? clamp01((t - clearAt) / 0.05) : 1; hot = o.hot;
      }
      this.flap(g, x, y, cw, ch, from, to, u, hot ? th.hot : th.ink, th, mask, age);
    }
    if (!mask) subtitle(g, ly.lines[lineAt(ly, t)], t, this.s, W, H, '#fff');
  }

  /** one split flap changing from `a` to `b`: the top half falls during u 0..0.5, the bottom half lands 0.5..1 */
  private flap(g: Ctx2D, x: number, y: number, w: number, h: number, a: string, b: string, u: number, ink: string, th: { cell: string }, mask: boolean, age: number): void {
    const half = h / 2, cap = h * 0.55;
    const glyph = (ch: string, top: boolean, sy = 1) => {
      g.save(); g.beginPath(); g.rect(x, top ? y : y + half, w, half); g.clip();
      if (!mask) { g.fillStyle = th.cell; g.fillRect(x, top ? y : y + half, w, half); }
      if (ch !== ' ') {
        g.translate(x + w / 2, y + half); g.scale(1, sy);
        g.font = font('oswald', sizeForCap('oswald', cap)); g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillStyle = mask ? (b === ch && age >= 0 ? maskFill(age) : '#000') : ink; g.fillText(ch, 0, cap * 0.02);
      }
      g.restore();
    };
    if (u >= 1 || a === b) { glyph(b, true); glyph(b, false); }
    else if (u < 0.5) {
      // behind: the new top, the old bottom; in front: the old top flap folding down
      glyph(b, true); glyph(a, false);
      g.save(); g.beginPath(); g.rect(x, y, w, half); g.clip(); g.translate(0, y + half); g.scale(1, 1 - u * 2); g.translate(0, -(y + half)); glyph(a, true); g.restore();
    } else {
      glyph(b, true); glyph(a, false);
      g.save(); g.translate(0, y + half); g.scale(1, (u - 0.5) * 2); g.translate(0, -(y + half)); glyph(b, false); g.restore();
    }
    if (!mask) { g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(x, y + half - Math.max(1, h * 0.012), w, Math.max(1.5, h * 0.024)); g.fillStyle = 'rgba(255,255,255,0.04)'; g.fillRect(x, y, w, h * 0.12); }
  }
}
registerEffect(SplitFlap);
