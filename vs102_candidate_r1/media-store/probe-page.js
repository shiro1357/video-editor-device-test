// 動画の保存庫の試験ページ（app/media-store-probe.html）の画面の処理。部品は app/ の中だけから読み込む（app/ の外を読まない）。
// 外部へ接続しない。動画は、この端末のブラウザー内の保存場所（OPFS）にだけ置く。記録にファイル名・パス・SHA-256 の全体・動画の中身を入れない。
// 取り込みは「少しずつ読んで、少しずつ書く」（import-stream.js）。ファイル全体を arrayBuffer() などで読まない。
// 実機（iPad Safari など）で動くかは、まだ確かめていない。結果は「JSONを保存」で記録する。

import { createMediaStore } from './store.js';
import { createOpfsBackend, opfsSupport } from './opfs-backend.js';
import { describeFailure } from './errors.js';
import { MEDIA_STORE_VERSION } from './version.js';
import { DEFAULT_CHUNK_BYTES, SPACE_MARGIN_BYTES } from './constants.js';
import { createProbeLog, buildProbeReport, PROBE_PAGE_VERSION } from './probe-report.js';
import { createResourceTracker } from '../preview/resources.js';
import { startJsonDownload } from '../preview/save-json.js';
import { createEditStore, createIdbBackend } from '../edit-store/index.js';
import { busyElsewhere, DELETE_TEXT, editingElsewhere, inspectUse } from '../editor/stored-media.js';
import { createLastEdit } from '../editor/last-edit.js';
import { mayOpenHevc } from '../playback/platform.js';
import { h264Only } from './h264-only.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const MB = 1048576;
const mb = (/** @type {number} */ b) => (b / MB).toFixed(b >= 100 * MB ? 0 : 1) + ' MB';
const ms1 = (/** @type {number|null} */ v) => (v === null || v === undefined ? '-' : Math.round(v) + ' ms');

const FAIL_TEXT = /** @type {Record<string, string>} */ ({
  aborted: '中止しました。書きかけは消しました。',
  'insufficient-space': '空き容量が足りないので、取り込みを始めませんでした（何も書いていません）。',
  'quota-exceeded': '書いている途中で、容量の上限に達しました。書きかけは消しました。',
  'write-failed': '書き込みに失敗しました。書きかけは消しました。',
  'read-failed': '動画の読み込みに失敗しました。書きかけは消しました。',
  'size-mismatch': '読んだ量が動画のサイズと合いませんでした。書きかけは消しました。',
  'invalid-source': '動画を読み込めない形でした。',
  unsupported: 'このブラウザーでは、保存場所（OPFS）の書き込みが使えません。',
  'not-found': 'この動画は見つかりません（未完成または削除済み）。',
  corrupt: '印とデータのサイズが合いません。この動画は使えません。',
  'not-h264': 'この端末（Windows、または OS が分からない端末）では、映像が H.264 の 1 本だけの MP4・MOV しか開きません。この動画は別の形式（HEVC など）のため、開きませんでした（ブラウザーの再生の部品にも渡していません）。',
  'format-unknown': 'この端末（Windows、または OS が分からない端末）では、映像が H.264 の 1 本だけと確かめられた動画しか開きません。この動画は形式を読み取れないため、開きませんでした（ブラウザーの再生の部品にも渡していません）。',
  unknown: '原因の分からないエラーです。'
});

const clock = { now: () => performance.now(), setTimeout: (/** @type {() => void} */ f, /** @type {number} */ t) => setTimeout(f, t), clearTimeout: (/** @type {any} */ id) => clearTimeout(id) };
const R = createResourceTracker({ clock, urlApi: { createObjectURL: b => URL.createObjectURL(b), revokeObjectURL: u => URL.revokeObjectURL(u) } });
const log = createProbeLog({ now: () => performance.now() });
const support = { ...opfsSupport(), secureContext: window.isSecureContext, fileStream: typeof File !== 'undefined' && typeof File.prototype.stream === 'function' };
const usable = support.getDirectory && support.createWritable && support.fileStream;
const hasRvfc = typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
const hasMemory = !!(/** @type {any} */ (performance).memory);

const store = createMediaStore({ backend: createOpfsBackend(), storage: navigator.storage, chunkBytes: DEFAULT_CHUNK_BYTES });
/** 編集画面の保存の枠。動画を消す前に、使っているかを調べるだけ（書かない）。 */
const editStore = createEditStore({ backend: createIdbBackend(), newToken: () => crypto.randomUUID() });
/** 閉じる直前の編集の控え。読むだけ（このページからは、書かない・消さない）。 */
const lastEdit = createLastEdit(() => ({ getItem: k => window.localStorage.getItem(k), setItem: () => {}, removeItem: () => {} }), '');

/** @type {any[]} */ const imports = [];
/** @type {any[]} */ const opens = [];
/** @type {any[]} */ const memSamples = [];
/** @type {any[]} */ let entries = [];
const startup = /** @type {any} */ ({ incompleteFound: null, cleaned: null, entriesAtStart: null });
const persistence = /** @type {any} */ ({ persistRequests: [], persistedNow: null, estimateAtStart: null, estimateNow: null });
/** @type {File|null} */ let selectedFile = null;
/** @type {AbortController|null} */ let abortCtl = null;
let importing = false;
let opening = false;
/** 「削除」を 1 回押したあと（もう一度押すのを待っている） @type {{id: string, kind: 'editing'|'slot'|'unknown'|'free', stamp: string}|null} */
let deleting = null;
let checkingDelete = false;
/** @type {any} */ let cur = null; // 開いている動画 { id, video, url, scope, cancelled, resolvers, rec }

const device = () => { const el = /** @type {any} */ (document.querySelector('input[name=device]:checked')); return el ? el.value : null; };

// ---- 表示のこまごま ----
function showReason(/** @type {string} */ id, /** @type {string} */ msg) { const el = $(id); el.textContent = msg; el.hidden = !msg; }
function showResources() {
  const c = R.counts();
  $('resText').textContent = '残っている資源: Object URL ' + c.objectUrls + '・イベント ' + c.listeners + '・タイマー ' + c.timers + '・rVFC ' + c.frameCallbacks;
}
function updateButtons() {
  const dev = !!device();
  $('fileInput').disabled = !dev || !usable || importing;
  $('fileLabel').classList.toggle('disabled', $('fileInput').disabled);
  $('importBtn').disabled = !(dev && usable && selectedFile && !importing);
  $('abortBtn').disabled = !importing;
  $('closeVideoBtn').disabled = !cur;
  for (const b of document.querySelectorAll('#storeList button')) /** @type {any} */ (b).disabled = !dev || importing || checkingDelete || opening && b.dataset.act === 'open';
  for (const row of /** @type {any} */ (document.querySelectorAll('#storeList .store-row'))) {
    const d = deleting && deleting.id === row.dataset.id ? deleting : null, note = row.querySelector('.del-note');
    row.querySelector('button[data-act=delete]').textContent = d ? 'もう一度押して削除' : '削除';
    note.hidden = !d;
    note.textContent = d ? DELETE_TEXT[d.kind] : '';
  }
}

// ---- メモリーの目安（Chrome だけ） ----
function sampleMemory(/** @type {string} */ phase) {
  const m = /** @type {any} */ (performance).memory;
  if (!m) return;
  memSamples.push({ phase, atMs: performance.now(), usedMB: m.usedJSHeapSize / MB, totalMB: m.totalJSHeapSize / MB, limitMB: m.jsHeapSizeLimit / MB });
  if (memSamples.length > 300) memSamples.splice(1, 1); // 最初の 1 つ（前）は残して、間引く
  const peak = Math.max(...memSamples.map(s => s.usedMB));
  $('memText').textContent = '使用 ' + (m.usedJSHeapSize / MB).toFixed(1) + ' MB / 合計 ' + (m.totalJSHeapSize / MB).toFixed(1) + ' MB / 上限 ' + (m.jsHeapSizeLimit / MB).toFixed(0) + ' MB（これまでの最大 ' + peak.toFixed(1) + ' MB。JS のヒープだけの値です）';
}

// ---- 保存の状態 ----
async function refreshStorage() {
  const e = await store.estimate();
  persistence.estimateNow = e;
  persistence.persistedNow = await store.persisted();
  $('persistedText').textContent = persistence.persistedNow === null ? '取れない（このブラウザーでは使えない）' : persistence.persistedNow ? 'true（保存が許可されている）' : 'false（許可されていない）';
  $('estimateText').textContent = e && e.usage !== null && e.quota !== null
    ? '使用 ' + mb(e.usage) + ' / 上限 ' + mb(e.quota) + '（空き ' + mb(e.quota - e.usage) + '。上限は目安で、実際に書ける量とは限りません）'
    : '取れない（このブラウザーでは estimate() が使えない）';
  return e;
}

// ---- 一覧 ----
async function refreshList() {
  try { entries = await store.list(); } catch (e) { entries = []; showReason('importReason', FAIL_TEXT[describeFailure(e)?.kind || 'unknown'] || FAIL_TEXT.unknown); }
  renderList();
}
function renderList() {
  const box = $('storeList');
  deleting = null; // 一覧が変わったら、1 回目から
  box.replaceChildren();
  if (!entries.length) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = '保存した動画はありません。'; box.append(p); return; }
  for (const e of entries) {
    const row = document.createElement('div'); row.className = 'store-row';
    const meta = document.createElement('span'); meta.className = 'meta';
    meta.textContent = mb(e.size) + '・' + new Date(e.importedAt).toLocaleString() + '・ID ' + e.id.slice(0, 8);
    const openB = document.createElement('button'); openB.type = 'button'; openB.className = 'btn'; openB.textContent = '再生用に開く'; openB.dataset.act = 'open';
    openB.addEventListener('click', () => { void openAndMeasure(e.id); });
    const delB = document.createElement('button'); delB.type = 'button'; delB.className = 'btn'; delB.textContent = '削除'; delB.dataset.act = 'delete';
    delB.addEventListener('click', () => { void onDelete(e); });
    const note = document.createElement('p'); note.className = 'reason del-note'; note.setAttribute('role', 'status'); note.hidden = true;
    row.dataset.id = e.id;
    row.append(meta, openB, delB, note);
    box.append(row);
  }
  updateButtons();
}
/** 1 回目は、編集で使っているかを調べて知らせるだけ。もう一度押したときに調べ直し、1 回目と同じ様子なら消す。 */
async function onDelete(/** @type {any} */ entry) {
  if (importing || checkingDelete) return;
  const id = entry.id, first = deleting && deleting.id === id ? deleting : null;
  deleting = null; checkingDelete = true;
  showReason('importReason', ''); updateButtons();
  try {
    const other = await busyElsewhere(navigator.locks);
    if (other) { showReason('importReason', other === 'OTHER_IMPORTING' ? '別の画面で動画を取り込んでいる間は消せません。' : '別の画面で動画を書き出している間は消せません。'); return; }
    // 開いている編集画面の「元に戻す」で戻る分は、ここからは分からない。開いている間は消さない
    if (await editingElsewhere(navigator.locks, '')) { showReason('importReason', '別の画面（タブ）で編集を開いている間は消せません。元に戻すと、この動画が要ることがあります。編集の画面を閉じてから、もう一度押してください。'); return; }
    const use = await inspectUse({ entry, mediaStore: store, editStore, kept: (lastEdit.read() || { project: null }).project });
    if (!first || first.stamp !== use.stamp) { deleting = { id, kind: use.kind, stamp: use.stamp }; return; }
    await removeEntry(id);
  } catch (_) { showReason('importReason', '消す前の確かめに失敗したので、消していません。'); } finally { checkingDelete = false; updateButtons(); }
}
async function removeEntry(/** @type {string} */ id) {
  if (cur && cur.id === id) closeVideo();
  try { await store.remove(id); log.add('delete', { ok: true }); } catch (e) { log.add('delete', { ok: false }); showReason('importReason', '削除に失敗しました。'); }
  await refreshList();
  await refreshStorage();
}

// ---- 取り込み ----
function onFile() {
  const f = $('fileInput').files && $('fileInput').files[0];
  selectedFile = f || null;
  $('fileInfo').textContent = f ? '選びました（' + mb(f.size) + '）。「取り込む」を押してください。' : '端末を選んでから、動画を選んでください。';
  updateButtons();
}
async function onImport() {
  const file = selectedFile;
  if (!file || !device() || importing) return;
  importing = true; abortCtl = new AbortController();
  showReason('importReason', ''); $('importResult').textContent = '取り込み中…';
  $('importBar').value = 0;
  updateButtons();
  const n = imports.length + 1;
  const t0 = performance.now();
  let lastBytes = 0, calls = 0;
  sampleMemory('before');
  log.add('import-start', { n, sizeBytes: file.size, chunkBytes: DEFAULT_CHUNK_BYTES });
  /** @type {any} */ let rec;
  try {
    const r = await store.importFile({ size: file.size, stream: () => file.stream() }, {
      signal: abortCtl.signal, mime: file.type,
      onProgress: p => {
        lastBytes = p.bytes; calls++;
        $('importBar').value = p.total ? p.bytes / p.total : 1;
        $('progText').textContent = mb(p.bytes) + ' / ' + mb(p.total) + '（' + (p.total ? Math.floor(p.bytes / p.total * 100) : 100) + '%）・' + (p.mbPerSec === null ? '-' : p.mbPerSec.toFixed(1)) + ' MB/秒・' + (p.elapsedMs / 1000).toFixed(1) + ' 秒';
        if (calls === 1 || calls % 8 === 0) sampleMemory('during');
      }
    });
    rec = { n, sizeBytes: r.entry.size, bytesWritten: r.entry.size, outcome: 'completed', failure: null, ms: r.result.durationMs, mbPerSec: r.result.mbPerSec, chunkBytes: r.result.chunkBytes, chunks: r.result.chunks, timing: r.result.timing, precheck: r.precheck, id: r.entry.id };
    $('importResult').textContent = '完了: ' + mb(r.entry.size) + '・' + (r.result.durationMs / 1000).toFixed(1) + ' 秒・' + (r.result.mbPerSec === null ? '-' : r.result.mbPerSec.toFixed(1)) + ' MB/秒・SHA-256 の最初の 8 桁 ' + r.entry.sha256.slice(7, 15)
      + '（ハッシュ ' + ms1(r.result.timing.hashMs) + '・読み待ち ' + ms1(r.result.timing.readWaitMs) + '・書き待ち ' + ms1(r.result.timing.writeWaitMs) + '）';
    $('importState').textContent = '取り込みました。';
    $('importBar').value = 1;
  } catch (e) {
    const f = describeFailure(e);
    const aborted = f && f.kind === 'aborted';
    const d = /** @type {any} */ (e && e.detail) || {};
    rec = { n, sizeBytes: file.size, bytesWritten: lastBytes, outcome: aborted ? 'aborted' : 'failed', failure: f, ms: performance.now() - t0, mbPerSec: null, chunkBytes: DEFAULT_CHUNK_BYTES, chunks: null, timing: null, precheck: f && f.kind === 'insufficient-space' ? { checked: true, free: d.free, needed: d.needed } : null, id: null };
    $('importState').textContent = aborted ? '中止しました。' : '取り込めませんでした。';
    $('importResult').textContent = (FAIL_TEXT[f ? f.kind : 'unknown'] || FAIL_TEXT.unknown) + '（書いた量 ' + mb(lastBytes) + '・' + ((performance.now() - t0) / 1000).toFixed(1) + ' 秒）';
    if (!aborted) showReason('importReason', (FAIL_TEXT[f ? f.kind : 'unknown'] || FAIL_TEXT.unknown) + ' 自動ではやり直しません。');
  } finally {
    importing = false; abortCtl = null;
    sampleMemory('after');
  }
  imports.push(rec);
  log.add('import-end', { n, outcome: rec.outcome, bytesWritten: rec.bytesWritten, ms: rec.ms });
  await refreshList();
  await refreshStorage();
  updateButtons();
}

// ---- 開いて測る ----
/** イベントを待つ（時間切れ・error・閉じる で終わる）。 */
function waitEvent(/** @type {any} */ c, /** @type {any} */ target, /** @type {string} */ type, /** @type {number} */ ms) {
  return new Promise(resolve => {
    let done = false;
    const fin = (/** @type {any} */ v) => { if (done) return; done = true; c.resolvers.delete(fin); offA(); offB(); c.scope.clearTimeout(tid); resolve(v); };
    const offA = c.scope.listen(target, type, () => fin({ ok: true }));
    const offB = c.scope.listen(target, 'error', () => fin({ ok: false, error: true }));
    const tid = c.scope.setTimeout(() => fin({ ok: false, timedOut: true }), ms);
    c.resolvers.add(fin);
  });
}
/** 決まった時間待つ（閉じると終わる）。 */
function waitTime(/** @type {any} */ c, /** @type {number} */ ms) {
  return new Promise(resolve => {
    const fin = (/** @type {any} */ v) => { c.resolvers.delete(fin); resolve(v); };
    c.scope.setTimeout(() => fin({ ok: true }), ms);
    c.resolvers.add(fin);
  });
}
/** 条件がそろうまで待つ（上限つき。閉じると終わる）。 */
async function waitUntil(/** @type {any} */ c, /** @type {() => boolean} */ cond, /** @type {number} */ maxMs) {
  const t0 = performance.now();
  while (!cond() && !c.cancelled && performance.now() - t0 < maxMs) await waitTime(c, 20);
  return cond();
}
function quality(/** @type {any} */ v) {
  try { const q = v.getVideoPlaybackQuality && v.getVideoPlaybackQuality(); return q ? { total: q.totalVideoFrames, dropped: q.droppedVideoFrames } : null; } catch (_) { return null; }
}

function closeVideo() {
  if (!cur) return;
  const c = cur; cur = null;
  c.cancelled = true;
  for (const f of [...c.resolvers]) f({ ok: false, cancelled: true });
  try { c.video.pause(); } catch (_) { /* すでに止まっている */ }
  c.scope.releaseAll();
  try { c.video.removeAttribute('src'); c.video.load(); } catch (_) { /* 空に戻せなくても、要素を外して URL を解放する */ }
  c.video.remove();
  R.revokeObjectURL(c.url);
  if (c.rec && !c.rec.finished) log.add('open-closed-early', { n: c.rec.n });
  $('openState').textContent = '閉じました。';
  showResources(); updateButtons();
}

function renderSeeks(/** @type {any} */ rec) {
  const by = /** @type {Record<string, string[]>} */ ({});
  for (const s of rec.seeks) (by[s.label] = by[s.label] || []).push(s.timedOut ? '時間切れ' : s.seekedMs === null ? '-' : Math.round(s.seekedMs) + (s.frameMs === null ? '' : '/' + Math.round(s.frameMs)));
  $('seekText').textContent = Object.entries(by).map(([k, v]) => k + ': ' + v.join('・')).join('　') + '（ms。「シークが終わるまで/次のコマが出るまで」。コマの通知が無いときは前者だけ）';
}

async function openAndMeasure(/** @type {string} */ id) {
  if (!device() || opening || importing) return;
  closeVideo();
  opening = true; updateButtons();
  showReason('openReason', '');
  for (const k of ['videoInfo', 'firstFrameText', 'seekText', 'playText']) $(k).textContent = '-';
  const n = opens.length + 1;
  const rec = /** @type {any} */ ({ n, id, seeks: [], finished: false });
  opens.push(rec);
  $('openState').textContent = '開いています…';
  const fail = (/** @type {string} */ kind, /** @type {any} */ e, /** @type {any} */ video) => {
    rec.error = { kind, name: e && e.name ? e.name : null, mediaErrorCode: video && video.error ? video.error.code : null };
    showReason('openReason', (FAIL_TEXT[kind] || ('開く・再生で失敗しました（' + kind + '）。')) + ' 自動ではやり直しません。');
    $('openState').textContent = '失敗しました。';
    log.add('open-failed', { n, kind });
  };
  try {
    const t0 = performance.now();
    /** @type {{file: File, entry: any}} */ let got;
    try { got = await store.open(id); } catch (e) { const f = describeFailure(e); fail(f ? f.kind : 'unknown', e, null); return; }
    const { file, entry } = got;
    rec.getFileMs = performance.now() - t0;
    rec.fileSizeBytes = file.size;
    // Windows・OS が分からない端末では、<video> を作る前に形式を調べる（HEVC を解読させない。D-075・CLAUDE.md §2）
    if (!mayOpenHevc()) {
      const format = await h264Only(file);
      if (format !== 'h264') { fail(format === 'other' ? 'not-h264' : 'format-unknown', null, null); return; }
    }
    // File の type は OPFS では空のことがある。空で、印に MIME があるときだけ、同じ中身（読み込みは遅延）に type を付ける
    const blob = (!file.type && entry.mime) ? file.slice(0, file.size, entry.mime) : file;
    rec.blobKind = blob === file ? 'file' : 'file-sliced-with-type';
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.preload = 'auto'; video.controls = false;
    video.setAttribute('playsinline', ''); video.setAttribute('muted', '');
    const url = R.createObjectURL(blob);
    const c = cur = { id, video, url, scope: R.scope(), cancelled: false, resolvers: new Set(), rec };
    $('videoBox').append(video);
    updateButtons();
    const S = c.scope;

    // 読み込み → 最初のコマ
    /** @type {number|null} */ let firstFrameAt = null;
    const stopFirst = S.requestVideoFrame(video, () => { if (firstFrameAt === null) firstFrameAt = performance.now(); });
    const tStart = performance.now();
    video.src = url;
    const md = await waitEvent(c, video, 'loadedmetadata', 30000);
    if (c.cancelled) return;
    if (!md.ok) { fail(md.timedOut ? 'timeout' : 'video-error', null, video); return; }
    rec.loadedMetadataMs = performance.now() - tStart;
    rec.video = { width: video.videoWidth, height: video.videoHeight, durationSec: video.duration };
    $('videoInfo').textContent = video.videoWidth + '×' + video.videoHeight + '・長さ ' + (Number.isFinite(video.duration) ? video.duration.toFixed(2) + ' 秒' : '不明') + '（<video> から取れた値だけ）';
    const ld = video.readyState >= 2 ? { ok: true } : await waitEvent(c, video, 'loadeddata', 30000);
    if (c.cancelled) return;
    if (!ld.ok) { fail(ld.timedOut ? 'timeout' : 'video-error', null, video); return; }
    rec.loadedDataMs = performance.now() - tStart;
    if (hasRvfc) await waitUntil(c, () => firstFrameAt !== null, 1000);
    if (c.cancelled) return;
    if (firstFrameAt !== null) { rec.firstFrameMs = firstFrameAt - tStart; rec.firstFrameVia = 'rvfc'; }
    else { rec.firstFrameMs = rec.loadedDataMs; rec.firstFrameVia = 'loadeddata-only'; }
    if (stopFirst) stopFirst();
    $('firstFrameText').textContent = ms1(rec.firstFrameMs) + '（' + (rec.firstFrameVia === 'rvfc' ? 'コマの通知（rVFC）で測定' : 'コマの通知が来なかったので、データが読めた時刻（loadeddata）') + '。メタデータ ' + ms1(rec.loadedMetadataMs) + '・getFile ' + ms1(rec.getFileMs) + '）';
    $('openState').textContent = 'シークを測っています…（3 回ずつ）';

    // シーク（25%・50%・75%・先頭へ、3 回ずつ）
    for (let run = 1; run <= 3; run++) {
      for (const [label, frac] of /** @type {[string, number][]} */ ([['25%', 0.25], ['50%', 0.5], ['75%', 0.75], ['先頭', 0]])) {
        if (c.cancelled) return;
        const s = { label, run, seekedMs: /** @type {number|null} */ (null), frameMs: /** @type {number|null} */ (null), timedOut: false };
        rec.seeks.push(s);
        /** @type {number|null} */ let frameAt = null;
        const t = performance.now();
        const stop = S.requestVideoFrame(video, () => { frameAt = performance.now(); });
        const waiter = waitEvent(c, video, 'seeked', 15000);
        video.currentTime = frac === 0 ? 0 : video.duration * frac;
        const r = await waiter;
        if (c.cancelled) return;
        if (r.ok) s.seekedMs = performance.now() - t; else s.timedOut = !!r.timedOut;
        if (r.ok && hasRvfc) { await waitUntil(c, () => frameAt !== null, 1500); if (c.cancelled) return; if (frameAt !== null) s.frameMs = frameAt - t; }
        if (stop) stop();
        renderSeeks(rec);
      }
    }

    // 5 秒再生（コマ数を数える）
    $('openState').textContent = '5 秒再生しています…（音なし）';
    const q0 = quality(video);
    let frames = 0, running = true;
    /** @type {(() => void)|null} */ let stopLoop = null;
    const onFrame = () => { frames++; if (running) stopLoop = S.requestVideoFrame(video, onFrame); };
    if (hasRvfc) stopLoop = S.requestVideoFrame(video, onFrame);
    const tp = performance.now();
    let started = false, perr = null;
    try { await video.play(); started = true; } catch (e) { perr = e && /** @type {any} */ (e).name ? /** @type {any} */ (e).name : 'error'; }
    if (c.cancelled) return;
    if (started) await waitTime(c, 5000);
    running = false; if (stopLoop) stopLoop();
    try { video.pause(); } catch (_) { /* 止まっている */ }
    if (c.cancelled) return;
    const q1 = quality(video);
    rec.playback = {
      started, requestedSeconds: 5, actualSeconds: (performance.now() - tp) / 1000, rvfcFrames: hasRvfc ? frames : null,
      totalVideoFrames: q0 && q1 ? q1.total - q0.total : null, droppedVideoFrames: q0 && q1 ? q1.dropped - q0.dropped : null, endTimeSec: video.currentTime, error: perr
    };
    $('playText').textContent = started
      ? '約 ' + rec.playback.actualSeconds.toFixed(1) + ' 秒で、コマの通知 ' + (hasRvfc ? frames + ' コマ' : '（rVFC なし）') + (rec.playback.totalVideoFrames === null ? '' : '・ブラウザーの数えたコマ ' + rec.playback.totalVideoFrames + '（落としたコマ ' + rec.playback.droppedVideoFrames + '）')
      : '再生を始められませんでした（' + perr + '）';
    rec.finished = true;
    $('openState').textContent = '測定が終わりました。映像はそのまま残しています。「閉じる」で片付けます。';
    log.add('open-end', { n, started });
  } catch (e) {
    fail('unknown', e, cur && cur.video);
  } finally {
    opening = false; showResources(); updateButtons();
  }
}

// ---- 保存の許可 ----
async function onPersist() {
  const r = await store.requestPersist();
  persistence.persistRequests.push({ atMs: performance.now(), supported: r.supported, granted: r.granted });
  $('persistResult').textContent = !r.supported ? '使えない（このブラウザーに persist() が無い）' : r.granted === null ? '呼び出しに失敗' : r.granted ? 'true（許可された）' : 'false（許可されなかった。ブラウザーが決める。エラーではない）';
  log.add('persist', { supported: r.supported, granted: r.granted });
  await refreshStorage();
}

// ---- 記録 ----
function report() {
  return buildProbeReport({
    device: device(),
    browser: {
      userAgent: navigator.userAgent, platform: navigator.platform, language: navigator.language, devicePixelRatio: window.devicePixelRatio,
      maxTouchPoints: navigator.maxTouchPoints, rvfc: hasRvfc, viewport: { width: window.innerWidth, height: window.innerHeight }
    },
    support, settings: { chunkBytes: DEFAULT_CHUNK_BYTES, spaceMarginBytes: SPACE_MARGIN_BYTES }, startup, imports,
    memory: { supported: hasMemory, samples: memSamples }, entries, opens, persistence, resources: R.counts(), log, createdAt: new Date().toISOString()
  });
}
function onSave() {
  const text = JSON.stringify(report(), null, 2);
  startJsonDownload({
    text, filename: 'vs01e1-media-store-probe-' + (device() || 'unknown') + '.json', resources: R,
    createAnchor: ({ url, filename }) => { const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); },
    onRevoked: () => showResources()
  });
  showResources(); // 解放するまで（最大 60 秒）、残っている Object URL に 1 つ入る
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

// ---- つなぐ ----
for (const r of document.querySelectorAll('input[name=device]')) r.addEventListener('change', () => { log.add('device', {}); updateButtons(); });
$('fileInput').addEventListener('change', onFile);
$('importBtn').addEventListener('click', () => { void onImport(); });
$('abortBtn').addEventListener('click', () => { if (abortCtl) abortCtl.abort(); });
$('closeVideoBtn').addEventListener('click', closeVideo);
$('persistBtn').addEventListener('click', () => { void onPersist(); });
$('refreshBtn').addEventListener('click', () => { void refreshStorage(); });
$('saveBtn').addEventListener('click', onSave);
$('copyBtn').addEventListener('click', onCopy);
// 「削除」のあとに、ほかのボタンなどを押したら、1 回目からやり直しにする
document.addEventListener('click', e => {
  const b = deleting && e.target instanceof Element ? e.target.closest('button, a, input, label') : null;
  if (b && !(b.matches('[data-act=delete]') && b.closest('.store-row')?.getAttribute('data-id') === /** @type {any} */ (deleting).id)) { deleting = null; updateButtons(); }
}, true);
window.addEventListener('pagehide', () => { if (abortCtl) abortCtl.abort(); closeVideo(); });

$('moduleStatus').textContent = '部品を読み込みました（' + MEDIA_STORE_VERSION + '・' + PROBE_PAGE_VERSION + '）。';
$('supportText').textContent = '保存場所（OPFS）: getDirectory ' + (support.getDirectory ? 'あり' : 'なし') + '・createWritable ' + (support.createWritable ? 'あり' : 'なし') + '・File.stream ' + (support.fileStream ? 'あり' : 'なし') + '・Web Locks ' + (support.locks ? 'あり' : 'なし') + '・安全な接続 ' + (support.secureContext ? 'はい' : 'いいえ')
  + '・メモリーの値（performance.memory） ' + (hasMemory ? 'あり' : 'なし');
if (!usable) showReason('importReason', 'このブラウザーでは、動画を保存庫へ書き込めません（上の「保存場所」の「なし」の項目が原因の可能性があります。https か localhost で開いているかも確認してください）。取り込みは使えません。この状態も記録に残るので、「JSONを保存」してください。');
if (!hasMemory) $('memText').textContent = '取れない（このブラウザーでは performance.memory が使えない。メモリーが足りたかは、クラッシュせずに終わったかで判断します）';
showResources();
updateButtons();

// 起動時: 未完成を見つけて片付ける（印の無いファイルは「完成した動画」と見なさない）。一覧に残っているかを確かめる。
(async () => {
  if (!usable) { await refreshStorage(); return; }
  try {
    const inc = await store.listIncomplete();
    startup.incompleteFound = { count: inc.length, bytes: inc.reduce((s, x) => s + x.bytes, 0) };
    startup.cleaned = await store.cleanupIncomplete();
    $('startupText').textContent = '起動時の確認: 未完成 ' + inc.length + ' 件（' + mb(startup.incompleteFound.bytes) + '）を見つけ、' + (startup.cleaned.skipped ? '取り込み中の画面があるので片付けませんでした。' : startup.cleaned.removed + ' 件を片付けました。');
  } catch (e) {
    const f = describeFailure(e);
    $('startupText').textContent = '起動時の確認に失敗しました（' + (f ? f.kind : 'unknown') + '）。';
    log.add('startup-failed', {});
  }
  await refreshList();
  startup.entriesAtStart = entries.length;
  persistence.estimateAtStart = await refreshStorage();
  log.add('startup', { entries: entries.length });
})();
