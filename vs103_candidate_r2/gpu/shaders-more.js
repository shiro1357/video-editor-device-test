// VS-92 で足した効果と切り替えのシェーダー。決まりは shaders.js と同じ（行 0 が絵の上。透明は掛けた値）。
// ゆれ・ノイズは、渡された時刻の値（uPhase・uSeed・uP）だけで決まる。乱数は整数の計算なので、何回描いても同じ絵になる。
// 数値は、どれも実験的な初期値。
import { LUMA } from './color.js';
import { MORE_TRANSITION_TYPES } from './names.js';

const f = (/** @type {number} */ x) => x.toFixed(6);
const HEAD = '#version 300 es\nprecision highp float;\nprecision highp int;\nin vec2 v; out vec4 o;\n';
/** 整数 3 つ → 0 以上 1 未満 */
const HASH = `
float hash(ivec3 k){
  uvec3 q = uvec3(k) * uvec3(1597334677u, 3812015801u, 2798796415u);
  uint n = q.x ^ q.y ^ q.z; n = (n ^ (n >> 15u)) * 2246822519u; n = (n ^ (n >> 13u)) * 3266489917u; n ^= n >> 16u;
  return float(n >> 8u) / 16777216.0;
}`;
/** 切り抜きの窓 uWin = (x, y, 幅, 高さ)（素材の割合）の中の位置 p（0〜1）を読む。窓の外は読まない。 */
const WINDOW = `
uniform vec4 uWin; uniform vec2 uPix;
vec4 pick(sampler2D t, vec2 p){
  vec2 h = 0.5 / vec2(textureSize(t, 0));
  return texture(t, clamp(uWin.xy + p * uWin.zw, uWin.xy + h, uWin.xy + uWin.zw - h));
}`;

/** 美肌: 肌の色に近い所だけ、色の近い周りと混ぜる（輪郭は残る）。uRadius は窓の画素。 */
export const SKIN = HEAD + WINDOW + `
uniform sampler2D tSrc; uniform float uAmount, uRadius;
void main(){
  vec2 p = (v - uWin.xy) / uWin.zw; vec4 c = texture(tSrc, v);
  vec3 rgb = c.a > 0.0 ? c.rgb / c.a : vec3(0.0);
  float cb = dot(rgb, vec3(-0.168736, -0.331264, 0.5)), cr = dot(rgb, vec3(0.5, -0.418688, -0.081312));
  float skin = smoothstep(0.01, 0.04, cr) * (1.0 - smoothstep(0.17, 0.22, cr)) * smoothstep(-0.2, -0.16, cb) * (1.0 - smoothstep(-0.01, 0.02, cb));
  if (skin <= 0.0 || c.a <= 0.0) { o = c; return; }
  vec3 sum = rgb; float total = 1.0;
  for (int i = 0; i < 40; i++) {
    float a = float(i) * 2.39996323, r = sqrt((float(i) + 0.5) / 40.0);
    vec4 s = pick(tSrc, p + vec2(cos(a), sin(a)) * r * uRadius / uPix);
    if (s.a <= 0.0) continue;
    vec3 d = s.rgb / s.a - rgb;
    float wt = exp(-dot(d, d) / 0.018) * (1.0 - 0.5 * r);
    sum += s.rgb / s.a * wt; total += wt;
  }
  o = vec4(mix(rgb, sum / total, uAmount * skin) * c.a, c.a);
}`;

/** 流れるぼかし（向きと長さが決まった、まっすぐなぼかし）。uMove は窓の割合。 */
export const MOTION = HEAD + WINDOW + `
uniform sampler2D tSrc; uniform vec2 uMove;
void main(){
  vec2 p = (v - uWin.xy) / uWin.zw; vec4 sum = vec4(0.0);
  for (int i = 0; i < 32; i++) sum += pick(tSrc, p + uMove * ((float(i) + 0.5) / 32.0 - 0.5));
  o = sum / 32.0;
}`;

/** ゆがみ: 魚眼（四隅は動かず、中央がふくらむ）とウェーブ（はみ出した所は折り返す）。 */
export const WARP = HEAD + WINDOW + `
uniform sampler2D tSrc; uniform float uFish, uWave, uPhase;
void main(){
  vec2 p = (v - uWin.xy) / uWin.zw, d = (p - 0.5) * uPix;
  float r = length(d) / (length(uPix) * 0.5);
  d *= 1.0 - uFish * (1.0 - r * r);
  p = d / uPix + 0.5;
  float a = uWave * min(uPix.x, uPix.y);
  vec2 q = p;
  p.x += a / uPix.x * sin(6.28318531 * (q.y * 3.0 + uPhase));
  p.y += 0.5 * a / uPix.y * sin(6.28318531 * (q.x * 2.0 + uPhase));
  p = 1.0 - abs(mod(p, 2.0) - 1.0);
  o = pick(tSrc, p);
}`;

/** 明るい所だけを取り出す（ブルームの光）。 */
export const BRIGHT = HEAD + `
uniform sampler2D tSrc; uniform vec4 uWin;
void main(){
  vec4 c = texture(tSrc, v); vec2 p = (v - uWin.xy) / uWin.zw;
  float y = c.a > 0.0 ? dot(c.rgb / c.a, vec3(${LUMA.map(f).join()})) : 0.0;
  o = any(lessThan(p, vec2(0.0))) || any(greaterThan(p, vec2(1.0))) ? vec4(0.0) : c * smoothstep(0.5, 0.95, y);
}`;

/** 画面分割 → ブルーム → ヴィンテージ → 粒 → 周りを暗く → ふち。 */
export const FINISH = HEAD + HASH + WINDOW + `
uniform sampler2D tSrc, tGlow; uniform vec2 uGrid; uniform float uBloom, uVintage, uGrain, uVignette, uFrame, uCell, uUnit; uniform vec3 uFrameColor; uniform int uSeed;
void main(){
  vec2 p = (v - uWin.xy) / uWin.zw;
  if (any(lessThan(p, vec2(0.0))) || any(greaterThan(p, vec2(1.0)))) { o = vec4(0.0); return; }
  float k = uGrid.y / uGrid.x;
  vec2 q = (fract(min(p * uGrid, uGrid - 1e-5)) - 0.5) * vec2(min(k, 1.0), min(1.0 / k, 1.0)) + 0.5;
  vec4 c = pick(tSrc, q);
  if (uBloom > 0.0) { c.rgb += pick(tGlow, q).rgb * uBloom; c.a = clamp(max(c.a, max(c.r, max(c.g, c.b))), 0.0, 1.0); c.rgb = min(c.rgb, vec3(c.a)); }
  vec3 x = c.a > 0.0 ? c.rgb / c.a : vec3(0.0);
  if (uVintage > 0.0) {
    float y = dot(x, vec3(${LUMA.map(f).join()}));
    vec3 old = mix(x, vec3(y) * vec3(1.12, 0.96, 0.74), 0.7) * 0.82 + vec3(0.10, 0.08, 0.06);
    x = mix(x, old, uVintage);
  }
  float grain = uGrain + 0.25 * uVintage, dark = min(1.0, uVignette + 0.4 * uVintage);
  if (grain > 0.0) {
    ivec2 cell = ivec2(floor(q * uPix / uCell));
    x += grain * 0.35 * (hash(ivec3(cell, uSeed)) + hash(ivec3(cell + 7919, uSeed)) - 1.0);
  }
  if (dark > 0.0) x *= 1.0 - 0.9 * dark * smoothstep(0.35, 1.0, length(q - 0.5) * 1.41421356);
  c.rgb = clamp(x, 0.0, 1.0) * c.a;
  if (uFrame > 0.0) { vec2 e = min(p, 1.0 - p) * uPix; c = mix(c, vec4(uFrameColor, 1.0), clamp((uFrame - min(e.x, e.y)) / uUnit + 0.5, 0.0, 1.0)); }
  o = c;
}`;

const is = (/** @type {string} */ name) => 'uKind == ' + MORE_TRANSITION_TYPES.indexOf(name);
/** 足した切り替え。p = 0 は前の絵だけ、1 は後ろの絵だけ。 */
export const MORE_TRANSITION = HEAD + HASH + `
uniform sampler2D tFrom, tTo; uniform vec4 uArea; uniform vec2 uOutSize; uniform int uKind; uniform float uP;
vec4 pick(sampler2D t, vec2 p){ vec2 s = uArea.zw - uArea.xy; return texture(t, clamp(uArea.xy + p * s, uArea.xy + 0.5, uArea.zw - 0.5) / uOutSize); }
vec4 shade(vec4 c, float k){ return vec4(c.rgb * k, c.a); }
void main(){
  vec2 at = v * uOutSize, size = uArea.zw - uArea.xy, p = (at - uArea.xy) / size;
  if (at.x < uArea.x || at.x > uArea.z || at.y < uArea.y || at.y > uArea.w) { o = vec4(0.0); return; }
  float mid = sin(3.14159265 * uP), e = uP * uP * (3.0 - 2.0 * uP);
  if (${is('spin')}) {
    float m = smoothstep(0.35, 0.65, uP); vec4 sum = vec4(0.0); vec2 d = (p - 0.5) * size / (1.0 + 0.5 * mid);
    for (int i = 0; i < 16; i++) {
      float a = -3.14159265 * e + 0.4 * mid * (float(i) / 15.0 - 0.5), c = cos(a), s = sin(a);
      vec2 q = vec2(c * d.x - s * d.y, s * d.x + c * d.y) / size;
      sum += mix(pick(tFrom, 1.0 - abs(mod(q + 0.5, 2.0) - 1.0)), pick(tTo, 1.0 - abs(mod(0.5 - q, 2.0) - 1.0)), m);
    }
    o = sum / 16.0;
  } else if (${is('page-turn')}) {
    // 右の端から、縦の折り目 x = f でめくれる。折り返した裏は、紙の白を混ぜた前の絵
    float x = p.x, f = 1.0 - e;
    if (x >= f) o = shade(pick(tTo, p), 1.0 - 0.45 * min(1.0, 4.0 * mid) * exp(-(x - f) / 0.05));
    else if (x > 2.0 * f - 1.0) { vec4 b = pick(tFrom, vec2(2.0 * f - x, p.y)); o = shade(mix(b, vec4(1.0), 0.72), 0.72 + 0.28 * smoothstep(0.0, 0.12, f - x)); }
    else o = shade(pick(tFrom, p), 1.0 - 0.35 * min(1.0, 4.0 * mid) * exp(-(2.0 * f - 1.0 - x) / 0.04));
  } else if (${is('digital-noise')}) {
    int step8 = int(floor(uP * 8.0));
    float w = 1.0 - abs(2.0 * uP - 1.0);
    ivec2 block = ivec2(floor(p * vec2(9.0, 16.0)));
    float band = hash(ivec3(int(floor(p.y * 40.0)), step8, 1)), jump = hash(ivec3(block.y, step8, 2));
    float dx = w * ((band - 0.5) * 0.08 + (jump > 0.6 ? (jump - 0.8) * 0.9 : 0.0)), split = 0.012 * w;
    bool next = hash(ivec3(block, 3)) < smoothstep(0.1, 0.9, uP);
    vec2 r = fract(vec2(p.x + dx + split, p.y)), g = fract(vec2(p.x + dx, p.y)), b = fract(vec2(p.x + dx - split, p.y));
    vec4 cr = next ? pick(tTo, r) : pick(tFrom, r), cg = next ? pick(tTo, g) : pick(tFrom, g), cb = next ? pick(tTo, b) : pick(tFrom, b);
    o = vec4(cr.r, cg.g, cb.b, max(cr.a, max(cg.a, cb.a)));
    o.rgb *= 1.0 - 0.25 * w * step(0.5, fract(p.y * 90.0));
  } else if (${is('light-leak')}) {
    vec4 c = mix(pick(tFrom, p), pick(tTo, p), smoothstep(0.25, 0.75, uP));
    float s = p.x + 0.35 * (p.y - 0.5), a = s - mix(-0.3, 1.3, uP), b = s - mix(1.2, -0.1, uP);
    vec3 light = min(vec3(1.0), mid * (1.15 * exp(-a * a / 0.07) * vec3(1.0, 0.62, 0.25) + 0.6 * exp(-b * b / 0.03) * vec3(1.0, 0.3, 0.35)));
    c.rgb = c.rgb + light * (1.0 - c.rgb); o = vec4(c.rgb, max(c.a, max(c.r, max(c.g, c.b))));
  } else if (${is('wipe-left')} || ${is('wipe-right')} || ${is('wipe-up')} || ${is('wipe-down')}) {
    // 境目が、名前の向きへ進んで、後ろの絵が現れる（絵は動かない）。境目は少しぼかす
    float at1 = ${is('wipe-left')} ? 1.0 - p.x : ${is('wipe-right')} ? p.x : ${is('wipe-up')} ? 1.0 - p.y : p.y;
    o = mix(pick(tFrom, p), pick(tTo, p), 1.0 - smoothstep(e * 1.04 - 0.04, e * 1.04, at1));
  } else if (${is('circle-open')} || ${is('circle-close')}) {
    float far = length(size) * 0.5, r = length((p - 0.5) * size);
    bool open = ${is('circle-open')};
    float edge = far * 1.03 * (open ? e : 1.0 - e), inside = 1.0 - smoothstep(edge - far * 0.03, edge, r);
    o = mix(pick(tFrom, p), pick(tTo, p), open ? inside : 1.0 - inside);
  } else if (${is('clock-wipe')}) {
    vec2 d = (p - 0.5) * size;
    float turn = fract(atan(d.x, -d.y) / 6.2831853 + 1.0);
    o = mix(pick(tFrom, p), pick(tTo, p), 1.0 - smoothstep(uP * 1.02 - 0.02, uP * 1.02, turn));
  } else if (${is('blinds')}) {
    o = fract(p.y * 8.0) < e ? pick(tTo, p) : pick(tFrom, p);
  } else if (${is('pixelate')}) {
    // 真ん中で、いちばん大きいます目になって入れ替わる
    float cell = max(1.0, mid * min(size.x, size.y) / 12.0);
    vec2 q = mid > 0.0 ? (floor((p - 0.5) * size / cell) + 0.5) * cell / size + 0.5 : p;
    o = mix(pick(tFrom, q), pick(tTo, q), smoothstep(0.4, 0.6, uP));
  } else if (${is('blur-fade')}) {
    float r = mid * min(size.x, size.y) * 0.05, m = smoothstep(0.25, 0.75, uP); vec4 sum = vec4(0.0);
    for (int i = 0; i < 24; i++) {
      float a = float(i) * 2.39996323, d = sqrt((float(i) + 0.5) / 24.0);
      vec2 q = p + vec2(cos(a), sin(a)) * d * r / size;
      sum += mix(pick(tFrom, q), pick(tTo, q), m);
    }
    o = sum / 24.0;
  } else {
    // 後ろの絵が、名前の向きへ動きながら、止まっている前の絵の上に乗る
    vec2 d = ${is('over-left')} ? vec2(-1.0, 0.0) : ${is('over-right')} ? vec2(1.0, 0.0) : ${is('over-up')} ? vec2(0.0, -1.0) : vec2(0.0, 1.0);
    vec2 q = p - d * (e - 1.0), away = max(max(-q, q - 1.0), 0.0);
    o = away.x + away.y > 0.0 ? shade(pick(tFrom, p), 1.0 - 0.45 * min(1.0, 4.0 * mid) * exp(-(away.x + away.y) / 0.03)) : pick(tTo, q);
  }
}`;
