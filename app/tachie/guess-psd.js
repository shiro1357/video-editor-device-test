// PSD のレイヤーから、対応表の最初の案を作る。名前に加えて、見える/隠すと重なりの順を使う（PSD を開いたときの見た目に近づける）。
// - 目・口・眉は名前で当てる（見えているものを先に）。
// - ほかは、見えているレイヤーだけを使う。目・口・眉より上なら手前、ほかは体。隠れているもの（着替えなど）は、利用者が選ぶ。
import { guessName, isExpressionWord } from './guess.js';
import { emptyExpression, emptyMapping, mappedFiles } from './mapping.js';

/** @param {import('./psd.js').PsdPack} pack @returns {{mapping: import('./mapping.js').Mapping, unassigned: string[]}} */
export function guessPsdMapping(pack) {
  const layers = [...pack.parts.values()].map((p, order) => {
    const g = guessName(p.name);
    // PSD のフォルダーは「顔」「服」のような入れ物も多いので、知っている表情の言葉だけを表情にする
    return { name: p.name, visible: p.visible, order, role: g.role, state: g.state, expression: g.expression && isExpressionWord(g.expression) ? g.expression : null };
  });
  const mapping = emptyMapping(pack.canvas), base = mapping.expressions[0];
  const isFace = (/** @type {string|null} */ r) => r === 'brows' || r === 'eyes' || r === 'mouth';
  const face = layers.filter(l => isFace(l.role)).sort((a, b) => Number(b.visible) - Number(a.visible) || a.order - b.order);
  for (const l of face) {
    let e = base;
    if (l.expression) {
      const found = mapping.expressions.find(x => x.name === l.expression);
      if (!found && mapping.expressions.length >= 50) continue;
      if (found) e = found; else mapping.expressions.push(e = emptyExpression('expression-' + mapping.expressions.length, l.expression));
    }
    if (l.role === 'brows') e.brows ??= l.name;
    else if (l.state) e[/** @type {'eyes'|'mouth'} */ (l.role)][l.state] ??= l.name;
  }
  // 開き方が名前で分からなくても、見えている目は開いた目、見えている口は閉じた口とみなす（決まっていないときだけ）
  for (const l of face) {
    if (!l.visible || l.state || l.expression) continue;
    if (l.role === 'eyes' && !Object.values(base.eyes).some(Boolean)) base.eyes.open = l.name;
    if (l.role === 'mouth' && !Object.values(base.mouth).some(Boolean)) base.mouth.closed = l.name;
  }
  const others = mapping.expressions.slice(1);
  base.brows ??= others.find(e => e.brows)?.brows ?? null;
  for (const role of /** @type {const} */ (['eyes', 'mouth'])) {
    const from = others.find(e => Object.values(e[role]).some(Boolean));
    if (from && !Object.values(base[role]).some(Boolean)) base[role] = { ...from[role] };
  }
  mapping.expressions = mapping.expressions.filter(e => e === base || e.brows || Object.values(e.eyes).some(Boolean) || Object.values(e.mouth).some(Boolean));
  const slots = new Set(mappedFiles(mapping));
  const top = Math.max(-1, ...layers.filter(l => l.visible && slots.has(l.name)).map(l => l.order));
  for (const l of layers) {
    if (!l.visible || isFace(l.role)) continue;
    const list = top >= 0 && l.order > top ? mapping.front : mapping.body;
    if (list.length < 100) list.push(l.name);
  }
  const used = new Set(mappedFiles(mapping));
  return { mapping, unassigned: layers.filter(l => !used.has(l.name)).map(l => l.name) };
}
