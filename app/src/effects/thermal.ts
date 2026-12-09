// THERMAL — an infrared camera. Each word is a heat source: white-hot as it is sung, then cooling down the false-colour
// scale while its heat bleeds into the air around it (mip-blurred). Warm bodies drift in the background, choruses heat
// the whole frame, and the camera adds sensor noise, a reticle and a colour scale bar — no numbers.
// Reduce motion: the background bodies hold still and the noise is gentler.
import type { Target } from '../render/glhost.ts';
import { type EffectMeta, select, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { FS_HEAD, GLSL_NOISE } from '../render/gl.ts';
import { clamp01 } from '../render/textkit.ts';
import type { Tok, RowLine } from './kit2d.ts';
import { LineShader } from './lineshader.ts';

const FS = FS_HEAD + GLSL_NOISE + `
uniform sampler2D uTex; uniform vec2 uRes; uniform float uT, uAmb, uFrame, uMode, uNoise, uMove;
vec3 ironbow(float h){
  h = clamp(h, 0.0, 1.0);
  vec3 c = mix(vec3(0.0, 0.0, 0.02), vec3(0.2, 0.0, 0.45), smoothstep(0.0, 0.22, h));
  c = mix(c, vec3(0.78, 0.0, 0.45), smoothstep(0.18, 0.42, h));
  c = mix(c, vec3(1.0, 0.35, 0.0), smoothstep(0.38, 0.62, h));
  c = mix(c, vec3(1.0, 0.85, 0.1), smoothstep(0.58, 0.82, h));
  return mix(c, vec3(1.0), smoothstep(0.8, 1.0, h));
}
vec3 rainbow(float h){ h = clamp(h, 0.0, 1.0); return 0.5 + 0.5 * cos(6.28318 * (vec3(0.66, 0.33, 0.0) * 0.0 + (0.7 - h * 0.75) + vec3(0.0, 0.33, 0.67))); }
void main(){
  vec2 uv = vUv, p = uv * uRes;
  // the words' heat (alpha = heat), diffusing outward at several scales
  float h = texture(uTex, uv).a * 0.62 + textureLod(uTex, uv, 2.5).a * 0.5 + textureLod(uTex, uv, 4.5).a * 0.45;
  // warm bodies drifting in the background, a warmer floor
  float bodies = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    vec2 c = vec2(0.15 + 0.7 * hash11(fi * 3.1) + 0.06 * sin(uT * 0.3 * uMove + fi), 0.3 + 0.4 * hash11(fi * 7.7) + 0.04 * cos(uT * 0.25 * uMove + fi * 2.0)) * uRes;
    vec2 d = (p - c) / vec2(uRes.y * 0.09, uRes.y * 0.22);
    bodies += exp(-dot(d, d)) * (0.22 + 0.06 * fbm3(p * 0.01 + fi));
  }
  float floorH = smoothstep(0.4, 0.0, uv.y) * 0.12;
  h += bodies + floorH + uAmb + (fbm3(p * 0.006 + uT * 0.05 * uMove) - 0.5) * 0.06;
  // sensor noise, refreshed per frame
  h += (hash21(floor(p / 2.0) + uFrame) - 0.5) * 0.035 * uNoise;
  vec3 col = uMode < 0.5 ? ironbow(h) : uMode < 1.5 ? rainbow(h) : vec3(clamp(h, 0.0, 1.0));
  // camera overlay: scanlines, a reticle and a colour scale bar
  col *= 0.94 + 0.06 * sin(p.y * 3.14159);
  vec2 c = uRes * 0.5, d = abs(p - c);
  float ret = step(d.x, 1.0) * step(uRes.y * 0.03, d.y) * step(d.y, uRes.y * 0.07) + step(d.y, 1.0) * step(uRes.y * 0.03, d.x) * step(d.x, uRes.y * 0.07);
  col = mix(col, vec3(1.0), ret * 0.6);
  vec2 bar = vec2(uRes.x - uRes.y * 0.06, uRes.y * 0.15);
  if (p.x > bar.x && p.x < bar.x + uRes.y * 0.018 && p.y > bar.y && p.y < uRes.y - bar.y) {
    float k = (p.y - bar.y) / (uRes.y - 2.0 * bar.y);
    col = uMode < 0.5 ? ironbow(k) : uMode < 1.5 ? rainbow(k) : vec3(k);
  }
  float vig = smoothstep(1.2, 0.4, length((uv - 0.5) * vec2(uRes.x / uRes.y, 1.0)));
  o = vec4(col * (0.55 + 0.45 * vig), 1.0);
}`;

export class Thermal extends LineShader {
  static meta: EffectMeta = {
    id: 'thermal', name: 'Thermal', kind: 'gl',
    description: 'Infrared camera: each sung word is white-hot and cools down the false-colour scale while its heat bleeds into the air; choruses heat the whole frame.',
    affinity: aff(0.7, 0.55, 0.65, 0.6, 0.6, 0.7, 0.5, 0.6),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('mode', 'Palette', 'Camera', 'Ironbow', ['Ironbow', 'Rainbow', 'White hot']),
      range('cool', 'Cooling time', 'Heat', 2.2, 0.5, 6, 0.1),
      range('noise', 'Sensor noise', 'Camera', 1, 0, 2, 0.01),
    ],
  };
  readonly meta = Thermal.meta;
  protected box: [number, number, number] = [0.8, 0.5, 3];

  /** heat of a word: a spike as it lands, white-hot while sung, then exponential cooling */
  protected wordAlpha(p: Tok, age: number, _L: RowLine, t: number): number {
    const cool = this.num('cool');
    const after = Math.max(0, t - p.w.end);
    return clamp01(0.28 + 0.62 * Math.exp(-after / cool) + 0.25 * Math.exp(-age / 0.15));
  }

  protected shade(t: number, target: Target, text: WebGLTexture): void {
    const lab = this.sectionLabel(t), hot = lab === 'chorus' || lab === 'drop';
    const reduce = this.s.reduceMotion;
    this.scope.pass(this.scope.program(FS), target, {
      uTex: text, uRes: [this.W, this.H], uT: t, uFrame: Math.floor(t * 30) % 997,
      uAmb: (hot ? 0.12 : 0.02) + 0.05 * this.beatPulse(t, 8) * this.react,
      uMode: ['Ironbow', 'Rainbow', 'White hot'].indexOf(this.str('mode')),
      uNoise: this.num('noise') * (reduce ? 0.4 : 1), uMove: reduce ? 0 : 1,
    });
  }
}
registerEffect(Thermal);
