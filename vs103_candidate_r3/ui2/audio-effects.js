// 右の欄の「オーディオエフェクト」（VS-84）: 選んでいる 1 つの音に、加工を足す・消す・値を変える。
// 編集は window.__editorV5 の setClipAudio を 1 回呼ぶだけ（「元に戻す」1 回）。並びは丸ごと置き換える。表示は textContent だけ。
// 対象はオーディオの欄（audio-panel.js）と同じ。ノイズリダクションは別の欄（denoise-panel.js）。つまみの範囲と初めの値は、実験的な初期値。
import { DEFAULT_EQ_BANDS } from '../audio/filters.js';
import { effectsTooHeavy } from '../project/media-limits.js';
import { noiseReductionOf } from '../project/noise-reduction.js';
import { AUDIO_EFFECT_LIMIT } from '../project/v6.js';
import { messageFor } from '../editor/messages.js';
import { target } from './audio-panel.js';
import { createSlider } from './slider.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const v5 = () => /** @type {any} */ (window).__editorV5;
const make = (/** @type {string} */ tag, /** @type {Record<string, string>} */ attrs = {}, /** @type {string} */ text = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return /** @type {any} */ (e);
};

/** [値の名前, 表示, 下限, 上限, 刻み, 単位, 省略したときの値（部品の既定）] */
const KINDS = /** @type {const} */ ({
  equalizer: { name: 'イコライザー', params: [['0', '低い音', -20, 20, 0.5, 'dB', 0], ['1', '中くらいの音', -20, 20, 0.5, 'dB', 0], ['2', '高い音', -20, 20, 0.5, 'dB', 0]] },
  lowpass: { name: 'ローパス（高い音を弱める）', params: [['frequency', '境の高さ', 100, 16000, 100, 'Hz', 1000]] },
  highpass: { name: 'ハイパス（低い音を弱める）', params: [['frequency', '境の高さ', 20, 8000, 10, 'Hz', 300]] },
  telephone: { name: '電話の声', params: [['drive', 'ひずみ', 0.1, 10, 0.1, '', 1.5]] },
  compressor: { name: 'コンプレッサー', params: [['thresholdDb', 'しきい値', -60, 0, 1, 'dB', -18], ['ratio', '比', 1, 20, 0.5, '', 4], ['makeupDb', '全体を上げる', 0, 24, 0.5, 'dB', 0]] },
  limiter: { name: 'リミッター', params: [['ceilingDb', '上限', -40, 0, 0.5, 'dB', -1]] },
  echo: { name: 'エコー', params: [['delayMs', '間隔', 10, 2000, 10, 'ミリ秒', 250], ['feedback', 'くり返し', 0, 0.95, 0.05, '', 0.4], ['mix', '大きさ', 0, 1, 0.05, '', 0.5]] },
  reverb: { name: 'リバーブ（響き）', params: [['roomSize', '部屋の広さ', 0, 1, 0.05, '', 0.5], ['damping', '響きのこもり', 0, 1, 0.05, '', 0.5], ['wet', '響きの大きさ', 0, 1, 0.05, '', 0.3]] },
  pitch: { name: '声の高さ（ピッチ）', params: [['semitones', '半音', -12, 12, 1, '', 4]] }
});
const UNKNOWN = { 'noise-reduction': 'ノイズ除去（この版では鳴らせません）' };

/** 足すときの中身。 @param {string} type */
const fresh = type => (type === 'equalizer' ? { type, bands: DEFAULT_EQ_BANDS.map(b => ({ ...b })) } : type === 'pitch' ? { type, semitones: 4 } : { type });
/** @param {any} effect @param {readonly any[]} p */
const valueOf = (effect, p) => (effect.type === 'equalizer' ? (effect.bands || DEFAULT_EQ_BANDS)[Number(p[0])]?.gainDb ?? 0 : effect[p[0]] ?? p[6]);
/** 値を 1 つ変えた写し。 @param {any} effect @param {string} key @param {number} v */
const changed = (effect, key, v) => (effect.type === 'equalizer'
  ? { type: 'equalizer', bands: (effect.bands || DEFAULT_EQ_BANDS).map((/** @type {any} */ b, /** @type {number} */ i) => ({ ...b, ...(String(i) === key ? { gainDb: v } : {}) })) }
  : { ...effect, [key]: v });

const box = make('div', { id: 'auEffects' }), heading = make('h3', {}, 'オーディオエフェクト'), list = make('div', { id: 'auEffectList' });
const addRow = make('div', { class: 'au-add' }), pick = make('select', { id: 'auEffectKind', 'aria-label': '足すエフェクト' }), add = make('button', { type: 'button', class: 'btn', id: 'auEffectAdd' }, '足す');
const why = make('p', { class: 'text-help', id: 'auEffectNote', role: 'status' }), order = make('p', { class: 'text-help' }, '上から順に掛けたあと、音量とフェードが掛かります。');
for (const [type, k] of Object.entries(KINDS)) pick.append(make('option', { value: type }, k.name));
addRow.append(pick, add);
box.append(heading, order, list, addRow, why);
$('auBody').append(box);

const effectsNow = () => { const t = target(); return (t && t.clip && t.clip.effects) || []; };
/** @param {any[]} effects */
function send(effects) {
  const t = target();
  if (!t || t.note || t.locked) return;
  if (effects.length > AUDIO_EFFECT_LIMIT || effectsTooHeavy(effects, noiseReductionOf(/** @type {any} */ (window).__editorPage.get().session.project, t.clipId))) { why.textContent = messageFor('AUDIO_EFFECTS_HEAVY'); return; }
  why.textContent = '';
  void v5().apply('setClipAudio', { clipId: t.clipId, effects }).then(() => { drawn = ''; });
}
add.addEventListener('click', () => send([...effectsNow(), fresh(pick.value)]));

/** @type {{sliders: {s: ReturnType<typeof createSlider>, p: readonly any[]}[], remove: any}[]} */
let cards = [];
/** @param {readonly any[]} effects */
function build(effects) {
  cards = [];
  list.replaceChildren(...effects.map((effect, i) => {
    const card = make('div', { class: 'au-effect', 'data-type': effect.type }), head = make('div', { class: 'au-effect-head' });
    const kind = /** @type {any} */ (KINDS)[effect.type];
    const remove = make('button', { type: 'button', class: 'btn', 'data-act': 'remove' }, '消す');
    remove.addEventListener('click', () => send(effectsNow().filter((/** @type {any} */ _, /** @type {number} */ k) => k !== i)));
    head.append(make('strong', {}, kind ? kind.name : /** @type {any} */ (UNKNOWN)[effect.type] || effect.type), remove);
    card.append(head);
    const sliders = (kind ? kind.params : []).map((/** @type {any} */ p) => {
      const s = createSlider(document, { id: 'auFx' + i + '-' + p[0], label: p[1], min: p[2], max: p[3], step: p[4], unit: p[5], def: valueOf(fresh(effect.type), p), onCommit: v => send(effectsNow().map((/** @type {any} */ e, /** @type {number} */ k) => (k === i ? changed(e, p[0], v) : e))) });
      card.append(s.el);
      return { s, p };
    });
    cards.push({ sliders, remove });
    return card;
  }));
}
// 数字の欄から抜けずに、ほかのボタンを押したら、先に入れる
document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button, a')) for (const c of cards) for (const x of c.sliders) x.s.commit(); }, true);

let drawn = '', shownFor = '';
function draw() {
  requestAnimationFrame(draw);
  if ($('clipAudioPanel').hidden) { drawn = ''; return; }
  const t = target();
  if (!t || t.note) return;
  const effects = effectsNow(), key = JSON.stringify([t.clipId, t.locked, effects]);
  if (key === drawn) return;
  const shape = JSON.stringify([t.clipId, effects.map((/** @type {any} */ e) => e.type)]);
  if (shape !== shownFor) { build(effects); shownFor = shape; why.textContent = ''; }
  drawn = key;
  cards.forEach((c, i) => {
    for (const { s, p } of c.sliders) s.set(valueOf(effects[i], p), { disabled: t.locked });
    c.remove.disabled = t.locked;
  });
  add.disabled = pick.disabled = t.locked;
}
requestAnimationFrame(draw);
