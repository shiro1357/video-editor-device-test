// 画面。選ぶまで何もしない。1 本ずつ、ボタンを押したときだけ測る。
import { buildReport, canMeasure, detectOs, DEVICES, errorInfo, MAX_VIDEOS } from './core.js';
import { installGate } from './gate.js';
import { LOCKING, measure } from './measure.js';
import { headline, readInfo } from './media.js';
import { createStore } from './store.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const nav = /** @type {any} */ (navigator), createdAt = new Date().toISOString();
const os = detectOs({ userAgent: nav.userAgent, platform: nav.platform, uaDataPlatform: nav.userAgentData ? nav.userAgentData.platform : null, maxTouchPoints: nav.maxTouchPoints });
/** 測った動画。file・name は画面の中だけで使い、JSON には入れない。 @type {any[]} */
const videos = [];
/** @type {any} */ let mb = null;
/** @type {any} */ let picked = null;
/** @type {AbortController|null} */ let running = null;
let reading = 0, locked = false;
const device = () => { const r = /** @type {any} */ (document.querySelector('input[name=device]:checked')); return r ? r.value : null; };
const from = () => { const r = /** @type {any} */ (document.querySelector('input[name=from]:checked')); return r ? r.value : null; };
const allowed = () => canMeasure(os, device()).ok;
// Mediabunny を読み込む前に、番人を置く
const gate = installGate(globalThis, () => running !== null && allowed());
const store = createStore(nav);

const REASONS = /** @type {Record<string, string>} */ ({
  'windows-blocked': 'Windows では、動画の情報を読むだけです。解読・シーク・書き出しはしません（安全のため）。',
  'os-not-ipad': 'iPad だと確かめられないので、動画の情報を読むだけです。解読・シーク・書き出しはしません。',
  'device-not-selected': '端末を選んでください。', 'device-not-ipad': 'iPad 以外では、動画の情報を読むだけです。'
});

function report() {
  const list = [...videos, ...(picked && picked.info && !picked.run ? [picked] : [])];
  return buildReport({
    device: device(), os, createdAt, exportedAt: new Date().toISOString(), names: list.map(v => v.name),
    env: { userAgent: nav.userAgent, platform: nav.platform, maxTouchPoints: nav.maxTouchPoints, secureContext: globalThis.isSecureContext, screen: { width: screen.width, height: screen.height, pixelRatio: devicePixelRatio }, api: { VideoDecoder: 'VideoDecoder' in globalThis, VideoEncoder: 'VideoEncoder' in globalThis, AudioDecoder: 'AudioDecoder' in globalThis, AudioEncoder: 'AudioEncoder' in globalThis } },
    videos: list.map(v => ({ pickedFrom: v.pickedFrom || (v === picked ? from() : null), sizeBytes: v.file.size, info: v.info, run: v.run }))
  });
}

function refresh() {
  const can = canMeasure(os, device()), busy = running !== null, full = videos.length >= MAX_VIDEOS;
  $('blocked').hidden = can.ok || can.reason === 'device-not-selected';
  $('blocked').textContent = can.ok ? '' : REASONS[/** @type {string} */ (can.reason)];
  const ready = !!(picked && picked.info && picked.info.video && !picked.run);
  $('run').disabled = !(mb && can.ok && ready && from() && !busy && !locked && !full);
  $('cancel').disabled = !busy;
  $('file').disabled = busy || !mb || full || locked;
  $('fileLabel').classList.toggle('off', $('file').disabled);
  for (const r of document.querySelectorAll('input[name=device],input[name=from]')) /** @type {any} */ (r).disabled = busy;
  $('fromBox').hidden = !ready;
  const have = videos.length > 0 || !!(picked && picked.info);
  $('save').disabled = $('copy').disabled = !have; // 測っている途中でも、終わった分は保存できる
  $('clear').disabled = busy || !videos.length;
  $('json').textContent = have ? JSON.stringify(report(), null, 1) : '';
}
const say = (/** @type {string} */ t) => { $('status').textContent = t; };

/** @param {[string, any][]} rows */
function table(rows) {
  const t = document.createElement('table');
  for (const [k, v] of rows) { const tr = t.insertRow(), th = document.createElement('th'); th.textContent = k; tr.append(th); tr.insertCell().textContent = v === null || v === undefined || v === '' ? '—' : String(v); }
  return t;
}
const edits = (/** @type {any} */ e) => (!e ? '—' : e.present ? 'あり（' + e.count + ' 件）' : 'なし');
function infoRows(/** @type {any} */ i) {
  const v = i.video, a = i.audio, t = v && v.timing, c = v && v.color.colr;
  /** @type {[string, any][]} */ const rows = [['入れ物', i.container ? i.container.kind + '（' + (i.container.majorBrand ?? 'ftyp なし') + '）' + (i.container.fragmented ? '・断片化' : '') : null]];
  if (v) rows.push(['映像のコーデック', (v.codecString || '不明') + '（' + (v.sampleEntry || '—') + '）'], ['回転', v.rotationClockwise + '°'], ['長さ', v.endSec + ' 秒'],
    ['コマの速さ・間隔', t && t.intervals ? '平均 ' + t.averageFps + ' fps・' + (t.uniform ? '一定' : t.nearlyUniform ? 'ほぼ一定' : 'ばらつきあり') + '（' + t.intervals.min + '〜' + t.intervals.max + ' ms）' : null],
    ['色の情報', c ? [c.type, c.primaries, c.transfer, c.matrix].join(' / ') : 'なし'], ['ビット深度（HEVC）', v.hevc && v.hevc.bitDepthLuma], ['映像の編集リスト', edits(v.editList)]);
  rows.push(['音', a ? (a.codecString || a.sampleEntry) + '・' + a.channels + ' ch・' + a.sampleRate + ' Hz（' + i.audioTrackCount + ' 本）' : 'なし']);
  for (const e of i.errors) rows.push(['読めなかった所', e.message]);
  return rows;
}
const ms = (/** @type {any} */ s) => (s && s.count ? '中央 ' + s.median + ' ／ 95% ' + s.p95 + ' ／ 最大 ' + s.max + ' ms' : null);
function runRows(/** @type {any} */ r) {
  const s = r.steps, OUT = /** @type {Record<string, string>} */ ({ finished: '最後まで測った', cancelled: '中止した', stopped: '途中で止まった', error: 'エラーで止まった' });
  /** @type {[string, any][]} */ const rows = [['結果', OUT[r.outcome] + (r.stopCode ? '（' + r.stopCode + '・' + r.stoppedAt + '）' : '') + '・' + (r.elapsedMs / 1000).toFixed(1) + ' 秒']];
  const cut = (/** @type {any} */ x) => (x.truncated ? '（時間の上限で打ち切り）' : '');
  if (r.range) rows.push(['測った範囲', r.range.beginSec + '〜' + r.range.endSec + ' 秒' + (r.range.editList === 'first-only' ? '（編集リストが複雑で、切り詰めた所を含むかもしれない）' : r.range.endSec < r.range.containerEndSec - 0.1 ? '（切り詰めた見える範囲だけ）' : '')]);
  if (s.support) rows.push(['解読できるか（問い合わせ）', s.support.videoDecoder === true ? 'できると回答' : s.support.videoDecoder === false ? 'できないと回答' : '答えがエラー']);
  if (s.frames) rows.push(['最初・真ん中・最後', s.frames.map((/** @type {any} */ f) => (f.gotSec === null || f.gotSec === undefined ? '出ない' : f.timeMatches ? '時刻一致' : '時刻ずれ')).join(' ／ ')]);
  if (s.seek) rows.push(['シーク' + cut(s.seek), ms(s.seek.ms && s.seek.ms.all)], ['シークの時刻が合った数', s.seek.timesMatched + ' / ' + s.seek.rows.length]);
  if (s.decode) rows.push(['続けて解読' + cut(s.decode), '実時間の ' + s.decode.realtimeRatio + ' 倍・落ちたコマ ' + s.decode.frames.missing + ' / ' + s.decode.frames.expected]);
  if (s.export) {
    const x = s.export;
    rows.push(['書き出し' + cut(x), x.skipped ? 'できない（' + x.skipped + '）' : x.totalSpeed ? '実時間の ' + x.totalSpeed.realtimeRatio + ' 倍・音: ' + (x.audio.included ? 'あり' : 'なし（' + x.audio.reason + '）') : '途中で止まった']);
    if (x.reopened) rows.push(['開き直し', x.reopened.video ? x.reopened.video.frames + ' / ' + x.reopened.expectedFrames + ' コマ・' + x.reopened.video.durationSec + ' 秒' : '映像が無い']);
  }
  if (s.alternate) rows.push(['交互に（読み手 1・2 の時刻ずれ）' + cut(s.alternate), s.alternate.readers.map((/** @type {any} */ x) => x.mismatched + ' / ' + x.frames).join(' ／ ')]);
  if (s.hdr && s.hdr.points) rows.push(['canvas の色の値（HDR）', s.hdr.points.map((/** @type {any} */ p) => p.rgb.join(',')).join(' ／ ')]);
  return rows;
}

/** @param {Blob} blob @param {string} name */
function download(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 600000); // 保存の確認の画面を長く開いていても失敗しないように、しばらく残す
}
function showResult(/** @type {any} */ v, /** @type {number} */ n) {
  const box = document.createElement('section'), h = document.createElement('h3');
  h.textContent = n + ' 本目: ' + headline(v.info);
  box.append(h, table(runRows(v.run)));
  if (v.output) {
    const b = document.createElement('button'), m = document.createElement('span');
    b.type = 'button'; b.textContent = '書き出した動画をダウンロード'; b.dataset.output = String(n);
    b.addEventListener('click', async () => {
      try { if (!v.output) throw new Error('消した'); await v.output.slice(0, 1).arrayBuffer(); download(v.output, 'hevc-probe-' + n + '.mp4'); } catch (_) { m.textContent = 'もうありません（消したあとです）。'; }
    });
    box.append(b, m);
  }
  $('results').append(box);
}

async function onPick() {
  const file = $('file').files[0];
  if (!file || running) return;
  const turn = ++reading;
  picked = null;
  for (const r of document.querySelectorAll('input[name=from]')) /** @type {any} */ (r).checked = false;
  $('headline').textContent = ''; $('infoTable').replaceChildren(); refresh();
  say('動画の情報を読んでいます…');
  /** @type {any} */ const p = { file, name: file.name, info: null, run: null, output: null, pickedFrom: null };
  try { p.info = await readInfo(mb, file, [file.name]); } catch (e) { p.info = { container: null, video: null, audio: null, audioTrackCount: null, hdr: null, errors: [{ at: 'open', ...errorInfo(e, [file.name]) }] }; }
  if (turn !== reading) return; // 読んでいる間に、別の動画が選ばれた
  picked = p;
  $('headline').textContent = headline(p.info);
  $('infoTable').replaceChildren(table(infoRows(p.info)));
  say(!p.info.video ? '映像を読めませんでした。' : allowed() ? '情報を読みました。「写真」か「ファイル」を選ぶと、測れます。' : '情報を読みました。');
  refresh();
}

/** 測っている間だけ、画面を消さない（断られても続ける）。 */
async function keepAwake() {
  try { const l = await nav.wakeLock.request('screen'); return () => l.release().catch(() => {}); } catch (_) { return () => {}; }
}

async function onRun() {
  if (running || locked || !picked || picked.run || !picked.info || !picked.info.video || !from() || !allowed() || videos.length >= MAX_VIDEOS) return;
  const v = picked, ctl = new AbortController(), testing = /** @type {any} */ (globalThis).__hevcProbeTesting || {};
  running = ctl; v.pickedFrom = from();
  $('alert').hidden = true; refresh();
  let hidden = document.visibilityState === 'hidden' ? 1 : 0;
  const onHide = () => { if (document.visibilityState === 'hidden') hidden++; };
  document.addEventListener('visibilitychange', onHide);
  let letSleep = () => {};
  try {
    if (!(await store.take())) { say('ほかのタブでこのページが開いています。そちらを閉じてから、もう一度押してください。'); return; }
    letSleep = await keepAwake();
    const n = videos.length + 1;
    const r = await measure({ mb, gate, file: v.file, info: v.info, names: [v.name], signal: ctl.signal, store, outputName: 'out-' + n + '.mp4', waitMs: testing.waitMs, budget: testing.budget, testing, onStep: (_, label, detail) => say('測っています: ' + label + (detail ? '（' + detail + '）' : '')) });
    r.run.hiddenCount = hidden;
    v.run = r.run; v.output = r.output; videos.push(v);
    showResult(v, n);
    if (LOCKING.includes(r.run.stopCode)) locked = true;
    if (r.run.outcome === 'stopped' || r.run.outcome === 'error') {
      const quiet = ['DECODE_UNSUPPORTED', 'NO_DECODER_CONFIG', 'NO_WEBCODECS'].includes(r.run.stopCode);
      $('alert').hidden = false;
      $('alert').textContent = quiet ? 'この動画は、このブラウザーでは解読できないという答えでした。この結果も役に立ちます。JSON を保存してください。'
        : '途中で止まりました。自動ではやり直しません。黒い画面・固まり・動作の異常があれば、この動画をもう一度測らずに、JSON を保存してからページを閉じてください。' + (locked ? 'このページでは、もう測れません（開き直すと測れます）。' : '');
    }
    say(r.run.outcome === 'finished' ? n + ' 本目が終わりました。' + '先に JSON を保存してください（ページが閉じると数字は消えます）。' + (videos.length < MAX_VIDEOS ? '続けて別の動画も測れます。' : '') : r.run.outcome === 'cancelled' ? '中止しました。' : '途中で止まりました。');
  } catch (e) { say('測れませんでした: ' + errorInfo(e, [v.name]).message); } finally {
    letSleep();
    document.removeEventListener('visibilitychange', onHide);
    running = null; refresh();
  }
}

for (const [value, label] of DEVICES) {
  const l = document.createElement('label'), r = document.createElement('input');
  r.type = 'radio'; r.name = 'device'; r.value = value; r.addEventListener('change', refresh); l.append(r, label); $('devices').append(l);
}
$('file').addEventListener('click', () => { $('file').value = ''; }); // 同じ動画をもう一度選べるようにする
$('file').addEventListener('change', () => { void onPick(); });
for (const r of document.querySelectorAll('input[name=from]')) r.addEventListener('change', refresh);
$('run').addEventListener('click', () => { void onRun(); });
$('cancel').addEventListener('click', () => { if (running) { running.abort(); say('中止しています…'); } });
$('save').addEventListener('click', () => { download(new Blob([JSON.stringify(report(), null, 1)], { type: 'application/json' }), 'hevc-probe-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.json'); $('saveMsg').textContent = '保存を始めました。「ファイル」アプリのダウンロードを確かめてください。'; });
$('copy').addEventListener('click', async () => { try { await nav.clipboard.writeText(JSON.stringify(report(), null, 1)); $('saveMsg').textContent = 'コピーしました。'; } catch (_) { $('saveMsg').textContent = 'コピーできませんでした。「JSON を保存」を使ってください。'; } });
$('clear').addEventListener('click', async () => { const { left } = await store.clear(); if (!left) for (const v of videos) v.output = null; $('saveMsg').textContent = left ? '消せないものが ' + left + ' 本あります。ページを開き直すと、もう一度消します。' : '書き出した動画を、このページの置き場から消しました。'; refresh(); });
// ページを離れるとき: 測定を止め、解読器を閉じる
addEventListener('pagehide', () => { if (running) running.abort(); gate.closeAll(); });

refresh();
try {
  mb = await import('../vendor/mediabunny.min.mjs');
  // 前に開いたときの出力が残っていれば消す（ほかのタブが使っていれば何もしない）
  if (await store.take()) await store.clear();
  say('端末と動画を選んでください。');
} catch (e) { say('準備できませんでした: ' + errorInfo(e).message); }
refresh();
