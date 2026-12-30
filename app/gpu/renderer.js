// WebGL2 で 1 コマを描く。再生と書き出しは、同じ createRenderer / render を使う。
// 入力は絵（ImageBitmap・VideoFrame・canvas など）と値、出力は canvas。画面の失効は onLost で知らせ、自分では直さない。
import { BLEND_MODES, COLOR_KEYS } from '../project/v5.js';
import { CLARITY_SIGMA_RATIO, KEY, hexRgb, hueMatrix } from './color.js';
import { GpuRenderError } from './errors.js';
import { placement } from './geometry.js';
import { maskCenter } from './animation.js';
import { rasterizeMask } from '../pen-mask/raster.js';
import { MASK_SHAPES } from './names.js';
import { BLUR, COPY, LAYER, MOSAIC, PREP, TRANSITION, VERTEX } from './shaders.js';
import { transitionState } from './transition.js';
import { applyEffects, hasEffects } from './effects.js';
import { MORE_TRANSITION } from './shaders-more.js';

/** ぼかしの半径 radiusPx（画面の画素）→ sigma。実験的な初期値。 */
export const BLUR_SIGMA_PER_RADIUS = 0.5;
/** これより大きい sigma は、縮小してからぼかす（画素）。 */
const MAX_SIGMA = 8;
const IDENTITY = Object.freeze({ positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 });
const UNIT = { tSrc: 0, tDst: 1, tLow: 1, tFrom: 0, tTo: 1, tGlow: 1, uMaskTex: 2 };
/** ペンの形の型の、長い辺の上限（画素）と、持っておく数。実験的な初期値。 */
const PEN_TEXTURE_SIDE = 1024, PEN_TEXTURE_KEEP = 8;

/** @typedef {{source: any, look?: any, transform?: any, fit?: 'contain'|'cover', fade?: number, turn?: 0|90|180|270, maskMotion?: {dx: number, dy: number, sx: number, sy: number, rotationDeg: number}|null,
 *   covers?: {look: any, maskMotion?: any}[], effectTime?: {phase: number, seed: number}|null}} Layer covers: 同じ絵の一部だけに重ねるモザイク・ぼかし（効果より先に、絵に焼き込む）。effectTime: 動く効果の今の値（effects.js） */
/** @typedef {{type?: string, progress: number, from: (Layer|Group)[], to: (Layer|Group)[]}} Transition */
/** @typedef {{group: (Layer|{transition: Transition}|Group)[], look?: any, transform?: any, effectTime?: {phase: number, seed: number}|null}} Group まとまり（コンパウンド）: 中を 1 枚の絵（編集の画面の大きさ、透明）にしてから、look と transform を当てる */
/** @typedef {{width: number, height: number, fit?: 'contain'|'cover', background?: string, items: (Layer|{transition: Transition}|Group)[]}} Frame */

const sourceSize = (/** @type {any} */ s) => ({ width: s.displayWidth ?? s.videoWidth ?? s.width, height: s.displayHeight ?? s.videoHeight ?? s.height });

/**
 * @param {any} canvas HTMLCanvasElement か OffscreenCanvas。大きさは呼ぶ側が決める（描くたびに読む）。出力は透明を掛けた値
 * @param {{onLost?: () => void, preserveDrawingBuffer?: boolean}} [options]
 */
export function createRenderer(canvas, { onLost, preserveDrawingBuffer = false } = {}) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer });
  if (!gl) throw new GpuRenderError('WEBGL2_UNAVAILABLE', 'WebGL2 が使えない');
  let lost = false, disposed = false;
  const lostListener = (/** @type {any} */ e) => { e.preventDefault(); if (!disposed && !lost) { lost = true; if (onLost) onLost(); } };
  canvas.addEventListener('webglcontextlost', lostListener);
  const check = () => {
    if (disposed) throw new GpuRenderError('DISPOSED', '片付けたあとは描けない');
    if (!lost && gl.isContextLost()) { lost = true; if (onLost) onLost(); }
    if (lost) throw new GpuRenderError('CONTEXT_LOST', '画面の失効（context lost）。作り直すまで描けない');
  };
  check();
  const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);

  /** @type {Map<string, any>} */
  const programs = new Map();
  function program(/** @type {string} */ fs) {
    let p = programs.get(fs);
    if (p) return p;
    const id = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { check(); throw new GpuRenderError('GL_ERROR', 'shader: ' + gl.getShaderInfoLog(s)); }
      gl.attachShader(id, s); gl.deleteShader(s);
    }
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) { check(); throw new GpuRenderError('GL_ERROR', 'link: ' + gl.getProgramInfoLog(id)); }
    gl.useProgram(id);
    const cache = new Map();
    p = { id, u: (/** @type {string} */ n) => { if (!cache.has(n)) cache.set(n, gl.getUniformLocation(id, n)); return cache.get(n); } };
    for (const [n, unit] of Object.entries(UNIT)) if (p.u(n)) gl.uniform1i(p.u(n), unit);
    programs.set(fs, p);
    return p;
  }

  function texture() {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }
  /** 描き先は「名前と大きさ」ごとに 1 つ持ち、使わなくなったら捨てる。 @type {Map<string, {t: any, fb: any, w: number, h: number}>} */
  const targets = new Map();
  const used = new Set();
  function target(/** @type {string} */ name, /** @type {number} */ w, /** @type {number} */ h) {
    const id = name + ':' + w + 'x' + h;
    used.add(id);
    let r = targets.get(id);
    if (r) return r;
    gl.activeTexture(gl.TEXTURE0);
    const t = texture(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    r = { t, fb, w, h }; targets.set(id, r);
    return r;
  }
  const input = texture();
  const bind = (/** @type {number} */ unit, /** @type {any} */ t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); };
  const minFilter = (/** @type {any} */ t, /** @type {boolean} */ mip) => {
    bind(0, t);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  };
  /** 1 回描く。 @param {any} dst 描き先（null は canvas） @param {string} fs @param {any[]} textures @param {(p: any) => void} [set] */
  function pass(dst, fs, textures, set, blending = false) {
    const p = program(fs);
    gl.useProgram(p.id);
    textures.forEach((t, i) => bind(i, t));
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fb : null);
    gl.viewport(0, 0, dst ? dst.w : canvas.width, dst ? dst.h : canvas.height);
    if (blending) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); } else gl.disable(gl.BLEND);
    gl.uniform1i(p.u('uFlip'), dst ? 0 : 1);
    if (set) set(p);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** ぼかした絵（大きい sigma は縮小してから）。 @param {string} name @param {any} tex @param {number} w @param {number} h @param {number} sigma 素材の画素 */
  function blur(name, tex, w, h, sigma) {
    let n = 0;
    while (sigma / 2 ** n > MAX_SIGMA && Math.max(w, h) >> n > 1) {
      n++;
      const down = target(name + 'd' + n, Math.max(1, w >> n), Math.max(1, h >> n));
      pass(down, COPY, [tex]); tex = down.t;
    }
    const sw = Math.max(1, w >> n), sh = Math.max(1, h >> n), s = Math.min(MAX_SIGMA, sigma / 2 ** n);
    if (s <= 0) return tex;
    const a = target(name + 'x', sw, sh), b = target(name + 'y', sw, sh);
    pass(a, BLUR, [tex], p => { gl.uniform2f(p.u('uStep'), 1 / sw, 0); gl.uniform1f(p.u('uSigma'), s); });
    pass(b, BLUR, [a.t], p => { gl.uniform2f(p.u('uStep'), 0, 1 / sh); gl.uniform1f(p.u('uSigma'), s); });
    return b.t;
  }

  /** ペンの形の型（形・ぼかし・大きさが同じなら使い回す。毎コマは作らない） @type {Map<string, any>} */
  const penTextures = new Map();
  function penTexture(/** @type {any} */ mask, /** @type {{width: number, height: number}} */ picture) {
    const k = Math.min(1, PEN_TEXTURE_SIDE / Math.max(picture.width, picture.height));
    const w = Math.max(1, Math.round(picture.width * k)), h = Math.max(1, Math.round(picture.height * k));
    const key = JSON.stringify([w, h, mask.feather || 0, mask.points]);
    let t = penTextures.get(key);
    if (t) { penTextures.delete(key); penTextures.set(key, t); return t; }
    const data = rasterizeMask({ points: mask.points, closed: true }, w, h, { feather: mask.feather || 0 });
    gl.activeTexture(gl.TEXTURE2);
    t = texture();
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    penTextures.set(key, t);
    if (penTextures.size > PEN_TEXTURE_KEEP) { const old = /** @type {string} */ (penTextures.keys().next().value); gl.deleteTexture(penTextures.get(old)); penTextures.delete(old); }
    return t;
  }

  /** 素材を取り込み、置く前の効果（抜く・明瞭度・色 → モザイク → ぼかし）をかける。 */
  function prepare(/** @type {Layer} */ layer, /** @type {{width: number, height: number}} */ raw, /** @type {number} */ baseScale) {
    const { width: w, height: h } = raw, look = layer.look || {};
    let tex = /** @type {any} */ (layer).texture;
    if (!tex) {
      bind(0, input);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer.source);
      tex = input;
    }
    const color = look.color || {}, coloring = COLOR_KEYS.some(k => k !== 'clarity' && color[k]), clarity = (color.clarity || 0) / 100;
    if (look.chromaKey || coloring || clarity) {
      const low = clarity ? blur('low', tex, w, h, CLARITY_SIGMA_RATIO * Math.min(w, h)) : tex;
      const out = target('prep', w, h), key = look.chromaKey;
      pass(out, PREP, [tex, low], p => {
        gl.uniform1i(p.u('uKey'), key ? 1 : 0);
        if (key) {
          gl.uniform3fv(p.u('uKeyColor'), hexRgb(key.color || '#00ff00'));
          gl.uniform2f(p.u('uKeyRange'), KEY.near * (key.strength ?? 0.5), Math.max(1e-4, KEY.soft * (key.softness ?? 0.25)));
        }
        gl.uniform1i(p.u('uColor'), coloring ? 1 : 0);
        gl.uniform1f(p.u('uClarity'), clarity);
        for (const [u, k] of [['uTemp', 'temperature'], ['uTint', 'tint'], ['uBright', 'brightness'], ['uContrast', 'contrast'], ['uHigh', 'highlights'], ['uShadow', 'shadows'], ['uSat', 'saturation'], ['uVib', 'vibrance']]) gl.uniform1f(p.u(u), (color[k] || 0) / 100);
        const m = hueMatrix(color.hue || 0);
        gl.uniformMatrix3fv(p.u('uHue'), false, [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]); // 列の順
      });
      tex = out.t;
    }
    const block = look.mosaic ? look.mosaic.blockPx / baseScale : 0;
    if (block > 1) {
      const out = target('mosaic', w, h);
      pass(out, MOSAIC, [tex], p => { gl.uniform2f(p.u('uSize'), w, h); gl.uniform1f(p.u('uBlock'), block); });
      tex = out.t;
    }
    if (look.blur && look.blur.radiusPx > 0) tex = blur('blur', tex, w, h, look.blur.radiusPx * BLUR_SIGMA_PER_RADIUS / baseScale);
    return tex;
  }

  /** 図形マスクの種類の番号。 @param {any} mask */
  function shapeOf(mask) {
    const shape = !mask ? 0 : mask.shape === 'pen' ? MASK_SHAPES.length : MASK_SHAPES.indexOf(mask.shape);
    if (shape < 0) throw new GpuRenderError('UNKNOWN_TYPE', '知らない図形: ' + mask.shape);
    return shape;
  }

  /**
   * 絵を置く。under があるのは、normal 以外の混合のときだけ。
   * @param {any} dst @param {any} tex @param {any} under
   * @param {{matrix: number[], out: number[], area: number[], picture: {width: number, height: number}, crop?: any, whole?: boolean, mirror?: boolean[], turn: number, opacity: number, fade: number, mode: number, mask?: any, move?: any}} o
   *   whole: 切り抜きの窓の外も残す（傾きの中心にだけ、窓を使う）
   */
  function put(dst, tex, under, o) {
    const [a, b, c, d, e, f] = o.matrix, crop = o.crop || {}, mask = o.mask, shape = shapeOf(mask), pen = !!mask && mask.shape === 'pen';
    const move = (mask && o.move) || { dx: 0, dy: 0, sx: 1, sy: 1, rotationDeg: 0 }, penMap = pen ? penTexture(mask, o.picture) : null;
    // normal でも、描き先を tDst の場所に残さない（読みながら書くことになる）
    pass(dst, LAYER, [tex, under || tex, ...(penMap ? [penMap] : [])], p => {
      gl.uniformMatrix3fv(p.u('uMatrix'), false, [a, d, 0, b, e, 0, c, f, 1]);
      gl.uniform2f(p.u('uOutSize'), o.out[0], o.out[1]);
      gl.uniform4fv(p.u('uArea'), o.area);
      gl.uniform2f(p.u('uSize'), o.picture.width, o.picture.height);
      gl.uniform4f(p.u('uCrop'), crop.left || 0, crop.right || 0, crop.top || 0, crop.bottom || 0);
      gl.uniform1i(p.u('uWhole'), o.whole ? 1 : 0);
      gl.uniform1f(p.u('uTilt'), (crop.tiltDeg || 0) * Math.PI / 180);
      gl.uniform2i(p.u('uMirror'), o.mirror && o.mirror[0] ? 1 : 0, o.mirror && o.mirror[1] ? 1 : 0);
      gl.uniform1i(p.u('uTurn'), o.turn);
      gl.uniform1f(p.u('uOpacity'), Math.min(1, o.opacity));
      gl.uniform1f(p.u('uFade'), o.fade);
      gl.uniform1i(p.u('uMode'), o.mode);
      gl.uniform1i(p.u('uMask'), mask ? 1 : 0);
      if (mask) {
        gl.uniform1i(p.u('uShape'), shape);
        // 図形は、動きを中心・大きさ・角度に足す。ペンの形は、型を読む場所を逆向きに動かす
        gl.uniform4f(p.u('uMaskBox'), 0.5 + (mask.centerX || 0) + move.dx, 0.5 + (mask.centerY || 0) + move.dy, (mask.width ?? 1) * move.sx, (mask.height ?? 1) * move.sy);
        gl.uniform1f(p.u('uMaskRot'), ((mask.rotationDeg || 0) + move.rotationDeg) * Math.PI / 180);
        if (pen) {
          const center = maskCenter(mask);
          gl.uniform4f(p.u('uPenMove'), center.x, center.y, move.dx, move.dy);
          gl.uniform3f(p.u('uPenTurn'), move.sx, move.sy, move.rotationDeg * Math.PI / 180);
        }
        gl.uniform1f(p.u('uFeather'), mask.feather || 0);
        gl.uniform1f(p.u('uRound'), mask.cornerRadius || 0);
        gl.uniform1i(p.u('uInvert'), mask.invert ? 1 : 0);
      }
    }, !under);
  }

  /**
   * 効果のある層: 置く前の 1 枚に、マスクと一部だけのモザイク（covers）まで焼き込み、効果をかける。切り抜きの窓・反転・不透明度は、あとで置くときに当てる。
   * @param {Layer} layer @param {{width: number, height: number}} raw @param {{width: number, height: number}} picture @param {number} baseScale
   * @param {number} view 素材の 1 画素が、出力の何画素になるか @param {number} short 編集の画面の短い辺
   */
  function bake(layer, raw, picture, baseScale, view, short) {
    const long = Math.max(picture.width, picture.height), crop = (layer.look && layer.look.crop) || {};
    // 大きさは、出力に足りる 2 の累乗倍（拡大の動きの途中で、毎コマ作り直さない）。素材と出力の大きいほうは超えない
    const k = Math.min(2 ** Math.ceil(Math.log2(view)), Math.max(long, canvas.width, canvas.height) / long, maxSize / long);
    const w = Math.max(1, Math.round(picture.width * k)), h = Math.max(1, Math.round(picture.height * k)), out = target('bake', w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fb); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    for (const x of [layer, ...(layer.covers || []).map(c => ({ ...c, source: layer.source }))]) {
      const tex = prepare(x, raw, baseScale), shrink = k < 0.75;
      if (shrink) minFilter(tex, true);
      put(out, tex, null, { matrix: [1 / w, 0, 0, 0, 1 / h, 0], out: [w, h], area: [0, 0, w, h], picture, crop, whole: true, turn: layer.turn || 0, opacity: 1, fade: 1, mode: 0, mask: x.look && x.look.mask, move: x.maskMotion });
      if (shrink) minFilter(tex, false);
    }
    if (!hasEffects(layer.look)) return out.t;
    const win = [crop.left || 0, crop.top || 0, 1 - (crop.left || 0) - (crop.right || 0), 1 - (crop.top || 0) - (crop.bottom || 0)];
    return applyEffects({ gl, target, pass, blur }, out.t, w, h, { effects: layer.look.effects, win, size: [picture.width * baseScale * win[2], picture.height * baseScale * win[3]], unit: baseScale / k, short, time: layer.effectTime || null });
  }

  /** 1 枚を、今の下地 state.front に重ねる。 */
  function drawLayer(/** @type {Frame} */ frame, /** @type {Layer} */ layer, /** @type {{front: any, spare: () => any, back: any}} */ state) {
    const look = layer.look || {}, t = { ...IDENTITY, ...layer.transform }, turn = layer.turn || 0;
    const raw = /** @type {any} */ (layer).texture ? /** @type {any} */ (layer).size : sourceSize(layer.source);
    if (!(raw.width > 0 && raw.height > 0)) throw new GpuRenderError('INVALID_INPUT', '素材の大きさが取れない（閉じた VideoFrame・ImageBitmap ではないか）');
    if (raw.width > maxSize || raw.height > maxSize) throw new GpuRenderError('SOURCE_TOO_LARGE', '素材が大きすぎる（上限 ' + maxSize + ' 画素）');
    const mode = BLEND_MODES.indexOf(look.blendMode || 'normal');
    if (mode < 0) throw new GpuRenderError('UNKNOWN_TYPE', '知らない混合モード: ' + look.blendMode);
    shapeOf(look.mask);
    const swap = turn === 90 || turn === 270, picture = swap ? { width: raw.height, height: raw.width } : raw;
    if (!(t.scaleX > 0 && t.scaleY > 0 && t.opacity > 0)) return; // アニメーションの始まりの大きさ 0 など。何も見えない
    const view = state.view, place = placement(view, frame, picture, layer.fit || frame.fit || 'contain', t), toOut = Math.min(view.width / frame.width, view.height / frame.height);
    const baked = hasEffects(look) || !!(layer.covers && layer.covers.length);
    const tex = baked ? bake(layer, raw, picture, place.baseScale, place.baseScale * toOut * Math.max(t.scaleX, t.scaleY), Math.min(frame.width, frame.height)) : prepare(layer, raw, place.baseScale);
    // 縮めて置くときは、ちらつかないように縮小用の段を作る
    const shrink = place.baseScale * Math.min(t.scaleX, t.scaleY) * toOut < 0.75;
    if (shrink) minFilter(tex, true);
    const normal = mode === 0, dst = normal ? state.front : (state.back || (state.back = state.spare()));
    // 焼き込んだ絵は、向き・傾き・マスクがもう当たっている
    const crop = baked && look.crop ? { ...look.crop, tiltDeg: 0 } : look.crop;
    put(dst, tex, normal ? null : state.front.t, { matrix: place.matrix, out: [view.width, view.height], area: place.area, picture, crop, mirror: [!!look.flipHorizontal, !!look.flipVertical], turn: baked ? 0 : turn, opacity: t.opacity, fade: layer.fade ?? 1, mode, mask: baked ? undefined : look.mask, move: layer.maskMotion });
    if (shrink) minFilter(tex, false); // 次に使うときに、古い縮小の段を読まない
    if (!normal) { const old = state.front; state.front = dst; state.back = old; }
  }

  /** 下地の色（0〜1）。'#rrggbb' でなければ黒。 @param {string|undefined} v */
  const rgbOf = v => (typeof v === 'string' && /^#[0-9a-f]{6}$/.test(v) ? [1, 3, 5].map(i => parseInt(v.slice(i, i + 2), 16) / 255) : [0, 0, 0]);
  /** 重なりを 1 枚の絵にする。 @returns {any} 描き先 */
  function compose(/** @type {Frame} */ frame, /** @type {Frame['items']} */ items, /** @type {string} */ name, /** @type {boolean} */ black, /** @type {{width: number, height: number}} */ view = canvas) {
    const w = view.width, h = view.height;
    const clear = (/** @type {any} */ dst) => { gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb); gl.disable(gl.SCISSOR_TEST); const [r, g, b] = black ? rgbOf(frame.background) : [0, 0, 0]; gl.clearColor(r, g, b, black ? 1 : 0); gl.clear(gl.COLOR_BUFFER_BIT); };
    const state = { front: target(name + 'a', w, h), back: null, spare: () => target(name + 'b', w, h), view: { width: w, height: h } };
    clear(state.front);
    for (const [n, item] of items.entries()) {
      if ('group' in item) { drawGroup(frame, item, state, name + 'g' + n); continue; }
      if (!('transition' in item)) { drawLayer(frame, item, state); continue; }
      const { type = 'mix', progress, from, to } = item.transition, s = transitionState(type, progress);
      const a = compose(frame, from, name + 'f', false, view), b = compose(frame, to, name + 't', false, view);
      const out = target(name + 'm', w, h);
      const m = Math.min(w / frame.width, h / frame.height), ox = (w - frame.width * m) / 2, oy = (h - frame.height * m) / 2;
      pass(out, s.more === undefined ? TRANSITION : MORE_TRANSITION, [a.t, b.t], p => {
        gl.uniform4f(p.u('uArea'), ox, oy, ox + frame.width * m, oy + frame.height * m);
        gl.uniform2f(p.u('uOutSize'), w, h);
        if (s.more !== undefined) { gl.uniform1i(p.u('uKind'), s.more); gl.uniform1f(p.u('uP'), s.p); return; }
        gl.uniform4f(p.u('uFrom'), s.from.dx, s.from.dy, s.from.scale, s.from.weight);
        gl.uniform4f(p.u('uTo'), s.to.dx, s.to.dy, s.to.scale, s.to.weight);
        gl.uniform4f(p.u('uDip'), ...s.dip.color, s.dip.amount);
      });
      minFilter(out.t, false);
      pass(state.front, COPY, [out.t], undefined, true);
    }
    return state.front;
  }

  /** まとまりを 1 枚の絵にしてから、下地に重ねる。絵の大きさは、編集の画面が出力に占める大きさ。 */
  function drawGroup(/** @type {Frame} */ frame, /** @type {Group} */ group, /** @type {any} */ state, /** @type {string} */ name) {
    const m = Math.min(state.view.width / frame.width, state.view.height / frame.height);
    const size = { width: Math.max(1, Math.round(frame.width * m)), height: Math.max(1, Math.round(frame.height * m)) };
    const inner = compose(frame, group.group, name, false, size);
    drawLayer(frame, /** @type {any} */ ({ texture: inner.t, size, look: group.look, transform: group.transform, fit: 'contain', effectTime: group.effectTime }), state);
  }

  return {
    get lost() { return lost; },
    /** 1 コマを描く。描けないときは GpuRenderError（途中の canvas は書き換えない）。 @param {Frame} frame */
    render(frame) {
      check();
      if (!(frame.width > 0 && frame.height > 0)) throw new GpuRenderError('INVALID_INPUT', '画面の大きさが無い');
      used.clear();
      try {
        const out = compose(frame, frame.items, '', frame.background !== 'transparent');
        pass(null, COPY, [out.t]);
      } catch (e) { check(); throw e; }
      const error = gl.getError();
      check();
      if (error) throw new GpuRenderError('GL_ERROR', 'WebGL のエラー 0x' + error.toString(16));
      // 使わなかった描き先は持ち続けない（4K の絵 1 枚で約 33 MB）
      for (const [name, r] of targets) if (!used.has(name)) { gl.deleteTexture(r.t); gl.deleteFramebuffer(r.fb); targets.delete(name); }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      canvas.removeEventListener('webglcontextlost', lostListener);
      for (const r of targets.values()) { gl.deleteTexture(r.t); gl.deleteFramebuffer(r.fb); }
      for (const p of programs.values()) gl.deleteProgram(p.id);
      for (const t of penTextures.values()) gl.deleteTexture(t);
      penTextures.clear();
      gl.deleteTexture(input);
      targets.clear(); programs.clear();
    }
  };
}
