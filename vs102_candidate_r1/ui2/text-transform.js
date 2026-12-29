// 選んでいる文字の回転と不透明度（右の欄の「ビデオ」の節。場所はモックと同じ。VS-93 の続き）。折りたたみは props-panel.js が作る。
// 値は、文字の transform をそのまま変える（1 回の操作が「元に戻す」1 回）。設定などで点（キーフレーム）が付いている文字では、再生位置の点を書き換える。
import { STATIC_EASE, headOf, keyPoints, valueAt, writeCommand } from './keyframes.js';
import { createSlider } from './slider.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const session = () => /** @type {any} */ (window).__editorPage.get()?.session;
const selected = () => session()?.selectedText()?.clip || null;

/** @param {'rotation'|'opacity'} property @param {'rotationDeg'|'opacity'} key @param {number} value */
function send(property, key, value) {
  const c = selected();
  if (!c) return;
  const point = c.keyframes?.[property]?.[0];
  const made = keyPoints(c, property).length ? writeCommand(c, property, { value })
    : point ? ['addKeyframe', { clipId: c.id, property, timeUs: point.timeUs, value, ease: [...STATIC_EASE] }]
      : ['setTextClip', { clipId: c.id, transform: { [key]: value } }];
  if (made) void /** @type {any} */ (window).__editorV5.apply(made[0], made[1]).then(() => { drawn = null; });
}

const rotation = createSlider(document, { id: 'ttRot', label: '回転', min: -180, max: 180, unit: '度', def: 0, onCommit: v => send('rotation', 'rotationDeg', v) });
const opacity = createSlider(document, { id: 'ttOpacity', label: '不透明度', min: 0, max: 100, unit: '%', def: 100, onCommit: v => send('opacity', 'opacity', v / 100) });
const sliders = [rotation, opacity];
const box = document.createElement('div');
box.id = 'textTransform';
box.setAttribute('role', 'group');
box.setAttribute('aria-label', '文字の回転と不透明度');
box.hidden = true;
box.append(rotation.el, opacity.el);
document.querySelector('.ui2-props-in')?.append(box);

// 数字の欄から抜けずに、ほかのボタンを押したら、先に入れる
document.addEventListener('click', e => { if (!box.hidden && e.target instanceof Element && e.target.closest('button, a')) for (const s of sliders) s.commit(); }, true);

/** 描いたときの文字のクリップ @type {any} */
let drawn = null, shownKey = '', shownId = '';
function draw() {
  requestAnimationFrame(draw);
  const clip = $('textPanel').hidden ? null : selected();
  if (box.hidden !== !clip) box.hidden = !clip;
  if (!clip) { drawn = null; shownId = ''; for (const s of sliders) s.drop(); return; }
  const p = session().project, track = p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId).textTracks.find((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.id === clip.id));
  const head = headOf(clip), locked = !!track?.locked, key = clip.id + locked + head.localUs;
  if (clip === drawn && key === shownKey) return;
  if (clip.id !== shownId) for (const s of sliders) s.drop(); // 別の文字に、入れていない値を移さない
  drawn = clip; shownKey = key; shownId = clip.id;
  // 点のある項目は、再生位置がこの文字の上にあるときだけ直せる
  const now = (/** @type {string} */ name) => /** @type {any} */ (valueAt(clip, name, head.localUs)).value, off = (/** @type {string} */ name) => locked || (keyPoints(clip, name).length > 0 && !head.inside);
  rotation.set(Math.round(now('rotation')), { disabled: off('rotation') });
  opacity.set(Math.round(now('opacity') * 100), { disabled: off('opacity') });
}
draw();
