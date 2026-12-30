// ファイル名から、対応表の最初の案を作る。当てはまらないものは unassigned に残し、利用者が選ぶ（決め付けない）。
// 配布されている素材の名前の付け方は、まだ確かめていない。言葉の一覧は実験的な初期値。
import { DEFAULT_EXPRESSION, emptyExpression, emptyMapping, mappedFiles } from './mapping.js';

// 上から順に当てる（eyebrow は eye より先に眉、後ろ髪・前髪は体より先）
const ROLES = /** @type {const} */ ([
  ['back', /後ろ髪|後髪|うしろ髪|back/], ['front', /前髪|手前|front/], ['brows', /眉|まゆ|brow/], ['eyes', /目|瞳|まぶた|eye/],
  ['mouth', /口|くち|mouth|lip/], ['body', /体|からだ|素体|胴|body|base/]
]);
// 半開きは「開」も含むので、half を先に当てる
const STATES = /** @type {const} */ ([['half', /半|中間|half|mid/], ['closed', /閉|とじ|close|shut|^ん$/], ['open', /開|ひら|open|^あ$/]]);
const DEFAULT_WORDS = /^(通常|普通|ふつう|基本|normal|default)$/;
const EXPRESSION_WORDS = /^(通常|普通|ふつう|基本|笑顔|笑い|喜び?|怒り?|哀しみ|悲しみ?|泣き?|驚き?|照れ|困り?|normal|default|smile|happy|angry|sad|cry|surprised?)$/;

/** 知っている表情の言葉か（ふだんの言葉も含む）。 @param {string} w */
export const isExpressionWord = w => EXPRESSION_WORDS.test(w);

/** @template {string} K @param {ReadonlyArray<readonly [K, RegExp]>} table @param {string[]} words @returns {K|null} */
function find(table, words) {
  for (const w of words) for (const [key, re] of table) if (re.test(w)) return key;
  return null;
}

/** 名前 1 つを読む。 @param {string} name */
export function guessName(name) {
  const segments = name.normalize('NFKC').toLowerCase().replace(/\.png$/, '').split('/').map(s => s.replace(/^[!*]+(?=.)/, '')); // 先頭の ! と * は、立ち絵のソフトの印
  const stem = /** @type {string} */ (segments.pop()), tokens = stem.split(/[_\-\s()\[\]【】・.,+]+/).filter(Boolean);
  const folders = [...segments].reverse();
  const role = find(ROLES, [...tokens, ...folders]);
  const state = find(STATES, [...tokens, ...folders]);
  // 表情: 役割や状態の言葉でないフォルダー名。無ければ、名前の中の知っている表情の言葉
  const folder = folders.find(f => !find(ROLES, [f]) && !find(STATES, [f]) || EXPRESSION_WORDS.test(f));
  const word = folder ?? tokens.find(t => EXPRESSION_WORDS.test(t)) ?? null;
  return { role, state, expression: word === null || DEFAULT_WORDS.test(word) ? null : word };
}

/**
 * ZIP のパーツ画像から（PSD は guess-psd.js）。
 * @param {import('./pack.js').ZipPack} pack
 * @returns {{mapping: import('./mapping.js').Mapping, unassigned: string[]}}
 */
export function guessZipMapping(pack) {
  const names = [...pack.parts.keys()].sort();
  const guesses = names.map(name => ({ name, ...guessName(name) }));
  const bases = guesses.filter(g => g.role === 'body');
  const sized = (bases.length ? bases.map(g => g.name) : names).map(n => /** @type {import('./pack.js').Part} */ (pack.parts.get(n)));
  const mapping = emptyMapping({ width: Math.max(...sized.map(p => p.width)), height: Math.max(...sized.map(p => p.height)) });
  const expression = (/** @type {string|null} */ word) => {
    if (word === null) return mapping.expressions[0];
    let e = mapping.expressions.find(x => x.name === word);
    if (!e && mapping.expressions.length < 50) mapping.expressions.push(e = emptyExpression('expression-' + mapping.expressions.length, word));
    return e || null;
  };
  const back = [], body = [];
  for (const g of guesses) {
    if (g.role === 'back' && back.length < 50) back.push(g.name);
    else if (g.role === 'body' && body.length < 50) body.push(g.name);
    else if (g.role === 'front' && mapping.front.length < 100) mapping.front.push(g.name);
    else if (g.role === 'brows' || g.role === 'eyes' || g.role === 'mouth') {
      if (g.role !== 'brows' && !g.state) continue; // 開き方が分からない目・口は、利用者に任せる
      const e = expression(g.expression);
      if (!e) continue;
      if (g.role === 'brows') e.brows ??= g.name;
      else e[g.role][/** @type {'open'|'half'|'closed'} */ (g.state)] ??= g.name;
    }
  }
  mapping.body = [...back, ...body];
  // ふだんの表情が空の役割は、最初に見つかった表情のものを写す（ほかの表情の代わりに使うので、空にしない）
  const base = mapping.expressions[0], others = mapping.expressions.slice(1);
  base.brows ??= others.find(e => e.brows)?.brows ?? null;
  for (const role of /** @type {const} */ (['eyes', 'mouth'])) {
    const from = others.find(e => Object.values(e[role]).some(Boolean));
    if (from && !Object.values(base[role]).some(Boolean)) base[role] = { ...from[role] };
  }
  // 何も入らなかった表情は出さない
  mapping.expressions = mapping.expressions.filter(e => e.id === DEFAULT_EXPRESSION || e.brows || Object.values(e.eyes).some(Boolean) || Object.values(e.mouth).some(Boolean));
  const used = new Set(mappedFiles(mapping));
  return { mapping, unassigned: names.filter(n => !used.has(n)) };
}
