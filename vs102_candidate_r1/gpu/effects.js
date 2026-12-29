// 見た目の効果（look.effects。番号 9、VS-92）の値 → シェーダーに渡す数。描く手順も、ここ。
// 効果は「出来上がった 1 枚の絵」（色・モザイク・ぼかし・図形マスク・一部だけのモザイクを当てたあと）にかけ、そのあとで画面に置く。
// だから、ゆがめても並べても、隠した所は隠れたまま一緒に動く。数値は、どれも実験的な初期値。
import { hexRgb } from './color.js';
import { BRIGHT, FINISH, MOTION, SKIN, WARP } from './shaders-more.js';

const WAVE_PERIOD_US = 2000000, GRAIN_PER_SECOND = 24;
const has = (/** @type {any} */ e) => !!e && Object.values(e).some((/** @type {any} */ v) => v && (v.strength > 0 || v.count > 1));
/** 描く効果があるか。 @param {any} look */
export const hasEffects = look => !!look && has(look.effects);
/** 時間で動く効果の、時刻 tUs（編集のコマの始まり）での値。動く効果が無ければ null。 @param {any} look @param {number} tUs */
export function effectTime(look, tUs) {
  const e = look && look.effects, on = (/** @type {string} */ k) => !!e && !!e[k] && e[k].strength > 0;
  const wave = on('wave'), grain = on('grain') || on('vintage');
  if (!wave && !grain) return null;
  return { phase: wave ? (((tUs % WAVE_PERIOD_US) + WAVE_PERIOD_US) % WAVE_PERIOD_US) / WAVE_PERIOD_US : 0, seed: grain ? Math.floor(tUs * GRAIN_PER_SECOND / 1e6) : 0 };
}
/** 画面分割の列と行。横長の絵は横に、縦長の絵は縦に並べる。 @param {number} count @param {boolean} wide @returns {[number, number]} */
export const splitGrid = (count, wide) => (count === 4 ? [2, 2] : count > 1 ? (wide ? [count, 1] : [1, count]) : [1, 1]);

/**
 * 1 枚の絵に効果をかける。
 * @param {{target: (name: string, w: number, h: number) => any, pass: (dst: any, fs: string, textures: any[], set?: (p: any) => void) => void, blur: (name: string, tex: any, w: number, h: number, sigma: number) => any, gl: any}} kit renderer.js の部品
 * @param {any} tex @param {number} w @param {number} h 絵の大きさ（画素）
 * @param {{effects: any, win: number[], size: number[], unit: number, short: number, time: {phase: number, seed: number}|null}} o
 *   win: 切り抜きの窓（素材の割合の x・y・幅・高さ）。size: 窓の大きさ（編集の画面の画素）。unit: 絵の 1 画素が、編集の画面の何画素か。short: 編集の画面の短い辺
 */
export function applyEffects(kit, tex, w, h, o) {
  const { gl, target, pass, blur } = kit, e = o.effects, of = (/** @type {string} */ k) => (e[k] ? Math.max(0, Math.min(1, e[k].strength / 100)) : 0);
  const [sx, sy] = o.size, side = Math.min(sx, sy);
  const window = (/** @type {any} */ p) => { gl.uniform4f(p.u('uWin'), o.win[0], o.win[1], o.win[2], o.win[3]); gl.uniform2f(p.u('uPix'), sx, sy); };
  const step = (/** @type {string} */ name, /** @type {string} */ fs, /** @type {any[]} */ textures, /** @type {(p: any) => void} */ set) => { const dst = target(name, w, h); pass(dst, fs, textures, p => { window(p); set(p); }); return dst.t; };
  const skin = of('skin');
  if (skin > 0) tex = step('fxSkin', SKIN, [tex], p => { gl.uniform1f(p.u('uAmount'), skin); gl.uniform1f(p.u('uRadius'), 0.016 * side); });
  const motion = of('motionBlur');
  if (motion > 0) {
    const a = (e.motionBlur.angleDeg || 0) * Math.PI / 180, length = 0.2 * motion * side;
    tex = step('fxMotion', MOTION, [tex], p => gl.uniform2f(p.u('uMove'), Math.cos(a) * length / sx, Math.sin(a) * length / sy));
  }
  const wave = of('wave'), fish = of('fisheye');
  if (wave > 0 || fish > 0) tex = step('fxWarp', WARP, [tex], p => { gl.uniform1f(p.u('uWave'), 0.05 * wave); gl.uniform1f(p.u('uFish'), 0.65 * fish); gl.uniform1f(p.u('uPhase'), o.time ? o.time.phase : 0); });
  const bloom = of('bloom'), vintage = of('vintage'), grain = of('grain'), vignette = of('vignette'), frame = of('frame'), count = e.split ? e.split.count : 1;
  if (!(bloom > 0 || vintage > 0 || grain > 0 || vignette > 0 || frame > 0 || count > 1)) return tex;
  let glow = tex;
  if (bloom > 0) glow = blur('fxGlow', step('fxBright', BRIGHT, [tex], () => {}), w, h, 0.03 * side / o.unit);
  const grid = splitGrid(count, sx >= sy);
  return step('fxFinish', FINISH, [tex, glow], p => {
    gl.uniform2f(p.u('uGrid'), grid[0], grid[1]);
    for (const [u, x] of /** @type {[string, number][]} */ ([['uBloom', 1.2 * bloom], ['uVintage', vintage], ['uGrain', grain], ['uVignette', vignette], ['uFrame', 0.12 * frame * side], ['uCell', o.short / 540], ['uUnit', o.unit]])) gl.uniform1f(p.u(u), x);
    gl.uniform3fv(p.u('uFrameColor'), hexRgb((e.frame && e.frame.color) || '#ffffff'));
    gl.uniform1i(p.u('uSeed'), o.time ? o.time.seed : 0);
  });
}
