// 番号 9（v1.9: 見た目の効果 look.effects。VS-92）の共通の決まり。純粋な値と関数。仕様: docs/design/project-model-v1.9.md
// 描くのは app/gpu/effects.js。数値の範囲は、どれも「実験的な初期値」で、ユーザーの承認済みの値ではない。

/**
 * 効果の名前 → 持てる項目。main は「どれだけ効かせるか」の項目（必ず書く）。
 * strength は 0〜100。画面分割だけは、強さではなく枚数（count）を持つ。
 * @type {Readonly<Record<string, {main: string, range?: readonly number[], choices?: readonly number[], angle?: true, color?: true}>>}
 */
export const PICTURE_EFFECTS = Object.freeze({
  motionBlur: Object.freeze({ main: 'strength', range: Object.freeze([0, 100]), angle: true }),
  frame: Object.freeze({ main: 'strength', range: Object.freeze([0, 100]), color: true }),
  split: Object.freeze({ main: 'count', choices: Object.freeze([2, 3, 4]) }),
  grain: Object.freeze({ main: 'strength', range: Object.freeze([0, 100]) }),
  vintage: Object.freeze({ main: 'strength', range: Object.freeze([0, 100]) }),
  wave: Object.freeze({ main: 'strength', range: Object.freeze([0, 100]) }),
  fisheye: Object.freeze({ main: 'strength', range: Object.freeze([0, 100]) }),
  bloom: Object.freeze({ main: 'strength', range: Object.freeze([0, 100]) }),
  vignette: Object.freeze({ main: 'strength', range: Object.freeze([0, 100]) })
});
/** 絵の中の物の場所が動く効果。 */
export const MOVING_EFFECTS = Object.freeze(['wave', 'fisheye', 'split']);

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 見た目の効果を使っているか（番号 9 になる）。 @param {any} project */
export const usesEffects = project => (project?.sequences || []).some((/** @type {any} */ s) => (s.videoTracks || []).some((/** @type {any} */ t) => (t.clips || []).some((/** @type {any} */ c) => isObj(c?.look) && 'effects' in c.look)));

/** 効果の入れ物の、正しくない所。無ければ空。 @param {unknown} effects @returns {{path: string, message: string, code?: string}[]} */
export function effectsProblems(effects) {
  if (!isObj(effects)) return [{ path: '', message: 'オブジェクトでない', code: 'NOT_OBJECT' }];
  /** @type {{path: string, message: string, code?: string}[]} */
  const out = [];
  if (!Object.keys(effects).length) out.push({ path: '', message: '効果が 1 つも無い（使わなければ書かない）' });
  for (const [name, v] of Object.entries(effects)) {
    const p = '.' + name, rule = Object.prototype.hasOwnProperty.call(PICTURE_EFFECTS, name) ? PICTURE_EFFECTS[name] : null;
    if (!rule) { out.push({ path: p, message: '知らない効果 ' + name, code: 'UNKNOWN_FIELD' }); continue; }
    if (!isObj(v)) { out.push({ path: p, message: 'オブジェクトでない', code: 'NOT_OBJECT' }); continue; }
    for (const k of Object.keys(v)) if (k !== rule.main && !(k === 'angleDeg' && rule.angle) && !(k === 'color' && rule.color)) out.push({ path: p + '.' + k, message: '知らない項目 ' + k, code: 'UNKNOWN_FIELD' });
    const m = v[rule.main];
    if (!(rule.main in v)) out.push({ path: p + '.' + rule.main, message: rule.main + ' がない', code: 'MISSING_FIELD' });
    else if (rule.choices ? !rule.choices.includes(m) : typeof m !== 'number' || !(m >= /** @type {number[]} */ (rule.range)[0] && m <= /** @type {number[]} */ (rule.range)[1])) out.push({ path: p + '.' + rule.main, message: rule.choices ? rule.choices.join('・') + ' のどれか' : '0〜100 の数' });
    if (rule.angle && 'angleDeg' in v && !(typeof v.angleDeg === 'number' && v.angleDeg >= -360 && v.angleDeg <= 360)) out.push({ path: p + '.angleDeg', message: '-360〜360 の数' });
    if (rule.color && 'color' in v && !(typeof v.color === 'string' && /^#[0-9a-f]{6}$/.test(v.color))) out.push({ path: p + '.color', message: '#rrggbb（小文字の 16 進）' });
  }
  return out;
}

/**
 * 今の効果に、渡された分だけを重ねる。効果に null を渡すか、強さ・枚数を 0 にすると外す。形の検査は、あとで編集データの検査が行う。
 * @param {any} now @param {Record<string, any>} patch @returns {Record<string, any>}
 */
export function mergeEffects(now, patch) {
  /** @type {Record<string, any>} */
  const out = { ...now };
  for (const [name, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[name] = isObj(v) ? { ...(isObj(out[name]) ? out[name] : {}), ...v } : v;
    // 美肌（skin）は番号 15 で足した（validate-project-v15.js）。番号 9 の一覧には入れないが、0 で外す決まりは同じ
    const rule = name === 'skin' ? { main: 'strength' } : Object.prototype.hasOwnProperty.call(PICTURE_EFFECTS, name) ? PICTURE_EFFECTS[name] : null;
    if (v === null || (rule && isObj(v) && out[name][rule.main] === 0)) delete out[name];
  }
  return out;
}
