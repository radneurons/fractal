// GLITCH — corrupted digital video. Words arrive in a burst of datamosh (macroblock smears, torn scanlines,
// pixel-sort streaks, colour-channel splits and posterised colour) that resolves into clean, readable type; onsets
// and beats keep a low hum of corruption going between landings. The glitch pattern changes on twos.
// Texture reads use an explicit level: with jumping or branch-dependent coordinates the automatic level is
// undefined and would make frames depend on scheduling.
// Reduce motion: the corruption is limited to a gentle channel split.
import type { Target } from '../render/glhost.ts';
import { type EffectMeta, select, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { FS_HEAD, GLSL_NOISE, hexToRgb } from '../render/gl.ts';
import { sample } from '../analysis/dsp.ts';
import { LineShader } from './lineshader.ts';

const PALS: Record<string, [string, string, string]> = { Cyber: ['#00F0FF', '#FF2BD6', '#F5F5F5'], Acid: ['#B6FF00', '#FF3D00', '#FFFFFF'], Mono: ['#D0D0D0', '#7A7A7A', '#FFFFFF'] };
const FS = FS_HEAD + GLSL_NOISE + `
uniform sampler2D uTex; uniform vec2 uRes; uniform float uT, uG, uSeed;
uniform vec3 uA, uB, uW;
void main(){
  vec2 uv = vUv;
  float g = uG;
  // macroblocks: whole blocks slide sideways
  float bs = 1.0 + floor(hash11(uSeed) * 3.0);
  vec2 blk = floor(uv * vec2(16.0, 9.0) * bs);
  if (hash21(blk + uSeed) < g * 0.35) uv.x += (hash21(blk + uSeed + 3.0) - 0.5) * 0.12 * g;
  if (hash21(blk.yx + uSeed * 1.7) < g * 0.15) uv.y += (hash21(blk + 9.0) - 0.5) * 0.05 * g;
  // torn scanlines
  float line = floor(uv.y * uRes.y / 3.0);
  if (hash11(line * 0.13 + uSeed * 7.0) < g * 0.1) uv.x += (hash11(line + uSeed) - 0.5) * 0.12 * g;
  // channel split
  float sp = (0.002 + g * 0.02);
  float r = textureLod(uTex, uv + vec2(sp, 0.0), 0.0).a;
  float gg = textureLod(uTex, uv, 0.0).a;
  float b = textureLod(uTex, uv - vec2(sp, sp * 0.3), 0.0).a;
  // pixel-sort streaks: bright pixels smear along a run on selected rows
  float row = floor(uv.y * uRes.y / 2.0);
  if (hash11(row * 0.37 + uSeed) < g * 0.3) {
    float m = 0.0;
    for (int i = 1; i < 26; i++) m = max(m, textureLod(uTex, uv - vec2(float(i) * 3.0 / uRes.x, 0.0), 0.0).a * (1.0 - float(i) / 26.0));
    r = max(r, m * 0.9); b = max(b, m);
  }
  vec3 col = uA * r + uB * b;
  col = max(col, uW * gg);
  // the corrupted background: dark, with moving colour smears and a faint grid
  vec2 p = vUv * uRes;
  vec3 bg = vec3(0.015, 0.015, 0.03);
  float sm = fbm3(vec2(vUv.x * 3.0 + floor(uT * 4.0) * 0.3, vUv.y * 18.0));
  bg += mix(uA, uB, fbm3(vUv * 2.0 + uSeed)) * smoothstep(0.62, 0.9, sm) * (0.05 + 0.18 * g);
  bg += 0.02 * step(0.97, fract(p.x / 40.0)) + 0.02 * step(0.97, fract(p.y / 40.0));
  col = max(col, bg);
  // posterise and noise when heavy, scanlines always
  if (g > 0.35) col = floor(col * 5.0) / 5.0;
  col += (hash21(floor(p / 2.0) + uSeed) - 0.5) * (0.03 + 0.08 * g);
  col *= 0.9 + 0.1 * sin(p.y * 3.14159);
  o = vec4(col, 1.0);
}`;

export class Glitch extends LineShader {
  static meta: EffectMeta = {
    id: 'glitch', name: 'Glitch', kind: 'gl',
    description: 'Corrupted digital video: words arrive in a burst of datamosh, torn scanlines and pixel-sort streaks, then snap clean; onsets keep the corruption humming.',
    affinity: aff(0.9, 0.35, 0.55, 0.75, 0.45, 0.65, 0.5, 0.9),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('palette', 'Palette', 'Look', 'Cyber', ['Cyber', 'Acid', 'Mono']),
      range('amount', 'Corruption', 'Glitch', 1, 0, 2, 0.01),
    ],
  };
  readonly meta = Glitch.meta;
  protected box: [number, number, number] = [0.82, 0.5, 3];

  protected shade(t: number, target: Target, text: WebGLTexture): void {
    const reduce = this.s.reduceMotion;
    const land = 0.65 * Math.exp(-this.sinceLanding(t) / 0.07);
    const hum = 0.06 + 0.12 * sample(this.a.percussive, t) * this.react + 0.1 * this.beatPulse(t, 10);
    const g = reduce ? 0.04 : Math.min(1, (Math.max(land, hum)) * this.num('amount'));
    const [A, B, Wc] = (PALS[this.str('palette')] ?? PALS.Cyber).map(hexToRgb);
    this.scope.pass(this.scope.program(FS), target, {
      uTex: text, uRes: [this.W, this.H], uT: t, uG: g, uSeed: Math.floor(t * 12) % 251 + 0.5, uA: A, uB: B, uW: Wc,
    });
  }
}
registerEffect(Glitch);
