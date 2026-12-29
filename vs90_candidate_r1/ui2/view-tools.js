// 再生の帯の「静止画を保存」と「全画面表示」（VS-77）。編集データは変えない。表示は textContent だけ。
// 静止画は、書き出しの画像の部品（app/export2）で今の位置の絵を PNG にする。自動ではダウンロードしない（押したときだけ）。大きさは編集と同じ（最大 FHD）。
import { exportMessage } from '../export/index.js';
import { exportFileName, exportStill } from '../export2/index.js';
import { codeOf, messageFor } from '../editor/messages.js';
import { sizeText } from '../editor/export-panel.js';
import { timeCode } from './shell.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const host = () => /** @type {any} */ (window).__editorExport;
const edit = () => /** @type {any} */ (window).__editorPage?.get();
/** ダウンロード用の URL を、すぐには消さない（実験的な値）。 */
const URL_KEEP_MS = 60000;

const transport = /** @type {any} */ (document.querySelector('.ui2-transport')), preview = /** @type {any} */ (document.querySelector('.ui2-preview'));
/** @param {string} id @param {string} icon @param {string} label @param {() => void} fn */
function iconButton(id, icon, label, fn) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn'; b.id = id; b.dataset.icon = icon; b.title = label; b.textContent = label;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', fn);
  return b;
}
const left = document.createElement('span');
left.className = 'vs77-left';
const stillButton = iconButton('vs77StillBtn', 'snapshot', '静止画を保存', () => { void still(); });
const fullButton = iconButton('vs77Full', 'fullscreen', '全画面表示', () => { void toggleFull(); });
fullButton.setAttribute('aria-pressed', 'false');
left.append($('ui2Time'), stillButton, fullButton);
transport.prepend(left);

// ---- 静止画 ----
const card = document.createElement('div');
card.className = 'vs77-card'; card.id = 'vs77Still'; card.hidden = true;
card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', '静止画を保存');
const text = document.createElement('p');
text.id = 'vs77StillText'; text.setAttribute('role', 'status');
const row = document.createElement('div');
row.className = 'row';
/** @param {string} id @param {string} label @param {() => void} fn @param {string} [cls] */
const plain = (id, label, fn, cls = 'btn') => { const b = document.createElement('button'); b.type = 'button'; b.id = id; b.className = cls; b.textContent = label; b.addEventListener('click', fn); row.append(b); return b; };
/** @type {{url: string, name: string}|null} */ let result = null;
let working = false;
/** @type {AbortController|null} */ let abort = null;
const forget = () => { if (result) { const u = result.url; setTimeout(() => URL.revokeObjectURL(u), URL_KEEP_MS); result = null; } };
const download = plain('vs77StillDownload', 'ダウンロード', () => {
  if (!result) return;
  const a = document.createElement('a'); a.href = result.url; a.download = result.name; document.body.append(a); a.click(); a.remove();
  text.textContent = '「ファイル」アプリのダウンロードに入ります（' + result.name + '）。';
}, 'btn main');
plain('vs77StillClose', '閉じる', () => { abort?.abort(); forget(); card.hidden = true; });
card.append(text, row);
preview.append(card);

/** @param {string} message @param {boolean} ready */
function tell(message, ready) { card.hidden = false; text.textContent = message; download.hidden = !ready; }

async function still() {
  const h = host(), e = edit();
  if (working || !h || !e) return;
  working = true;
  const controller = abort = new AbortController();
  forget();
  tell('静止画を作っています…', false);
  try {
    const plan = h.getPlan();
    if (!plan) { tell('静止画にできる絵がありません。', false); return; }
    let ran = false;
    await h.run(async (/** @type {{fileOf: (key: string) => Blob}} */ { fileOf }) => {
      ran = true;
      if (controller.signal.aborted) return;
      const now = edit();
      if (!now || now.session.project !== plan.project) { tell('編集が変わったので、作りませんでした。もう一度押してください。', false); return; }
      const frame = now.session.clampFrame(now.bridge.getFrame());
      const r = await exportStill({ playlist: plan.playlist, frame, format: 'png', settings: { size: 'same' }, createOpener: (/** @type {any} */ mb) => h.createOpener(mb, fileOf), texts: h.getTexts(), signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!r.ok) { tell(exportMessage(r.code).replace('できた動画', 'できた画像'), false); return; }
      result = { url: URL.createObjectURL(r.blob), name: exportFileName(new Date(), 'png') };
      tell(timeCode(frame, now.session.frameRate) + ' の絵ができました（' + r.width + '×' + r.height + '・PNG・' + sizeText(r.blob.size) + '）。' + (plan.unknownColor ? '色の情報が無い動画は、今見えている色のままです。' : ''), true);
    });
    if (!ran) tell($('message').textContent || '今は作れません。少し待ってから、もう一度押してください。', false);
  } catch (err) {
    tell(messageFor(codeOf(err)), false);
  } finally { working = false; }
}

// ---- 全画面 ----
const work = $('work');
let filling = false;
const fullElement = () => document.fullscreenElement || /** @type {any} */ (document).webkitFullscreenElement || null;
function drawFull() {
  const on = filling || fullElement() === preview, label = on ? '全画面をやめる' : '全画面表示';
  preview.classList.toggle('vs77-full', filling);
  work.classList.toggle('vs77-fulling', on);
  fullButton.setAttribute('aria-pressed', String(on));
  fullButton.setAttribute('aria-label', label); fullButton.title = label; fullButton.textContent = label;
  window.dispatchEvent(new Event('resize'));
}
async function toggleFull() {
  if (filling) { filling = false; drawFull(); return; }
  if (fullElement()) { await (document.exitFullscreen || /** @type {any} */ (document).webkitExitFullscreen).call(document); return; }
  const request = preview.requestFullscreen || preview.webkitRequestFullscreen;
  try {
    if (!request) throw new Error('全画面が無い');
    await request.call(preview);
    if (!fullElement()) await new Promise(r => setTimeout(r, 300));
    if (!fullElement()) throw new Error('全画面にならない');
  } catch (_) { filling = true; drawFull(); }
}
for (const type of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(type, () => { if (fullElement()) filling = false; drawFull(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && filling) { filling = false; drawFull(); } });
window.addEventListener('pagehide', () => abort?.abort());

function tick() {
  requestAnimationFrame(tick);
  const e = edit(), off = working || !e || !e.session.clips.length;
  if (stillButton.disabled !== off) stillButton.disabled = off;
}
tick();
