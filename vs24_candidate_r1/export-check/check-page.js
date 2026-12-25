// 書き出しの確認ページ（VS-03）の画面。A 色・B 音と映像のずれ・C 今の編集・D 使える設定を、編集画面を通さずに書き出しの核だけで試す。合否は出さない。
// 表示は textContent だけ。外部へ接続しない。編集データ・枠は読むだけで、書かない。
import { createEditStore, createIdbBackend, CURRENT } from '../edit-store/index.js';
import { readAudioStreams } from '../editor/audio-info.js';
import { createMaterials } from '../editor/materials.js';
import { prepareOpen } from '../editor/prepare-open.js';
import { codeOf, messageFor } from '../editor/messages.js';
import { durationText, planText, progressText, sizeText, usesUnknownColor } from '../editor/export-panel.js';
import { buildExportJob, checkSettings, createExportStore, exportMessage, EXPORT_VERSION, mediaSourceOpener, startExport } from '../export/index.js';
import { createMediaStore, createOpfsBackend } from '../media-store/index.js';
import { inspectAudioFile, inspectSource, loadMediabunny, anyProjectToPlaylist } from '../playback/index.js';
import { startJsonDownload } from '../preview/save-json.js';
import { checkPlaylist, openCheckSource } from './materials.js';
import { measureColor, measureSync } from './measure.js';
import { buildCheckReport } from './report.js';
import { createTrialRunner } from './settings-trial.js';
import { EXPORT_CHECK_VERSION } from './version.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const newId = () => crypto.randomUUID();
const store = createExportStore({ navigator, newId });
/** 測った結果 @type {{color: any, sync: any, edit: any, settings: any}} */
const results = { color: null, sync: null, edit: null, settings: null };
/** ダウンロードできる動画（A・B）。小さいので、置き場から出してメモリーに持つ @type {Record<string, {blob: Blob, url: string|null}>} */
const videos = {};
/** @type {{cancel: () => void}|null} */ let work = null;
let busy = false;
/** 試験（headless Chromium）のときだけ使う差し替え @type {any} */ let testing;

const text = (/** @type {string} */ id, /** @type {string} */ v) => { $(id).textContent = v; };
function draw() {
  for (const id of ['colorBtn', 'syncBtn', 'editBtn', 'settingsBtn', 'settingsNextBtn', 'settingsStopBtn', 'saveBtn']) $(id).disabled = busy;
  $('colorDownBtn').disabled = busy || !videos.color; $('syncDownBtn').disabled = busy || !videos.sync;
  if (!$('settingsNextBtn').hidden) $('settingsBtn').disabled = true; // 続けるかを選ぶまで、最初からにしない（記録が消えないように）
  $('progressBox').hidden = !work;
}
/** @param {any} job @param {(mb: any) => (key: string) => Promise<any>} createOpener */
async function run(job, createOpener) {
  const w = startExport({ job, createOpener, store, testing, onUpdate: s => { const p = progressText(s); $('bar').value = p.percent / 100; text('progressText', p.main + ' ' + p.sub + (s.stalled ? '（30 秒のあいだ進んでいません。待つか、中止を押してください）' : '')); } });
  work = w; draw();
  try { return await w.promise; } finally { work = null; draw(); }
}
/** @param {string} out @param {() => Promise<void>} fn */
async function only(out, fn) {
  if (busy) return;
  busy = true; draw();
  try { await fn(); } catch (e) { text(out, messageFor(codeOf(e))); } finally { busy = false; draw(); }
}
/** 表を作る。 @param {string} id @param {string[]} head @param {(string|number|null)[][]} rows */
function table(id, head, rows) {
  const line = (/** @type {string} */ tag, /** @type {any[]} */ cells) => { const tr = document.createElement('tr'); for (const c of cells) { const e = document.createElement(tag); e.textContent = c === null ? '—' : String(c); tr.append(e); } return tr; };
  $(id).replaceChildren(line('th', head), ...rows.map(r => line('td', r)));
}
/** A・B: 合成の材料を書き出して測る。 @param {'color'|'sync'} key @param {(mb: any, blob: Blob) => Promise<any>} measure @param {(m: any) => void} show */
const check = (key, measure, show) => only(key + 'Text', async () => {
  results[key] = null; delete videos[key]; $(key + 'Table').replaceChildren();
  text(key + 'Text', '書き出しています…');
  const r = await run(buildExportJob(checkPlaylist(key)), () => openCheckSource);
  if (!r.ok) { results[key] = { run: r }; text(key + 'Text', exportMessage(r.code)); return; }
  try {
    const blob = new Blob([await r.output.blob.arrayBuffer()], { type: 'video/mp4' });
    videos[key] = { blob, url: null };
    text(key + 'Text', '解読して測っています…');
    try { const m = await measure(await loadMediabunny(), blob); results[key] = { run: r, measured: m }; show(m); } catch (_) { results[key] = { run: r, error: 'MEASURE_FAILED' }; text(key + 'Text', '書き出しはできましたが、測れませんでした。'); }
  } finally { await r.output.remove(); }
});

$('colorBtn').addEventListener('click', () => { void check('color', measureColor, m => {
  text('colorText', '差の最大 ' + m.maxDiff + '・平均 ' + m.meanDiff + '（0〜255 の目盛り）');
  table('colorTable', ['板', '作った値', '読めた値', '差の最大'], m.patches.map((/** @type {any} */ p) => [p.name, p.made.join(' '), p.read.join(' '), p.maxDiff]));
}); });
$('syncBtn').addEventListener('click', () => { void check('sync', measureSync, m => {
  text('syncText', '音 − 光: 平均 ' + m.meanDiffMs + ' ms・最小 ' + m.minDiffMs + '・最大 ' + m.maxDiffMs + '（正なら音が遅い。光 ' + m.flashes + ' 回・音 ' + m.beeps + ' 回）');
  table('syncTable', ['作った時刻', '光', '音', '差（ms）'], m.pairs.map((/** @type {any} */ p) => [p.madeMs, p.flashMs, p.beepMs, p.diffMs]));
}); });
$('editBtn').addEventListener('click', () => { void only('editText', async () => {
  results.edit = null;
  text('editText', '今の編集を開いています…');
  const media = createMediaStore({ backend: createOpfsBackend(), storage: navigator.storage }), saved = await createEditStore({ backend: createIdbBackend(), newToken: newId }).load(CURRENT);
  const fail = (/** @type {string} */ code) => { results.edit = { code }; text('editText', messageFor(code)); };
  if (saved.status !== 'ok') { fail(saved.status === 'empty' ? 'SLOT_EMPTY' : 'SLOT_UNREADABLE'); return; }
  const { project } = saved.doc, p = await prepareOpen({ project, store: media, createMaterials: () => createMaterials({ store: media, inspect: async (/** @type {Blob} */ f) => inspectSource(await loadMediabunny(), f), inspectAudio: async (/** @type {Blob} */ f) => inspectAudioFile(await loadMediabunny(), f), newId, readAudio: async (/** @type {Blob} */ f, /** @type {number} */ originUs) => readAudioStreams(await loadMediabunny(), f, originUs) }) });
  if (!p.ok) { fail(p.code); return; }
  try {
    let playlist;
    try { playlist = anyProjectToPlaylist(project, { sourceKeyOf: a => a.id }); } catch (_) { fail('NO_CLIPS'); return; }
    if (playlist.textTracks) { fail('TEXT_NOT_ON_CHECK_PAGE'); return; } // このページではフォントを読まない
    const job = buildExportJob(playlist), unknownColor = usesUnknownColor(project, project.sequences.find((/** @type {any} */ s) => s.id === project.activeSequenceId).videoTracks.flatMap((/** @type {any} */ t) => t.clips));
    text('editText', planText(job));
    const r = await run(job, mb => mediaSourceOpener(mb, key => p.materials.fileOfAsset(key)));
    results.edit = { run: r, unknownColor };
    if (!r.ok) { text('editText', exportMessage(r.code)); return; }
    await r.output.remove();
    const s = r.stats;
    text('editText', '検査に合格。長さ ' + durationText(s.durationUs / 1e6) + 'を ' + durationText(s.elapsedMs / 1000) + 'で書き出した（実時間の ' + Math.round(s.durationUs / s.elapsedMs / 10) / 100 + ' 倍の速さ）・' + sizeText(s.bytes) + '。できた動画は消しました。');
  } finally { p.materials.clear(); }
}); });
const STATES = /** @type {Record<string, string>} */ ({ ok: '成功', unsupported: '使えない', failed: '失敗', cancelled: '中止' });
/** D の表。 @param {any[]} rows */
const showTrials = rows => table('settingsTable', ['設定', '結果', '速さ（実時間の倍率）', '検査', '大きさ'], rows.map(r => {
  const s = r.run ? r.run.stats : {}, v = s.verify;
  return [r.name, STATES[r.state] + (r.code ? '（' + r.code + '）' : ''), r.state === 'ok' ? Math.round(s.durationUs / s.elapsedMs / 10) / 100 : null, v ? (v.ok ? '合格 ' : '不合格 ' + v.problems.join(' ')) + (v.ok && v.video ? v.video.codec + ' ' + v.video.width + '×' + v.video.height + '・' + v.video.frames + ' コマ' : '') : null, s.bytes ? sizeText(s.bytes) : null];
}));
/** @type {ReturnType<typeof createTrialRunner>|null} */ let trial = null;
/** @param {boolean} on */
const askNext = on => { $('settingsNextBtn').hidden = $('settingsStopBtn').hidden = !on; };
const goTrials = () => only('settingsText', async () => {
  const t = trial;
  if (!t) return;
  askNext(false);
  const end = await t.go(), n = (/** @type {string} */ k) => t.rows.filter(r => r.state === k).length;
  const sum = '成功 ' + n('ok') + '・使えない ' + n('unsupported') + '・失敗 ' + n('failed') + '（' + t.rows.length + ' / ' + t.total + '）';
  askNext(end === 'failed' && t.left);
  text('settingsText', (end === 'failed' && t.left ? '「' + t.rows[t.rows.length - 1].name + '」で失敗したので止めました。画面が黒いなどの異常があれば、続けずに「JSON を保存」して報告してください。' : end === 'cancelled' ? '中止しました。' : '終わりました。') + sum);
});
$('settingsBtn').addEventListener('click', () => {
  if (busy) return;
  const t = trial = createTrialRunner({
    playlist: checkPlaylist('settings'), check: job => checkSettings(job, testing),
    run: async job => {
      const r = await run(job, () => openCheckSource);
      if (r.ok && !await r.output.remove()) return { ...r, ok: false, code: 'FAILED', cause: 'REMOVE' };
      return r;
    },
    onChange: (rows, now) => { showTrials(rows); if (now) text('settingsText', '試しています（' + (rows.length + 1) + ' / ' + t.total + '）: ' + now); }
  });
  results.settings = { rows: t.rows, total: t.total };
  void goTrials();
});
$('settingsNextBtn').addEventListener('click', () => { void goTrials(); });
$('settingsStopBtn').addEventListener('click', () => { askNext(false); draw(); text('settingsText', 'ここでやめました。「JSON を保存」で記録できます。'); });
$('cancelBtn').addEventListener('click', () => { if (work) { if (trial) trial.stop(); work.cancel(); } });
/** @param {string} key */
function download(key) {
  const v = videos[key];
  if (!v) return;
  if (!v.url) v.url = URL.createObjectURL(v.blob);
  const a = document.createElement('a'); a.href = v.url; a.download = 'vs03-check-' + key + '.mp4'; document.body.append(a); a.click(); a.remove();
}
$('colorDownBtn').addEventListener('click', () => download('color'));
$('syncDownBtn').addEventListener('click', () => download('sync'));
const report = () => buildCheckReport({ pageVersion: EXPORT_CHECK_VERSION, exportVersion: EXPORT_VERSION, userAgent: navigator.userAgent, createdAt: new Date().toISOString(), ...results });
$('saveBtn').addEventListener('click', () => {
  startJsonDownload({
    text: JSON.stringify(report(), null, 2), filename: 'vs03-export-check.json',
    resources: /** @type {any} */ ({ createObjectURL: (/** @type {Blob} */ b) => URL.createObjectURL(b), revokeObjectURL: (/** @type {string} */ u) => URL.revokeObjectURL(u), setTimeout: (/** @type {any} */ f, /** @type {number} */ ms) => setTimeout(f, ms) }),
    createAnchor: ({ url, filename }) => { const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); }
  });
});
window.addEventListener('pagehide', e => { if (!e.persisted && work) work.cancel(); });
void store.cleanUp();
draw();
text('moduleStatus', '準備ができました（' + EXPORT_CHECK_VERSION + '・' + EXPORT_VERSION + '）。');
// 試験（headless Chromium）用の窓口
/** @type {any} */ (window).__exportCheck = { report, setTesting: (/** @type {any} */ v) => { testing = v; } };
