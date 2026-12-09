// BULLET TIME — each lyric line is a sculpture of solid 3D letters frozen mid-explosion. As each word is sung its
// letters fly together into place in slow motion while the camera sweeps around the sculpture; when the next line
// begins, the old sculpture blasts apart and the camera whips 180° to the new one (a short speed ramp with motion
// streaks). Letters are extruded with real depth, shards and dust hang in the air, out-of-focus motes drift past the
// lens and a light shaft falls from above.
// Reduce motion: letters fade into place, no whips (the camera turns slowly) and no blasts.
import { Canvas2DEffect, type EffectContext, type EffectMeta, select, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { maskFill } from './common.ts';
import { type Ctx2D, clamp01, easeOutCubic, easeInOutQuad, graphemes, lineAt, subtitle, cleanDisplay } from '../render/textkit.ts';
import { font, sizeForCap } from '../render/sdf.ts';
import { hash01 } from '../analysis/dsp.ts';
import { unit } from './kit2d.ts';
import { type V3, type Cam, add, mul, lookAt, project } from './kit3d.ts';

const KEY = 'montserrat', CAP = 1.0, DEPTH = 0.32;
interface Letter { ch: string; x: number; y: number; w: number; land: number; word: number; hero: boolean; ex: V3; er: [number, number, number] }
interface Sculpt { li: number; start: number; end: number; next: number; face: number; letters: Letter[] }
const PALS: Record<string, { face: string; side: string; hero: string; bg0: string; bg1: string; shaft: string }> = {
  Chrome: { face: '#F4F6FA', side: '#5A6476', hero: '#FFC24A', bg0: '#05060A', bg1: '#1A1F2B', shaft: '255,240,210' },
  Crimson: { face: '#FFF1F0', side: '#7A1220', hero: '#FF3B3B', bg0: '#070203', bg1: '#2A070C', shaft: '255,200,190' },
  Jade: { face: '#F0FFF8', side: '#0F5A44', hero: '#3BFFB0', bg0: '#020705', bg1: '#08241C', shaft: '200,255,230' },
};

export class BulletTime extends Canvas2DEffect {
  static meta: EffectMeta = {
    id: 'bullettime', name: 'Bullet Time', kind: '2d',
    description: 'Solid 3D letters frozen mid-explosion assemble in slow motion while the camera sweeps round them, then the line blasts apart and the camera whips 180° to the next.',
    affinity: aff(0.85, 0.55, 0.45, 0.45, 0.75, 0.7, 0.55, 0.75),
    supportsTransparent: false, ownsTitle: false,
    params: [select('palette', 'Palette', 'Look', 'Chrome', ['Chrome', 'Crimson', 'Jade'])],
  };
  readonly meta = BulletTime.meta;
  private sculpts: Sculpt[] = [];

  async prepare(ctx: EffectContext): Promise<void> {
    await this.init(ctx);
    const ly = this.ly, antic = this.s.anticipationMs / 1000, portrait = this.H > this.W;
    const maxW = portrait ? 6.5 : 11;
    this.sculpts = ly.lines.map((line, li) => {
      const words = line.words.map((i) => ly.words[i]);
      // lay the letters out in rows (world units), centred on the origin
      const rows: { wi: number; x: number; w: number }[][] = [[]];
      let x = 0;
      words.forEach((w, wi) => { const tw = unit(cleanDisplay(w, this.s.caseMode), KEY) * CAP; if (x > 0 && x + tw > maxW) { rows.push([]); x = 0; } rows[rows.length - 1].push({ wi, x, w: tw }); x += tw + 0.45 * CAP; });
      const letters: Letter[] = [];
      rows.forEach((row, ri) => {
        const rw = row.length ? row[row.length - 1].x + row[row.length - 1].w : 0;
        for (const it of row) {
          const w = words[it.wi], text = cleanDisplay(w, this.s.caseMode);
          let lx = it.x - rw / 2;
          for (const ch of graphemes(text)) {
            const cw = unit(ch, KEY) * CAP, j = letters.length;
            const dir = [hash01(li, j, 1) - 0.5, hash01(li, j, 2) - 0.5, hash01(li, j, 3) - 0.5];
            const dist = 3 + 4 * hash01(li, j, 4);
            letters.push({ ch, x: lx + cw / 2, y: (rows.length - 1) * 0.65 - ri * 1.3, w: cw, land: w.start - antic, word: it.wi, hero: w.role === 'hero',
              ex: [dir[0] * dist * 2, dir[1] * dist * 1.4, dir[2] * dist * 2], er: [(hash01(li, j, 5) - 0.5) * 6, (hash01(li, j, 6) - 0.5) * 6, (hash01(li, j, 7) - 0.5) * 3] });
            lx += cw;
          }
        }
      });
      const next = ly.lines[li + 1];
      return { li, start: line.start - antic, end: line.end, next: next ? next.start - antic : line.end + 2, face: li * Math.PI, letters };
    });
  }

  /** camera azimuth: a slow sweep through each line; a 180° whip into the next during the 0.32 s before it */
  private azimuth(t: number, S: Sculpt): number {
    const reduce = this.s.reduceMotion, rate = reduce ? 0.05 : 0.12;
    const sweep = (X: Sculpt, tt: number) => X.face + Math.max(0, tt - X.start) * rate - 0.35;
    const prev = this.sculpts[S.li - 1];
    const WHIP = reduce ? 1.2 : 0.32;
    if (prev && t < S.start && t > S.start - WHIP) {
      const k = (t - (S.start - WHIP)) / WHIP;
      return sweep(prev, S.start - WHIP) + (sweep(S, S.start) - sweep(prev, S.start - WHIP)) * easeInOutQuad(k);
    }
    return sweep(S, t);
  }

  protected draw(t: number, g: Ctx2D, mask: boolean): void {
    const { W, H } = this, P = PALS[this.str('palette')] ?? PALS.Chrome, ly = this.ly, reduce = this.s.reduceMotion;
    const li = lineAt(ly, t + this.s.anticipationMs / 1000 + (reduce ? 1.25 : 0.36)); // switch as the whip begins
    const S = li >= 0 ? this.sculpts[li] : this.sculpts[0];
    if (!S) return;
    const az = this.azimuth(t, S);
    const dist = (H > W ? 13 : 10.5) - 1.2 * clamp01((t - S.start) / 6), el = 0.18 + 0.06 * Math.sin(t * 0.3);
    const pos: V3 = [Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist + 0.3, Math.cos(az) * Math.cos(el) * dist];
    const cam = lookAt(pos, [0, 0.1, 0], Math.min(W, H) * 1.1, W, H, 0.03 * Math.sin(t * 0.4));
    const whipping = !reduce && S.li > 0 && t > S.start - 0.32 && t < S.start;
    if (!mask) {
      const bg = g.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.max(W, H) * 0.75); bg.addColorStop(0, P.bg1); bg.addColorStop(1, P.bg0);
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      // a light shaft from above
      const sh = g.createLinearGradient(W * 0.5, 0, W * 0.5, H); sh.addColorStop(0, `rgba(${P.shaft},0.16)`); sh.addColorStop(1, `rgba(${P.shaft},0)`);
      g.fillStyle = sh; g.beginPath(); g.moveTo(W * 0.42, 0); g.lineTo(W * 0.58, 0); g.lineTo(W * 0.78, H); g.lineTo(W * 0.22, H); g.closePath(); g.fill();
      this.dust(g, cam, t, S, P);
    }
    // the previous sculpture blasting apart, then the current one assembling
    const prev = this.sculpts[S.li - 1];
    if (prev && !reduce && t < S.start + 0.8) this.sculpt(g, cam, t, prev, mask, P, true);
    this.sculpt(g, cam, t, S, mask, P, false);
    if (mask) return;
    if (whipping) { // motion streaks during the whip
      const k = 1 - Math.abs((t - (S.start - 0.16)) / 0.16);
      g.save(); g.fillStyle = 'rgba(255,255,255,0.12)'; g.globalAlpha = clamp01(k);
      for (let i = 0; i < 40; i++) { const y = hash01(i, 11) * H, len = W * (0.2 + 0.6 * hash01(i, 12)); g.fillRect(hash01(i, 13) * W - len / 2, y, len, 1 + 2 * hash01(i, 14)); }
      g.restore();
    }
    subtitle(g, ly.lines[lineAt(ly, t)], t, this.s, W, H, '#fff');
  }

  /** where a letter is: exploded → assembled over the 0.9 s before its word lands; blasting outward after `blastAt` */
  private letterPose(L: Letter, t: number, S: Sculpt, blast: boolean): { p: V3; r: [number, number, number]; vis: number } {
    const reduce = this.s.reduceMotion;
    if (blast) {
      const k = Math.max(0, t - (S.next - 0.05));
      const out = 1 + 6 * k + 10 * k * k;
      return { p: [L.x + L.ex[0] * 0.3 * out, L.y + L.ex[1] * 0.3 * out, L.ex[2] * 0.3 * out], r: [L.er[0] * k * 2, L.er[1] * k * 2, L.er[2] * k * 2], vis: clamp01(1 - k / 0.8) };
    }
    const u = reduce ? clamp01((t - (L.land - 0.2)) / 0.2) : easeOutCubic(clamp01((t - (L.land - 0.9)) / 0.9));
    const hang = reduce ? 0 : 1 - u;
    return { p: [L.x + L.ex[0] * hang, L.y + L.ex[1] * hang, L.ex[2] * hang], r: [L.er[0] * hang, L.er[1] * hang, L.er[2] * hang], vis: reduce ? u : clamp01(0.25 + u) };
  }

  private sculpt(g: Ctx2D, cam: Cam, t: number, S: Sculpt, mask: boolean, P: { face: string; side: string; hero: string }, blast: boolean): void {
    // the sculpture faces its own direction; letters are drawn far to near
    const ca = Math.cos(S.face), sa = Math.sin(S.face);
    const toWorld = (p: V3): V3 => [p[0] * ca + p[2] * sa, p[1], -p[0] * sa + p[2] * ca];
    const items = S.letters.map((L) => {
      const pose = this.letterPose(L, t, S, blast);
      return { L, pose, c: project(cam, toWorld(pose.p)) };
    }).filter((x) => x.c && x.pose.vis > 0.01).sort((a, b) => b.c!.z - a.c!.z);
    for (const { L, pose } of items) {
      // the letter's own axes after its tumble
      const [rx, ry, rz] = pose.r;
      const rot = (v: V3): V3 => {
        let [x, y, z] = v;
        [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
        [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
        [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
        return v.length ? [x, y, z] : v;
      };
      const ex = toWorld(rot([1, 0, 0])), ey = toWorld(rot([0, 1, 0])), ez = toWorld(rot([0, 0, 1]));
      const o = toWorld(pose.p);
      const layers = mask ? [0] : [-DEPTH, -DEPTH * 0.75, -DEPTH * 0.5, -DEPTH * 0.25, 0];
      const age = t - L.land;
      for (const dz of layers) {
        const base = add(o, mul(ez, dz));
        const O = project(cam, add(base, mul(ex, -L.w / 2))), R = project(cam, add(base, mul(ex, 1 - L.w / 2))), U = project(cam, add(add(base, mul(ex, -L.w / 2)), mul(ey, 1)));
        if (!O || !R || !U) continue;
        // affine map of the letter's plane: x along ex, y down along -ey, baseline at the letter's centre line
        g.save();
        g.setTransform(R.x - O.x, R.y - O.y, O.x - U.x, O.y - U.y, O.x, O.y);
        const det = (R.x - O.x) * (O.y - U.y) - (R.y - O.y) * (O.x - U.x);
        if (det < 0 && dz === 0 && !mask) { g.restore(); continue; } // seen from behind
        g.globalAlpha = pose.vis;
        g.font = font(KEY, sizeForCap(KEY, CAP)); g.textBaseline = 'alphabetic';
        if (mask) g.fillStyle = maskFill(age);
        else g.fillStyle = dz === 0 ? (L.hero ? P.hero : P.face) : P.side;
        g.fillText(L.ch, 0, CAP / 2);
        g.restore();
      }
    }
  }

  /** shards and dust hanging in the air; big out-of-focus motes near the lens */
  private dust(g: Ctx2D, cam: Cam, t: number, S: Sculpt, P: { side: string; shaft: string }): void {
    g.save();
    for (let i = 0; i < 70; i++) {
      const p = project(cam, [(hash01(S.li, i, 21) - 0.5) * 22, (hash01(S.li, i, 22) - 0.5) * 10 + Math.sin(t * 0.3 + i) * 0.2, (hash01(S.li, i, 23) - 0.5) * 22]);
      if (!p) continue;
      const near = p.z < 4, sz = near ? 0.25 * p.s : Math.max(1, 0.05 * p.s);
      g.globalAlpha = near ? 0.08 : clamp01(0.6 - p.z / 40);
      g.fillStyle = near ? `rgb(${P.shaft})` : P.side;
      if (near) { g.beginPath(); g.arc(p.x, p.y, sz, 0, Math.PI * 2); g.fill(); }
      else { g.save(); g.translate(p.x, p.y); g.rotate(i + t * 0.2); g.fillRect(-sz, -sz * 0.3, sz * 2, sz * 0.6); g.restore(); }
    }
    g.restore();
  }
}
registerEffect(BulletTime);
