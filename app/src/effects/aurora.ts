// AURORA — night over a frozen lake. Curtains of northern lights ripple across the sky (layered noise ribbons with
// vertical rays), brighter as the music gets louder and flaring on downbeats; stars twinkle; a mountain ridge cuts
// the horizon. The words glow in the sky with an aurora halo and shimmer, and everything reflects in the ice below.
// Reduce motion: the curtains move slowly and do not flare.
import type { Target } from '../render/glhost.ts';
import { type EffectMeta, select, range, aff } from './types.ts';
import { registerEffect } from './registry.ts';
import { FS_HEAD, GLSL_NOISE, hexToRgb } from '../render/gl.ts';
import { LineShader } from './lineshader.ts';

const PALS: Record<string, [string, string]> = { Arctic: ['#3CFFB0', '#A05CFF'], Solar: ['#7CFF6B', '#FF4FA3'], Ice: ['#7FE7FF', '#4D6BFF'] };
const FS = FS_HEAD + GLSL_NOISE + `
uniform sampler2D uTex; uniform vec2 uRes; uniform float uT, uI, uFlare, uSpeed, uHz;
uniform vec3 uA, uB;
vec3 sky(vec2 p, vec2 uv){
  vec3 col = mix(vec3(0.01, 0.03, 0.07), vec3(0.0, 0.0, 0.02), uv.y);
  // stars
  vec2 sc = floor(p / 3.0); float st = hash21(sc);
  col += vec3(0.9) * step(0.9975, st) * (0.5 + 0.5 * sin(uT * 3.0 + st * 100.0));
  // three aurora curtains
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    float x = p.x / uRes.y;
    float yc = 0.7 + 0.06 * fk + 0.2 * (fbm3(vec2(x * 0.7 + fk * 3.7, uT * 0.05 * uSpeed + fk)) - 0.5) * 2.0 + 0.04 * sin(x * 2.3 + uT * 0.3 * uSpeed + fk);
    float dy = uv.y - yc;
    float band = exp(-dy * dy / (0.0025 + 0.002 * fk)) + 0.8 * smoothstep(0.0, 0.02, dy) * exp(-dy * 2.6);
    float rays = pow(0.35 + 0.65 * fbm3(vec2(x * 34.0 + fk * 11.0, uT * 0.4 * uSpeed)), 2.0) * 1.6;
    float tail = smoothstep(-0.06, 0.0, dy);
    vec3 c = mix(uA, uB, smoothstep(0.0, 0.16, dy));
    col += c * band * rays * tail * uI * (0.8 - fk * 0.18);
  }
  return col;
}
float ridge(float x){ return uHz + 0.06 * fbm3(vec2(x * 3.0, 1.0)) + 0.02 * fbm3(vec2(x * 12.0, 4.0)); }
void main(){
  vec2 uv = vUv, p = uv * uRes;
  vec3 col;
  float hz = uHz;
  if (uv.y > hz) {
    col = sky(p, uv);
    // the words: a glow tinted by the aurora, the letters near white, a slight shimmer
    vec2 tuv = uv + vec2(sin(uv.y * 80.0 + uT * 3.0) * 0.0012 * uSpeed, 0.0);
    float a = texture(uTex, tuv).a, halo = textureLod(uTex, tuv, 3.0).a + textureLod(uTex, tuv, 5.0).a * 0.8;
    col += mix(uA, uB, 0.3) * halo * (0.5 + uFlare * 0.5);
    col = mix(col, vec3(0.92, 1.0, 0.96), a);
    // the mountain ridge in silhouette
    if (uv.y < ridge(uv.x * uRes.x / uRes.y)) col = vec3(0.005, 0.01, 0.02);
  } else {
    // frozen lake: the sky and words mirrored, rippled and darkened, with ice streaks
    vec2 m = vec2(uv.x + (fbm3(vec2(uv.x * 30.0, uv.y * 90.0)) - 0.5) * 0.006, 2.0 * hz - uv.y);
    vec2 mp = m * uRes;
    col = sky(mp, m);
    float a = texture(uTex, m).a, halo = textureLod(uTex, m, 3.5).a;
    col += mix(uA, uB, 0.3) * halo * 0.5;
    col = mix(col, vec3(0.8, 0.95, 0.9), a * 0.7);
    if (m.y < ridge(m.x * uRes.x / uRes.y)) col = vec3(0.005, 0.01, 0.02);
    col *= 0.38 + 0.1 * fbm3(vec2(uv.x * 4.0, uv.y * 60.0));
    col += vec3(0.6, 0.8, 0.9) * 0.025 * smoothstep(0.7, 1.0, fbm3(vec2(uv.x * 2.0 + uv.y * 6.0, uv.y * 40.0)));
  }
  o = vec4(col, 1.0);
}`;

export class Aurora extends LineShader {
  static meta: EffectMeta = {
    id: 'aurora', name: 'Aurora', kind: 'gl',
    description: 'Northern lights over a frozen lake: curtains ripple and flare with the music, the words glow in the sky and reflect in the ice.',
    affinity: aff(0.45, 0.9, 0.55, 0.45, 0.85, 0.6, 0.65, 0.35),
    supportsTransparent: false, ownsTitle: false,
    params: [
      select('palette', 'Lights', 'Look', 'Arctic', ['Arctic', 'Solar', 'Ice']),
      range('intensity', 'Intensity', 'Look', 1, 0, 2, 0.01),
    ],
  };
  readonly meta = Aurora.meta;
  protected box: [number, number, number] = [0.8, 0.3, 2];
  protected cyK = 0.36; // canvas y down: the words sit in the sky, above the horizon

  protected shade(t: number, target: Target, text: WebGLTexture): void {
    const reduce = this.s.reduceMotion;
    const flare = reduce ? 0 : Math.exp(-this.sinceBeat(t, this.a.downbeats) / 0.35);
    const [A, B] = (PALS[this.str('palette')] ?? PALS.Arctic).map(hexToRgb);
    this.scope.pass(this.scope.program(FS), target, {
      uTex: text, uRes: [this.W, this.H], uT: t, uHz: 0.34,
      uI: this.num('intensity') * (0.35 + 0.75 * this.sample(this.a.loud, t) + 0.25 * flare),
      uFlare: flare, uSpeed: reduce ? 0.3 : 1, uA: A, uB: B,
    });
  }
}
registerEffect(Aurora);
