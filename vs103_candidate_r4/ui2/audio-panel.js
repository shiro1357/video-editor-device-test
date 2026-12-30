// 右の欄の「オーディオ」と、右端の音量メーター（VS-67）。
// 欄は、選んでいる場面（その場面の音）・重ねた動画（その音）・BGM・声/効果音の 1 つだけを扱う。編集は window.__editorV5 の setClipAudio を 1 回呼ぶだけ（「元に戻す」1 回）。表示は textContent だけ。
// 全部の場面にまとめて効く「音」の欄（editor/sound-panel.js）は、そのまま別にある。
// メーターは、再生中の音の出口を横から見るだけ（engine.getLevels）。数値（目盛りの下限・下がり方・つまみの範囲）は、実験的な初期値。
import { GAIN_PERCENT_MAX } from '../editor/bgm-plan.js';
import { createSlider } from './slider.js';
import { dress } from './cards.js';
import { selectedOverlayVideo } from './keyframes.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const v5 = () => /** @type {any} */ (window).__editorV5;
const page = () => /** @type {any} */ (window).__editorPage;
const edit = () => page().get();
const make = (/** @type {string} */ tag, /** @type {Record<string, string>} */ attrs = {}, /** @type {string} */ text = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return e;
};
const setText = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };

const DB_MIN = -60, DB_MAX = 24, SEC = 1e6;
const CHANNELS = [['stereo', 'ステレオ'], ['left', 'L のみ'], ['right', 'R のみ'], ['swap', 'L と R を入れ替え']];

// ---- 対象 ----
const sequence = () => { const p = edit().session.project; return p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId); };
const audioClips = () => sequence().audioTracks.flatMap((/** @type {any} */ t) => t.clips.map((/** @type {any} */ clip) => ({ clip, track: t })));
/** 番号 1 の編集の、素材ごとの音の有無（読み終えるまで null）。読むのは素材が変わったときに 1 回だけ（失敗しても、やり直さない） @type {{mark: object, key: string, info: any}|null} */
let v1 = null;
/**
 * 欄が扱うもの。無ければ null。
 * clipId: 命令に渡す ID。clip: 今の音の設定を持つ音のクリップ（番号 1 の場面は、まだ無い）。note: 変えられない理由
 * @returns {{clipId: string, name: string, clip: any, lengthUs: number, note: string|null, locked: boolean}|null}
 */
export function target() {
  const e = edit();
  if (!e) return null;
  const s = e.session, scene = s.selected(), bgmAt = s.bgms.findIndex((/** @type {any} */ b) => b.id === s.selectedBgmId), voiceAt = s.voices.findIndex((/** @type {any} */ b) => b.id === s.selectedVoiceId);
  if (bgmAt >= 0 || voiceAt >= 0) {
    const id = bgmAt >= 0 ? s.selectedBgmId : s.selectedVoiceId, found = audioClips().find((/** @type {any} */ x) => x.clip.id === id);
    if (!found) return null;
    const { clip, track } = found;
    return { clipId: id, name: bgmAt >= 0 ? 'BGM ' + (bgmAt + 1) : '声・効果音 ' + (voiceAt + 1), clip, lengthUs: clip.timelineEndUs - clip.timelineStartUs, note: null, locked: !!track.locked };
  }
  const overlay = scene ? null : selectedOverlayVideo(s), video = scene || overlay;
  if (!video || video.kind !== 'video') return null;
  const base = { clipId: video.id, name: overlay ? '重ねた動画' : '場面 ' + (s.clips.indexOf(scene) + 1), lengthUs: video.timelineEndUs - video.timelineStartUs, locked: false };
  const speedNote = video.speedCurve || video.sourceOutUs - video.sourceInUs !== base.lengthUs ? '速さを変えた動画の音は、声の高さを保って鳴ります（8 倍より速いと鳴りません）。音量などは、1 倍のときだけ変えられます。' : null;
  if (s.project.schemaVersion === 1) {
    const key = s.project.assets.map((/** @type {any} */ a) => a.id).join();
    if (!v1 || v1.mark !== e.mark || v1.key !== key) {
      /** @type {{mark: object, key: string, info: any}} */ const mine = v1 = { mark: e.mark, key, info: null };
      void v5().audioInfo().then((/** @type {any} */ info) => { mine.info = info || {}; drawn = ''; });
    }
    const info = v1.info, none = info !== null && info[video.assetId] !== undefined && !info[video.assetId].length;
    return { ...base, clip: null, note: speedNote || (info === null ? '音の情報を読んでいます…' : none ? 'この動画には音がありません。' : null) };
  }
  const found = video.linkedGroupId === undefined ? null : audioClips().find((/** @type {any} */ x) => x.clip.linkedGroupId === video.linkedGroupId);
  if (!found) return { ...base, clip: null, note: speedNote || 'この動画には音がありません。' };
  return { ...base, clip: found.clip, lengthUs: found.clip.timelineEndUs - found.clip.timelineStartUs, note: null, locked: !!found.track.locked };
}

/** 番号 1 の場面の、まだ無い設定は初めの値。 @param {NonNullable<ReturnType<typeof target>>} t */
const valuesOf = t => ({ gain: 1, gainDb: 0, channel: 'stereo', fadeInUs: 0, fadeOutUs: 0, muted: false, ...(t.clip || {}) });
/** 欄で選んでいる 1 つの音の設定を変える。 @param {Record<string, any>} change */
function send(change) {
  const t = target();
  if (!t || t.note || t.locked) return;
  const now = /** @type {any} */ (valuesOf(t));
  if (Object.entries(change).every(([k, v]) => now[k] === v)) return;
  void v5().apply('setClipAudio', { clipId: t.clipId, ...change }).then(() => { drawn = ''; });
}

// ---- 欄を作る ----
const panel = $('clipAudioPanel');
const title = make('strong', { id: 'auName' }), scope = make('p', { class: 'text-help' }, '選んでいる 1 つだけに効きます。'), note = make('p', { id: 'auNote', class: 'text-help' }), body = make('div', { id: 'auBody' });
panel.append(title, scope, note, body);
/** @type {ReturnType<typeof createSlider>[]} */
const sliders = [];
/** @param {Omit<Parameters<typeof createSlider>[1], 'onCommit'>} o @param {(v: number) => void} onCommit */
function slider(o, onCommit) {
  const s = createSlider(document, { ...o, onCommit });
  body.append(s.el);
  sliders.push(s);
  return s;
}
/** 秒で入れた値を、長さに収める。 @param {number} sec @param {'fadeInUs'|'fadeOutUs'} other */
const fadeUs = (sec, other) => { const t = target(); return t ? Math.min(Math.round(sec * SEC), t.lengthUs - /** @type {any} */ (valuesOf(t))[other]) : 0; };
const gain = slider({ id: 'auGain', label: '音量', min: 0, max: GAIN_PERCENT_MAX, unit: '%', def: 100 }, v => send({ gain: v / 100 }));
const gainDb = slider({ id: 'auGainDb', label: 'ゲイン', min: DB_MIN, max: DB_MAX, step: 0.5, unit: 'dB', def: 0 }, v => send({ gainDb: v }));
const fadeIn = slider({ id: 'auFadeIn', label: 'フェードイン', min: 0, max: 1, step: 0.1, unit: '秒', def: 0 }, v => send({ fadeInUs: fadeUs(v, 'fadeOutUs') }));
const fadeOut = slider({ id: 'auFadeOut', label: 'フェードアウト', min: 0, max: 1, step: 0.1, unit: '秒', def: 0 }, v => send({ fadeOutUs: fadeUs(v, 'fadeInUs') }));
const mute = make('button', { type: 'button', class: 'btn', id: 'auMute', 'aria-pressed': 'false' }, '消音');
const muteRow = make('div', { class: 'bx-buttons' });
muteRow.append(mute);
const channelName = make('h3', {}, 'チャンネル'), channelRow = make('div', { class: 'au-channels cd-row', role: 'group', 'aria-label': 'チャンネル' });
const channels = CHANNELS.map(([value, label]) => {
  const b = make('button', { type: 'button', class: 'btn', id: 'auChannel-' + value, 'aria-pressed': 'false' }, label);
  dress(b, label, { icon: value });
  b.addEventListener('click', () => send({ channel: value }));
  channelRow.append(b);
  return /** @type {[string, any]} */ ([value, b]);
});
body.append(muteRow, channelName, channelRow);
mute.addEventListener('click', () => { const t = target(); if (t) send({ muted: !valuesOf(t).muted }); });
// 数字の欄から抜けずに、ほかのボタンを押したら、先に入れる
document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button, a')) for (const s of sliders) s.commit(); }, true);

// ---- 毎フレーム: 欄の値 ----
let drawn = '', drawnProject = /** @type {any} */ (null), drawnFor = '';
function draw() {
  const t = target(), show = !!t;
  if (panel.hidden !== !show) panel.hidden = !show;
  if (!show || !t) { drawnFor = ''; return; }
  const project = edit().session.project, key = [t.clipId, t.name, t.note, t.locked].join('|');
  if (key === drawn && drawnProject === project) return;
  if (t.clipId !== drawnFor) for (const x of sliders) x.drop(); // 別のものに、入れていない値を移さない
  drawn = key; drawnProject = project; drawnFor = t.clipId;
  setText(title, t.name + ' のオーディオ');
  const why = t.note || (t.locked ? 'ロックした段の音は、変えられません。' : '');
  note.hidden = !why;
  setText(note, why);
  body.hidden = !!t.note;
  const v = valuesOf(t), disabled = t.locked, len = t.lengthUs / SEC, floor = (/** @type {number} */ x) => Math.max(0, Math.floor(x * 100 + 1e-6) / 100), round = (/** @type {number} */ us) => Math.round(us / 1e4) / 100;
  gain.set(Math.round(v.gain * 100), { disabled });
  gainDb.set(v.gainDb || 0, { disabled });
  fadeIn.set(round(v.fadeInUs), { disabled, max: floor(len - v.fadeOutUs / SEC) });
  fadeOut.set(round(v.fadeOutUs), { disabled, max: floor(len - v.fadeInUs / SEC) });
  mute.setAttribute('aria-pressed', String(!!v.muted));
  /** @type {any} */ (mute).disabled = disabled;
  for (const [value, b] of channels) { b.setAttribute('aria-pressed', String((v.channel || 'stereo') === value)); b.disabled = disabled; }
}

// ---- 右端の音量メーター ----
const METER_FLOOR_DB = -60, FALL_PER_SEC = 1.2;
const bars = /** @type {any[]} */ ([...document.querySelectorAll('.ui2-meter b')]);
const shown = [0, 0];
let last = 0;
/** 0〜の大きさを、目盛りの 0〜1 に。 @param {number} peak */
export const meterHeight = peak => (peak > 0 ? Math.max(0, Math.min(1, 1 - 20 * Math.log10(peak) / METER_FLOOR_DB)) : 0);
/** @param {number} at */
function meter(at) {
  const e = edit(), levels = e && page().isPlaying() ? e.engine.getLevels() : null, fall = Math.min(0.2, Math.max(0, (at - last) / 1000)) * FALL_PER_SEC;
  last = at;
  bars.forEach((bar, i) => {
    const h = Math.max(levels ? meterHeight(levels[i]) : 0, shown[i] - fall), text = Math.round(h * 100) + '%';
    shown[i] = h;
    if (bar.style.height !== text) bar.style.height = text;
    const over = levels && levels[i] >= 1 ? 'true' : 'false';
    if (bar.dataset.over !== over) bar.dataset.over = over;
  });
}

function tick(/** @type {number} */ at) { requestAnimationFrame(tick); draw(); meter(at); }
requestAnimationFrame(tick);
