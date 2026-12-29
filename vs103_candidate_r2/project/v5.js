// 番号 5（v1.4）で足した値の「入れ物」の共通の決まり。純粋な関数。仕様: docs/design/project-model-v1.4.md
// 検査（validate-project-v5.js）・編集の命令（edit-v2.js）・再生の断り（playback/from-project.js）が使う。
// 画面・描画・音はここでは作らない。数値の範囲は、どれも「実験的な初期値」で、ユーザーの承認済みの値ではない。
import { followSpeed, isPlayableSpeed, speedOf } from './speed.js';
import { DEFAULT_TEXT_TRANSFORM, TEXT_DECOR_KEYS } from './text-rules.js';
import { V11_ANIMATIONS, loopedTime } from './keyframe-loop.js';
import { MASK_KEYFRAME_PROPERTIES, v6Features, PEN_SHAPE } from './v6.js';
/** 番号 6 の値のうち、再生と書き出しで描けるもの。 */
const DRAWN_V6 = ['mask-pen', 'mask-motion', 'region-cover'];

export const BLEND_MODES = Object.freeze(['normal', 'darken', 'multiply', 'color-burn', 'lighten', 'screen', 'overlay', 'soft-light', 'hard-light', 'difference']);
export const AUDIO_CHANNELS = Object.freeze(['stereo', 'left', 'right', 'swap']);
export const FRAME_FITS = Object.freeze(['contain', 'cover']);
export const BACKGROUNDS = Object.freeze(['black', 'transparent']);
// 描ける「種類の名前」（VS-64）。仕様は一覧を決めていないので、どれも実験的な初期値。ここに無い名前は、描けないものとして断る。app/gpu はここから読む。
export const MASK_SHAPES = Object.freeze(['rectangle', 'ellipse', 'triangle', 'diamond', 'star', 'heart']);
export const TRANSITION_TYPES = Object.freeze(['mix', 'fade-black', 'fade-white', 'slide-left', 'slide-right', 'slide-up', 'slide-down', 'zoom']);
/** VS-92 で足した切り替え（上の 8 つの名前と動きは変えない）。描けるのは ALL_TRANSITION_TYPES の全部。 */
export const MORE_TRANSITION_TYPES = Object.freeze(['spin', 'page-turn', 'over-left', 'over-right', 'over-up', 'over-down', 'digital-noise', 'light-leak',
  'wipe-left', 'wipe-right', 'wipe-up', 'wipe-down', 'circle-open', 'circle-close', 'clock-wipe', 'blinds', 'pixelate', 'blur-fade']);
export const ALL_TRANSITION_TYPES = Object.freeze([...TRANSITION_TYPES, ...MORE_TRANSITION_TYPES]);
export const ANIMATION_TYPES = Object.freeze(['fade', 'slide-left', 'slide-right', 'slide-up', 'slide-down', 'zoom', 'bounce', 'wiggle', 'pulse', 'spin', 'typewriter', 'flow']);
/** 描ける動きの全部（番号 11 の「フロート」と「ポップ」も。使える所は V11_ANIMATIONS）。 */
export const ALL_ANIMATION_TYPES = Object.freeze([...ANIMATION_TYPES, ...Object.keys(V11_ANIMATIONS)]);
/** 文字だけに付けられる動き（1 字ずつ動く。VS-86）。 */
export const TEXT_ONLY_ANIMATION_TYPES = Object.freeze(['typewriter', 'flow']);
export const COLOR_KEYS = Object.freeze(['brightness', 'contrast', 'highlights', 'shadows', 'saturation', 'vibrance', 'temperature', 'tint', 'hue', 'clarity']);
export const KEYFRAME_PROPERTIES = Object.freeze(['position', 'scale', 'rotation', 'opacity']);
/** 時刻を持つ配列の全部（番号 6 のマスクの動きも）。分割・長さ・速さと、命令が使う。 */
export const ALL_KEYFRAME_PROPERTIES = Object.freeze([...KEYFRAME_PROPERTIES, ...MASK_KEYFRAME_PROPERTIES]);
/** 取り込んだフォントの fontId の前置き。後ろは、フォントのファイルの中身の SHA-256（小文字の 16 進 64 桁）。 */
export const USER_FONT_PREFIX = 'user-font:';
/** 速さの下限・上限（10 %〜10000 %）。 */
export const SPEED_LIMITS = Object.freeze({ min: 0.1, max: 100 });
/** 映像・画像のクリップ、文字のクリップが持てる、番号 5 の項目。 */
export const PICTURE_EXTRA_KEYS = Object.freeze(['look', 'animation', 'keyframes', 'transitionType', 'reversed', 'cover', 'speedCurve', 'keyframeLoop', 'noiseReduction']);
export const TEXT_EXTRA_KEYS = Object.freeze(['animation', 'keyframes']);
export const AUDIO_EXTRA_KEYS = Object.freeze(['gainDb', 'channel']);
export const SEQUENCE_EXTRA_KEYS = Object.freeze(['fit', 'background', 'voiceGroups', 'markers']);
/** 段の項目（VS-57）。muted は主でない映像の段、locked はどの段も。音の段の muted と、どの段の enabled（表示）は、前からある。 */
export const VIDEO_TRACK_EXTRA_KEYS = Object.freeze(['muted', 'locked']);
export const OTHER_TRACK_EXTRA_KEYS = Object.freeze(['locked']);
export const PROJECT_EXTRA_KEYS = Object.freeze(['fonts', 'characters']);

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (/** @type {any} */ v) => (Array.isArray(v) ? v : []);
/** アニメーションの種類の名前を、全部描けるか。1 字ずつの動きは、文字だけ。 @param {any} a @param {boolean} [text] */
const knownAnimation = (a, text = false) => !isObj(a) || Object.entries(a).every(([part, x]) => (ANIMATION_TYPES.includes(/** @type {any} */ (x).type) || V11_ANIMATIONS[/** @type {any} */ (x).type] === part) && (text || !TEXT_ONLY_ANIMATION_TYPES.includes(/** @type {any} */ (x).type)));
const has = (/** @type {any} */ o, /** @type {readonly string[]} */ keys) => isObj(o) && keys.some(k => k in o);

/** @param {any} style */
export const userFontOf = style => (isObj(style) && typeof style.fontId === 'string' && style.fontId.startsWith(USER_FONT_PREFIX) ? style.fontId.slice(USER_FONT_PREFIX.length) : null);
/** 文字で、位置のほかの変形を変えているか（番号 4 までは描けないので持てない）。 @param {any} t */
const textTransformChanged = t => isObj(t) && /** @type {const} */ (['scaleX', 'scaleY', 'rotationDeg', 'opacity', 'anchorX', 'anchorY']).some(k => t[k] !== DEFAULT_TEXT_TRANSFORM[k]);

/**
 * 番号 5 でしか書けないもの（の名前）の一覧。無ければ空。編集データは変えない。
 * @param {any} project @returns {{feature: string, drawable: boolean}[]}
 */
function featuresOf(project) {
  /** @type {Map<string, boolean>} 名前 → 今の再生・書き出しで描けるか */
  const found = new Map();
  /** @param {string} name @param {boolean} [drawable] */
  const add = (name, drawable = false) => { found.set(name, drawable && found.get(name) !== false); };
  if (has(project, PROJECT_EXTRA_KEYS)) add('characters-and-fonts', true);
  for (const c of list(project && project.characters)) if (userFontOf(c && c.subtitleStyle)) add('character-font', true);
  for (const s of list(project && project.sequences)) {
    if (!isObj(s)) continue;
    if ('voiceGroups' in s) add('voice-group', true);
    if ('fit' in s) add('frame-fit', true);
    if ('background' in s) add('background', true);
    const videoTracks = list(s.videoTracks).filter(isObj), textTracks = list(s.textTracks).filter(isObj);
    if ('markers' in s) add('markers', true);
    if ([...videoTracks, ...textTracks, ...list(s.audioTracks).filter(isObj)].some(t => 'locked' in t)) add('track-lock', true);
    for (const t of videoTracks) if ('muted' in t) add('track-mute', true);
    const main = videoTracks.find(t => t.id === s.primaryVideoTrackId);
    // 奥の段が空なら、番号は 5 になるが、描けないものは無い
    const below = main ? [...videoTracks, ...textTracks].filter(t => t.zOrder < main.zOrder) : [];
    if (below.length) add('track-below-main', true);
    for (const t of videoTracks) {
      for (const c of list(t.clips).filter(isObj)) {
        if (t !== main && c.kind === 'video') add('overlay-video', true);
        if ('look' in c) add('clip-look', !c.look.mask || MASK_SHAPES.includes(c.look.mask.shape) || c.look.mask.shape === PEN_SHAPE);
        if ('animation' in c) add('animation', knownAnimation(c.animation));
        if ('keyframes' in c) add('keyframes', true);
        if ('transitionType' in c) add('transition-type', ALL_TRANSITION_TYPES.includes(c.transitionType));
        if (c.kind === 'video' && !speedOf(c)) add('speed', isPlayableSpeed(c));
      }
    }
    for (const t of list(s.audioTracks).filter(isObj)) {
      for (const c of list(t.clips).filter(isObj)) {
        if ('gainDb' in c) add('audio-gain-db', true);
        if ('channel' in c) add('audio-channel', true);
      }
    }
    for (const t of textTracks) {
      for (const c of list(t.clips).filter(isObj)) {
        if ('animation' in c) add('animation', knownAnimation(c.animation, true));
        if ('keyframes' in c) add('keyframes', true);
        if (userFontOf(c.style)) add('user-font', true); // 端末に無い・字が無いときは、描く所が断る（代わりの字体は使わない）
        if (textTransformChanged(c.transform)) add('text-transform', true);
        if (has(c.style, TEXT_DECOR_KEYS)) add('text-decor', true);
      }
    }
  }
  // 番号 6: 逆再生・音の加工（VS-84）と、ペンの形・マスクの動き（VS-83）は扱える。加工の並びの中のノイズ除去だけは、鳴らせない（ノイズリダクションは番号 12 の noiseReduction）
  const noise = list(project && project.sequences).some(s => list(s.audioTracks).some(t => list(t.clips).some(c => list(c.effects).some(e => e && e.type === 'noise-reduction'))));
  for (const name of v6Features(project)) add(name, DRAWN_V6.includes(name) || name === 'reverse' || (name === 'audio-effects' && !noise));
  return [...found].map(([feature, drawable]) => ({ feature, drawable }));
}

/** 番号 5 以上でないと書けないものが 1 つでもあるか。 @param {any} project */
export const usesV5 = project => featuresOf(project).length > 0;

/** まだ描けない（鳴らせない）値の名前の一覧。空なら、番号 4 までと同じように再生・書き出しできる。 @param {any} project @returns {string[]} */
export const undrawableFeatures = project => featuresOf(project).filter(f => !f.drawable).map(f => f.feature).sort();

/**
 * 命令のあとの始末（draft を書き換える）: 混ぜ合わせの無い場面の切り替えの名前、相手の無い声の組、使っていないフォント、空になった入れ物を消す。
 * @param {any} draft
 */
export function pruneV5(draft) {
  for (const s of list(draft.sequences)) {
    if ('markers' in s && !list(s.markers).length) delete s.markers;
    for (const t of list(s.videoTracks)) if (t.id === s.primaryVideoTrackId) delete t.muted;
    for (const t of list(s.videoTracks)) for (const c of list(t.clips)) if ('transitionType' in c && !(t.id === s.primaryVideoTrackId && c.crossfadeInUs > 0)) delete c.transitionType;
    // マスクを外したら、マスクの動きも消す
    for (const t of list(s.videoTracks)) {
      for (const c of list(t.clips)) {
        if (!isObj(c.keyframes) || (isObj(c.look) && c.look.mask)) continue;
        for (const k of MASK_KEYFRAME_PROPERTIES) delete c.keyframes[k];
        if (!Object.keys(c.keyframes).length) delete c.keyframes;
      }
    }
    if (!('voiceGroups' in s)) continue;
    const ids = new Set([...list(s.textTracks), ...list(s.audioTracks)].flatMap(t => list(t.clips)).map(c => c.id));
    s.voiceGroups = list(s.voiceGroups).filter(g => ids.has(g.textClipId) && ids.has(g.audioClipId));
    if (!s.voiceGroups.length) delete s.voiceGroups;
  }
  if ('characters' in draft && !list(draft.characters).length) delete draft.characters;
  if ('fonts' in draft) {
    const used = new Set(list(draft.characters).map(c => userFontOf(c.subtitleStyle)));
    for (const s of list(draft.sequences)) for (const t of list(s.textTracks)) for (const c of list(t.clips)) used.add(userFontOf(c.style));
    draft.fonts = list(draft.fonts).filter(f => used.has(f.sha256));
    if (!draft.fonts.length) delete draft.fonts;
  }
}

// ---------------------------------------------------------------- クリップの中の時刻を持つ値（分割・長さ・速さ）

/** 正の余り。 @param {number} a @param {number} b */
const mod = (a, b) => ((a % b) + b) % b;

/**
 * クリップの始まりを中身の上で deltaUs だけ後ろへ動かしたとき（始まりの端の長さ調整・分割の右側）、見え方が変わらないように時刻をずらす（clip を書き換える）。
 * キーフレームは全部の点を残して時刻だけずらす（クリップの外の時刻になってよい）。くり返しのアニメーションは、途中の位置（phaseUs）を進める。
 * 速度カーブのある場面の cover は、中身の上の時刻で覚えているので、元の時刻のずれ（contentDeltaUs）を別に渡す。
 * @param {any} clip @param {number} deltaUs @param {number} [contentDeltaUs]
 */
export function shiftClipTimes(clip, deltaUs, contentDeltaUs = deltaUs) {
  if (isObj(clip.keyframes)) for (const k of ALL_KEYFRAME_PROPERTIES) if (clip.keyframes[k]) clip.keyframes[k] = clip.keyframes[k].map((/** @type {any} */ p) => ({ ...p, timeUs: p.timeUs - deltaUs }));
  // 場面の一部だけのモザイク・ぼかし（cover）の動きも、一緒にずらす
  if (isObj(clip.cover) && isObj(clip.cover.keyframes)) {
    const keyframes = Object.fromEntries(Object.entries(clip.cover.keyframes).map(([k, v]) => [k, /** @type {any[]} */ (v).map(p => ({ ...p, timeUs: p.timeUs - contentDeltaUs }))]));
    clip.cover = { ...clip.cover, keyframes };
  }
  const loop = isObj(clip.animation) ? clip.animation.loop : undefined;
  if (loop) clip.animation = { ...clip.animation, loop: { ...loop, phaseUs: mod((loop.phaseUs || 0) + deltaUs, loop.durationUs) } };
}

/**
 * 速さを変えたとき: キーフレームは同じ絵の上に残るよう、時刻を長さの比で伸び縮みさせる（clip を書き換える）。
 * くり返し・始まり・終わりのアニメーションの長さは、そのまま。
 * @param {any} clip @param {number} oldLengthUs @param {number} newLengthUs
 */
export function scaleClipTimes(clip, oldLengthUs, newLengthUs) {
  if (isObj(clip.cover) && isObj(clip.cover.keyframes)) {
    const holder = { keyframes: { ...clip.cover.keyframes } };
    scaleClipTimes(holder, oldLengthUs, newLengthUs);
    clip.cover = { ...clip.cover, keyframes: holder.keyframes };
  }
  if (!isObj(clip.keyframes)) return;
  for (const k of ALL_KEYFRAME_PROPERTIES) {
    if (!clip.keyframes[k]) continue;
    let last = -Infinity;
    clip.keyframes[k] = clip.keyframes[k].map((/** @type {any} */ p) => {
      last = Math.max(last + 1, Math.round(p.timeUs * newLengthUs / oldLengthUs)); // 丸めで同じ時刻になったら、1 マイクロ秒ずらす
      return { ...p, timeUs: last };
    });
  }
}

/** 時刻の順を保って、点の時刻を移す（同じ時刻になったら、1 マイクロ秒ずらす）。 @param {readonly any[]} points @param {(t: number) => number} to */
function retimed(points, to) {
  let last = -Infinity;
  return points.map(p => { last = Math.max(last + 1, Math.round(to(p.timeUs))); return { ...p, timeUs: last }; });
}
/** 場面の一部だけのモザイク・ぼかし（cover）の動きの時刻を移す（clip を書き換える）。 @param {any} clip @param {(t: number) => number} to */
export function retimeCover(clip, to) {
  if (!isObj(clip.cover) || !isObj(clip.cover.keyframes)) return;
  clip.cover = { ...clip.cover, keyframes: Object.fromEntries(Object.entries(clip.cover.keyframes).map(([k, v]) => [k, retimed(/** @type {any[]} */ (v), to)])) };
}
/**
 * 速さ（長さと速度カーブ）を変えたときの、クリップの中の時刻と speedCurve の書き換え。使う元の範囲と、帯の始まりは変えない。timelineEndUs は呼ぶ側が書く。
 * - キーフレームは同じ絵の上に残す（速度カーブが前にも後にも無ければ、scaleClipTimes と同じ）。
 * - cover の動きは、速度カーブのある間は「中身の上の時刻」（元の時刻）で持つ。点と点の間も、同じ絵の上から動かない。
 * @param {any} clip @param {number} newLengthUs @param {readonly any[]|null} speedCurve null は一定の速さ
 */
export function retimeClip(clip, newLengthUs, speedCurve) {
  const oldLengthUs = clip.timelineEndUs - clip.timelineStartUs, start = clip.timelineStartUs, had = !!clip.speedCurve;
  if (!had && !speedCurve) { scaleClipTimes(clip, oldLengthUs, newLengthUs); return; }
  const own = { ...clip }, now = { ...clip, timelineEndUs: start + newLengthUs };
  if (speedCurve) now.speedCurve = speedCurve; else delete now.speedCurve;
  if (isObj(clip.keyframes)) clip.keyframes = Object.fromEntries(Object.entries(clip.keyframes).map(([k, v]) => [k, retimed(/** @type {any[]} */ (v), t => followSpeed(own, now, start + t) - start)]));
  const source = clip.sourceOutUs - clip.sourceInUs;
  if (had !== !!speedCurve) retimeCover(clip, t => (speedCurve ? t * source / oldLengthUs : t * newLengthUs / source));
  if (speedCurve) clip.speedCurve = speedCurve; else delete clip.speedCurve;
}

/** 始まり・終わりのアニメーションを、クリップの長さに収める（clip を書き換える）。長さが 0 になったものは消す。 @param {any} clip */
export function fitAnimation(clip) {
  if (!isObj(clip.animation)) return;
  const len = clip.timelineEndUs - clip.timelineStartUs, a = { ...clip.animation };
  if (a.out && a.out.durationUs > len) a.out = { ...a.out, durationUs: len };
  const room = len - (a.out ? a.out.durationUs : 0);
  if (a.in && a.in.durationUs > room) { if (room > 0) a.in = { ...a.in, durationUs: room }; else delete a.in; }
  if (Object.keys(a).length) clip.animation = a; else delete clip.animation;
}

/** 3 次ベジェ（始点 0、終点 1）の値。 @param {number} a @param {number} b @param {number} u */
const unitBezier = (a, b, u) => 3 * (1 - u) * (1 - u) * u * a + 3 * (1 - u) * u * u * b + u * u * u;

/** 次の点までの進み方。r は時間の割合（0〜1）。 @param {'hold'|number[]|undefined} ease @param {number} r */
function eased(ease, r) {
  if (ease === 'hold') return 0;
  if (!ease) return r;
  const [x1, y1, x2, y2] = ease;
  let lo = 0, hi = 1;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (unitBezier(x1, x2, m) < r) lo = m; else hi = m; }
  return unitBezier(y1, y2, (lo + hi) / 2);
}

/**
 * キーフレームの、時刻 timeUs（クリップの始まりから）の値。position・scale は {x, y}、rotation・opacity は {value}。
 * 最初の点より前は最初の点の値、最後の点より後は最後の点の値（loop を渡すと、くり返す・行き来する）。
 * @param {readonly any[]} points 時刻の順（1 つ以上） @param {number} timeUs @param {string} [loop] クリップの keyframeLoop @returns {{x?: number, y?: number, value?: number}}
 */
export function sampleKeyframes(points, timeUs, loop) {
  if (loop) timeUs = loopedTime(points, timeUs, loop);
  const pick = (/** @type {any} */ p) => ('value' in p ? { value: p.value } : { x: p.x, y: p.y });
  if (timeUs <= points[0].timeUs) return pick(points[0]);
  let i = points.length - 1;
  while (i > 0 && points[i].timeUs > timeUs) i--;
  const a = points[i], b = points[i + 1];
  if (!b) return pick(a);
  const s = eased(a.ease, (timeUs - a.timeUs) / (b.timeUs - a.timeUs));
  if ('value' in a) return { value: a.value + (b.value - a.value) * s };
  if (!a.path) return { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s };
  /** 曲がった通り道: つまみ 1 はこの点から、つまみ 2 は次の点からのずれ。 @param {number} p0 @param {number} h1 @param {number} h2 @param {number} p1 */
  const curve = (p0, h1, h2, p1) => (1 - s) ** 3 * p0 + 3 * (1 - s) ** 2 * s * (p0 + h1) + 3 * (1 - s) * s * s * (p1 + h2) + s ** 3 * p1;
  return { x: curve(a.x, a.path.x1, a.path.x2, b.x), y: curve(a.y, a.path.y1, a.path.y2, b.y) };
}
