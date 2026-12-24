// 文字の確認ページ（VS-16）の画面。表示は textContent だけ（HTML として挿入しない）。外部へ接続しない。
// 入れた文は、この画面の中だけで使う。記録（JSON）は許可リスト方式（report.js）。
import { createTextFont, createTextRenderer, DEFAULT_STYLE, DEFAULT_TRANSFORM, findMissingGlyphs, FONT_ID, textBox, validateTextClip } from '../overlay/index.js';
import { startJsonDownload } from '../preview/save-json.js';
import { buildTextReport } from './report.js';
import { SAMPLES, SHAPES, targetSize } from './samples.js';
import { TEXT_CHECK_VERSION } from './version.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const checked = (/** @type {string} */ name) => { const r = /** @type {any} */ (document.querySelector('input[name="' + name + '"]:checked')); return r ? r.value : null; };
const COLORS = { '#ffffff': '白', '#000000': '黒', '#ffe100': '黄', '#ff3b30': '赤', '#1e6fff': '青', '#00a651': '緑' };
const JUDGES = { shape: '字の形', outline: '縁取り', position: '位置（真ん中・上下の並び）' };
const JUDGE_LABEL = { ok: 'おかしくない', bad: 'おかしい', unknown: '分からない' };
const FIRST_RUNS = 5, REUSE_RUNS = 60;

const font = createTextFont({ FontFace: window.FontFace, fonts: document.fonts });
/** @param {number} width @param {number} height */
const createCanvas = (width, height) => { const c = document.createElement('canvas'); c.width = width; c.height = height; return c; };
const renderer = createTextRenderer({ font, createCanvas });
/** @type {any} */ const fontInfo = { fontId: FONT_ID, ready: false, errorCode: null, loadMs: null, online: null };
/** @type {any[]} */ let measurements = [];
/** @type {string|null} */ let problemCode = null;
let composing = false;

const shape = () => /** @type {keyof typeof SHAPES} */ (checked('shape'));
const target = () => targetSize(shape(), checked('target'));

/** @param {string} text @returns {import('../overlay/validate-text.js').TextClip} */
const clipOf = text => ({
  kind: 'text', id: 'check', timelineStartUs: 0, timelineEndUs: 3000000, text,
  style: {
    ...DEFAULT_STYLE, fontSizePx: Number($('fontSizeInput').value), lineHeight: Number($('lineHeightInput').value), strokeWidthPx: Number($('strokeInput').value),
    color: $('colorInput').value, strokeColor: $('strokeColorInput').value, align: $('alignInput').value
  },
  transform: { ...DEFAULT_TRANSFORM, positionX: Number($('xInput').value), positionY: Number($('yInput').value) }
});

/** 動画のかわりの背景（明るい所と暗い所があり、縁取りが見やすいもの）。 @param {CanvasRenderingContext2D} g @param {{width: number, height: number}} t */
function drawBackground(g, t) {
  const b = g.createLinearGradient(0, 0, t.width, t.height);
  b.addColorStop(0, '#16324f'); b.addColorStop(0.5, '#7fa7c4'); b.addColorStop(1, '#f1e3c6');
  g.fillStyle = b; g.fillRect(0, 0, t.width, t.height);
  // 画面の真ん中の線（位置を見るため）
  g.fillStyle = 'rgba(255, 255, 255, 0.35)';
  const w = Math.max(1, Math.round(Math.min(t.width, t.height) / 540));
  g.fillRect(Math.round((t.width - w) / 2), 0, w, t.height); g.fillRect(0, Math.round((t.height - w) / 2), t.width, w);
}

/** @param {string|null} code @param {string} [message] */
function setProblem(code, message) { problemCode = code; $('problem').hidden = !code; $('problem').textContent = message || ''; }

function redraw() {
  $('xOut').textContent = $('xInput').value; $('yOut').textContent = $('yInput').value;
  $('fontSizeOut').textContent = $('fontSizeInput').value; $('lineHeightOut').textContent = $('lineHeightInput').value; $('strokeOut').textContent = $('strokeInput').value;
  const t = target(), edit = SHAPES[shape()], canvas = $('screen');
  if (canvas.width !== t.width) canvas.width = t.width;
  if (canvas.height !== t.height) canvas.height = t.height;
  const g = canvas.getContext('2d', { alpha: false });
  drawBackground(g, t);
  $('sizeText').textContent = '描いている大きさ ' + t.width + '×' + t.height;
  if (!fontInfo.ready) return;
  const clip = clipOf($('textInput').value);
  const check = validateTextClip(clip);
  if (!check.valid) { setProblem(check.errors[0].code, check.errors[0].message); return; }
  const missing = findMissingGlyphs(clip.text);
  if (missing.length) { setProblem('GLYPH_MISSING', '入っていない字があるので描けません: ' + missing.join(' ')); return; }
  try { renderer.draw(g, t, edit, [clip]); } catch (e) {
    setProblem(e && typeof e === 'object' && 'code' in e ? String(e.code) : 'ERROR', '描けませんでした: ' + (e instanceof Error ? e.message : String(e))); return;
  }
  setProblem(null);
  const b = textBox(clip, edit), s = clip.style.strokeWidthPx; // 縁取りの分も数える
  if (b.x < s || b.y < s || b.x + b.width > edit.width - s || b.y + b.height > edit.height - s) $('sizeText').textContent += '・文字が画面からはみ出しています（自動では折り返しません）';
}

/** 縦の位置（画面の高さに対する割合。中央が 0）。 @param {number} ratio */
function moveTo(ratio) { $('xInput').value = '0'; $('yInput').value = String(Math.round(SHAPES[shape()].height * ratio)); redraw(); }

async function measure() {
  $('measureBtn').disabled = true; $('measureStatus').textContent = '測っています…';
  const t = target(), edit = SHAPES[shape()];
  const canvas = createCanvas(t.width, t.height);
  const own = createTextRenderer({ font, createCanvas });
  const base = clipOf(SAMPLES[0].text); // 測っている途中でつまみを動かしても、条件を変えない
  /** @type {any[]} */ const result = [];
  try {
    const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { alpha: false }));
    // 描き終わるまでを測るため、最後に 1 画素だけ読み戻す
    const timed = (/** @type {number} */ runs, /** @type {() => void} */ f) => {
      const t0 = performance.now();
      for (let i = 0; i < runs; i++) f();
      g.getImageData(0, 0, 1, 1);
      return Math.round((performance.now() - t0) / runs * 1000) / 1000;
    };
    for (const s of SAMPLES) {
      await new Promise(r => setTimeout(r, 0)); // 画面を固めない
      const clip = { ...base, text: s.text }, draw = () => own.draw(g, t, edit, [clip]);
      const firstDrawMs = timed(FIRST_RUNS, () => { own.clear(); draw(); });
      const reuseDrawMs = timed(REUSE_RUNS, draw);
      result.push({ sample: s.id, textLength: [...s.text].length, target: t, fontSizePx: base.style.fontSizePx, strokeWidthPx: base.style.strokeWidthPx, lineHeight: base.style.lineHeight, position: { x: base.transform.positionX, y: base.transform.positionY }, firstDrawMs, firstRuns: FIRST_RUNS, reuseDrawMs, reuseRuns: REUSE_RUNS });
    }
    measurements = [...measurements, ...result].slice(-100);
    $('measureStatus').textContent = '測りました（' + t.width + '×' + t.height + '）。1 回あたりの時間です。';
    $('measureList').replaceChildren(...result.map(m => {
      const li = document.createElement('li');
      li.textContent = /** @type {any} */ (SAMPLES.find(s => s.id === m.sample)).label + ': 初めて ' + m.firstDrawMs + ' ミリ秒・2 回目から ' + m.reuseDrawMs + ' ミリ秒';
      return li;
    }));
  } catch (e) { $('measureStatus').textContent = '測れませんでした: ' + (e instanceof Error ? e.message : String(e)); } finally {
    own.dispose(); canvas.width = 0; canvas.height = 0; $('measureBtn').disabled = false;
  }
}

function report() {
  const clip = clipOf($('textInput').value), sample = SAMPLES.find(s => s.text === clip.text);
  return buildTextReport({
    pageVersion: TEXT_CHECK_VERSION, device: checked('device'), userAgent: navigator.userAgent, createdAt: new Date().toISOString(), font: fontInfo,
    sample: sample ? sample.id : 'custom', textLength: [...clip.text].length, lineCount: clip.text.split('\n').length, missingGlyphCount: findMissingGlyphs(clip.text).length,
    edit: SHAPES[shape()], target: target(), problemCode, style: clip.style, position: { x: clip.transform.positionX, y: clip.transform.positionY }, measurements,
    judgments: Object.fromEntries(Object.keys(JUDGES).map(k => [k, checked('judge-' + k)]))
  }, SAMPLES.map(s => s.id));
}
function onSave() {
  startJsonDownload({
    text: JSON.stringify(report(), null, 2), filename: 'vs16-text-check-' + (checked('device') || 'unknown') + '.json',
    resources: /** @type {any} */ ({ createObjectURL: (/** @type {Blob} */ b) => URL.createObjectURL(b), revokeObjectURL: (/** @type {string} */ u) => URL.revokeObjectURL(u), setTimeout: (/** @type {any} */ f, /** @type {number} */ ms) => setTimeout(f, ms) }),
    createAnchor: ({ url, filename }) => { const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); }
  });
}
async function onCopy() {
  const text = JSON.stringify(report(), null, 2);
  try { await navigator.clipboard.writeText(text); $('copyStatus').textContent = 'コピーしました。'; } catch (_) {
    const ta = $('copyArea'); ta.hidden = false; ta.value = text; ta.focus(); ta.select();
    $('copyStatus').textContent = '自動でコピーできませんでした。下の欄を選んでコピーしてください。';
  }
}

// ---- 画面を作る・つなぐ ----
/** @param {string} name @param {string} value @param {string} label @param {boolean} on */
function radio(name, value, label, on) {
  const l = document.createElement('label'), i = document.createElement('input');
  l.className = 'choice'; i.type = 'radio'; i.name = name; i.value = value; i.checked = on;
  l.append(i, ' ' + label);
  return l;
}
$('sampleChoices').append(...SAMPLES.map((s, i) => radio('sample', s.id, s.label, i === 0)));
$('sampleChoices').addEventListener('change', () => { $('textInput').value = /** @type {any} */ (SAMPLES.find(s => s.id === checked('sample'))).text; redraw(); });
$('textInput').value = SAMPLES[0].text;
for (const [id, first] of [['colorInput', DEFAULT_STYLE.color], ['strokeColorInput', DEFAULT_STYLE.strokeColor]]) {
  $(id).append(...Object.entries(COLORS).map(([v, label]) => new Option(label, v, v === first, v === first)));
}
for (const [k, label] of Object.entries(JUDGES)) {
  const f = document.createElement('fieldset'), lg = document.createElement('legend'), d = document.createElement('div');
  lg.textContent = label; d.className = 'choices';
  d.append(...Object.entries(JUDGE_LABEL).map(([v, l]) => radio('judge-' + k, v, l, false)));
  f.append(lg, d); $('judges').append(f);
}
// 日本語の変換の途中では描き直さない（変換が終わったら描く）
$('textInput').addEventListener('compositionstart', () => { composing = true; });
function onText() {
  const s = SAMPLES.find(x => x.text === $('textInput').value);
  for (const r of /** @type {any} */ (document.querySelectorAll('input[name="sample"]'))) r.checked = !!s && r.value === s.id;
  redraw();
}
$('textInput').addEventListener('compositionend', () => { composing = false; onText(); });
$('textInput').addEventListener('input', () => { if (!composing) onText(); });
for (const id of ['xInput', 'yInput', 'fontSizeInput', 'lineHeightInput', 'strokeInput', 'colorInput', 'strokeColorInput', 'alignInput']) $(id).addEventListener('input', redraw);
for (const r of document.querySelectorAll('input[name="target"]')) r.addEventListener('change', redraw);
for (const r of document.querySelectorAll('input[name="shape"]')) r.addEventListener('change', () => moveTo(0.28));
$('topBtn').addEventListener('click', () => moveTo(-0.28));
$('middleBtn').addEventListener('click', () => moveTo(0));
$('bottomBtn').addEventListener('click', () => moveTo(0.28));
$('measureBtn').addEventListener('click', () => void measure());
$('saveBtn').addEventListener('click', onSave);
$('copyBtn').addEventListener('click', () => void onCopy());

moveTo(0.28);
(async () => {
  const t0 = performance.now();
  const r = await font.load();
  fontInfo.loadMs = Math.round(performance.now() - t0); fontInfo.online = navigator.onLine; fontInfo.ready = r.ok;
  if (r.ok) $('moduleStatus').textContent = '文字の形を読み込みました（' + TEXT_CHECK_VERSION + '）。';
  else {
    fontInfo.errorCode = r.code; $('moduleStatus').textContent = '文字の形を読めませんでした。文字は描きません。';
    setProblem(r.code, r.reason);
  }
  $('measureBtn').disabled = !r.ok;
  redraw();
})();
