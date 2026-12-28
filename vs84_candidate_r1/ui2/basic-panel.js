// 右の欄の「基本の編集」と、下の列のコピー・貼り付け・複製・ヘッドへ移動・フリーズ（VS-65）。
// 編集は、editor/page.js の窓口（window.__editorV5）で COMMANDS_V5 の命令を 1 つ呼ぶだけ。だから、1 回の操作が「元に戻す」1 回。表示は textContent だけ。
// 見た目（反転・切り抜き・色・不透明度など）を画面と書き出しに描くのは、この部品ではない（VS-64）。
// 数値（つまみの範囲・フリーズの長さ）は、実験的な初期値。
// キーフレーム（VS-69）: 点のある項目は、値を変えると再生位置の点を書き換える（無ければ打つ）。点の読み書きは keyframes.js。
import { copyClips, frameToUs } from '../edit-core/index.js';
import { playSourceUsAt } from '../project/index.js';
import { clipAt, frameAtOrAfter, seekUsForFrame } from '../editor/frames.js';
import { codeOf, messageFor } from '../editor/messages.js';
import { NEW_IMAGE_SEC } from '../editor/session.js';
import { createSlider } from './slider.js';
import { captureStill } from './still-frame.js';
import { blockedReason } from './dry-run.js';
import { EASES, PROPS, STATIC_EASE, createCurveBox, easeName, frameOfPoint, headOf, jumpTo, keyPoints, pointNear, segmentOf, setUi, targetOf, toggleCommand, ui, valueAt, writeCommand } from './keyframes.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const v5 = () => /** @type {any} */ (window).__editorV5;
const edit = () => /** @type {any} */ (window).__editorPage.get();
const newId = () => 'clip-' + crypto.randomUUID();
const say = (/** @type {string} */ text) => { $('message').classList.remove('note'); $('message').textContent = text; };

/** 色の調整（番号 5 の look.color）。 */
const COLORS = [['brightness', '明るさ'], ['contrast', 'コントラスト'], ['saturation', '彩度'], ['vibrance', '自然な彩度'], ['highlights', 'ハイライト'], ['shadows', 'シャドウ'], ['temperature', '色温度'], ['tint', '色かぶり'], ['hue', '色相'], ['clarity', '明瞭度']];
const CROPS = [['left', '左', 'right'], ['right', '右', 'left'], ['top', '上', 'bottom'], ['bottom', '下', 'top']];

// ---- 対象 ----
/** 下の列が扱うもの: どの種類でも、選んでいる 1 つ。 */
const selectedId = () => { const s = edit()?.session; return s ? s.selectedId || s.selectedPhotoId || s.selectedTextId || s.selectedBgmId || s.selectedVoiceId : null; };
/** 新しくできたクリップを選ぶ。 @param {any} s @param {string} id */
const selectAny = (s, id) => s.select(id) || s.selectPhoto(id) || s.selectText(id) || s.selectVoice(id) || s.selectBgm(id);
/** コピー・複製・移動するもの: まとめて選んでいれば全部（VS-81）、なければ 1 つ（重ねた動画も）。 @returns {string[]} */
const pickedIds = () => {
  const w = /** @type {any} */ (window), many = w.__multi?.ids() || [];
  if (many.length) return many;
  const one = selectedId() || w.__ui2Tracks?.videoSel();
  return one ? [one] : [];
};

/** @param {(t: NonNullable<ReturnType<typeof targetOf>>) => [string, any]|null} make */
function send(make) {
  const t = targetOf();
  if (!t) return;
  const made = make(t);
  if (!made) return;
  void v5().apply(made[0], made[1]).then(() => { drawn = ''; });
}
/** 場面と写真で、位置と大きさを直す命令が違う。点のある項目は、再生位置の点を書き換える。 @param {string} property @param {Record<string, number>} transform @param {Record<string, number>} values 点に入れる値 */
const move = (property, transform, values) => send(t => (keyPoints(t.clip, property).length ? writeCommand(t.clip, property, values) : [t.kind === 'scene' ? 'setSceneLook' : 'setOverlayClip', { clipId: t.clip.id, transform }]));
/** @param {Record<string, any>} look */
const setLook = look => send(t => ['setLook', { clipId: t.clip.id, look }]);
/**
 * 不透明度と、写真の回転は、値を直接変える命令が無いので、点が 1 つだけのキーフレーム（＝ずっと同じ値。目印 STATIC_EASE を付け、ひし形は出さない）にする。初めの値に戻すときは、点を消す。
 * @param {'opacity'|'rotation'} property @param {number} value @param {(c: any) => number} base
 */
const hold = (property, value, base) => send(t => {
  if (keyPoints(t.clip, property).length) return writeCommand(t.clip, property, { value });
  const points = t.clip.keyframes?.[property] || [], timeUs = points.length ? points[0].timeUs : 0;
  if (value !== base(t.clip)) return ['addKeyframe', { clipId: t.clip.id, property, timeUs, value, ease: [...STATIC_EASE] }];
  return points.length ? ['deleteKeyframe', { clipId: t.clip.id, property, timeUs }] : null;
});

// ---- 欄を作る ----
/** @type {ReturnType<typeof createSlider>[]} */
const sliders = [];
/** @param {string} box @param {Omit<Parameters<typeof createSlider>[1], 'onCommit'>} o @param {(v: number) => void} onCommit */
function slider(box, o, onCommit) {
  const s = createSlider(document, { ...o, onCommit });
  $(box).append(s.el);
  sliders.push(s);
  return s;
}
/** 項目の見出しと、点を打つ／消す・前後の点へ移るボタン。 @type {Record<string, {prev: any, key: any, next: any}>} */
const keyRows = {};
/** @param {string} box @param {string} property @param {string} label */
function keyRow(box, property, label) {
  const row = document.createElement('div'), name = document.createElement('span');
  row.className = 'kf-keys';
  name.textContent = label;
  const button = (/** @type {string} */ id, /** @type {string} */ text, /** @type {string} */ aria, /** @type {() => void} */ fn) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn'; b.id = id; b.textContent = text;
    b.setAttribute('aria-label', label + aria);
    b.addEventListener('click', () => { setUi({ property }); fn(); });
    return b;
  };
  const go = (/** @type {number} */ dir) => () => {
    const t = targetOf(), p = t && neighbor(t.clip, property, dir);
    if (t && p) jumpTo(frameOfPoint(t.clip, p.timeUs));
  };
  const prev = button('kfPrev-' + property, '◀', 'の前の点へ', go(-1)), key = button('kfKey-' + property, '◇＋', 'の点を打つ・消す', () => send(t => toggleCommand(t.clip, property))), next = button('kfNext-' + property, '▶', 'の次の点へ', go(1));
  row.append(name, prev, key, next);
  $(box).append(row);
  keyRows[property] = { prev, key, next };
}
/** 再生位置の前（dir = -1）・後ろ（1）の点。クリップの中のものだけ。 @param {any} clip @param {string} property @param {number} dir */
function neighbor(clip, property, dir) {
  const head = headOf(clip), len = clip.timelineEndUs - clip.timelineStartUs;
  const list = keyPoints(clip, property).filter((/** @type {any} */ p) => p.timeUs >= 0 && p.timeUs < len && (p.timeUs - head.localUs) * dir > head.halfUs);
  return dir < 0 ? list.at(-1) : list[0];
}
keyRow('basicTransform', 'position', '位置');
const posX = slider('basicTransform', { id: 'bxX', label: '左右', min: -1920, max: 1920, unit: 'px' }, v => move('position', { positionX: v }, { x: v }));
const posY = slider('basicTransform', { id: 'bxY', label: '上下', min: -1080, max: 1080, unit: 'px' }, v => move('position', { positionY: v }, { y: v }));
keyRow('basicTransform', 'scale', '大きさ');
// 拡大（VS-77）: 「縦横比を固定」が入なら、今の縦横の比を保って両方を変える。切なら、横と縦を別々に変える。この入・切は編集データに入れない
const lockLabel = document.createElement('label'), lockBox = document.createElement('input');
lockLabel.className = 'toggle vs77-lock'; lockBox.type = 'checkbox'; lockBox.id = 'bxScaleLock'; lockBox.checked = true;
lockLabel.append(lockBox, ' 縦横比を固定');
$('basicTransform').append(lockLabel);
lockBox.addEventListener('change', () => { drawn = ''; });
const scale = slider('basicTransform', { id: 'bxScale', label: '拡大', min: 10, max: 400, unit: '%' }, v => send(t => {
  const now = /** @type {any} */ (valueAt(t.clip, 'scale', headOf(t.clip).localUs)), x = v / 100, y = now.x > 0 ? Math.min(100, x * (now.y / now.x)) : x;
  return keyPoints(t.clip, 'scale').length ? writeCommand(t.clip, 'scale', { x, y }) : [t.kind === 'scene' ? 'setSceneLook' : 'setOverlayClip', { clipId: t.clip.id, transform: { scaleX: x, scaleY: y } }];
}));
const scaleX = slider('basicTransform', { id: 'bxScaleX', label: '拡大（横）', min: 10, max: 400, unit: '%' }, v => move('scale', { scaleX: v / 100 }, { x: v / 100 }));
const scaleY = slider('basicTransform', { id: 'bxScaleY', label: '拡大（縦）', min: 10, max: 400, unit: '%' }, v => move('scale', { scaleY: v / 100 }, { y: v / 100 }));
keyRow('basicTransform', 'rotation', '回転');
const rot = slider('basicTransform', { id: 'bxRot', label: '回転', min: -180, max: 180, unit: '度' }, v => {
  if (targetOf()?.kind === 'scene') move('rotation', { rotationDeg: v }, { value: v }); else hold('rotation', v, c => c.transform.rotationDeg);
});
// アンカー（VS-77）: 拡大と回転の中心。素材の中の割合（50 % が真ん中）。キーフレームは打てない
const anchors = /** @type {const} */ ([['anchorX', 'アンカー X'], ['anchorY', 'アンカー Y']]).map(([key, label]) =>
  slider('basicTransform', { id: 'bx' + key[0].toUpperCase() + key.slice(1), label, min: 0, max: 100, unit: '%' }, v => send(t => (v / 100 === t.clip.transform[key] ? null : ['setAnchor', { clipId: t.clip.id, [key]: v / 100 }]))));
keyRow('basicOpacity', 'opacity', '不透明度');
const opacity = slider('basicOpacity', { id: 'bxOpacity', label: '不透明度', min: 0, max: 100, unit: '%' }, v => hold('opacity', v / 100, c => c.transform.opacity));
const crops = CROPS.map(([key, label]) => slider('basicCrop', { id: 'bxCrop-' + key, label, min: 0, max: 99, unit: '%' }, v => setLook({ crop: { [key]: v / 100 } })));
const tilt = slider('basicCrop', { id: 'bxTilt', label: '傾き', min: -45, max: 45, unit: '度' }, v => setLook({ crop: { tiltDeg: v } }));
const colors = COLORS.map(([key, label]) => {
  const limit = key === 'hue' ? 180 : 100;
  return slider('basicColor', { id: 'bxColor-' + key, label, min: -limit, max: limit }, v => setLook({ color: { [key]: v } }));
});
$('bxFlipH').addEventListener('click', () => send(t => ['setLook', { clipId: t.clip.id, look: { flipHorizontal: !t.clip.look?.flipHorizontal } }]));
$('bxFlipV').addEventListener('click', () => send(t => ['setLook', { clipId: t.clip.id, look: { flipVertical: !t.clip.look?.flipVertical } }]));
$('bxLookReset').addEventListener('click', () => send(t => (t.clip.look ? ['setLook', { clipId: t.clip.id, look: null }] : null)));
const sequence = () => { const p = edit().session.project; return p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId); };
for (const [id, fit] of [['bxFit', 'contain'], ['bxFill', 'cover']]) $(id).addEventListener('click', () => { if ((sequence().fit || 'contain') !== fit) send(() => ['setFormat', { fit }]); });

// ---- 点と点の間の進み方と、通り道（VS-69） ----
const between = document.createElement('div');
between.id = 'kfBetween';
between.hidden = true;
/** @param {string} tag @param {string} className @param {string} [text] */
const make = (tag, className, text) => { const e = document.createElement(tag); e.className = className; if (text !== undefined) e.textContent = text; return /** @type {any} */ (e); };
/** @param {Element} box @param {string} id @param {string} text @param {() => void} fn */
function choice(box, id, text, fn) {
  const b = make('button', 'btn', text);
  b.type = 'button'; b.id = id;
  b.addEventListener('click', fn);
  box.append(b);
  return b;
}
const propChoices = make('div', 'kf-choices'), easeChoices = make('div', 'kf-choices'), pathChoices = make('div', 'kf-choices'), segmentName = make('p', 'text-help');
/** 再生位置をはさむ区間の、前の点の曲線・通り道を変える。今と同じなら何もしない。 @param {(a: any) => ({ease?: any, path?: any}|null)} change */
const setCurve = change => send(t => {
  const seg = segmentOf(t.clip, ui.property), c = seg && change(seg.a);
  return seg && c ? ['setKeyframeCurve', { clipId: t.clip.id, property: ui.property, timeUs: seg.a.timeUs, ...c }] : null;
});
/** @param {any} ease */
const setEase = ease => setCurve(a => (JSON.stringify(a.ease) === JSON.stringify(ease) ? null : { ease: ease ?? null }));
const propButtons = PROPS.map(([p, label]) => choice(propChoices, 'kfProp-' + p, label, () => setUi({ property: p })));
const easeButtons = EASES.map(([name, label, ease]) => choice(easeChoices, 'kfEase-' + name, label, () => setEase(ease)));
const curveBox = createCurveBox(ease => setEase(ease));
between.append(make('h3', '', '点と点の間の進み方'), propChoices, segmentName, easeChoices, curveBox.el);
const CURVE = [['x1', '曲線 1 横', 0, 100], ['y1', '曲線 1 縦', -100, 200], ['x2', '曲線 2 横', 0, 100], ['y2', '曲線 2 縦', -100, 200]];
/** 曲線の欄の、今の値（進み方から）。 @param {any} ease */
const curveOf = ease => (Array.isArray(ease) ? ease : [0.25, 0.25, 0.75, 0.75]);
const curveSliders = CURVE.map(([key, label, min, max], i) => {
  const s = createSlider(document, { id: 'kfCurve-' + key, label: /** @type {string} */ (label), min: /** @type {number} */ (min), max: /** @type {number} */ (max), unit: '%', onCommit: v => setCurve(a => {
    const next = [...curveOf(a.ease)];
    next[i] = v / 100;
    return { ease: next };
  }) });
  between.append(s.el);
  sliders.push(s);
  return s;
});
between.append(pathChoices);
const pathToggle = choice(pathChoices, 'kfPath', '通り道を曲げる', () => setUi({ path: !ui.path }));
const pathReset = choice(pathChoices, 'kfPathReset', '直線に戻す', () => setCurve(a => (a.path ? { path: null } : null)));
$('basicOpacity').after(between);
/** @param {NonNullable<ReturnType<typeof targetOf>>} t */
function drawBetween(t) {
  const moving = PROPS.filter(([p]) => keyPoints(t.clip, p).length > 1).map(([p]) => /** @type {string} */ (p));
  between.hidden = !moving.length;
  if (!moving.length) return;
  if (!moving.includes(ui.property)) setUi({ property: moving[0] });
  PROPS.forEach(([p], i) => { propButtons[i].hidden = !moving.includes(p); propButtons[i].setAttribute('aria-pressed', String(p === ui.property)); });
  const seg = /** @type {NonNullable<ReturnType<typeof segmentOf>>} */ (segmentOf(t.clip, ui.property)), name = easeName(seg.a.ease);
  segmentName.textContent = '点 ' + (seg.index + 1) + '（' + (seg.a.timeUs / 1e6).toFixed(2) + ' 秒）→ 点 ' + (seg.index + 2) + '（' + (seg.b.timeUs / 1e6).toFixed(2) + ' 秒）';
  EASES.forEach(([n], i) => easeButtons[i].setAttribute('aria-pressed', String(n === name)));
  const curve = curveOf(seg.a.ease);
  curveBox.set(curve);
  curveSliders.forEach((s, i) => s.set(Math.round(curve[i] * 100)));
  pathChoices.hidden = ui.property !== 'position';
  pathToggle.setAttribute('aria-pressed', String(ui.path));
  pathReset.disabled = !seg.a.path;
}
// 数字の欄から抜けずに、ほかのボタンを押したら、先に入れる
document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button, a')) for (const s of sliders) s.commit(); }, true);

// ---- 下の列 ----
/** コピーしたもの。編集を替えたら使わない @type {{mark: object, board: any}|null} */
let copied = null;
let working = false;
/** 1 つずつ行う。 @param {(e: any) => Promise<void>} fn */
async function tool(fn) {
  const e = edit();
  if (working || !e) return;
  working = true;
  try { await fn(e); } catch (err) { say(messageFor(codeOf(err))); } finally { working = false; drawn = ''; }
}
const headUs = (/** @type {any} */ e) => frameToUs(e.session.clampFrame(e.bridge.getFrame()), e.session.frameRate);
$('ui2Copy').addEventListener('click', () => void tool(async e => {
  const ids = pickedIds();
  if (!ids.length) return;
  const info = e.session.project.schemaVersion === 1 ? await v5().audioInfo() : null;
  if (edit() !== e || info === undefined) return;
  copied = { mark: e.mark, board: copyClips(e.session.project, { clipIds: ids, ...(info ? { migration: { audioStreamsByAsset: info } } : {}) }) };
  $('message').classList.add('note');
  $('message').textContent = 'コピーしました。「ペースト」で、再生位置に貼ります。';
}));
/** できたものを選ぶ: 1 つなら、いつもの選び方。2 つ以上なら、まとめて選んだままにする。 @param {string[]} ids */
function selectMade(ids) {
  const w = /** @type {any} */ (window);
  if (ids.length > 1 && w.__multi) w.__multi.set(ids); else if (ids.length) w.__ui2Tracks ? w.__ui2Tracks.select(ids[0]) : selectAny(edit().session, ids[0]);
}
/** 貼る・複製する。できあがりが再生できない形なら、当てずに理由を出す。 @param {string} name @param {any} input */
async function insert(name, input) {
  const why = await blockedReason(name, input);
  if (why) { say(why); return; }
  const many = /** @type {any} */ (window).__multi?.ids().length > 1;
  const r = await v5().apply(name, input);
  if (!r.ok) return;
  const made = /** @type {string[]} */ (Object.values(r.result.idMap));
  selectMade(many ? made : made.slice(0, 1));
}
$('ui2Paste').addEventListener('click', () => void tool(async e => {
  if (copied && copied.mark === e.mark) await insert('pasteClips', { clipboard: copied.board, atUs: headUs(e) });
}));
$('ui2Duplicate').addEventListener('click', () => void tool(async () => {
  const ids = pickedIds();
  if (ids.length) await insert('duplicateClips', { clipIds: ids });
}));
$('ui2ToHead').addEventListener('click', () => void tool(async e => {
  const ids = pickedIds();
  if (ids.length) await v5().apply('moveToHead', { clipIds: ids, atUs: headUs(e) });
}));
/** フリーズできる場面（再生位置の下の動画）。 */
function freezeTarget() {
  const e = edit(), c = e && clipAt(e.session.clips, headUs(e));
  return c && c.kind === 'video' ? c : null;
}
$('ui2Freeze').addEventListener('click', () => void tool(async e => {
  const s = e.session, clip = freezeTarget();
  if (!clip || !e.bridge.halt()) return;
  const project = s.project, frame = s.clampFrame(e.bridge.getFrame()), atUs = frameToUs(frame, s.frameRate);
  say('静止画を作っています…');
  const file = await captureStill(e.materials.fileOfAsset(clip.assetId), playSourceUsAt(clip, seekUsForFrame(s.clips, frame, s.frameRate, s.durationUs)));
  const asset = edit() === e && await v5().addStill(file);
  if (!asset || edit() !== e || s.project !== project) return; // 作っている間に編集が変わったら、差し込まない
  say('');
  const durationUs = frameToUs(frameAtOrAfter(atUs, s.frameRate) + Math.round(NEW_IMAGE_SEC * s.frameRate.num / s.frameRate.den), s.frameRate) - atUs;
  await v5().apply('freezeFrame', { clipId: clip.id, atUs, durationUs, asset, freezeClipId: newId(), rightClipId: newId() }, (session, r) => session.select(r.freezeClipId));
}));

// ---- 毎フレーム: 値と、押せるかどうか ----
const OTHERS = ['soundPanel', 'speedPanel', 'lookPanel'];
const setOff = (/** @type {string} */ id, /** @type {boolean} */ off) => { if ($(id).disabled !== off) $(id).disabled = off; };
let drawn = '', drawnProject = /** @type {any} */ (null), drawnFor = '';
function draw() {
  const e = edit(), s = e && e.session, none = !pickedIds().length;
  setOff('ui2Copy', none); setOff('ui2Duplicate', none); setOff('ui2ToHead', none);
  setOff('ui2Paste', !(e && copied && copied.mark === e.mark));
  setOff('ui2Freeze', working || !freezeTarget());
  const t = targetOf(), show = !!t && OTHERS.every(x => $(x).hidden);
  if ($('basicPanel').hidden !== !show) $('basicPanel').hidden = !show;
  if (!show || !t) { drawnFor = ''; return; }
  // 再生位置で、点のある項目の値と、点を打てるかどうかが変わる
  const head = headOf(t.clip), key = [t.kind, t.clip.id, t.name, head.localUs, ui.version].join('|');
  if (key === drawn && drawnProject === s.project) return;
  if (t.clip.id !== drawnFor) for (const x of sliders) x.drop(); // 別のものに、入れていない値を移さない
  drawn = key; drawnProject = s.project; drawnFor = t.clip.id;
  const c = t.clip, look = c.look || {}, { width, height } = s.size;
  $('basicName').textContent = t.name + ' の基本の編集';
  // 点のある項目は、再生位置がこの素材の上にあるときだけ直せる
  const now = (/** @type {string} */ p) => /** @type {any} */ (valueAt(c, p, head.localUs)), off = (/** @type {string} */ p) => keyPoints(c, p).length > 0 && !head.inside;
  posX.set(Math.round(now('position').x), { min: -width, max: width, disabled: off('position') });
  posY.set(Math.round(now('position').y), { min: -height, max: height, disabled: off('position') });
  scale.set(Math.round(now('scale').x * 100), { disabled: off('scale') });
  scaleX.set(Math.round(now('scale').x * 100), { disabled: off('scale') });
  scaleY.set(Math.round(now('scale').y * 100), { disabled: off('scale') });
  const locked = lockBox.checked;
  scale.el.hidden = !locked; scaleX.el.hidden = scaleY.el.hidden = locked;
  anchors[0].set(Math.round(c.transform.anchorX * 100));
  anchors[1].set(Math.round(c.transform.anchorY * 100));
  rot.set(Math.round(now('rotation').value), { disabled: off('rotation') });
  opacity.set(Math.round(now('opacity').value * 100), { disabled: off('opacity') });
  for (const [p] of PROPS) {
    const r = keyRows[p], on = head.inside && !!pointNear(keyPoints(c, p), head);
    r.key.textContent = on ? '◆－' : '◇＋';
    r.key.setAttribute('aria-pressed', String(on));
    r.key.disabled = !head.inside;
    r.prev.disabled = !neighbor(c, p, -1);
    r.next.disabled = !neighbor(c, p, 1);
  }
  drawBetween(t);
  CROPS.forEach(([side, , other], i) => crops[i].set(Math.round((look.crop?.[side] || 0) * 100), { max: Math.max(0, 99 - Math.round((look.crop?.[other] || 0) * 100)) }));
  tilt.set(look.crop?.tiltDeg || 0);
  COLORS.forEach(([name], i) => colors[i].set(look.color?.[name] || 0));
  $('bxFlipH').setAttribute('aria-pressed', String(!!look.flipHorizontal));
  $('bxFlipV').setAttribute('aria-pressed', String(!!look.flipVertical));
  const fit = sequence().fit || 'contain';
  $('bxFit').setAttribute('aria-pressed', String(fit === 'contain'));
  $('bxFill').setAttribute('aria-pressed', String(fit === 'cover'));
  $('bxLookReset').disabled = !c.look;
}
function tick() { requestAnimationFrame(tick); draw(); }
tick();

// ---- 合成・マスクなどの入口（VS-77）: 中身は左の「エフェクト」「トランジション」の欄（effects-panel.js）。右の欄からは、その欄を開くだけ ----
const links = document.createElement('div');
links.className = 'vs77-links';
for (const [id, view, target, text] of /** @type {const} */ ([
  ['bxOpenFx', 'effect', 'fxLook', '混合モード・マスク・クロマキー・モザイク・ぼかし'],
  ['bxOpenAnim', 'effect', 'fxAnimation', 'アニメーション'],
  ['bxOpenTransition', 'transition', 'fxTransition', 'トランジション']])) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn'; b.id = id; b.textContent = text + 'を開く';
  b.addEventListener('click', () => {
    if ($('below').dataset.view !== view) /** @type {any} */ (document.querySelector('[data-open="' + view + '"]')).click();
    requestAnimationFrame(() => requestAnimationFrame(() => $(target).scrollIntoView({ block: 'start' })));
  });
  links.append(b);
}
// 欄の外（すぐ後ろ）に置く。中に置くと、見出しの折りたたみ（props-panel.js）の中に入ってしまう
$('basicPanel').after(links);
