// STAINED GLASS — a cathedral window. The frame is leaded glass (Voronoi panes in jewel tones with uneven glass
// texture); the words are cut as bright panes of their own, outlined in lead. Sunbeams sweep across the window on
// downbeats and throw god rays; at each new section the window cracks and its panes shift before settling back.
// Texture reads use an explicit level: with jumping or branch-dependent coordinates the automatic level is
// undefined and would make frames depend on scheduling.
// Reduce motion: the sun holds still and the window does not crack.
import type { Target } from '../render/glhost.ts';
import { type EffectMeta, select, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { FS_HEAD, GLSL_NOISE, hexToRgb } from '../render/gl.ts';
import { LineShader } from './lineshader.ts';

const PALS: Record<string, string[]> = {
  Cathedral: ['#8E0E1C', '#0F3B8C', '#0B5D2A', '#B8860B', '#5B2A86', '#FFE7A3'],
  Rose: ['#B3124F', '#7A1FA2', '#E0569B', '#2A1B6B', '#F4A3C4', '#FFF1D6'],
  Sea: ['#05668D', '#028090', '#00A896', '#02C39A', '#1B3A4B', '#F0F3BD'],
};
const FS = FS_HEAD + GLSL_NOISE + `
uniform sampler2D uTex; uniform vec2 uRes; uniform float uT, uCell, uSun, uCrack, uLight;
uniform vec3 uC0, uC1, uC2, uC3, uC4, uText;
vec3 pal(float k){ k = floor(k * 5.0); return k < 0.5 ? uC0 : k < 1.5 ? uC1 : k < 2.5 ? uC2 : k < 3.5 ? uC3 : uC4; }
void main(){
  vec2 p = vUv * uRes;
  // Voronoi panes
  vec2 g = p / uCell, gi = floor(g), gf = fract(g);
  float d1 = 9.0, d2 = 9.0; vec2 id = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o2 = vec2(float(x), float(y));
    vec2 pt = o2 + 0.15 + 0.7 * hash22(gi + o2);
    float d = length(pt - gf);
    if (d < d1) { d2 = d1; d1 = d; id = gi + o2; } else if (d < d2) d2 = d;
  }
  // a crack shifts each pane outward for a moment
  vec2 shift = (hash22(id + 3.0) - 0.5) * uCrack * uCell * 0.6;
  vec2 q = (p - shift) / uRes;
  float lead = 1.0 - smoothstep(0.035, 0.075, d2 - d1);
  float a = textureLod(uTex, q, 0.0).a;
  float edge = 1.0 - smoothstep(0.08, 0.32, abs(a - 0.5));          // lead around the letters
  float glassTex = 0.75 + 0.35 * fbm(p * 0.012 + id * 7.0) + 0.1 * (hash21(floor(p * 0.5)) - 0.5);
  vec3 glass = pal(hash21(id)) * glassTex;
  vec3 letter = mix(uText, vec3(1.0, 0.97, 0.85), 0.35) * (0.9 + 0.25 * fbm(p * 0.02));
  vec3 col = mix(glass * 0.55, letter, smoothstep(0.35, 0.65, a));
  // backlight: a sun beam that sweeps, plus god rays
  vec2 sun = vec2(uSun, 1.15) * uRes;
  vec2 dv = p - sun; float ang = atan(dv.x, -dv.y);
  float rays = pow(0.5 + 0.5 * sin(ang * 18.0 + fbm3(vec2(ang * 6.0, 0.0)) * 4.0), 6.0);
  float beam = exp(-pow((p.x - uSun * uRes.x + (uRes.y - p.y) * 0.35) / (uRes.x * 0.22), 2.0));
  float light = 0.55 + uLight * (0.6 * beam + 0.25 * rays * smoothstep(0.0, 1.0, vUv.y));
  col *= light;
  col += vec3(1.0, 0.92, 0.7) * beam * 0.08 * uLight;
  // lead came: dark with a dull highlight
  float L = max(lead, edge);
  col = mix(col, vec3(0.05, 0.05, 0.06) + 0.08 * smoothstep(0.6, 1.0, L), L);
  o = vec4(col, 1.0);
}`;

export class StainedGlass extends LineShader {
  static meta: EffectMeta = {
    id: 'stainedglass', name: 'Stained Glass', kind: 'gl',
    description: 'A cathedral window: leaded jewel-toned glass with the words cut as bright panes; sunbeams sweep on the downbeat and the window cracks at each new section.',
    affinity: aff(0.5, 0.8, 0.6, 0.45, 0.8, 0.65, 0.6, 0.4),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('palette', 'Glass', 'Look', 'Cathedral', ['Cathedral', 'Rose', 'Sea']),
      range('pane', 'Pane size', 'Look', 1, 0.5, 2, 0.01),
      range('light', 'Sunlight', 'Light', 1, 0, 2, 0.01),
    ],
  };
  readonly meta = StainedGlass.meta;
  protected box: [number, number, number] = [0.8, 0.56, 3];

  protected shade(t: number, target: Target, text: WebGLTexture): void {
    const reduce = this.s.reduceMotion;
    const sec = this.a.sections.find((s) => t >= s.start && t < s.end);
    const since = sec ? t - sec.start : 99;
    const crack = reduce ? 0 : since < 0.6 ? Math.sin(Math.min(1, since / 0.6) * Math.PI) : 0;
    const db = this.sinceBeat(t, this.a.downbeats);
    const sun = reduce ? 0.35 : 0.5 + 0.35 * Math.sin(t * 0.21) + 0.1 * Math.exp(-db / 0.3);
    const pal = (PALS[this.str('palette')] ?? PALS.Cathedral).map(hexToRgb);
    this.scope.pass(this.scope.program(FS), target, {
      uTex: text, uRes: [this.W, this.H], uT: t, uCell: this.H * 0.11 * this.num('pane'), uSun: sun, uCrack: crack,
      uLight: this.num('light') * (0.8 + 0.4 * this.sample(this.a.loud, t)),
      uC0: pal[0], uC1: pal[1], uC2: pal[2], uC3: pal[3], uC4: pal[4], uText: pal[5],
    });
  }
}
registerEffect(StainedGlass);
