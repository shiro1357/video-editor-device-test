// 「自動字幕」（テキストの欄）。選んでいる場面の声を端末の中で聞き取り、文字を足す（「元に戻す」1 回）。声は外へ送らない。
import { messageFor } from '../editor/messages.js';
import { newTextStyle } from '../editor/text-plan.js';
import { readSpeech } from '../subtitle/audio.js';
import { charsThatFit, toSubtitles } from '../subtitle/segments.js';

/** 1 回で聞き取る長さの上限（実験的な初期値）。 */
const MAX_US = 600e6;
const w = /** @type {any} */ (window);
const edit = () => w.__editorPage?.get();
const make = (/** @type {string} */ tag, /** @type {Record<string, string>} */ attrs, text = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return /** @type {any} */ (e);
};
const runBtn = make('button', { type: 'button', class: 'btn', id: 'subRun' }, '自動字幕');
const stopBtn = make('button', { type: 'button', class: 'btn', id: 'subStop' }, '中止');
const language = make('select', { id: 'subLanguage', 'aria-label': '話している言葉' });
for (const [value, text] of [['japanese', '日本語'], ['english', '英語']]) language.append(make('option', { value }, text));
const row = make('div', { class: 'row', id: 'subRow' });
row.append(runBtn, language);
const note = make('p', { class: 'muted', id: 'subNote' }, '選んでいる場面の声を、端末の中で聞き取ります。最初の 1 回は、AI の部品（約 80 MB）をネットから受け取ります。声や動画は送りません。');
const status = make('p', { id: 'subStatus', role: 'status', 'aria-live': 'polite' });
document.getElementById('textPresets')?.before(row, note, status);

/** @type {(() => void)|null} */ let cancel = null;
let busy = false;
const say = (/** @type {string} */ t) => { status.textContent = t; };
const stopped = () => Object.assign(new Error(), { code: 'ABORTED' });

/** @param {Float32Array} samples @returns {Promise<any[]>} */
function listen(samples) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../subtitle/worker.js', import.meta.url), { type: 'module' });
    const end = (/** @type {() => void} */ settle) => { cancel = null; worker.terminate(); settle(); };
    cancel = () => end(() => reject(stopped()));
    worker.onerror = () => end(() => reject(new Error('worker')));
    worker.onmessage = ({ data: m }) => {
      if (m.type === 'download') say('AI の部品を受け取っています… ' + Math.round(100 * m.loaded / m.total) + '%');
      else if (m.type === 'listening') say('聞き取っています…（長い場面は、数分かかります）');
      else if (m.type === 'done') end(() => resolve(m.chunks));
      else end(() => reject(new Error(m.message)));
    };
    worker.postMessage({ samples, language: language.value }, [samples.buffer]);
  });
}

async function run() {
  const e = edit(), clip = e?.session.selected();
  if (busy || !e) return;
  if (!clip) { say('先に、下の帯で動画の場面を選んでください。'); return; }
  const s = e.session, asset = s.project.assets.find((/** @type {any} */ a) => a.id === clip.assetId);
  if (asset?.kind !== 'video') { say('自動字幕は、動画の場面で使えます。'); return; }
  if (clip.speedCurve || clip.reversed || (clip.speed && clip.speed !== 1)) { say('速さや逆再生を変えた場面には使えません。'); return; }
  if (clip.sourceOutUs - clip.sourceInUs > MAX_US) { say('場面が長すぎます。10 分より短く分けてください。'); return; }
  e.bridge.halt();
  busy = true; runBtn.disabled = true; row.append(stopBtn); say('声を読んでいます…');
  let aborted = false;
  cancel = () => { aborted = true; };
  try {
    const samples = await readSpeech(await e.materials.fileOfAsset(clip.assetId), clip.sourceInUs, clip.sourceOutUs);
    if (aborted) throw stopped();
    if (!samples) { say('この場面には、音がありません。'); return; }
    const chunks = await listen(samples);
    const seq = s.project.sequences.find((/** @type {any} */ q) => q.id === s.project.activeSequenceId), style = newTextStyle(seq);
    const found = toSubtitles(chunks, { startUs: clip.timelineStartUs, endUs: clip.timelineEndUs }, charsThatFit(seq.width, style.fontSizePx));
    if (edit() !== e || JSON.stringify(s.clips.find((/** @type {any} */ c) => c.id === clip.id)) !== JSON.stringify(clip)) { say('場面が変わったので、もう一度押してください。'); return; }
    if (!found.length) { say('声が見つかりませんでした。'); return; }
    const transform = { positionY: Math.round(seq.height * 0.38) };
    const clips = found.map(c => ({ clipId: 'subtitle-' + crypto.randomUUID(), ...c, style, transform }));
    const r = await w.__editorV5.apply('addTextClips', { clips });
    say(r.ok ? '字幕を ' + clips.length + ' 個足しました。まちがいは、文字を選んで直せます。' : messageFor(r.code));
  } catch (err) {
    say(/** @type {any} */ (err).code === 'ABORTED' ? '中止しました。' : '聞き取れませんでした。ネットにつないで、もう一度試してください。');
  } finally { busy = false; cancel = null; runBtn.disabled = false; stopBtn.remove(); }
}
runBtn.addEventListener('click', () => { void run(); });
stopBtn.addEventListener('click', () => cancel?.());
