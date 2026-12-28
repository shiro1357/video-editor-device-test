// 右の欄の「基本の編集」と、下の列のコピー・貼り付け・複製・ヘッドへ移動・フリーズ（VS-65）。
// 編集は、editor/page.js の窓口（window.__editorV5）で COMMANDS_V5 の命令を 1 つ呼ぶだけ。だから、1 回の操作が「元に戻す」1 回。表示は textContent だけ。
// 見た目（反転・切り抜き・色・不透明度など）を画面と書き出しに描くのは、この部品ではない（VS-64）。
// 数値（つまみの範囲・フリーズの長さ）は、実験的な初期値。
import { copyClips, frameToUs } from '../edit-core/index.js';
import { sourceUsAt } from '../project/index.js';
import { clipAt, frameAtOrAfter, seekUsForFrame } from '../editor/frames.js';
import { codeOf, messageFor } from '../editor/messages.js';
import { NEW_IMAGE_SEC } from '../editor/session.js';
import { createSlider } from './slider.js';
import { captureStill } from './still-frame.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const v5 = () => /** @type {any} */ (window).__editorV5;
const edit = () => /** @type {any} */ (window).__editorPage.get();
const newId = () => 'clip-' + crypto.randomUUID();
const say = (/** @type {string} */ text) => { $('message').classList.remove('note'); $('message').textContent = text; };

/** 色の調整（番号 5 の look.color）。 */
const COLORS = [['brightness', '明るさ'], ['contrast', 'コントラスト'], ['saturation', '彩度'], ['vibrance', '自然な彩度'], ['highlights', 'ハイライト'], ['shadows', 'シャドウ'], ['temperature', '色温度'], ['tint', '色かぶり'], ['hue', '色相'], ['clarity', '明瞭度']];
const CROPS = [['left', '左', 'right'], ['right', '右', 'left'], ['top', '上', 'bottom'], ['bottom', '下', 'top']];

// ---- 対象 ----
/** 右の欄が扱うもの: 選んでいる場面か、重ねた写真。 @returns {{kind: 'scene'|'photo', clip: any, name: string}|null} */
function target() {
  const e = edit();
  if (!e) return null;
  const s = e.session, scene = s.selected(), photo = s.selectedPhoto();
  if (scene) return { kind: 'scene', clip: scene, name: '場面 ' + (s.clips.indexOf(scene) + 1) };
  return photo ? { kind: 'photo', clip: photo.clip, name: '写真 ' + (s.photos.indexOf(photo) + 1) } : null;
}
/** 下の列が扱うもの: どの種類でも、選んでいる 1 つ。 */
const selectedId = () => { const s = edit()?.session; return s ? s.selectedId || s.selectedPhotoId || s.selectedTextId || s.selectedBgmId || s.selectedVoiceId : null; };
/** 新しくできたクリップを選ぶ。 @param {any} s @param {string} id */
const selectAny = (s, id) => s.select(id) || s.selectPhoto(id) || s.selectText(id) || s.selectVoice(id) || s.selectBgm(id);

/** @param {(t: NonNullable<ReturnType<typeof target>>) => [string, any]|null} make */
function send(make) {
  const t = target();
  if (!t) return;
  const made = make(t);
  if (!made) return;
  void v5().apply(made[0], made[1]).then(() => { drawn = ''; });
}
/** 場面と写真で、位置と大きさを直す命令が違う。 @param {Record<string, number>} transform */
const move = transform => send(t => [t.kind === 'scene' ? 'setSceneLook' : 'setOverlayClip', { clipId: t.clip.id, transform }]);
/** @param {Record<string, any>} look */
const setLook = look => send(t => ['setLook', { clipId: t.clip.id, look }]);
/**
 * 不透明度と、写真の回転は、値を直接変える命令が無いので、点が 1 つだけのキーフレーム（＝ずっと同じ値）にする。初めの値に戻すときは、点を消す。
 * @param {'opacity'|'rotation'} property @param {number} value @param {(c: any) => number} base
 */
const hold = (property, value, base) => send(t => {
  const points = t.clip.keyframes?.[property] || [], timeUs = points.length ? points[0].timeUs : 0;
  if (value !== base(t.clip)) return ['addKeyframe', { clipId: t.clip.id, property, timeUs, value }];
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
const posX = slider('basicTransform', { id: 'bxX', label: '左右', min: -1920, max: 1920, unit: 'px' }, v => move({ positionX: v }));
const posY = slider('basicTransform', { id: 'bxY', label: '上下', min: -1080, max: 1080, unit: 'px' }, v => move({ positionY: v }));
const scale = slider('basicTransform', { id: 'bxScale', label: '拡大', min: 10, max: 400, unit: '%' }, v => move({ scaleX: v / 100, scaleY: v / 100 }));
const rot = slider('basicTransform', { id: 'bxRot', label: '回転', min: -180, max: 180, unit: '度' }, v => {
  if (target()?.kind === 'scene') move({ rotationDeg: v }); else hold('rotation', v, c => c.transform.rotationDeg);
});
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
  const id = selectedId();
  if (!id) return;
  const info = e.session.project.schemaVersion === 1 ? await v5().audioInfo() : null;
  if (edit() !== e || info === undefined) return;
  copied = { mark: e.mark, board: copyClips(e.session.project, { clipIds: [id], ...(info ? { migration: { audioStreamsByAsset: info } } : {}) }) };
  $('message').classList.add('note');
  $('message').textContent = 'コピーしました。「ペースト」で、再生位置に貼ります。';
}));
/** できたものの先頭を選ぶ。 @param {any} s @param {any} result */
const selectFirst = (s, result) => { const id = Object.values(result.idMap)[0]; if (id) selectAny(s, /** @type {string} */ (id)); };
$('ui2Paste').addEventListener('click', () => void tool(async e => {
  if (copied && copied.mark === e.mark) await v5().apply('pasteClips', { clipboard: copied.board, atUs: headUs(e) }, selectFirst);
}));
$('ui2Duplicate').addEventListener('click', () => void tool(async () => {
  const id = selectedId();
  if (id) await v5().apply('duplicateClips', { clipIds: [id] }, selectFirst);
}));
$('ui2ToHead').addEventListener('click', () => void tool(async e => {
  const id = selectedId();
  if (id) await v5().apply('moveToHead', { clipIds: [id], atUs: headUs(e) });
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
  const file = await captureStill(e.materials.fileOfAsset(clip.assetId), sourceUsAt(clip, seekUsForFrame(s.clips, frame, s.frameRate, s.durationUs)));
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
  const e = edit(), s = e && e.session, id = selectedId();
  setOff('ui2Copy', !id); setOff('ui2Duplicate', !id); setOff('ui2ToHead', !id);
  setOff('ui2Paste', !(e && copied && copied.mark === e.mark));
  setOff('ui2Freeze', working || !freezeTarget());
  const t = target(), show = !!t && OTHERS.every(x => $(x).hidden);
  if ($('basicPanel').hidden !== !show) $('basicPanel').hidden = !show;
  if (!show || !t) { drawnFor = ''; return; }
  const key = [t.kind, t.clip.id, t.name].join('|');
  if (key === drawn && drawnProject === s.project) return;
  if (t.clip.id !== drawnFor) for (const x of sliders) x.drop(); // 別のものに、入れていない値を移さない
  drawn = key; drawnProject = s.project; drawnFor = t.clip.id;
  const c = t.clip, tr = c.transform, look = c.look || {}, { width, height } = s.size, points = (/** @type {string} */ p) => c.keyframes?.[p] || [];
  $('basicName').textContent = t.name + ' の基本の編集';
  // 点が複数あるもの（動きを付けたもの）は、ここでは直さない
  const locked = (/** @type {string} */ p, /** @type {number} */ max = 1) => points(p).length > max;
  posX.set(Math.round(tr.positionX), { min: -width, max: width, disabled: locked('position', 0) });
  posY.set(Math.round(tr.positionY), { min: -height, max: height, disabled: locked('position', 0) });
  scale.set(Math.round(tr.scaleX * 100), { disabled: locked('scale', 0) });
  rot.set(Math.round(points('rotation')[0]?.value ?? tr.rotationDeg), { disabled: locked('rotation', t.kind === 'photo' ? 1 : 0) });
  opacity.set(Math.round((points('opacity')[0]?.value ?? tr.opacity) * 100), { disabled: locked('opacity') });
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
