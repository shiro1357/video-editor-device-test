// 画面。ボタンを押すまで動画は作らない（Mediabunny も読み込まない）。1 本ずつ作り、自動ではやり直さない。
import { APPS, BEST, buildReport, canMake, detectOs, DEVICES, errorInfo, FRAMES, HEIGHT, SQUARES, VARIANTS, WIDTH } from './core.js';
import { installGate } from './gate.js';
import { createKeep } from './keep.js';
import { makeVideo, pickConfig } from './make.js';
import { describeMark, readMarks } from './marks.js';
import { marksVsValues, measureVideo } from './measure.js';
import { drawPicture } from './picture.js';
import { createWaiter } from './wait.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const nav = /** @type {any} */ (navigator);
const os = detectOs({ userAgent: nav.userAgent, platform: nav.platform, uaDataPlatform: nav.userAgentData ? nav.userAgentData.platform : null, hasUaData: !!nav.userAgentData, maxTouchPoints: nav.maxTouchPoints });
/** @type {AbortController|null} */ let running = null;
let locked = false, hidden = 0;
// Mediabunny を読み込む前に、番人を置く
const gate = installGate(globalThis, () => running !== null && canMake(os));
const keep = createKeep(() => localStorage);
/** このページで出来た動画と、その数字（数字を消したら null。動画は残す）。 @type {Map<string, {blob: Blob, run: any}>} */
const mine = new Map();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') hidden++; });

const NOT_KEPT = 'このブラウザーに残せません。ページを閉じる前に JSON を保存してください。';
const say = (/** @type {string} */ t) => { $('status').textContent = t; };
const el = (/** @type {string} */ tag, /** @type {string} */ text = '') => { const e = document.createElement(tag); e.textContent = text; return /** @type {any} */ (e); };
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
/** 数字。このページの動画には、必ずこのページで測ったものを添える（ほかのタブのものと混ぜない）。 */
const runsNow = () => ({ ...keep.load().runs, ...Object.fromEntries([...mine].filter(([, m]) => m.run).map(([id, m]) => [id, m.run])) });
/** 画面の処理に順番をゆずる。 */
const pause = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(undefined); }; c.port2.postMessage(0); });

function report() {
  const k = keep.load();
  return buildReport({
    os, exportedAt: new Date().toISOString(), runs: runsNow(), answers: k.answers,
    env: { userAgent: nav.userAgent, platform: nav.platform, maxTouchPoints: nav.maxTouchPoints, screen: { width: screen.width, height: screen.height, pixelRatio: devicePixelRatio }, wideColorScreen: matchMedia('(color-gamut: p3)').matches }
  });
}
const showJson = () => { $('json').textContent = JSON.stringify(report(), null, 1); };

function download(/** @type {Blob} */ blob, /** @type {string} */ name) {
  const a = el('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function table(/** @type {[string, any][]} */ rows) {
  const t = el('table');
  for (const [k, v] of rows) { const tr = t.insertRow(); tr.append(el('th', k)); tr.insertCell().textContent = v === null || v === undefined ? '—' : String(v); }
  return t;
}
const MATCH = /** @type {Record<string, string>} */ ({ match: '合っている', mismatch: '合っていない', 'marks-differ': '2 つの印が食い違っている', 'decoder-converted': '分からない（この端末の解読器が範囲を変えて返した）', unknown: '分からない' });
const RANGE = /** @type {Record<string, string>} */ ({ limited: '限定（16〜235）', full: 'フル（0〜255）', unknown: '分からない' });
function showVideos() {
  const runs = runsNow(), out = [];
  for (const v of VARIANTS) {
    const r = runs[v.id], blob = mine.get(v.id)?.blob;
    if (!r && !blob) continue;
    const box = el('section'); box.append(el('h3', v.label));
    if (blob) { const b = el('button', v.id + ' をダウンロード'); b.type = 'button'; b.dataset.download = v.id; b.addEventListener('click', () => download(blob, v.file)); box.append(b); } else box.append(el('p', '動画はもうこのページにありません（数字だけ残っています）。ダウンロードしていなければ、作り直してください。'));
    if (!r) { out.push(box); continue; } // 数字を消したあとも、動画はダウンロードできる
    const p = r.made.perFrameMs, d = r.decoded, mark = (/** @type {string} */ k) => (r.marks ? describeMark(r.marks[k]) : '読めていない');
    box.append(table([
      ['作った時間', (r.made.totalMs / 1000).toFixed(1) + ' 秒（' + r.made.frames + ' コマ）'],
      ['1 コマの変換の時間（平均）', p.convert ? p.extraMean + ' ミリ秒（画素を読む ' + p.readPixels.mean + '・変える ' + p.convert.mean + '・コマにする ' + p.createFrame.mean + '）' : '変換なし（コマにする ' + p.createFrame.mean + ' ミリ秒）'],
      ['印（入れ物 colr）', mark('colr')], ['印（映像 SPS）', mark('sps')],
      ['解読した中の値', d ? RANGE[d.range] : '確かめていない'],
      ['印と中の値', MATCH[r.marksVsValues] || '確かめていない'],
      ['解読した色の差', d ? '最大 ' + d.maxDiff + '・平均 ' + d.meanDiff + '（0〜255 のうち）' : r.measureError ? '確かめられなかった（' + r.measureError.code + '：' + r.measureError.message + '）' : '確かめていない']
    ]));
    out.push(box);
  }
  $('videos').replaceChildren(...out);
}
function refresh() {
  const can = canMake(os);
  $('make').disabled = !can || running !== null || locked;
  $('cancel').disabled = running === null;
  $('clear').disabled = running !== null;
  showVideos(); showJson();
}

async function run() {
  if (!canMake(os) || running || locked) return;
  const ctl = new AbortController(); running = ctl; $('alert').hidden = true; refresh();
  const waiter = createWaiter({ signal: ctl.signal, hiddenCount: () => hidden, isHidden: () => document.visibilityState === 'hidden' }), canvas = document.createElement('canvas'), now = () => performance.now();
  canvas.width = WIDTH; canvas.height = HEIGHT;
  /** @type {string[]} */ const unchecked = [];
  let at = '準備';
  try {
    say('準備しています…');
    const mb = await waiter.within(import('../vendor/mediabunny.min.mjs')), config = await pickConfig(globalThis, waiter);
    for (const variant of VARIANTS) {
      at = variant.id;
      const hiddenBefore = hidden, state = (/** @type {number} */ k) => { if (k % 10 === 0) say(variant.id + ' を作っています… ' + Math.round(k / FRAMES * 100) + ' %'); };
      const { blob, made } = await makeVideo({ variant, config, mb, api: globalThis, canvas, waiter, now, pause, onProgress: state });
      // 確かめる途中で止まっても、出来た動画はダウンロードできるように、先に置く
      const run = /** @type {any} */ ({ id: variant.id, label: variant.label, requested: variant.colorSpace, madeAt: new Date().toISOString(), hiddenWhileMaking: hidden - hiddenBefore, made, marks: null, decoded: null, marksVsValues: null, measureError: null });
      mine.set(variant.id, { blob, run }); showVideos();
      say(variant.id + ' を確かめています…');
      try {
        run.marks = readMarks(await waiter.within(blob.arrayBuffer()));
        run.decoded = await measureVideo({ mb, blob, canvas, waiter });
        run.marksVsValues = marksVsValues(run.marks, run.decoded.range, run.decoded.color && run.decoded.color.fullRange);
      } catch (e) {
        run.measureError = errorInfo(e);
        if (['CANCELLED', 'TIMEOUT'].includes(run.measureError.code)) throw e; // 応答が無いときは、続けない
        unchecked.push(variant.id); gate.closeAll();
      } finally {
        if (!keep.run(run)) $('saveMsg').textContent = NOT_KEPT;
        showVideos();
      }
    }
    say('3 本できました。1 本ずつダウンロードしてください。' + (unchecked.length ? '（' + unchecked.join('・') + ' は、このページでは確かめられませんでした。見比べには使えます）' : ''));
  } catch (e) {
    const i = errorInfo(e);
    if (i.code === 'CANCELLED') say('中止しました。できた分は下にあります。');
    else {
      locked = true; // 異常のあとは、ページを開き直すまで作らせない
      say(at + ' で止まりました。');
      $('alert').textContent = at + ' で止まりました（' + i.code + '：' + i.message + '）。できた分を先にダウンロードしてください。自動ではやり直しません。もう一度作るには、ページを開き直してください。';
      $('alert').hidden = false;
    }
  } finally {
    gate.closeAll(); canvas.width = canvas.height = 0; running = null; refresh();
  }
}

/** 選ぶ欄。 @param {string} key @param {string} label @param {readonly (readonly string[])[]} options */
function field(key, label, options) {
  const l = el('label', label), s = el('select'); s.dataset.key = key; s.append(new Option('—', ''));
  for (const [v, t] of options) s.append(new Option(t, v));
  s.value = keep.load().answers[key] || '';
  s.addEventListener('change', () => { if (!keep.answer(key, s.value)) $('saveMsg').textContent = NOT_KEPT; showJson(); });
  l.append(s); return l;
}
function showForm() {
  const counts = Array.from({ length: SQUARES + 1 }, (_, i) => [String(i), String(i)]), mine = os === 'windows' ? 'Windows' : 'iPad';
  $('sampleForm').replaceChildren(field('device', 'この端末', DEVICES), field('sample.' + mine, '見本で見えた四角の数', counts));
  // 今の端末の欄を先に出す
  const list = [...APPS].sort((a, b) => Number(b[1] === mine) - Number(a[1] === mine));
  $('answers').replaceChildren(...list.map(([k, device, app]) => {
    const f = el('fieldset'); f.append(el('legend', device + '：' + app), ...VARIANTS.map(v => field(k + '.' + v.id, v.id, counts)), field(k + '.best', '見本といちばん同じ', BEST)); return f;
  }));
}

$('make').addEventListener('click', run);
$('cancel').addEventListener('click', () => { if (running) running.abort(); });
$('save').addEventListener('click', () => { download(new Blob([JSON.stringify(report(), null, 1)], { type: 'application/json' }), 'vs18-color-range-probe-' + os + '-' + stamp() + '.json'); $('saveMsg').textContent = '保存を始めました。端末の「ダウンロード」を確かめてください。'; });
$('copy').addEventListener('click', async () => { try { await nav.clipboard.writeText(JSON.stringify(report(), null, 1)); $('saveMsg').textContent = 'コピーしました。'; } catch (_) { $('saveMsg').textContent = 'コピーできませんでした。「JSON を保存」を使ってください。'; } });
$('clear').addEventListener('click', () => { if (!confirm('入れた結果と数字を、このブラウザーから消します。元に戻せません。よいですか？（このページの動画と、ダウンロードしたファイルは消えません）')) return; keep.clear(); for (const m of mine.values()) m.run = null; showForm(); refresh(); $('saveMsg').textContent = '消しました。'; });
addEventListener('storage', () => { if (!running) { showForm(); refresh(); } });

{
  const c = $('sample'); drawPicture(c.getContext('2d', { alpha: false }), '見本', FRAMES - 1);
  $('blocked').hidden = canMake(os);
  $('blocked').textContent = os === 'windows' ? 'Windows では動画を作りません（安全のため）。iPad で作った 3 本を、ふつうの再生アプリで開いて見比べてください。' : 'iPad だと確かめられないので、動画は作れません。';
  showForm(); refresh();
  say(canMake(os) ? '「3 本作る」を押すと始まります。' : 'ここでは動画を作れません。見本と入力欄は使えます。');
}
