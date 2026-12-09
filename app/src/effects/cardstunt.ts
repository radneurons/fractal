// CARD STUNT — a packed stadium in perspective, thousands of fans holding coloured cards. Together the cards spell
// the current word in giant pixel letters over team-colour stripes; each new word sweeps across the stands as a wave
// of flipping cards, a "Mexican wave" rolls through on downbeats in choruses, and the cards jiggle by hand on twos.
// Reduce motion: no jiggle or wave; cards flip in place.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { type Ctx2D, clamp01, cleanDisplay, subtitle, lineAt } from '../render/textkit.ts';
import { hash01, lowerBound } from '../analysis/dsp.ts';
import { sceneClock, landed, tokens, bitmap, unit, type Tok } from './kit2d.ts';

const TEAMS: Record<string, { a: string; b: string; text: string }> = {
  Crimson: { a: '#C8102E', b: '#7A0A1C', text: '#FFFFFF' },
  Royal: { a: '#1D3FD8', b: '#0B1F6E', text: '#FFD400' },
  Emerald: { a: '#0B8F4D', b: '#055A30', text: '#FFFFFF' },
};

export class CardStunt extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'cardstunt', name: 'Card Stunt', kind: '2d',
    description: 'A stadium crowd holding up coloured cards spells each word in giant pixels; new words sweep across the stands as a wave of flipping cards.',
    affinity: aff(0.9, 0.4, 0.55, 0.45, 0.75, 0.35, 0.9, 0.75),
    supportsTransparent: false, ownsTitle: false,
    params: [select('team', 'Team colours', 'Look', 'Crimson', ['Crimson', 'Royal', 'Emerald'])],
  };
  readonly meta = CardStunt.meta;
  private R = 30;
  private C = 72;
  private toks: Tok[][] = [];
  private maps = new Map<string, { w: number; h: number; on: Uint8Array }>();

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const portrait = this.H > this.W;
    this.R = portrait ? 48 : 30; this.C = portrait ? 34 : Math.round(30 * (this.W / this.H) * 1.35);
    this.toks = this.ly.lines.map((line) => tokens(this.ly, line, this.s, 'bebas'));
    this.maps.clear();
  }

  private map(text: string): { w: number; h: number; on: Uint8Array } {
    let m = this.maps.get(text);
    // as tall as the stands allow, but never wider than them
    if (!m) { const rows = Math.max(5, Math.min(Math.round(this.R * 0.55), Math.floor((this.C - 2) / Math.max(0.2, unit(text, 'bebas'))))); m = bitmap(text, rows, 'bebas'); this.maps.set(text, m); }
    return m;
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H, R, C } = this, ly = this.ly, antic = this.s.anticipationMs / 1000, reduce = this.s.reduceMotion;
    const team = TEAMS[this.str('team')] ?? TEAMS.Crimson;
    const ck = sceneClock(ly, t, antic + 0.05, this.a.duration);
    const toks = ck.brk ? null : this.toks[ck.li];
    // the word on the cards now, and the one before it (for the flip wave)
    const cur = toks ? (landed(toks, t, antic, true) ?? landed(toks, t, antic)) : null;
    const word = cur && toks ? cleanDisplay(toks[cur.i].w, 'upper') : '';
    const prevI = cur && toks ? [...toks.slice(0, cur.i)].reverse().find((p) => p.w.role !== 'connective' && !p.w.backing) : undefined;
    const prev = prevI ? cleanDisplay(prevI.w, 'upper') : '';
    const since = cur ? t - cur.t : 9;
    const M = word ? this.map(word) : null, PM = prev ? this.map(prev) : null;
    if (!mask) {
      const sky = g.createLinearGradient(0, 0, 0, H * 0.2); sky.addColorStop(0, '#0A0E1A'); sky.addColorStop(1, '#1B2333');
      g.fillStyle = sky; g.fillRect(0, 0, W, H);
      // floodlight glow
      for (const x of [W * 0.15, W * 0.85]) { const gr = g.createRadialGradient(x, 0, 0, x, 0, H * 0.5); gr.addColorStop(0, 'rgba(255,255,230,0.25)'); gr.addColorStop(1, 'rgba(255,255,230,0)'); g.fillStyle = gr; g.fillRect(0, 0, W, H); }
    }
    const sec = this.a.sections.find((s) => t >= s.start && t < s.end), loud = sec?.label === 'chorus' || sec?.label === 'drop';
    const di = lowerBound(this.a.downbeats, t + 1e-6) - 1, sinceDb = di >= 0 ? t - this.a.downbeats[di] : 9;
    const pose = Math.floor(t * 12);
    const top = H * 0.1, bottom = H * 1.02;
    // placing a bitmap centred on the stands
    const cell = (m: { w: number; h: number; on: Uint8Array } | null, r: number, c: number) => {
      if (!m) return false;
      const ox = Math.floor((C - m.w) / 2), oy = Math.floor((R - m.h) / 2);
      const x = c - ox, y = r - oy;
      return x >= 0 && y >= 0 && x < m.w && y < m.h && m.on[y * m.w + x] === 1;
    };
    for (let r = 0; r < R; r++) {
      const zr = r / (R - 1);
      const y = top + (bottom - top) * Math.pow(zr, 1.25), yN = top + (bottom - top) * Math.pow((r + 1) / (R - 1), 1.25);
      const rowH = Math.max(2, yN - y), span = W * (0.7 + 0.45 * zr), cw = span / C, xL = W / 2 - span / 2;
      // stand tier behind the row
      if (!mask) { g.fillStyle = r % 2 ? '#0D1018' : '#11151F'; g.fillRect(0, y, W, rowH + 1); }
      for (let c = 0; c < C; c++) {
        // flip wave: sweeps left to right as the word changes
        const delay = (c / C) * 0.35 + (r / R) * 0.05;
        const fl = reduce ? (since >= 0 ? 1 : 0) : clamp01((since - delay) / 0.08);
        const onNew = cell(M, r, c), onOld = cell(PM, r, c);
        const showNew = fl >= 0.5;
        const on = showNew ? onNew : onOld;
        let col = on ? team.text : (Math.floor(r / 3) + (showNew ? 0 : 1)) % 2 ? team.a : team.b;
        if (mask) col = on && showNew ? '#ffffff' : '#000000';
        // the card's tilt: edge-on at the middle of the flip, jiggling by hand otherwise
        const tilt = fl > 0 && fl < 1 && onNew !== onOld ? Math.abs(Math.cos(fl * Math.PI)) : 1;
        const jig = reduce || mask ? 0 : (hash01(r * 131 + c, pose, 3) - 0.5) * rowH * 0.12;
        const wave = !reduce && loud ? Math.exp(-Math.pow((c / C - (sinceDb * 1.2 - 0.1)) / 0.06, 2)) * rowH * 0.5 : 0;
        const ch = rowH * 0.86 * tilt;
        g.fillStyle = col;
        g.fillRect(xL + c * cw + cw * 0.06, y + (rowH - ch) / 2 - wave + jig, cw * 0.88, ch);
      }
    }
    if (!mask) {
      // a shadow under the roof and a vignette
      const vg = g.createRadialGradient(W / 2, H * 0.55, H * 0.3, W / 2, H * 0.55, W * 0.8); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.5)');
      g.fillStyle = vg; g.fillRect(0, 0, W, H);
      subtitle(g, ly.lines[lineAt(ly, t)], t, this.s, W, H, '#fff');
    }
  }
}
registerEffect(CardStunt);
