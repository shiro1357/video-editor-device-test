// 選んでいる文字の欄（文・大きさ・色・縁取り・そろえ・位置・消す）と、画面の上を指で動かす部分。編集データには触らず、決まったことだけを渡された関数で知らせる。
// 文の決まり:
// - 日本語の変換中（composition）は、保存も描き直しもしない。確定した文だけを、画面の見本（onDraft）に出す。
// - 編集データに入れるのは、入力を終えたとき（決定・欄の外へ移る・ほかの操作・ページを離れる）に 1 回だけ（onCommit）。だから「元に戻す」も 1 回。
// - 入れられない文（空・使えない字）は、理由を出して前の文のままにする。打った文は、直せるように欄に残す。
import { exceedsTap } from './strip-math.js';
import { colorStyle, dragText, placeText, resizeStyle, strokeKindOf, strokeWidthOf, TEXT_COLORS, textProblem } from './text-plan.js';
import { messageFor } from './messages.js';

/** 入れられない理由の文。使えない字は、どの字かを出す（画面だけ。記録しない）。 @param {{code: string, chars: string[]}} p */
export const problemText = p => (p.chars.length ? '使えない字があります: ' + p.chars.slice(0, 10).map(c => '「' + c + '」').join('') + (p.chars.length > 10 ? ' ほか' : '') + '。別の字にしてください。' : messageFor(p.code));

const STROKES = /** @type {const} */ ([['none', 'なし'], ['thin', '細'], ['thick', '太']]);
const ALIGNS = /** @type {const} */ ([['left', '左'], ['center', '中央'], ['right', '右']]);
const PLACES = /** @type {const} */ ([['top', '上'], ['middle', '中央'], ['bottom', '下']]);

/**
 * @param {{$: (id: string) => any, onDraft: (text: string|null) => void, onCommit: (text: string) => boolean|null,
 *   onChange: (change: {style?: any, transform?: any}) => void, onDelete: () => void, onGo: () => void}} o
 *   onDraft: 確定した分までの文の見本（null は、編集データのまま）。onCommit: 入れたら true、断ったら false、いまは入れられない（あとでまた試す）なら null。
 */
export function createTextPanel(o) {
  const { $ } = o, input = $('textInput');
  /** @type {{id: string, clip: any, size: {width: number, height: number}}|null} */ let now = null;
  /** 欄に入れた、編集データの文 */ let base = '';
  let dirty = false, composing = false;
  /** 入っていない文があると知らせたときの、欄の文 @type {string|null} */ let warned = null;
  const text = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };
  const showError = (/** @type {string} */ v) => { text($('textError'), v); $('textError').hidden = v === ''; };

  /** @param {string} box @param {readonly (readonly string[])[]} items @param {string} name @param {(key: string) => void} fn */
  function group(box, items, name, fn) {
    const all = items.map(([key, label]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn'; b.dataset.key = key; b.textContent = label; b.setAttribute('aria-label', name + ': ' + label);
      b.addEventListener('click', () => { if (now) fn(key); });
      $(box).append(b);
      return b;
    });
    return (/** @type {string|null} */ on) => { for (const b of all) b.setAttribute('aria-pressed', String(b.dataset.key === on)); };
  }
  const style = (/** @type {any} */ s) => o.onChange({ style: s });
  const showColor = group('textColors', TEXT_COLORS, '色', key => style(colorStyle(key, /** @type {any} */ (now).clip.style)));
  for (const b of $('textColors').children) { const dot = document.createElement('span'); dot.className = 'text-dot'; dot.style.background = b.dataset.key; b.textContent = ''; b.append(dot); }
  const showStroke = group('textStrokes', STROKES, '縁取り', key => style({ strokeWidthPx: strokeWidthOf(/** @type {any} */ (key), /** @type {any} */ (now).clip.style.fontSizePx) }));
  const showAlign = group('textAligns', ALIGNS, 'そろえ', key => style({ align: key }));
  const showWriting = group('textWritings', [['horizontal', '横書き'], ['vertical', '縦書き']], '向き', key => style({ vertical: key === 'vertical' }));
  group('textPlaces', PLACES, '位置', key => { const n = /** @type {any} */ (now); o.onChange({ transform: placeText(n.clip, n.size, /** @type {any} */ (key)) }); });
  $('textSmallBtn').addEventListener('click', () => { if (now) style(resizeStyle(now.clip.style, -1)); });
  $('textLargeBtn').addEventListener('click', () => { if (now) style(resizeStyle(now.clip.style, 1)); });
  $('textDeleteBtn').addEventListener('click', () => { if (now) o.onDelete(); });
  $('textGoBtn').addEventListener('click', () => { if (now) o.onGo(); });
  $('textDoneBtn').addEventListener('click', () => { input.blur(); commit(); });

  /** 変換中でない、今の欄の文を見本に出す。 */
  function draft() {
    if (!now || composing) return;
    dirty = input.value !== base;
    const p = dirty ? textProblem(input.value) : null;
    showError(p ? problemText(p) : '');
    o.onDraft(dirty && !p ? input.value : null);
  }
  /** 入力中の文を、編集データに入れる（1 回だけ）。変わっていなければ何もしない。 */
  function commit() {
    if (!now) return;
    const value = input.value;
    if (value === base || (!dirty && !composing)) return;
    dirty = false; // 断られても、打ち直すまではくり返さない
    const p = textProblem(value);
    const done = o.onCommit(value);
    if (done === null) { dirty = true; return; }
    if (!done) { showError(p ? problemText(p) : ''); o.onDraft(null); }
  }
  input.addEventListener('compositionstart', () => { composing = true; dirty = true; });
  input.addEventListener('compositionend', () => { composing = false; draft(); });
  input.addEventListener('input', draft);
  input.addEventListener('blur', () => { composing = false; commit(); });

  return {
    commit,
    /** 欄がほかの文字に替わる・閉じる前に呼ぶ。入れられない文が残っていれば、1 回だけ false（同じ文のまま、もう一度なら true）。 */
    leave() {
      commit();
      if (!now || input.value === base || warned === input.value) return true;
      warned = input.value;
      return false;
    },
    focus() { if (now) { input.focus({ preventScroll: true }); input.select(); } },
    /**
     * 選んでいる文字と欄を合わせる。
     * @param {{id: string, clip: any, size: {width: number, height: number}}|null} next @param {{shown: boolean, locked: boolean}} s shown: 今の位置で出ているか
     */
    update(next, s) {
      const changed = !!next && (!now || now.id !== next.id || next.clip.text !== base);
      now = next;
      $('textPanel').hidden = !next;
      if (!next) { warned = null; dirty = false; composing = false; base = ''; showError(''); return; }
      if (changed) { warned = null; base = next.clip.text; dirty = false; if (input.value !== base) input.value = base; showError(''); }
      input.readOnly = s.locked;
      const st = next.clip.style;
      showColor(st.color); showStroke(strokeKindOf(st)); showAlign(st.align); showWriting(st.vertical ? 'vertical' : 'horizontal');
      text($('textSize'), '大きさ ' + st.fontSizePx);
      $('textAway').hidden = s.shown;
    }
  };
}

/**
 * 画面の上を指で動かして、選んでいる文字の位置を変える。離したときに 1 回だけ onEnd。中断なら null。
 * @param {{el: HTMLElement, getTarget: () => {clip: any, size: {width: number, height: number}}|null, onStart: () => boolean, onMove: (transform: any, id: string) => void, onEnd: (transform: any|null, id: string) => void}} o
 *   id: 動かし始めた文字。途中で選択が替わっても、別の文字を動かさない。
 */
export function createScreenDrag(o) {
  /** @type {{pointerId: number, x: number, y: number, k: number, clip: any, size: any, at: any}|null} */ let drag = null;
  const place = (/** @type {any} */ d, /** @type {any} */ e) => dragText(d.clip.transform, (e.clientX - d.x) / d.k, (e.clientY - d.y) / d.k, d.size);
  o.el.addEventListener('pointerdown', e => {
    const t = drag ? null : o.getTarget();
    if (!t || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const r = o.el.getBoundingClientRect(), k = Math.min(r.width / t.size.width, r.height / t.size.height);
    if (!(k > 0)) return;
    e.preventDefault();
    try { o.el.setPointerCapture(e.pointerId); } catch (_) { /* 取れなくても続ける */ }
    drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, k, clip: t.clip, size: t.size, at: null };
  });
  o.el.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.at) { if (!exceedsTap(e.clientX - drag.x, e.clientY - drag.y)) return; if (!o.onStart()) { drag = null; return; } }
    drag.at = place(drag, e);
    o.onMove(drag.at, drag.clip.id);
  });
  /** @param {any} e @param {boolean} ok */
  const end = (e, ok) => { if (!drag || e.pointerId !== drag.pointerId) return; const d = drag; drag = null; if (d.at) o.onEnd(ok ? place(d, e) : null, d.clip.id); };
  o.el.addEventListener('pointerup', e => end(e, true));
  o.el.addEventListener('pointercancel', e => end(e, false));
  o.el.addEventListener('lostpointercapture', e => end(e, false));
  return { isDragging: () => !!drag && !!drag.at };
}
