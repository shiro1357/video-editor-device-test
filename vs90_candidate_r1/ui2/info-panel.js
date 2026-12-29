// クリップ情報（VS-77）: 右端の「情報」を押すと、選んでいる物（無ければ再生位置の場面）の名前・長さ・元の大きさ・コマ数・コーデック・音の有無を出す。
// 見るだけで、編集データは変えない。コーデック・コマ数・音は、ファイルの目次を読んで調べる（拡張子では決めない。解読はしない）。表示は textContent だけ。
import { loadMediabunny } from '../playback/index.js';
import { clipAt } from '../editor/frames.js';
import { frameToUs } from '../edit-core/index.js';
import { timeCode } from './shell.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const edit = () => /** @type {any} */ (window).__editorPage?.get();
const make = (/** @type {string} */ tag, /** @type {string} */ text = '') => { const e = document.createElement(tag); e.textContent = text; return /** @type {any} */ (e); };

const button = make('button', 'クリップ\n情報');
button.type = 'button'; button.className = 'btn ui2-rail-btn'; button.id = 'vs77InfoBtn'; button.dataset.icon = 'info'; button.disabled = true;
button.setAttribute('aria-pressed', 'false');
$('speedBtn').after(button);

const card = make('div');
card.className = 'vs77-card'; card.id = 'vs77Info'; card.hidden = true;
card.setAttribute('role', 'group'); card.setAttribute('aria-label', 'クリップ情報');
const head = make('div'), close = make('button', '閉じる'), list = make('dl');
head.className = 'ui2-drawer-head'; close.type = 'button'; close.className = 'btn'; close.id = 'vs77InfoClose';
head.append(make('strong', 'クリップ情報'), close);
card.append(head, list);
document.querySelector('.ui2-preview')?.append(card);
const open = (/** @type {boolean} */ on) => { card.hidden = !on; button.setAttribute('aria-pressed', String(on)); shown = ''; };
button.addEventListener('click', () => open(card.hidden));
close.addEventListener('click', () => open(false));

/** ファイルの目次から: コーデック・コマ数・音。同じファイルは 1 回だけ読む。 @type {WeakMap<Blob, any>} */
const facts = new WeakMap();
/** @param {Blob} file */
async function readFacts(file) {
  const mb = await loadMediabunny();
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
    return {
      videoCodec: video ? await video.getCodec() : null,
      frames: video ? (await video.computePacketStats()).packetCount : null,
      audio: audio ? { codec: await audio.getCodec(), channels: await audio.getNumberOfChannels(), sampleRate: await audio.getSampleRate() } : null
    };
  } finally { input.dispose(); }
}

/** 選んでいる物。何も選んでいなければ、再生位置の場面。 */
function target() {
  const e = edit();
  if (!e) return null;
  const s = e.session;
  const pick = s.selected() ? [s.selected(), '場面'] : s.selectedPhoto() ? [s.selectedPhoto().clip, '重ねた写真'] : s.selectedText() ? [s.selectedText().clip, '文字']
    : s.selectedBgm() ? [s.selectedBgm().clip, 'BGM'] : s.selectedVoice() ? [s.selectedVoice().clip, '声・効果音'] : null;
  if (pick) return { e, clip: pick[0], kind: pick[1] };
  const c = clipAt(s.clips, frameToUs(s.clampFrame(e.bridge.getFrame()), s.frameRate));
  return c ? { e, clip: c, kind: '場面' } : null;
}
const seconds = (/** @type {number} */ us) => (us / 1e6).toFixed(2) + ' 秒';
const codecName = (/** @type {string|null} */ c) => (c === null || c === undefined ? '分かりません' : ({ avc: 'H.264', hevc: 'H.265（HEVC）', aac: 'AAC', mp3: 'MP3' })[/** @type {'avc'} */ (c)] || c);

/** @param {[string, string][]} rows */
function fill(rows) {
  list.replaceChildren(...rows.flatMap(([k, v]) => [make('dt', k), make('dd', v)]));
}
let shown = '', serial = 0;
function draw() {
  const t = target();
  if (!t) { fill([['', '選んでいる物がありません。']]); return; }
  const { e, clip, kind } = t, s = e.session, rate = s.frameRate;
  const asset = s.project.assets.find((/** @type {any} */ a) => a.id === clip.assetId);
  const lengthUs = clip.timelineEndUs - clip.timelineStartUs, frames = Math.round(lengthUs * rate.num / (rate.den * 1e6));
  /** @type {[string, string][]} */
  const rows = [['名前', asset ? asset.displayName : clip.kind === 'text' || kind === '文字' ? clip.text : kind], ['種類', kind], ['長さ', timeCode(frames, rate) + '（' + seconds(lengthUs) + '）'], ['コマ数', String(frames) + '（編集のコマ）']];
  if (!asset) { fill(rows); return; }
  const v = asset.videoStreams?.[0], turned = /90|270/.test((v || asset).sourceOrientation || '');
  const width = v ? v.width : asset.width, height = v ? v.height : asset.height;
  if (width) rows.push(['元の大きさ', (turned ? height + '×' + width : width + '×' + height)]);
  if (asset.kind === 'image') { rows.push(['コーデック', asset.mimeType === 'image/png' ? 'PNG' : 'JPEG'], ['音', 'なし']); fill(rows); return; }
  fill([...rows, ['コーデック', '調べています…'], ['音', '調べています…']]);
  const mine = ++serial;
  /** @type {Blob} */ let file;
  try { file = e.materials.fileOfAsset(asset.id); } catch (_) { fill([...rows, ['コーデック', '分かりません'], ['音', '分かりません']]); return; }
  if (!facts.has(file)) facts.set(file, readFacts(file));
  facts.get(file).then((/** @type {any} */ f) => {
    if (mine !== serial) return;
    const sound = f.audio ? 'あり（' + codecName(f.audio.codec) + '・' + (f.audio.channels === 1 ? 'モノラル' : f.audio.channels + ' ch') + '・' + f.audio.sampleRate / 1000 + ' kHz）' : 'なし';
    fill([...rows, ...(f.frames !== null ? [/** @type {[string, string]} */ (['元のコマ数', String(f.frames)])] : []), ['コーデック', codecName(asset.kind === 'audio' ? f.audio?.codec : f.videoCodec)], ['音', sound]]);
  }, () => { facts.delete(file); if (mine === serial) fill([...rows, ['コーデック', '分かりません'], ['音', '分かりません']]); });
}
function tick() {
  requestAnimationFrame(tick);
  const e = edit();
  if (button.disabled !== !e) button.disabled = !e;
  if (!e && !card.hidden) open(false);
  if (card.hidden) return;
  const t = target(), key = [t?.kind, t?.clip.id, t?.clip.timelineStartUs, t?.clip.timelineEndUs, t?.clip.text].join('|');
  if (key === shown) return;
  shown = key; serial++;
  draw();
}
tick();
