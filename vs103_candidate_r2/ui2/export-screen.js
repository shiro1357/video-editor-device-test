// 新しい画面の「エクスポート」（VS-70）。種類（動画・画像・音だけ）を選び、設定して書き出す。
// 中身は app/export2（VS-60 の部品）と app/export。編集と再生を止める・戻すのは、今の書き出しと同じ editor/exporting.js（窓口 window.__editorExport）。
// 流れ: 設定を変える → そのたびに始める前の確かめ（できなければ理由を出して始められない）→ 開始 → 全面の表示（％・残り・中止）→ ダウンロード／消す。
// 自動でダウンロードしない。自動でやり直さない。表示は textContent だけ。数値（大きさ・速さ・画質など）は「実験的な初期値」。
import { canUseHevc, estimateBytes, exportMessage, startExport, videoFileName } from '../export/index.js';
import { CUSTOM_PIXELS_MAX, CUSTOM_SIDE_MAX, CUSTOM_SIDE_MIN, DEFAULT_CHOICE } from '../export/settings.js';
import { CHOICES_NEXT, checkAudioExport, checkExport, editFrameCount, exportFileName, exportGif, exportStill, GIF_RATES, GIF_SIDES, keepsAlpha, planExport, planGif, sizeOf, spanOf, startAudioExport } from '../export2/index.js';
import { CHANGED_NOTE, CLIPPED_NOTE, durationText, progressText, sizeText } from '../editor/export-panel.js';
import { codecItems, rateItems, rateNote } from '../editor/export-options.js';
import { codeOf, messageFor } from '../editor/messages.js';
import { createSlider } from './slider.js';
import { createLinkPair, fitSize } from './link-pair.js';
import { timeCode } from './shell.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const host = () => /** @type {any} */ (window).__editorExport;
const edit = () => /** @type {any} */ (window).__editorPage.get();

/** 端末に覚える設定の鍵（範囲は覚えない）。 */
export const SETTINGS_KEY = 'editor.export2/1';
/** ダウンロード用の URL を、すぐには消さない（実験的な値）。 */
const URL_KEEP_MS = 60000;

const DEFAULTS = Object.freeze({
  size: 'same', width: 1080, height: 1920, rate: DEFAULT_CHOICE.rate, quality: DEFAULT_CHOICE.quality, codec: DEFAULT_CHOICE.codec, container: DEFAULT_CHOICE.container,
  channels: DEFAULT_CHOICE.channels, sampleRate: DEFAULT_CHOICE.sampleRate, audioBitrate: DEFAULT_CHOICE.audioBitrate, imageFormat: 'jpeg', imageSize: 'same', audioFile: 'm4a', imageAlpha: 'black', gifSide: GIF_SIDES.medium, gifRate: 15
});
/** 設定の項目 → 選べる値。 */
const ALLOWED = Object.freeze({
  size: CHOICES_NEXT.size, rate: CHOICES_NEXT.rate, quality: CHOICES_NEXT.quality, codec: CHOICES_NEXT.codec, container: CHOICES_NEXT.container, channels: CHOICES_NEXT.channels,
  sampleRate: CHOICES_NEXT.sampleRate, audioBitrate: CHOICES_NEXT.audioBitrate, imageFormat: CHOICES_NEXT.image, imageSize: CHOICES_NEXT.size, audioFile: CHOICES_NEXT.audioFile, imageAlpha: Object.freeze(['keep', 'black']), gifSide: Object.freeze(Object.values(GIF_SIDES)), gifRate: GIF_RATES
});
/** 動画の設定のうち、プリセットと「標準に戻す」が変えるもの。 */
const VIDEO_KEYS = Object.freeze(['size', 'rate', 'quality', 'codec', 'container', 'channels', 'sampleRate', 'audioBitrate']);
/** よく使う組み合わせ。大きさ以外は、初めの値に戻す。 @type {readonly {id: string, label: string, values: Record<string, any>}[]} */
export const PRESETS = Object.freeze([
  { id: 'same', label: 'そのまま', values: { size: 'same' } },
  { id: 'fhd', label: 'FHD', values: { size: 'fhd' } },
  { id: '4k', label: '4K', values: { size: '4k' } },
  { id: 'tall', label: '縦長', values: { size: 'custom', width: 1080, height: 1920 } }
]);
/** @param {Record<string, any>} values プリセットを当てた設定（ほかの項目は今のまま） */
export const presetSettings = (values, /** @type {any} */ now = DEFAULTS) => ({ ...now, ...Object.fromEntries(VIDEO_KEYS.map(k => [k, /** @type {any} */ (DEFAULTS)[k]])), ...values });
/** 覚えたもの → 使う設定（知らない値は初めの値）。 @param {unknown} v */
export function normalizeSettings(v) {
  const o = v && typeof v === 'object' ? /** @type {any} */ (v) : {};
  const out = /** @type {any} */ ({ ...DEFAULTS });
  for (const [k, list] of Object.entries(ALLOWED)) if (/** @type {readonly any[]} */ (list).includes(o[k])) out[k] = o[k];
  for (const k of ['width', 'height']) if (Number.isSafeInteger(o[k]) && o[k] >= CUSTOM_SIDE_MIN && o[k] <= CUSTOM_SIDE_MAX && o[k] % 2 === 0) out[k] = o[k];
  return out;
}

const SIZE_NAMES = /** @type {Record<string, string>} */ ({ same: '編集と同じ', '4k': '4K', qhd: 'QHD', fhd: 'FHD', hd: 'HD', sd: 'SD', custom: 'カスタム（自分で指定）' });
/** 大きさの欄の項目。選べないものも出す（選ぶと、理由が出る）。 @param {any} playlist @returns {{value: string, label: string}[]} */
export function sizeChoices(playlist) {
  return CHOICES_NEXT.size.map(value => {
    if (value === 'custom') return { value, label: SIZE_NAMES.custom };
    const s = sizeOf({ size: value }, playlist);
    if (!s) return { value, label: SIZE_NAMES[value] + '（編集より大きいので選べません）' };
    const capped = value === 'same' && (s.width !== playlist.width || s.height !== playlist.height);
    return { value, label: SIZE_NAMES[value] + '（' + s.width + '×' + s.height + '）' + (capped ? '・最大 FHD' : '') + (value === '4k' ? '・実験的' : '') };
  });
}

let settings = load();
function load() { try { return normalizeSettings(JSON.parse(window.localStorage.getItem(SETTINGS_KEY) || '{}')); } catch (_) { return { ...DEFAULTS }; } }
function remember() { try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (_) { /* 覚えられないだけ */ } }

/** @type {''|'video'|'image'|'audio'|'gif'} */ let kind = '';
/** 書き出す範囲（編集のコマ [startFrame, endFrame)。null は全体） @type {{startFrame: number, endFrame: number}|null} */ let range = null;
/** 範囲を決めた編集。別の編集を開いたら、全体に戻す @type {object|null} */ let rangeMark = null;
/** 今の編集の写し（編集が変わったら作り直す） @type {{project: any, playlist: any, unknownColor: boolean}|null} */ let plan = null;
let planProject = /** @type {any} */ (null), planError = '';
/** 始める前の確かめの結果（key: 確かめた内容） @type {{key: string, done: boolean, code: string|null, job: any, bytes: number|null}|null} */ let check = null;
/** H.265 が使えるか（まだ調べていなければ null） @type {boolean|null} */ let hevc = null;
let hevcAsked = false;
/** 色の情報が無いことを見せた（もう一度押すと始める） */ let colorAsked = false;
/** 書き出し中 @type {{cancel: () => void, title: string, percent: number, main: string, sub: string, stalled: boolean, stopping: boolean}|null} */ let work = null;
/** 出来た動画・音（保存場所にある 1 本） @type {any} */ let fileResult = null;
/** 出来た画像（このページのメモリーの中） @type {any} */ let imageResult = null;
let status = '';

// ---- 欄を作る ----
const section = $('ex2Section');
/** @param {string} tag @param {Record<string, any>} [props] @param {any[]} [children] */
function el(tag, props = {}, children = []) {
  const e = /** @type {any} */ (document.createElement(tag));
  for (const [k, v] of Object.entries(props)) if (k === 'text') e.textContent = v; else if (k === 'class') e.className = v; else e[k] = v;
  if (tag === 'button') e.type = 'button';
  e.append(...children);
  return e;
}
const button = (/** @type {string} */ id, /** @type {string} */ text, /** @type {() => void} */ onClick, cls = 'btn') => { const b = el('button', { id, text, class: cls }); b.addEventListener('click', onClick); return b; };
/** @type {Record<string, any>} */ const selects = {};
/** 選ぶ欄 1 つ。 @param {string} key 設定の項目 @param {string} id @param {string} label */
function field(key, id, label) {
  const s = el('select', { id });
  selects[key] = s;
  s.addEventListener('change', () => {
    const v = /** @type {any} */ (ALLOWED)[key].find((/** @type {any} */ x) => String(x) === s.value);
    if (v === undefined) return;
    settings = { ...settings, [key]: v };
    remember(); changed();
  });
  return el('label', { class: 'ex2-field' }, [el('span', { text: label }), s]);
}
/** 中身が変わったときだけ作り直す。 @param {string} key @param {{value: string, label: string, disabled?: boolean}[]} items */
function fill(key, items) {
  const s = selects[key], mark = JSON.stringify(items), value = String(/** @type {any} */ (settings)[key]);
  if (s.dataset.items !== mark) { s.dataset.items = mark; s.replaceChildren(...items.map(i => el('option', { value: i.value, text: i.label, disabled: !!i.disabled }))); }
  if (s.value !== value) s.value = value;
}
const show = (/** @type {any} */ e, /** @type {boolean} */ on) => { if (e.hidden !== !on) e.hidden = !on; };
const setText = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };
const line = (/** @type {string} */ id, cls = 'muted') => el('p', { id, class: cls });

const kindButtons = /** @type {const} */ ([['video', '動画'], ['image', '画像'], ['audio', '音だけ'], ['gif', 'GIF']]).map(([k, label]) =>
  button('ex2Kind-' + k, label, () => { kind = k; colorAsked = false; status = ''; changed(); }));
const presetButtons = PRESETS.map(p => button('ex2Preset-' + p.id, p.label, () => { settings = presetSettings(p.values, settings); remember(); changed(); }));

/** @type {ReturnType<typeof createSlider>[]} */ const sliders = [];
/** @param {any} box @param {Parameters<typeof createSlider>[1]} o */
function slider(box, o) { const s = createSlider(document, o); box.append(s.el); sliders.push(s); return s; }
const even = (/** @type {number} */ v) => Math.max(CUSTOM_SIDE_MIN, Math.round(v / 2) * 2);
const customBox = el('div', { id: 'ex2Custom' });
const widthSlider = slider(customBox, { id: 'ex2Width', label: '横', min: CUSTOM_SIDE_MIN, max: CUSTOM_SIDE_MAX, step: 2, unit: 'px', onCommit: v => resize('width', even(v)) });
const heightSlider = slider(customBox, { id: 'ex2Height', label: '縦', min: CUSTOM_SIDE_MIN, max: CUSTOM_SIDE_MAX, step: 2, unit: 'px', onCommit: v => resize('height', even(v)) });
const sizeLink = createLinkPair(document, { id: 'ex2RatioLock', label: '縦横の比を固定', first: widthSlider.el, second: heightSlider.el });
customBox.append(sizeLink.el);
/** 鎖が固定中は、今の比を保って両方を使える範囲に収める。 @param {'width'|'height'} key @param {number} v */
function resize(key, v) {
  const next = sizeLink.linked() && settings.width > 0 && settings.height > 0
    ? fitSize(key, v, sizeLink.ratio(settings.width, settings.height), { min: CUSTOM_SIDE_MIN, max: CUSTOM_SIDE_MAX, pixels: CUSTOM_PIXELS_MAX })
    : { [key]: v };
  settings = { ...settings, ...next };
  remember(); changed();
}

const rangeBox = el('div', { id: 'ex2RangeBox' });
const rangeSliders = el('div');
const startSlider = slider(rangeSliders, { id: 'ex2Start', label: '開始', min: 0, max: 1, unit: 'コマ', onCommit: v => setRange(Math.round(v), null) });
const endSlider = slider(rangeSliders, { id: 'ex2End', label: '終了', min: 1, max: 1, unit: 'コマ', onCommit: v => setRange(null, Math.round(v)) });
rangeBox.append(el('h3', { text: '範囲' }), line('ex2RangeText', 'state'),
  el('div', { class: 'ex2-row' }, [button('ex2StartHere', '開始を今の位置に', () => hereRange('start')), button('ex2EndHere', '終了を今の位置に', () => hereRange('end'))]),
  rangeSliders, button('ex2RangeAll', '全体に戻す', () => { range = null; changed(); }));

const videoBox = el('div', { id: 'ex2VideoBox' }, [
  el('h3', { text: 'よく使う設定' }), el('div', { class: 'ex2-row ex2-presets', id: 'ex2Presets' }, presetButtons),
  el('h3', { text: '映像' }), field('size', 'ex2Size', '大きさ'), customBox, field('rate', 'ex2Rate', 'コマの速さ'), line('ex2RateNote'),
  field('quality', 'ex2Quality', '画質'), field('codec', 'ex2Codec', 'コーデック'), field('container', 'ex2Container', '形式')
]);
const imageBox = el('div', { id: 'ex2ImageOptions' }, [el('p', { id: 'ex2ImageWhere', class: 'state' }), field('imageFormat', 'ex2ImageFormat', '形式'), field('imageSize', 'ex2ImageSize', '大きさ'), field('imageAlpha', 'ex2ImageAlpha', '透明部分')]);
const gifBox = el('div', { id: 'ex2GifBox' }, [field('gifSide', 'ex2GifSide', '解像度'), field('gifRate', 'ex2GifRate', 'フレームレート'), el('p', { class: 'muted', text: '音は入りません。色は 1 コマ 255 色までです。' })]);
const audioFileBox = el('div', { id: 'ex2AudioFileBox' }, [field('audioFile', 'ex2AudioFile', '形式')]);
const bitrateField = field('audioBitrate', 'ex2AudioBitrate', 'ビットレート');
const audioBox = el('div', { id: 'ex2AudioBox' }, [el('h3', { text: '音' }), field('channels', 'ex2Channels', 'ステレオ／モノラル'), field('sampleRate', 'ex2SampleRate', 'サンプルレート'), bitrateField]);

const startButton = button('ex2Go', '書き出しを始める', () => { void start(); }, 'btn main');
const body = el('div', { id: 'ex2Body', hidden: true }, [
  videoBox, imageBox, audioFileBox, gifBox, rangeBox, audioBox,
  button('ex2Reset', '標準に戻す', () => { settings = { ...DEFAULTS }; remember(); changed(); }),
  line('ex2Plan', 'state'),
  el('p', { class: 'muted', text: '書き出している間は、画面をロックせず、ほかのアプリに移らないでください（止まることがあります）。' }),
  el('p', { id: 'ex2Replace', class: 'warn', text: '前に書き出した動画・音は消えます。要るときは、先にダウンロードしてください。' }),
  el('p', { id: 'ex2Color', class: 'warn', text: '色の情報が無い動画があります。今の画面で見えている色のまま書き出します。よければ、もう一度押してください。' }),
  el('p', { id: 'ex2Reason', class: 'warn' }), startButton
]);
/** 出来たものの箱。 @param {string} prefix @param {() => any} get @param {() => void} drop */
function resultBox(prefix, get, drop) {
  const text = line(prefix + 'Text', 'state'), download = button(prefix + 'Download', 'ダウンロード', () => { void save(get()); }, 'btn main'), remove = button(prefix + 'Delete', '消す', () => { void discard(get(), drop); });
  return { el: el('div', { id: prefix + 'Box', class: 'export-box' }, [text, el('div', { class: 'ex2-row' }, [download, remove])]), text, remove };
}
const fileBox = resultBox('ex2File', () => fileResult, () => { fileResult = null; });
const imageResultBox = resultBox('ex2Image', () => imageResult, () => { imageResult = null; });
section.append(
  el('p', { class: 'muted', text: 'この端末の中だけで作ります。元の素材と編集は変わりません。' }),
  el('p', { id: 'ex2Empty', class: 'warn', text: '書き出せる編集がありません。' }),
  el('div', { class: 'ex2-row', id: 'ex2Kinds', role: 'group', ariaLabel: '書き出すもの' }, kindButtons),
  body, fileBox.el, imageResultBox.el,
  el('p', { class: 'muted', text: 'ダウンロードすると「ファイル」アプリのダウンロードに入ります。ダウンロードするまで、このページを閉じないでください。' }),
  el('p', { id: 'ex2Status', class: 'state', role: 'status', ariaLive: 'polite' })
);

// ---- 全面の表示（書き出し中） ----
const overlay = el('dialog', { id: 'ex2Overlay', class: 'ex2-overlay' }, [el('div', { class: 'ex2-card' }, [
  el('h2', { id: 'ex2Title' }), el('p', { id: 'ex2Percent', class: 'ex2-percent' }), el('progress', { id: 'ex2Bar', max: 1, value: 0 }), el('p', { id: 'ex2Remain', class: 'state' }),
  el('p', { class: 'warn', text: '画面をロックしない・ほかのアプリに移らないでください。' }),
  el('p', { id: 'ex2Stalled', class: 'warn', text: '30 秒のあいだ進んでいません。このまま待つか、「中止」を押してください。' }),
  button('ex2Cancel', '中止', () => { if (!work || work.stopping) return; work.stopping = true; work.cancel(); drawWork(); }, 'btn main export-cancel')
])]);
overlay.setAttribute('aria-labelledby', 'ex2Title');
overlay.addEventListener('cancel', (/** @type {Event} */ e) => e.preventDefault()); // Esc で閉じない（中止は「中止」で）
overlay.addEventListener('close', () => { if (work) overlay.showModal(); });
document.body.append(overlay);

function drawWork() {
  if (!work) { if (overlay.open) overlay.close(); return; }
  setText($('ex2Title'), work.title);
  setText($('ex2Percent'), work.main); setText($('ex2Remain'), work.stopping ? '中止しています…' : work.sub);
  $('ex2Bar').value = work.percent / 100;
  show($('ex2Stalled'), work.stalled);
  $('ex2Cancel').disabled = work.stopping;
  if (!overlay.open) { overlay.showModal(); $('ex2Cancel').focus(); }
}

// ---- 範囲 ----
const frameNow = () => { const e = edit(); return e ? e.session.clampFrame(e.bridge.getFrame()) : 0; };
/** 開始か終了を入れる。逆になるときは、もう一方を端へ広げる。全部になったら null。 @param {number|null} start @param {number|null} end */
function setRange(start, end) {
  if (!plan) return;
  const count = editFrameCount(plan.playlist);
  let a = start ?? range?.startFrame ?? 0, b = end ?? range?.endFrame ?? count;
  a = Math.max(0, Math.min(count - 1, a)); b = Math.max(1, Math.min(count, b));
  if (a >= b) { if (start !== null) b = count; else a = 0; }
  range = a === 0 && b === count ? null : { startFrame: a, endFrame: b };
  rangeMark = edit()?.mark ?? null;
  changed();
}
/** @param {'start'|'end'} edge 「終了」は、今のコマまで入れる */
function hereRange(edge) { const f = frameNow(); if (edge === 'start') setRange(f, null); else setRange(null, f + 1); }

// ---- 始める前の確かめ ----
/** 今の編集の写し。作れないとき（まだ扱えない作り）は null と理由。 */
function refreshPlan() {
  const e = edit(), project = e ? e.session.project : null;
  if (project === planProject) return;
  planProject = project; planError = ''; plan = null; colorAsked = false;
  if (range && (!e || rangeMark !== e.mark)) range = null;
  try { plan = host().getPlan(); } catch (err) { planError = messageFor(codeOf(err)); }
  if (plan && range) { // 編集が短くなった
    const count = editFrameCount(plan.playlist);
    if (range.startFrame >= count) range = null; else if (range.endFrame > count) range = { startFrame: range.startFrame, endFrame: count };
  }
  markChanged();
}
/** 出来たもののあとに、編集が変わったか。 */
function markChanged() {
  for (const r of [fileResult, imageResult]) if (r && planProject) r.changed = !plan || JSON.stringify(plan.playlist) !== r.made;
}
const keptBytes = () => (fileResult ? fileResult.output.blob.size : 0);
const videoSettings = () => ({ ...Object.fromEntries(VIDEO_KEYS.map(k => [k, /** @type {any} */ (settings)[k]])), width: settings.width, height: settings.height, range });
const gifSettings = () => ({ side: settings.gifSide, fps: settings.gifRate, range });
const imageSettings = () => ({ size: settings.imageSize, width: settings.width, height: settings.height });
/** 今の設定で、始められるかを確かめる（確かめた内容が変わったときだけ）。 */
function runCheck() {
  if (!plan || !kind) { check = null; return; }
  const testing = host().getTesting(), playlist = plan.playlist, frame = kind === 'image' ? frameNow() : 0;
  if (kind === 'gif') {
    const key = JSON.stringify([kind, gifSettings(), serialOf(plan)]);
    if (check && check.key === key) return;
    const r = planGif(playlist, gifSettings());
    check = { key, done: true, code: r.ok ? null : r.code, job: r.ok ? r : null, bytes: null };
    return;
  }
  const what = kind === 'video' ? videoSettings() : kind === 'image' ? [settings.imageFormat, imageSettings(), frame] : [settings.audioFile, videoSettings()];
  const key = JSON.stringify([kind, what, testing, keptBytes(), serialOf(plan)]);
  if (check && check.key === key) return;
  const c = /** @type {NonNullable<typeof check>} */ ({ key, done: false, code: null, job: null, bytes: null });
  check = c;
  const space = { store: host().store, keptBytes: keptBytes() };
  const p = kind === 'video' ? checkExport(playlist, videoSettings(), testing, space)
    : kind === 'audio' ? checkAudioExport(playlist, /** @type {any} */ (settings.audioFile), videoSettings(), testing, space)
      : Promise.resolve(planExport(playlist, { ...imageSettings(), range: { startFrame: frame, endFrame: frame + 1 } }));
  p.then(r => r, () => ({ ok: false, code: 'FAILED' })).then((/** @type {any} */ r) => {
    if (check !== c) return;
    c.done = true; c.code = r.ok ? null : r.code; c.job = r.ok ? r.job : null; c.bytes = r.ok && r.bytes !== undefined ? r.bytes : null;
    draw();
  });
}
/** 物ごとの通し番号（確かめ直すかを見分ける） */
const serials = new WeakMap();
let serial = 0;
const serialOf = (/** @type {object} */ o) => { if (!serials.has(o)) serials.set(o, ++serial); return serials.get(o); };

/** 理由の文。音・画像のときに「動画」と言わない。 @param {string} code */
const reason = code => (kind === 'video' || kind === 'gif' ? exportMessage(code) : exportMessage(code).replace('できた動画', 'できたファイル').replace('元の動画', '元の素材'));
/** 始める前に見せる文。 */
function planLine() {
  if (!plan || !check || !check.done || check.code) return check && !check.done ? '確かめています…' : '';
  const job = check.job;
  if (kind === 'gif') return job.width + '×' + job.height + ' の GIF（' + job.picks.length + ' コマ）を作ります。' + (keepsAlpha(plan.playlist) ? '透明の背景は透明のままです。' : '');
  if (kind === 'image') return job.output.width + '×' + job.output.height + ' の ' + (settings.imageFormat === 'png' ? 'PNG' : 'JPEG') + ' を作ります。';
  const length = '長さ ' + durationText(spanOf(job).durationUs / 1e6);
  if (kind === 'audio') return length + '・大きさの見込み 約 ' + sizeText(/** @type {number} */ (check.bytes));
  const { width, height, frameRate: r } = job.output;
  return width + '×' + height + '・' + Math.round(r.num / r.den * 100) / 100 + ' コマ/秒・' + length + '・大きさの見込み 約 ' + sizeText(estimateBytes(job));
}

// ---- 表示 ----
function draw() {
  refreshPlan();
  const e = edit();
  show($('ex2Empty'), !plan);
  setText($('ex2Empty'), planError || '書き出せる編集がありません。');
  show($('ex2Kinds'), !!plan);
  for (const [i, k] of ['video', 'image', 'audio', 'gif'].entries()) kindButtons[i].setAttribute('aria-pressed', String(kind === k));
  show(body, !!plan && !!kind);
  if (plan && kind) {
    const playlist = plan.playlist, count = editFrameCount(playlist), rate = playlist.frameRate;
    show(videoBox, kind === 'video'); show(imageBox, kind === 'image'); show(audioFileBox, kind === 'audio'); show(gifBox, kind === 'gif');
    show(rangeBox, kind !== 'image'); show(audioBox, kind === 'video' || kind === 'audio'); show($('ex2Reset'), true);
    if (kind === 'gif') {
      fill('gifSide', [{ value: String(GIF_SIDES.small), label: '小' }, { value: String(GIF_SIDES.medium), label: '中' }, { value: String(GIF_SIDES.large), label: '大' }]);
      fill('gifRate', GIF_RATES.map(r => ({ value: String(r), label: String(r) })));
    }
    if (kind === 'video') {
      if (!hevcAsked) { hevcAsked = true; canUseHevc().then(v => { hevc = v === true; }, () => { hevc = false; }).then(draw); }
      fill('size', sizeChoices(playlist));
      if (customBox.parentElement !== videoBox) selects.size.parentElement.after(customBox);
      show(customBox, settings.size === 'custom');
      widthSlider.set(settings.width); heightSlider.set(settings.height);
      fill('rate', rateItems(playlist));
      const note = rateNote(/** @type {any} */ (settings), rate);
      show($('ex2RateNote'), !!note); setText($('ex2RateNote'), note);
      fill('quality', [{ value: 'light', label: '軽い' }, { value: 'standard', label: '標準' }, { value: 'high', label: '高い' }, { value: 'best', label: '最高' }]);
      fill('codec', codecItems(hevc));
      fill('container', [{ value: 'mp4', label: 'MP4' }, { value: 'mov', label: 'MOV' }]);
      for (const [i, p] of PRESETS.entries()) presetButtons[i].setAttribute('aria-pressed', String(JSON.stringify(presetSettings(p.values, settings)) === JSON.stringify(settings)));
    }
    if (kind === 'image') {
      fill('imageFormat', [{ value: 'jpeg', label: 'JPEG' }, { value: 'png', label: 'PNG' }]);
      fill('imageSize', sizeChoices(playlist));
      // 大きさの数字の欄は 1 組だけ。画像のときは、画像の欄へ移す
      if (customBox.parentElement !== imageBox) imageBox.append(customBox);
      show(customBox, settings.imageSize === 'custom');
      const transparent = settings.imageFormat === 'png' && keepsAlpha(playlist);
      show(selects.imageAlpha.parentElement, transparent);
      fill('imageAlpha', [{ value: 'keep', label: 'アルファ維持' }, { value: 'black', label: '黒で合成' }]);
      widthSlider.set(settings.width); heightSlider.set(settings.height);
      setText($('ex2ImageWhere'), '今の位置の絵（' + timeCode(frameNow(), rate) + '）を画像にします。');
    }
    if (kind === 'audio') fill('audioFile', [{ value: 'm4a', label: 'm4a（AAC）' }, { value: 'wav', label: 'wav（圧縮なし）' }]);
    if (kind === 'gif') {
      const a = range ? range.startFrame : 0, b = range ? range.endFrame : count;
      startSlider.set(a, { min: 0, max: count - 1 }); endSlider.set(b, { min: 1, max: count });
      setText($('ex2RangeText'), (range ? '範囲: ' : '全体: ') + timeCode(a, rate) + ' 〜 ' + timeCode(b, rate) + '（' + (b - a) + ' コマ）');
      $('ex2RangeAll').disabled = !range;
    }
    if (kind === 'video' || kind === 'audio') {
      fill('channels', [{ value: '2', label: 'ステレオ' }, { value: '1', label: 'モノラル' }]);
      fill('sampleRate', [{ value: '48000', label: '48 kHz' }, { value: '44100', label: '44.1 kHz' }]);
      fill('audioBitrate', CHOICES_NEXT.audioBitrate.map(b => ({ value: String(b), label: b / 1000 + ' kbps' })));
      show(bitrateField, !(kind === 'audio' && settings.audioFile === 'wav'));
      const a = range ? range.startFrame : 0, b = range ? range.endFrame : count;
      startSlider.set(a, { min: 0, max: count - 1 }); endSlider.set(b, { min: 1, max: count });
      setText($('ex2RangeText'), (range ? '範囲: ' : '全体: ') + timeCode(a, rate) + ' 〜 ' + timeCode(b, rate) + '（' + (b - a) + ' コマ）');
      $('ex2RangeAll').disabled = !range;
    }
  }
  runCheck();
  setText($('ex2Plan'), planLine());
  show($('ex2Replace'), !!fileResult && kind !== 'image' && kind !== 'gif');
  show($('ex2Color'), colorAsked && kind !== 'audio');
  show($('ex2Reason'), !!check?.code); setText($('ex2Reason'), check?.code ? reason(check.code) : '');
  setText(startButton, colorAsked && kind !== 'audio' ? '今の色のまま書き出す' : '書き出しを始める');
  startButton.disabled = !!work || !e || !plan || !check || !check.done || !!check.code;
  for (const [r, box] of [[fileResult, fileBox], [imageResult, imageResultBox]].map(x => /** @type {[any, any]} */ (x))) {
    show(box.el, !!r);
    if (!r) continue;
    setText(box.text, r.text + (r.changed ? CHANGED_NOTE.replace('この動画', 'このファイル') : ''));
    setText(box.remove, r.askDelete ? 'ダウンロードせずに消す' : '消す');
  }
  setText($('ex2Status'), status);
  drawWork();
}
/** 何かを選び直した。色の確認は、初めから。 */
function changed() { colorAsked = false; status = ''; draw(); }

// ---- 書き出す ----
const drop = (/** @type {any} */ r) => { if (r && r.url) { const u = r.url; setTimeout(() => URL.revokeObjectURL(u), URL_KEEP_MS); } };
async function start() {
  const e = edit();
  if (work || !e || !plan || !check || !check.done || check.code) return;
  if (plan.unknownColor && !colorAsked && kind !== 'audio') { colorAsked = true; draw(); return; }
  const what = kind, job = check.job, asked = colorAsked, { playlist, project } = plan, frame = frameNow(), h = host();
  const used = { video: videoSettings(), image: imageSettings(), gif: gifSettings() }, alpha = settings.imageAlpha === 'keep', imageFormat = /** @type {'jpeg'|'png'} */ (settings.imageFormat), audioFile = /** @type {'m4a'|'wav'} */ (settings.audioFile);
  const abort = new AbortController();
  const w = /** @type {NonNullable<typeof work>} */ ({ title: what === 'video' ? '動画を書き出しています' : what === 'audio' ? '音を書き出しています' : what === 'gif' ? 'GIF を作っています' : '画像を作っています', percent: 0, main: '準備しています…', sub: '', stalled: false, stopping: false, cancel: () => abort.abort() });
  work = w; status = ''; colorAsked = false;
  draw();
  let ran = false;
  try {
    await h.run(async (/** @type {{fileOf: (key: string) => Blob, saved: boolean}} */ { fileOf, saved }) => {
      ran = true;
      // 押してからここまで（保存・解読器の片付け）の間に、中止・編集の変化があれば始めない
      if (w.stopping) { status = reason('CANCELLED'); return; }
      if (!edit() || edit().session.project !== project) { status = '編集が変わったので、まだ始めていません。もう一度「書き出しを始める」を押してください。'; return; }
      const createOpener = (/** @type {any} */ mb) => h.createOpener(mb, fileOf);
      if (what === 'image') {
        const r = await exportStill({ playlist, frame, format: imageFormat, settings: used.image, alpha, createOpener, texts: h.getTexts(), signal: abort.signal });
        if (!r.ok) { status = reason(r.code); return; }
        drop(imageResult);
        imageResult = { blob: r.blob, name: exportFileName(new Date(), imageFormat), url: null, downloaded: false, askDelete: false, made: JSON.stringify(playlist), changed: false,
          text: '画像ができました（' + r.width + '×' + r.height + '・' + (imageFormat === 'png' ? 'PNG' : 'JPEG') + '・' + sizeText(r.blob.size) + '）。' };
        return;
      }
      if (what === 'gif') {
        const r = await exportGif({ playlist, ...used.gif, createOpener, texts: h.getTexts(), signal: abort.signal,
          onProgress: (done, total) => { if (work !== w) return; const percent = Math.min(99, Math.floor(done / total * 100)); Object.assign(w, { percent, main: percent + ' %', sub: '' }); drawWork(); } });
        if (!r.ok) { status = reason(r.code); return; }
        drop(imageResult);
        imageResult = { blob: r.blob, name: exportFileName(new Date(), 'gif'), url: null, downloaded: false, askDelete: false, made: JSON.stringify(playlist), changed: false,
          text: 'GIF ができました（' + r.width + '×' + r.height + '・' + r.frames + ' コマ・' + sizeText(r.blob.size) + '）。' };
        return;
      }
      drop(fileResult); fileResult = null; // 始めると、前の出力は消える
      const onUpdate = (/** @type {any} */ s) => {
        if (work !== w) return;
        if (what === 'video') { const p = progressText(s); Object.assign(w, p, { stalled: !!s.stalled }); }
        else {
          const percent = s.phase === 'encode' && s.totalSamples ? Math.min(99, Math.floor(s.samples / s.totalSamples * 100)) : s.phase === 'prepare' ? 0 : 99;
          Object.assign(w, { percent, main: s.phase === 'prepare' ? '準備しています…' : percent + ' %', sub: s.phase === 'finish' ? '仕上げています…' : s.phase === 'verify' ? 'できたファイルを確かめています…' : '' });
        }
        drawWork();
      };
      const running = what === 'video' ? startExport({ job, createOpener, store: h.store, testing: h.getTesting(), texts: h.getTexts(), onUpdate })
        : startAudioExport({ playlist, format: audioFile, settings: used.video, createOpener, store: h.store, testing: h.getTesting(), onUpdate });
      w.cancel = running.cancel;
      const r = await running.promise;
      if (what === 'video') h.log.run(r, { colorConfirmed: asked, saved, ...(job.format === 'export-job/2' ? { settings: { ...used.video, audioBitrate: job.output.audio.bitrate } } : {}) });
      if (!r.ok) { status = reason(r.code); return; }
      const container = what === 'video' ? job.output.container : audioFile;
      fileResult = { kind: what, output: r.output, url: null, downloaded: false, askDelete: false, made: JSON.stringify(playlist), changed: false,
        name: what === 'video' ? videoFileName(new Date(), container) : exportFileName(new Date(), audioFile),
        text: (what === 'video' ? '動画ができました（' : '音のファイル（' + audioFile + '）ができました（') + durationText(r.stats.durationUs / 1e6) + '・' + sizeText(r.stats.bytes) + '）。' + (what === 'video' && r.stats.clamped > 0 && playlist.audio ? CLIPPED_NOTE : '') };
    });
    if (!ran) status = $('message').textContent || '今は書き出せません。少し待ってから、もう一度押してください。';
  } catch (err) {
    status = messageFor(codeOf(err));
  } finally {
    work = null;
    check = null; planProject = undefined; // 置き場の中身と空きが変わったので、確かめ直す
    draw();
  }
}
/** @param {any} r */
async function save(r) {
  if (!r) return;
  if (r.output && !await r.output.exists()) { if (fileResult === r) { drop(r); fileResult = null; status = '出来たファイルは、ほかの画面が消しました。もう一度書き出してください。'; draw(); } return; }
  if (r !== fileResult && r !== imageResult) return;
  if (!r.url) r.url = URL.createObjectURL(r.output ? r.output.blob : r.blob);
  const a = document.createElement('a'); a.href = r.url; a.download = r.name; document.body.append(a); a.click(); a.remove();
  r.downloaded = true; r.askDelete = false;
  if (r.kind === 'video') host().log.downloaded();
  status = '「ファイル」アプリのダウンロードに入ります（' + r.name + '）。終わってから「消す」を押してください。';
  draw();
}
/** @param {any} r @param {() => void} forget */
async function discard(r, forget) {
  if (!r) return;
  if (!r.downloaded && !r.askDelete) { r.askDelete = true; status = 'まだダウンロードしていません。消してよければ、もう一度押してください。'; draw(); return; }
  forget(); drop(r); draw();
  const gone = r.output ? await r.output.remove() : true;
  if (r.kind === 'video') host().log.deleted();
  status = gone ? '出来たファイルを消しました。' : '出来たファイルを消せませんでした。次に書き出すときか、ページを開いたときに消します。';
  draw();
}

// 数字の欄から抜けずに、ほかのボタンを押したら、先に入れる
document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button, a')) for (const s of sliders) s.commit(); }, true);
window.addEventListener('pagehide', e => { if (!e.persisted && work) work.cancel(); });
// 欄を開いている間だけ、位置と編集の変化を追う
let seen = '';
function tick() {
  requestAnimationFrame(tick);
  if ($('below').dataset.view !== 'export') { seen = ''; return; }
  if (!host() || !(/** @type {any} */ (window).__editorPage)) return;
  const e = edit(), key = [!!e, e && frameNow(), e && serialOf(e.session.project), kind, !!work].join('|');
  if (key !== seen) { seen = key; draw(); }
}
tick();
