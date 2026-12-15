// MANIFESTO — the song is written as one monumental justified column, the way a declaration is set: every row
// stretched to the same measure, huge condensed italics, serifs and stencils beside small words stacked two-up or
// turned on end. The column lies on a vast floor in 3D and the camera glides low over it, so the rows already
// written recede into the distance while each new row slides into place at the bottom of the frame. Words that name
// things (fire, home, people, stars…) raise a row of little silhouettes that fold up out of the page and stand on it.
// Each section writes a fresh column with the colours flipped (dark ink-black ↔ cream); a break lifts the camera
// overhead to read the whole column; the ending rises overhead and closes the column inside a round seal.
// Reduce motion: no smears or slams (words fade in), gentler camera moves, silhouettes appear without folding up.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, toggle, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { type Ctx2D, clamp01, easeOutQuint, subtitle, lineAt } from '../render/textkit.ts';
import { hash01 } from '../analysis/dsp.ts';
import { conceptById } from '../director/lexicon.ts';
import { drawIcon } from '../render/icons.ts';
import { type V3, type Cam, lookAt, project } from './kit3d.ts';
import { type KW, type Slot, lineWords, titleWords, chunks, justify, uw, TrackN, word3D, plane3D, inOut, outCubic } from './kinetic.ts';

interface Side { ground: string; sky: string; fog: string; ink: string; acc: string; red: string }
interface Pal { dark: Side; light: Side }
const PALS: Record<string, Pal> = {
  Declaration: {
    dark: { ground: '#17130F', sky: '#050403', fog: '#2B241B', ink: '#EFE6D2', acc: '#D3262B', red: '#D3262B' },
    light: { ground: '#EEE6D4', sky: '#8F8775', fog: '#D6CCB6', ink: '#141414', acc: '#1C2D6B', red: '#C8232A' },
  },
  Newsprint: {
    dark: { ground: '#1A1A1A', sky: '#050505', fog: '#2C2C2C', ink: '#F2F2F0', acc: '#E3201C', red: '#E3201C' },
    light: { ground: '#F3F0E9', sky: '#8C8A85', fog: '#D9D6CE', ink: '#111111', acc: '#E3201C', red: '#E3201C' },
  },
  Ochre: {
    dark: { ground: '#1F170F', sky: '#060403', fog: '#33271A', ink: '#F1D9A6', acc: '#E2552B', red: '#E2552B' },
    light: { ground: '#E9D8B6', sky: '#8E7B5C', fog: '#D3C09C', ink: '#2A1A0E', acc: '#8C2A1A', red: '#B8321C' },
  },
};
const LIGHT = new Set(['chorus', 'drop', 'hook']);
const RED = new Set(['fire', 'heart', 'crown', 'shock']);
const HEROES = ['barlowCondIt', 'barlowCondIt', 'caslon', 'stencil', 'playfair'];
const B = 10;

interface MW { w: KW; key: string; s: Slot; o: V3; r: V3; dn: V3; col: 0 | 1 | 2; icon: string; from: number; slam: boolean }
interface MLine { li: number; page: number; words: MW[]; start: number; end: number; lastLand: number; rows: { z: number; land: number; cap: number }[]; top: number; bottom: number }
interface MPage { light: boolean; x0: number; lines: number[]; top: number; bottom: number; style: { side: number; hgt: number; roll: number } }

export class Manifesto extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'manifesto', name: 'Manifesto', kind: '2d',
    description: 'A monumental justified column written onto a vast floor in 3D: every row stretched to the measure in condensed italics, serifs and stencils, the camera gliding over it as rows recede; silhouettes fold up out of the page, and the end closes the column in a seal.',
    affinity: aff(0.6, 0.6, 0.9, 0.75, 0.5, 0.65, 0.5, 0.55),
    supportsTransparent: false, ownsTitle: true,
    params: [
      select('palette', 'Palette', 'Look', 'Declaration', ['Declaration', 'Newsprint', 'Ochre']),
      toggle('parade', 'Silhouettes', 'Look', true),
    ],
  };
  readonly meta = Manifesto.meta;
  private lines: MLine[] = [];
  private pages: MPage[] = [];
  private starts: number[] = [];
  private cam = new TrackN([0, 6, 8, 0, 0, 0, 0]);
  private P: Pal = PALS.Declaration;
  private title = '';
  private sealAt = Infinity;

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const ly = this.ly, s = this.s, a = this.a;
    this.P = PALS[this.str('palette')] ?? PALS.Declaration;
    this.title = s.title || ly.meta?.title || '';
    this.lines = []; this.pages = [];
    const seq: { ws: KW[]; li: number; section: number; end: number }[] = [];
    const first = ly.lines[0]?.start ?? a.duration;
    if (this.title && first > 2.4) { const ws = titleWords(this.title, s, 0.5, 0.35); if (ws.length) seq.push({ ws, li: -1, section: ly.lines[0]?.section ?? 0, end: ws[ws.length - 1].land + 0.6 }); }
    ly.lines.forEach((line, li) => { const ws = lineWords(ly, li, s); if (ws.length) seq.push({ ws, li, section: line.section, end: line.end }); });
    let z = 0;
    seq.forEach((q, qi) => {
      if (!qi || q.section !== seq[qi - 1].section) {
        const pi = this.pages.length, h = (b: number) => hash01(this.seed * 5 + pi * 37 + 3, b, 0);
        this.pages.push({ light: LIGHT.has(a.sections[q.section]?.label ?? ''), x0: pi * 400, lines: [], top: 0, bottom: 0, style: { side: [-3.2, 0, 3.2][Math.floor(h(1) * 3)], hgt: 5.6 + 2.2 * h(2), roll: (h(3) - 0.5) * 0.09 } });
        z = 0;
      }
      const pg = this.pages[this.pages.length - 1];
      const ml = this.layout(q.ws, q.li, pg, z, qi);
      ml.page = this.pages.length - 1;
      if (!pg.lines.length) pg.top = ml.top;
      pg.bottom = ml.bottom;
      pg.lines.push(this.lines.length);
      this.lines.push(ml);
      z = ml.bottom + 0.55;
    });
    this.starts = this.lines.map((l) => l.start);
    const last = this.lines[this.lines.length - 1];
    this.sealAt = last ? Math.max(last.end + 1.2, last.lastLand + 1.6) : Infinity;
    this.buildCamera();
  }

  private layout(ws: KW[], li: number, pg: MPage, z0: number, qi: number): MLine {
    const h = (b: number, c = 0) => hash01(this.seed * 11 + li * 613 + 7, b, c);
    const keys = ws.map((w, i) => (w.small ? 'montserrat600' : w.hero ? HEROES[Math.floor(h(21, i) * HEROES.length)] : 'montserrat'));
    const icon = (w: KW) => (this.bool('parade') && w.hero && !w.small ? conceptById(w.concept)?.icon ?? '' : '');
    const J = justify(ws, chunks(ws, (i) => h(11, i) < 0.35), {
      B, maxNat: 6.8, capMax: 0.42 * B, lead: 0.16, small: 0.4, gap: 0.17, key: (i) => keys[i],
      below: (ids) => (ids.some((i) => icon(ws[i])) ? 0.62 : 0),
    });
    let hi = -1;
    ws.forEach((w, i) => { if (w.hero && (hi < 0 || (RED.has(w.concept ?? '') && !RED.has(ws[hi].concept ?? '')) || w.text.length > ws[hi].text.length)) hi = i; });
    const accOn = hi >= 0 && (RED.has(ws[hi].concept ?? '') || h(5) < 0.65);
    const X = pg.x0 - B / 2;
    const words: MW[] = ws.map((w, i) => {
      const s = J.slots[i];
      const o: V3 = [X + s.ox, 0, z0 + s.oy];
      const [r, dn]: [V3, V3] = s.vert ? [[0, 0, -1], [1, 0, 0]] : [[1, 0, 0], [0, 0, 1]];
      const col: 0 | 1 | 2 = RED.has(w.concept ?? '') && w.hero ? 2 : accOn && i === hi ? 1 : 0;
      return { w, key: keys[i], s, o, r, dn, col, icon: icon(w), from: h(13, i) < 0.5 ? -1 : 1, slam: !w.small && s.cap > 0.2 * B && h(17, i) < 0.6 };
    });
    const rows = J.rows.map((r) => ({ z: z0 + r.base, land: Math.min(...r.slots.map((i) => ws[i].land)), cap: r.cap }));
    return { li, page: 0, words, start: ws[0].land, end: Math.max(ws[ws.length - 1].end, ws[0].land + 0.5), lastLand: ws[ws.length - 1].land, rows, top: z0, bottom: z0 + J.h };
  }

  /** focal length in pixels: narrower in portrait, so a tall frame isn't mostly sky */
  private focal(): number { return this.H > this.W * 1.05 ? 0.56 * this.H : 0.75 * this.W; }

  /** camera as [pos xyz, target xyz, roll] */
  private rowView(pg: MPage, zf: number): number[] {
    // in portrait the camera looks down more steeply, so the column fills the tall frame instead of the sky
    const st = pg.style, port = this.H > this.W * 1.05, back = port ? 7.5 : 7.2, hgt = st.hgt * (port ? 1.5 : 1), sd = st.side * (port ? 0.4 : 1);
    return [pg.x0 + sd, hgt, zf + back, pg.x0 + sd * 0.25, 0, zf - 3.4, st.roll];
  }
  /** a break: the camera rises high behind the column so the whole of it is seen receding into the distance */
  private rise(pg: MPage, top: number, bottom: number): number[] {
    const L = Math.max(4, bottom - top), port = this.H > this.W;
    return [pg.x0 + pg.style.side * 0.6, 3 + L * (port ? 0.5 : 0.62), bottom + 3 + L * (port ? 0.42 : 0.3), pg.x0, 0, top + L * 0.42, pg.style.roll * 0.4];
  }
  /** the ending: looking almost straight down on the last line, inside the seal */
  private seal(pg: MPage, ml: MLine): { view: number[]; c: V3; R: number } {
    const { W, H } = this, F = this.focal(), L = ml.bottom - ml.top, zc = (ml.top + ml.bottom) / 2;
    const R = 0.5 * Math.hypot(B, L) + 1.1, d = (2 * R * F) / (0.78 * Math.min(W, H));
    return { view: [pg.x0, d * 0.985, zc + d * 0.17, pg.x0, 0, zc, 0], c: [pg.x0, 0, zc], R };
  }

  private buildCamera(): void {
    const reduce = this.s.reduceMotion;
    const cam = new TrackN(this.pages[0] ? this.rowView(this.pages[0], 0) : [0, 6, 8, 0, 0, 0, 0]);
    let lastKey = -Infinity, prevPage = -1;
    const key = (t: number, dur: number, to: number[], ease = inOut) => { const tt = Math.max(t, lastKey + 0.02); cam.key(tt, dur, to, ease); lastKey = tt; };
    this.lines.forEach((ml, i) => {
      const pg = this.pages[ml.page];
      ml.rows.forEach((r, ri) => {
        const to = this.rowView(pg, r.z - r.cap * 0.2);
        if (ri === 0 && ml.page !== prevPage) {
          // a fresh column: swing in from the side and settle
          const swing = to.slice(); swing[0] += reduce ? 2 : 7; swing[1] += 2; swing[6] += reduce ? 0 : 0.12;
          if (i === 0) cam.key(-1, 0, swing, inOut); else key(r.land - 0.001, 0, swing);
          key(r.land, reduce ? 1.2 : 0.75, to, outCubic);
        } else key(r.land - 0.15, reduce ? 1.1 : 0.7, to, outCubic);
      });
      prevPage = ml.page;
      const next = this.lines[i + 1];
      if (!next) key(Math.max(ml.lastLand + 0.8, ml.end + 0.4), 3.2, this.seal(pg, ml).view, inOut);
      else if (next.start - ml.end >= 4.5) key(Math.max(ml.lastLand + 0.8, ml.end + 0.6), 2.8, this.rise(pg, Math.max(pg.top, ml.bottom - 30), ml.bottom), inOut);
    });
    this.cam = cam.done();
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H } = this, reduce = this.s.reduceMotion;
    let lo = 0, hi = this.starts.length - 1, li = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (this.starts[m] <= t + 1e-4) { li = m; lo = m + 1; } else hi = m - 1; }
    const pi = li >= 0 ? this.lines[li].page : 0, pg = this.pages[pi];
    const side = pg && pg.light ? this.P.light : this.P.dark;
    const v = this.cam.at(t);
    const sealK = pg ? clamp01((t - this.sealAt) / 1.6) : 0;
    const roll = v[6] + (sealK > 0 && !reduce ? (t - this.sealAt) * 0.04 : 0);
    const cam = lookAt([v[0], v[1], v[2]], [v[3], v[4], v[5]], this.focal(), W, H, roll, 0.2);
    let ring: { x: number; y: number }[] | null = null;
    if (!mask) {
      this.ground(g, cam, side);
      if (sealK > 0 && pg) ring = this.sealRing(g, cam, side, sealK, pg);
    }
    if (pg) {
      g.save();
      if (ring) { g.beginPath(); ring.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); g.clip(); }
      for (const k of pg.lines) {
        const ml = this.lines[k];
        if (ml.start - 0.05 > t) break;
        for (const mw of ml.words) this.word(g, cam, mw, t, side, mask);
      }
      g.restore();
    }
    if (!mask) subtitle(g, this.ly.lines[lineAt(this.ly, t)], t, this.s, W, H, pg && pg.light && !ring ? '#111111' : '#ffffff');
  }

  /** the floor, and the sky beyond the horizon when the camera looks far enough ahead */
  private ground(g: Ctx2D, cam: Cam, side: Side): void {
    const { W, H } = this;
    g.fillStyle = side.ground; g.fillRect(0, 0, W, H);
    const fl = Math.hypot(cam.f[0], cam.f[2]) || 1;
    const far = (dx: number): V3 => [cam.pos[0] + (cam.f[0] / fl) * 5000 + cam.r[0] * dx, 0, cam.pos[2] + (cam.f[2] / fl) * 5000 + cam.r[2] * dx];
    const pa = project(cam, far(-4000)), pb = project(cam, far(4000));
    if (!pa || !pb || Math.min(pa.y, pb.y) < -H * 0.3 && Math.max(pa.y, pb.y) < -H * 0.3) {
      // looking down: just a soft fall-off of light toward the far edge
      const gr = g.createLinearGradient(0, 0, 0, H * 0.45);
      gr.addColorStop(0, side.fog); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = 0.55; g.fillStyle = gr; g.fillRect(0, 0, W, H * 0.45); g.globalAlpha = 1;
      return;
    }
    const yh = Math.max(pa.y, pb.y), y0 = Math.min(pa.y, pb.y);
    // haze first, from the higher end of the horizon down, so no strip of floor shows under a tilted horizon
    const hz = g.createLinearGradient(0, y0 - 2, 0, yh + H * 0.22);
    hz.addColorStop(0, side.fog); hz.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = hz; g.fillRect(0, y0 - 2, W, yh - y0 + 2 + H * 0.22);
    const sky = g.createLinearGradient(0, yh - H * 0.6, 0, yh);
    sky.addColorStop(0, side.sky); sky.addColorStop(1, side.fog);
    g.fillStyle = sky;
    const dx = pb.x - pa.x, dy = pb.y - pa.y;
    g.beginPath(); g.moveTo(pa.x - dx, pa.y - dy); g.lineTo(pb.x + dx, pb.y + dy); g.lineTo(pb.x + dx + dy * 4, pb.y + dy - Math.abs(dx) * 4); g.lineTo(pa.x - dx + dy * 4, pa.y - dy - Math.abs(dx) * 4); g.closePath(); g.fill();
  }

  /** the ending: everything outside a circle round the last line turns to the opposite colour, with the title
   *  written huge and faint across it; returns the ring on screen (to clip the words) */
  private sealRing(g: Ctx2D, cam: Cam, side: Side, k: number, pg: MPage): { x: number; y: number }[] {
    const { W, H } = this, last = this.lines[pg.lines[pg.lines.length - 1]];
    const { c, R } = this.seal(pg, last), Rk = R * (1 + 6 * (1 - outCubic(k)));
    const ring: { x: number; y: number }[] = [];
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * Math.PI * 2, p = project(cam, [c[0] + Math.cos(a) * Rk, 0, c[2] + Math.sin(a) * Rk]);
      if (!p) return [{ x: -W, y: -H }, { x: 2 * W, y: -H }, { x: 2 * W, y: 2 * H }, { x: -W, y: 2 * H }];
      ring.push({ x: p.x, y: p.y });
    }
    const inv = side === this.P.light ? '#0D0B09' : this.P.light.ground;
    g.save();
    g.beginPath(); g.rect(-W, -H, 3 * W, 3 * H);
    ring.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath();
    g.clip('evenodd');
    g.fillStyle = inv; g.fillRect(0, 0, W, H);
    if (this.title) {
      const txt = this.title.toUpperCase(), cap = R * 0.62, len = uw(txt, 'barlowCondIt') * cap;
      const ink = side === this.P.light ? '#EDE5D3' : '#141210';
      for (const dz of [-1.05, 0, 1.05]) word3D(g, cam, txt, 'barlowCondIt', cap, [c[0] - len / 2, 0, c[2] + cap * 0.5 + dz * cap * 1.12], [1, 0, 0], [0, 0, 1], ink, false, 9, (dz ? 0.06 : 0.12) * k);
    }
    g.restore();
    g.beginPath(); ring.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath();
    g.strokeStyle = side.ink; g.globalAlpha = 0.7 * k; g.lineWidth = Math.max(1, (W / 1280) * 3); g.stroke(); g.globalAlpha = 1;
    return ring;
  }

  private word(g: Ctx2D, cam: Cam, mw: MW, t: number, side: Side, mask: boolean): void {
    const age = t - mw.w.land;
    if (age < 0) return;
    const reduce = this.s.reduceMotion, cap = mw.s.cap;
    const d = Math.hypot(mw.o[0] - cam.pos[0], mw.o[1] - cam.pos[1], mw.o[2] - cam.pos[2]);
    const fog = clamp01(1.35 - d / 120);
    if (fog <= 0.01) return;
    const fill = mw.col === 2 ? side.red : mw.col === 1 ? side.acc : side.ink;
    const base = (mw.w.small ? 0.9 : 1) * fog;
    if (reduce) { word3D(g, cam, mw.w.text, mw.key, cap, mw.o, mw.r, mw.dn, fill, mask, age, base * clamp01(age / 0.2)); }
    else if (mw.slam) {
      const n = mw.s.len / cap / 2, sc = (a: number) => 1 + 0.7 * (1 - easeOutQuint(a / 0.2));
      const fx = (k: number) => (_i: number, _n: number, xc: number) => ({ dx: (xc - n) * (k - 1), dy: 0.5 - 0.5 * k, s: k, a: 1 });
      if (!mask && age < 0.3) for (let j = 3; j >= 1; j--) { const a = age - j * 0.025; if (a > 0 && sc(a) > 1.004) word3D(g, cam, mw.w.text, mw.key, cap, mw.o, mw.r, mw.dn, fill, false, age, base * 0.22 * (1 - j / 4), fx(sc(a))); }
      word3D(g, cam, mw.w.text, mw.key, cap, mw.o, mw.r, mw.dn, fill, mask, age, base, fx(sc(age)));
    } else {
      const D = mw.from * (mw.w.small ? 3 : 6), off = (a: number) => D * (1 - easeOutQuint(a / 0.24));
      const fx = (k: number) => () => ({ dx: k, dy: 0, s: 1, a: 1 });
      if (!mask && age < 0.34) for (let j = 3; j >= 1; j--) { const a = age - j * 0.022; if (a > 0 && Math.abs(off(a)) > 0.02) word3D(g, cam, mw.w.text, mw.key, cap, mw.o, mw.r, mw.dn, fill, false, age, base * 0.24 * (1 - j / 4), fx(off(a))); }
      word3D(g, cam, mw.w.text, mw.key, cap, mw.o, mw.r, mw.dn, fill, mask, age, base, fx(off(age)));
    }
    // silhouettes fold up out of the page and stand in a row under the word
    if (mw.icon && !mask) {
      const n = Math.max(3, Math.min(9, Math.round(mw.s.len / (cap * 0.42)))), rad = cap * 0.15;
      g.fillStyle = fill;
      for (let j = 0; j < n; j++) {
        const u = reduce ? clamp01((age - 0.2) / 0.3) : outCubic((age - 0.18 - j * 0.05) / 0.35);
        if (u <= 0) continue;
        const ph = reduce ? Math.PI / 2 : (Math.PI / 2) * u, up: V3 = [0, Math.sin(ph), -Math.cos(ph)];
        const x = mw.o[0] + mw.s.len * ((j + 0.5) / n), z = mw.o[2] + cap * 0.36;
        g.globalAlpha = base * (reduce ? u : 1);
        plane3D(g, cam, [x + up[0] * rad, up[1] * rad, z + up[2] * rad], [1, 0, 0], [-up[0], -up[1], -up[2]], rad, (gg, R) => drawIcon(gg, mw.icon, R));
      }
      g.globalAlpha = 1;
    }
  }
}
registerEffect(Manifesto);
