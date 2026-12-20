// 時刻表づくりの確認ページ（app/media-index-check.html）の画面の処理。部品は app/ の中だけから読み込む。外部へ接続しない。
// 保存庫は読むだけ（取り込み・削除はしない）。記録にファイル名・パス・SHA-256・時刻表の全文・動画の中身を入れない（check-report.js の許可リスト）。
// 実機（iPad Safari など）で動くかは、まだ確かめていない。結果は「JSONを保存」で記録する。

import { buildVideoIndexFromFile, MAX_MOOV_BYTES, MAX_TOP_LEVEL_BOXES } from '../media-index/build-video-index-from-file.js';
import { createMediaStore, createOpfsBackend, createSha256, opfsSupport } from '../media-store/index.js';
import { refusalMessage } from '../preview/messages.js';
import { createResourceTracker } from '../preview/resources.js';
import { startJsonDownload } from '../preview/save-json.js';
import { buildCheckReport, CHECK_PAGE_VERSION } from './check-report.js';
import { summarizeColor, colorSummaryRows, colorSummaryNotes } from './color-summary.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const MB = 1048576;
const mb = (/** @type {number} */ b) => (b / MB).toFixed(b >= 100 * MB ? 0 : 1) + ' MB';

const clock = { now: () => performance.now(), setTimeout: (/** @type {() => void} */ f, /** @type {number} */ t) => setTimeout(f, t), clearTimeout: (/** @type {any} */ id) => clearTimeout(id) };
const R = createResourceTracker({ clock, urlApi: { createObjectURL: b => URL.createObjectURL(b), revokeObjectURL: u => URL.revokeObjectURL(u) } });
const support = {
  secureContext: window.isSecureContext, fileSlice: typeof Blob !== 'undefined' && typeof Blob.prototype.slice === 'function',
  fileStream: typeof Blob !== 'undefined' && typeof Blob.prototype.stream === 'function', opfs: !!opfsSupport().getDirectory,
  memoryApi: !!(/** @type {any} */ (performance).memory)
};
const store = createMediaStore({ backend: createOpfsBackend(), storage: navigator.storage });
/** @type {any[]} */ const runs = [];
/** @type {File|null} */ let selectedFile = null;
let busy = false;

const device = () => { const el = /** @type {any} */ (document.querySelector('input[name=device]:checked')); return el ? el.value : null; };
const showReason = (/** @type {string} */ msg) => { const el = $('runReason'); el.textContent = msg; el.hidden = !msg; };

function updateButtons() {
  const dev = !!device();
  $('fileInput').disabled = !dev || busy;
  $('fileLabel').classList.toggle('disabled', $('fileInput').disabled);
  $('buildFileBtn').disabled = !(dev && selectedFile && !busy);
  for (const b of document.querySelectorAll('#storeList button')) /** @type {any} */ (b).disabled = !dev || busy;
}

async function refreshList() {
  const box = $('storeList');
  box.replaceChildren();
  /** @type {any[]} */ let entries = [];
  try { entries = await store.list(); } catch (_) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = '保存庫を読めませんでした（このブラウザーでは OPFS が使えない可能性があります）。'; box.append(p); updateButtons(); return; }
  if (!entries.length) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = '保存した動画はありません。'; box.append(p); }
  for (const e of entries) {
    const row = document.createElement('div'); row.className = 'store-row';
    const meta = document.createElement('span'); meta.className = 'meta';
    meta.textContent = mb(e.size) + '・' + new Date(e.importedAt).toLocaleString() + '・ID ' + e.id.slice(0, 8);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = '時刻表を作る';
    b.addEventListener('click', () => { void runStore(e.id); });
    row.append(meta, b);
    box.append(row);
  }
  updateButtons();
}

/** 色の要約の表（5 項目）を出す。textContent だけを使う。 @param {any} summary */
function showColor(summary) {
  const body = $('colorRows'), notes = $('colorNotes');
  body.replaceChildren(); notes.replaceChildren();
  if (!summary) { $('colorBox').hidden = true; return; }
  $('colorBox').hidden = false;
  for (const r of colorSummaryRows(summary)) {
    const tr = document.createElement('tr'); tr.dataset.field = r.field; tr.dataset.state = r.state;
    for (const t of [r.label, r.valueText, r.stateText, r.detailText]) { const td = document.createElement('td'); td.textContent = t; tr.append(td); }
    body.append(tr);
  }
  for (const t of colorSummaryNotes(summary)) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = t; notes.append(p); }
}

function heapMB() { const m = /** @type {any} */ (performance).memory; return m ? m.usedJSHeapSize / MB : null; }

/** @param {{file: File, fingerprint?: string}} src @param {{source: string, storeId: string|null}} meta */
async function runBuild(src, meta) {
  if (busy || !device()) return;
  busy = true; updateButtons(); showReason('');
  $('runState').textContent = '作っています…（大きい動画では時間がかかります。閉じないでください）';
  for (const k of ['rOutcome', 'rVideo', 'rMoov', 'rRead', 'rTime', 'rMem']) $(k).textContent = '-';
  showColor(null);
  const n = runs.length + 1;
  const rec = /** @type {any} */ ({ n, source: meta.source, storeId: meta.storeId, sizeBytes: src.file.size });
  const heap0 = heapMB();
  const t0 = performance.now();
  try {
    const r = await buildVideoIndexFromFile({ file: src.file, assetId: 'check-1', streamId: 'video-1', fingerprint: src.fingerprint, createSha256 });
    const d = /** @type {any} */ (r.diagnostics);
    const idx = r.index;
    Object.assign(rec, { outcome: 'built', codec: idx.codec, frameCount: idx.samples.length, durationUs: idx.durationUs, fpsApprox: idx.durationUs > 0 ? idx.samples.length * 1e6 / idx.durationUs : null,
      moovBytes: d.moovBytes, moovOffset: d.moovOffset, topLevelBoxCount: d.topLevelBoxCount, bytesRead: d.bytesRead, readCalls: d.readCalls, ms: d.ms, fingerprintSource: d.fingerprintSource, hashedBytes: d.hashedBytes, hashMs: d.hashMs });
    rec.colorSummary = summarizeColor({ index: idx, evidence: d.color });
    showColor(rec.colorSummary);
    $('runState').textContent = '作れました（H.264 の MP4）。';
    $('rOutcome').textContent = '成功';
    $('rVideo').textContent = idx.codec + '・' + idx.samples.length + ' コマ・' + (idx.durationUs / 1e6).toFixed(3) + ' 秒・約 ' + (rec.fpsApprox === null ? '-' : rec.fpsApprox.toFixed(3)) + ' fps';
    $('rMoov').textContent = mb(d.moovBytes) + '（' + d.moovBytes + ' バイト）・ファイルの ' + d.moovOffset + ' バイト目から・最上位の箱 ' + d.topLevelBoxCount + ' 個';
    $('rRead').textContent = d.bytesRead + ' バイト（動画全体 ' + mb(src.file.size) + ' の ' + (d.bytesRead / src.file.size * 100).toFixed(4) + '%）・読み出し ' + d.readCalls + ' 回'
      + (d.fingerprintSource === 'given' ? '・SHA-256 は保存庫の印を使用' : '・SHA-256 は全体を少しずつ読んで計算（' + mb(d.hashedBytes) + '）');
    $('rTime').textContent = Math.round(d.ms) + ' ms（うち SHA-256 の計算 ' + Math.round(d.hashMs) + ' ms）';
  } catch (e) {
    const code = e && typeof e === 'object' && 'code' in e ? String(/** @type {any} */ (e).code) : 'UNKNOWN';
    Object.assign(rec, { outcome: 'refused', code, ms: performance.now() - t0 });
    $('runState').textContent = '作れませんでした（断られました）。';
    $('rOutcome').textContent = '断られた: ' + code;
    $('rTime').textContent = Math.round(performance.now() - t0) + ' ms';
    showReason(refusalMessage(code) + '（自動ではやり直しません）');
  } finally {
    const h = heapMB();
    if (h !== null) { rec.jsHeapUsedMB = h; $('rMem').textContent = 'JS ヒープ 使用 ' + h.toFixed(1) + ' MB（開始前 ' + (heap0 === null ? '-' : heap0.toFixed(1)) + ' MB。JS のヒープだけの値です）'; }
    else $('rMem').textContent = '取れない（このブラウザーでは performance.memory が使えない。メモリーが足りたかは、固まらずに終わったかで判断します）';
    runs.push(rec); busy = false; updateButtons();
  }
}

async function runStore(/** @type {string} */ id) {
  if (busy) return;
  /** @type {{file: File, entry: any}} */ let got;
  try { got = await store.open(id); } catch (_) { showReason('保存庫から動画を開けませんでした（未完成・削除済み・サイズ不一致の可能性があります）。'); return; }
  await runBuild({ file: got.file, fingerprint: got.entry.sha256 }, { source: 'store', storeId: id });
}

function report() {
  return buildCheckReport({
    device: device(),
    env: { userAgent: navigator.userAgent, platform: navigator.platform, language: navigator.language, ...support, maxMoovBytes: MAX_MOOV_BYTES, maxTopLevelBoxes: MAX_TOP_LEVEL_BOXES },
    runs, createdAt: new Date().toISOString()
  });
}
function onSave() {
  startJsonDownload({
    text: JSON.stringify(report(), null, 2), filename: 'vs01e2a-media-index-check-' + (device() || 'unknown') + '.json', resources: R,
    createAnchor: ({ url, filename }) => { const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); }
  });
}
async function onCopy() {
  const text = JSON.stringify(report(), null, 2);
  try { await navigator.clipboard.writeText(text); $('copyStatus').textContent = 'コピーしました。'; } catch (_) {
    const ta = $('copyArea');
    ta.hidden = false; ta.value = text; ta.focus(); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_e) { ok = false; }
    $('copyStatus').textContent = ok ? 'コピーしました。' : '自動でコピーできませんでした。下の欄を選んでコピーしてください。';
  }
}

for (const r of document.querySelectorAll('input[name=device]')) r.addEventListener('change', updateButtons);
$('fileInput').addEventListener('change', () => {
  const f = $('fileInput').files && $('fileInput').files[0];
  selectedFile = f || null;
  $('fileInfo').textContent = f ? '選びました（' + mb(f.size) + '）。「時刻表を作る」を押してください。' : '端末を選んでから、ファイルを選んでください。';
  updateButtons();
});
$('buildFileBtn').addEventListener('click', () => { if (selectedFile) void runBuild({ file: selectedFile }, { source: 'direct-file', storeId: null }); });
$('reloadBtn').addEventListener('click', () => { void refreshList(); });
$('saveBtn').addEventListener('click', onSave);
$('copyBtn').addEventListener('click', onCopy);

$('moduleStatus').textContent = '部品を読み込みました（' + CHECK_PAGE_VERSION + '）。';
$('supportText').textContent = 'File.slice ' + (support.fileSlice ? 'あり' : 'なし') + '・File.stream ' + (support.fileStream ? 'あり' : 'なし') + '・OPFS ' + (support.opfs ? 'あり' : 'なし')
  + '・安全な接続 ' + (support.secureContext ? 'はい' : 'いいえ') + '・メモリーの値（performance.memory） ' + (support.memoryApi ? 'あり' : 'なし');
void refreshList();
