// 再生計画（Render Plan v1）の検査。変換（compile-render-plan.js）とは独立に、計画の値だけ（と、渡されれば元の編集データ）から確かめる。
// 仕様: docs/design/render-plan-v1.md §9・§10 と render-plan-v1.schema.json（形の検査は手書き）。
// 診断の表（severity・blocksPreview・blocksExport）も、変換側の表を使わずにここに書き写して照合する。
// JSON から読み戻したものもそのまま検査できる。

/**
 * @typedef {{code: string, path: string, message: string}} PlanIssue
 * @typedef {{valid: boolean, errors: PlanIssue[]}} PlanValidationResult
 * @typedef {{project?: unknown}} PlanValidationOptions
 */

// §9 の表（21種類）。[severity, blocksPreview, blocksExport]
const TABLE = {
  ASSET_MISSING: ['error', true, true],
  ASSET_FINGERPRINT_MISMATCH: ['error', true, true],
  MEDIA_INDEX_MISSING: ['error', true, true],
  MEDIA_INDEX_STALE: ['error', true, true],
  PTS_DISCONTINUITY: ['warning', false, false],
  PTS_GAP_UNRESOLVED: ['error', true, true],
  UNSUPPORTED_EFFECT: ['error', true, true],
  UNSUPPORTED_TRANSITION: ['error', true, true],
  UNSUPPORTED_HDR_SOURCE: ['warning', false, true],
  UNKNOWN_COLOR_INTERPRETATION: ['error', true, true],
  UNSUPPORTED_COLOR_ENCODING: ['error', true, true],
  UNSUPPORTED_AUDIO_LAYOUT: ['error', true, true],
  AUDIO_LFE_OMITTED: ['warning', false, false],
  AUDIO_POTENTIAL_CLIPPING: ['warning', false, false],
  AUDIO_TRIM_UNRESOLVED: ['error', true, true],
  VIDEO_TRACK_OVERLAP: ['error', true, true],
  DUPLICATE_Z_ORDER: ['error', true, true],
  INVALID_CLIP_RANGE: ['error', true, true],
  UNSUPPORTED_PLAYBACK_RATE: ['error', true, true],
  STREAM_NOT_FOUND: ['error', true, true],
  STORAGE_REF_UNRESOLVED: ['error', true, true]
};
const ORIENTATIONS = ['normal', 'mirror-horizontal', 'rotate-180', 'mirror-vertical', 'transpose', 'rotate-90', 'transverse', 'rotate-270'];
const VIDEO_COLOR = ['rec709-sdr', 'hdr-pq', 'hdr-hlg', 'unknown'];
const IMAGE_COLOR = ['rec709-sdr', 'srgb-sdr', 'hdr-pq', 'hdr-hlg', 'unknown'];
const LAYOUTS = ['mono', 'stereo', '3.0', '5.0', '5.1'];
const PIPELINE = { inputPolicy: 'sdr-rec709-srgb-only', workingSpace: 'linear-rec709', outputSpace: 'rec709-sdr', compositing: 'source-over', alphaRepresentation: 'premultiplied' };
const URL_SCHEMES = /^(file|https?|blob|data|filesystem|ftp|wss?|content|javascript|about|chrome|chrome-extension|moz-extension|safari-extension|capacitor|ms-appx|ms-appdata):/i;

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v */
const isSafeUs = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
/** @param {unknown} v */
const isPosInt = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
/** @param {unknown} v */
const isSafeInt = v => typeof v === 'number' && Number.isSafeInteger(v);
/** @param {unknown} v */
const isNum = v => typeof v === 'number' && Number.isFinite(v);
/** @param {unknown} v */
const isId = v => typeof v === 'string' && [...v].length >= 1 && [...v].length <= 256;
/** @param {unknown} v */
const isStr = v => typeof v === 'string' && v.length >= 1;
/** @param {string} a @param {string} b */
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** パス・URL に見える鍵か（storageRef・ref）。 @param {string} s */
function looksLikePathOrUrl(s) {
  return URL_SCHEMES.test(s) || s.includes('://') || /^[a-zA-Z]:[\\/]/.test(s) || /^[/\\~]/.test(s) || s.startsWith('./') || s.startsWith('../') || s.includes('\\');
}

/**
 * parameters の中身が JSON にそのまま書ける値だけか（関数・クラスのオブジェクト・BigInt・NaN などを入れない）。
 * @param {unknown} v @param {number} depth @returns {boolean}
 */
function isPlainJson(v, depth) {
  if (depth > 20) return false;
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(x => isPlainJson(x, depth + 1));
  if (typeof v === 'object') {
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return false;
    return Object.values(/** @type {object} */ (v)).every(x => isPlainJson(x, depth + 1));
  }
  return false;
}

/**
 * 再生計画を検査する。
 * @param {unknown} plan
 * @param {PlanValidationOptions} [options] project を渡すと、計画の見出し・Sequence の設定・クリップの写しが元の編集データと一致するかも確かめる
 * @returns {PlanValidationResult}
 */
export function validateRenderPlan(plan, options = {}) {
  /** @type {PlanIssue[]} */
  const errors = [];
  /** @param {string} code @param {string} path @param {string} message */
  const err = (code, path, message) => { if (errors.length < 1000) errors.push({ code, path, message }); };
  const done = () => ({ valid: errors.length === 0, errors });
  /** @param {Record<string, any>} o @param {string[]} req @param {string[]} opt @param {string} path */
  const keys = (o, req, opt, path) => {
    for (const k of req) if (!(k in o)) err('MISSING_FIELD', path + '.' + k, k + ' がない');
    for (const k of Object.keys(o)) if (!req.includes(k) && !opt.includes(k)) err('UNKNOWN_FIELD', path + '.' + k, '仕様に無い項目 ' + k + '（時刻表の中身・ファイル名・ブラウザーの部品などは入れない）');
  };
  /** @param {boolean} ok @param {string} path @param {string} msg */
  const need = (ok, path, msg) => { if (!ok) err('VALUE_INVALID', path, msg); return ok; };
  /** @param {unknown} r @param {string} path */
  const rational = (r, path) => {
    if (!need(isObj(r), path, '{num, den}')) return;
    keys(/** @type {any} */ (r), ['num', 'den'], [], path);
    need(isPosInt(/** @type {any} */ (r).num) && isPosInt(/** @type {any} */ (r).den), path, 'num・den は正の安全な整数');
  };
  /** @param {unknown} t @param {string} path */
  const transform = (t, path) => {
    if (!need(isObj(t), path, 'transform がない')) return;
    const T = /** @type {Record<string, any>} */ (t);
    keys(T, ['positionX', 'positionY', 'scaleX', 'scaleY', 'rotationDeg', 'opacity', 'anchorX', 'anchorY'], [], path);
    for (const k of ['positionX', 'positionY', 'rotationDeg']) need(isNum(T[k]), path + '.' + k, '有限の数');
    for (const k of ['scaleX', 'scaleY']) need(isNum(T[k]) && T[k] > 0, path + '.' + k, '正の有限の数');
    for (const k of ['opacity', 'anchorX', 'anchorY']) need(isNum(T[k]) && T[k] >= 0 && T[k] <= 1, path + '.' + k, '0〜1');
  };

  if (!isObj(plan)) { err('NOT_OBJECT', '$', '再生計画がオブジェクトでない'); return done(); }
  const R = plan;
  keys(R, ['schemaVersion', 'renderSemanticsVersion', 'projectSchemaVersion', 'projectId', 'projectRevision', 'sequenceId', 'compilerVersion', 'planStatus', 'sequence', 'durationUs', 'videoLayers', 'audioTracks', 'assetDependencies', 'diagnostics'], [], '$');
  need(R.schemaVersion === 1, '$.schemaVersion', '1');
  need(R.renderSemanticsVersion === 1, '$.renderSemanticsVersion', '1');
  need(R.projectSchemaVersion === 1, '$.projectSchemaVersion', '1');
  need(isId(R.projectId), '$.projectId', 'ID');
  need(isSafeUs(R.projectRevision), '$.projectRevision', '0 以上の安全な整数');
  need(isId(R.sequenceId), '$.sequenceId', 'ID');
  need(isStr(R.compilerVersion), '$.compilerVersion', '空でない文字列');
  need(['ready', 'preview-only', 'blocked'].includes(R.planStatus), '$.planStatus', 'ready / preview-only / blocked');
  need(isSafeUs(R.durationUs), '$.durationUs', '0 以上の安全な整数');

  // ---- sequence ----
  if (need(isObj(R.sequence), '$.sequence', 'sequence がない')) {
    const S = R.sequence;
    keys(S, ['width', 'height', 'frameRate', 'audioSampleRate', 'audioChannelLayout', 'colorPipeline'], [], '$.sequence');
    need(isPosInt(S.width) && isPosInt(S.height), '$.sequence', 'width・height は正の整数');
    rational(S.frameRate, '$.sequence.frameRate');
    need(isSafeInt(S.audioSampleRate) && S.audioSampleRate >= 8000 && S.audioSampleRate <= 192000, '$.sequence.audioSampleRate', '8000〜192000');
    need(S.audioChannelLayout === 'stereo', '$.sequence.audioChannelLayout', 'stereo');
    if (need(isObj(S.colorPipeline), '$.sequence.colorPipeline', 'colorPipeline がない')) {
      keys(S.colorPipeline, Object.keys(PIPELINE), [], '$.sequence.colorPipeline');
      for (const [k, v] of Object.entries(PIPELINE)) need(S.colorPipeline[k] === v, '$.sequence.colorPipeline.' + k, v);
    }
  }

  // ---- diagnostics（表どおりか、planStatus が手順どおりか） ----
  /** @type {{code: string, scope: {kind: string, id: string}|null, parameters: Record<string, any>}[]} */
  const D = [];
  if (need(Array.isArray(R.diagnostics), '$.diagnostics', '配列')) {
    R.diagnostics.forEach((/** @type {unknown} */ d, /** @type {number} */ i) => {
      const p = '$.diagnostics[' + i + ']';
      if (!need(isObj(d), p, 'オブジェクト')) return;
      keys(d, ['code', 'severity', 'blocksPreview', 'blocksExport'], ['scope', 'parameters'], p);
      const row = /** @type {Record<string, any[]>} */ (TABLE)[d.code];
      if (!row) { err('UNKNOWN_DIAGNOSTIC_CODE', p + '.code', 'v1 に無い診断コード ' + String(d.code)); return; }
      if (d.severity !== row[0] || d.blocksPreview !== row[1] || d.blocksExport !== row[2]) err('DIAGNOSTIC_TABLE_MISMATCH', p, d.code + ' の severity・blocksPreview・blocksExport が §9 の表と違う');
      let scope = null;
      if ('scope' in d) {
        if (need(isObj(d.scope), p + '.scope', 'オブジェクト')) {
          keys(d.scope, ['kind', 'id'], [], p + '.scope');
          need(['project', 'sequence', 'track', 'clip', 'asset', 'stream'].includes(d.scope.kind), p + '.scope.kind', 'project / sequence / track / clip / asset / stream');
          need(isId(d.scope.id), p + '.scope.id', 'ID');
          scope = d.scope;
        }
      }
      if ('parameters' in d) need(isObj(d.parameters) && isPlainJson(d.parameters, 0), p + '.parameters', 'JSON にそのまま書ける値だけのオブジェクト');
      D.push({ code: d.code, scope, parameters: isObj(d.parameters) ? d.parameters : {} });
    });
    const status = R.diagnostics.some((/** @type {any} */ d) => d && d.blocksPreview === true) ? 'blocked'
      : R.diagnostics.some((/** @type {any} */ d) => d && d.blocksExport === true) ? 'preview-only' : 'ready';
    if (R.planStatus !== status) err('PLAN_STATUS_MISMATCH', '$.planStatus', 'planStatus は診断から ' + status + ' になるはず');
  }
  /** @param {string} code @param {string} kind @param {string} id @param {(p: Record<string, any>) => boolean} [pred] */
  const hasDiag = (code, kind, id, pred) => D.some(d => d.code === code && d.scope && d.scope.kind === kind && d.scope.id === id && (!pred || pred(d.parameters)));

  // ---- videoLayers ----
  /** @type {Set<string>} */
  const trackIds = new Set();
  /** @type {Set<string>} */
  const clipIds = new Set();
  /** @type {{assetId: string, streamId: string|null, kind: 'video'|'image'|'audio'}[]} */
  const uses = [];
  /** @type {Map<string, Record<string, any>>} */
  const planClips = new Map();
  let maxEnd = 0;
  /**
   * クリップの共通部分（区間）を調べる。
   * @param {Record<string, any>} c @param {string} p @param {boolean} hasSource
   */
  const clipTiming = (c, p, hasSource) => {
    const ok = need(isSafeUs(c.timelineStartUs), p + '.timelineStartUs', '0 以上の安全な整数') & need(isSafeUs(c.timelineEndUs), p + '.timelineEndUs', '0 以上の安全な整数');
    if (ok && c.timelineEndUs > maxEnd) maxEnd = c.timelineEndUs;
    const id = typeof c.id === 'string' ? c.id : '';
    if (ok && c.timelineStartUs >= c.timelineEndUs && !hasDiag('INVALID_CLIP_RANGE', 'clip', id)) err('CLIP_RANGE_INVALID', p, 'timelineStartUs < timelineEndUs でない（INVALID_CLIP_RANGE の診断も無い）');
    if (!hasSource) return;
    const sok = need(isSafeUs(c.sourceInUs), p + '.sourceInUs', '0 以上の安全な整数') & need(isSafeUs(c.sourceOutUs), p + '.sourceOutUs', '0 以上の安全な整数');
    if (sok && c.sourceInUs > c.sourceOutUs && !hasDiag('UNSUPPORTED_PLAYBACK_RATE', 'clip', id)) err('REVERSE_PLAYBACK', p, 'sourceInUs > sourceOutUs（UNSUPPORTED_PLAYBACK_RATE の診断も無い）');
    if (sok && c.sourceInUs === c.sourceOutUs && !hasDiag('INVALID_CLIP_RANGE', 'clip', id)) err('CLIP_RANGE_INVALID', p, 'source の長さが 0（INVALID_CLIP_RANGE の診断も無い）');
  };
  /** @param {unknown} v @param {string} p */
  const addClipId = (v, p) => {
    if (!need(isId(v), p, 'ID')) return;
    if (clipIds.has(/** @type {string} */ (v))) err('DUPLICATE_ID', p, 'Clip ID ' + v + ' が重複');
    clipIds.add(/** @type {string} */ (v));
  };
  /** @param {unknown} v @param {string} p */
  const addTrackId = (v, p) => {
    if (!need(isId(v), p, 'ID')) return;
    if (trackIds.has(/** @type {string} */ (v))) err('DUPLICATE_ID', p, 'Track ID ' + v + ' が重複');
    trackIds.add(/** @type {string} */ (v));
  };
  if (need(Array.isArray(R.videoLayers), '$.videoLayers', '配列')) {
    /** @type {Map<number, number>} */
    const zCount = new Map();
    /** @type {[number, string]|null} */
    let prevLayer = null;
    R.videoLayers.forEach((/** @type {unknown} */ l, /** @type {number} */ i) => {
      const p = '$.videoLayers[' + i + ']';
      if (!need(isObj(l), p, 'オブジェクト')) return;
      keys(l, ['trackId', 'zOrder', 'enabled', 'clips'], [], p);
      addTrackId(l.trackId, p + '.trackId');
      need(typeof l.enabled === 'boolean', p + '.enabled', '真偽値');
      if (need(isSafeInt(l.zOrder), p + '.zOrder', '安全な整数')) {
        zCount.set(l.zOrder, (zCount.get(l.zOrder) || 0) + 1);
        const cur = /** @type {[number, string]} */ ([l.zOrder, String(l.trackId)]);
        if (prevLayer && (cur[0] < prevLayer[0] || (cur[0] === prevLayer[0] && cmpStr(cur[1], prevLayer[1]) <= 0))) err('NOT_CANONICAL_ORDER', p, 'レイヤーが zOrder（同じなら trackId）の昇順でない');
        prevLayer = cur;
      }
      if (!need(Array.isArray(l.clips), p + '.clips', '配列')) return;
      /** @type {[number, string]|null} */
      let prevClip = null;
      /** @type {{s: number, e: number}[]} */
      const ranges = [];
      l.clips.forEach((/** @type {unknown} */ c, /** @type {number} */ j) => {
        const q = p + '.clips[' + j + ']';
        if (!need(isObj(c), q, 'オブジェクト')) return;
        if (c.kind === 'video') {
          keys(c, ['kind', 'id', 'assetId', 'streamId', 'timelineStartUs', 'timelineEndUs', 'sourceInUs', 'sourceOutUs', 'sourceOrientation', 'colorInterpretation', 'transform'], [], q);
          need(isId(c.streamId), q + '.streamId', 'ID');
          need(VIDEO_COLOR.includes(c.colorInterpretation), q + '.colorInterpretation', VIDEO_COLOR.join(' / '));
        } else if (c.kind === 'image') {
          keys(c, ['kind', 'id', 'assetId', 'timelineStartUs', 'timelineEndUs', 'sourceOrientation', 'colorInterpretation', 'transform'], [], q);
          need(IMAGE_COLOR.includes(c.colorInterpretation), q + '.colorInterpretation', IMAGE_COLOR.join(' / '));
        } else { err('VALUE_INVALID', q + '.kind', 'video / image'); return; }
        addClipId(c.id, q + '.id');
        need(isId(c.assetId), q + '.assetId', 'ID');
        need(ORIENTATIONS.includes(c.sourceOrientation), q + '.sourceOrientation', ORIENTATIONS.join(' / '));
        transform(c.transform, q + '.transform');
        clipTiming(c, q, c.kind === 'video');
        if (typeof c.id === 'string') planClips.set(c.id, c);
        if (typeof c.assetId === 'string') uses.push({ assetId: c.assetId, streamId: c.kind === 'video' && typeof c.streamId === 'string' ? c.streamId : null, kind: c.kind });
        if (isSafeUs(c.timelineStartUs)) {
          const cur = /** @type {[number, string]} */ ([c.timelineStartUs, String(c.id)]);
          if (prevClip && (cur[0] < prevClip[0] || (cur[0] === prevClip[0] && cmpStr(cur[1], prevClip[1]) <= 0))) err('NOT_CANONICAL_ORDER', q, 'クリップが開始時刻（同じなら ID）の昇順でない');
          prevClip = cur;
          if (isSafeUs(c.timelineEndUs) && c.timelineStartUs < c.timelineEndUs) ranges.push({ s: c.timelineStartUs, e: c.timelineEndUs });
        }
        // 色: 表示されるレイヤーのクリップには、色の状態に合った診断が要る（§10 の 9）
        if (l.enabled === true && typeof c.id === 'string') {
          const ci = c.colorInterpretation;
          if ((ci === 'hdr-pq' || ci === 'hdr-hlg') && !hasDiag('UNSUPPORTED_HDR_SOURCE', 'clip', c.id) && !hasDiag('UNKNOWN_COLOR_INTERPRETATION', 'clip', c.id)) err('COLOR_DIAGNOSTIC_MISSING', q, 'HDR のクリップに UNSUPPORTED_HDR_SOURCE の診断が無い');
          if (ci === 'unknown' && !hasDiag('UNKNOWN_COLOR_INTERPRETATION', 'clip', c.id) && !hasDiag('UNSUPPORTED_COLOR_ENCODING', 'clip', c.id)) err('COLOR_DIAGNOSTIC_MISSING', q, '色が unknown のクリップに UNKNOWN_COLOR_INTERPRETATION／UNSUPPORTED_COLOR_ENCODING の診断が無い');
        }
      });
      // 同じレイヤーの中の重なり（§10 の 5）
      ranges.sort((a, b) => a.s - b.s || a.e - b.e);
      for (let k = 1; k < ranges.length; k++) {
        if (ranges[k].s < ranges[k - 1].e && !hasDiag('VIDEO_TRACK_OVERLAP', 'track', String(l.trackId))) { err('VIDEO_OVERLAP', p, '同じレイヤーのクリップが重なっている（VIDEO_TRACK_OVERLAP の診断も無い）'); break; }
      }
    });
    for (const [z, n] of zCount) if (n > 1 && !D.some(d => d.code === 'DUPLICATE_Z_ORDER')) err('DUPLICATE_Z_ORDER', '$.videoLayers', 'zOrder ' + z + ' が重複（DUPLICATE_Z_ORDER の診断も無い）');
  }

  // ---- audioTracks ----
  if (need(Array.isArray(R.audioTracks), '$.audioTracks', '配列')) {
    /** @type {Set<number>} */
    const orders = new Set();
    /** @type {[number, string]|null} */
    let prev = null;
    R.audioTracks.forEach((/** @type {unknown} */ t, /** @type {number} */ i) => {
      const p = '$.audioTracks[' + i + ']';
      if (!need(isObj(t), p, 'オブジェクト')) return;
      keys(t, ['trackId', 'order', 'enabled', 'muted', 'gain', 'clips'], [], p);
      addTrackId(t.trackId, p + '.trackId');
      if (need(isSafeInt(t.order), p + '.order', '安全な整数')) {
        if (orders.has(t.order)) err('DUPLICATE_AUDIO_ORDER', p + '.order', 'order が重複');
        orders.add(t.order);
        const cur = /** @type {[number, string]} */ ([t.order, String(t.trackId)]);
        if (prev && (cur[0] < prev[0] || (cur[0] === prev[0] && cmpStr(cur[1], prev[1]) <= 0))) err('NOT_CANONICAL_ORDER', p, 'トラックが order（同じなら trackId）の昇順でない');
        prev = cur;
      }
      need(typeof t.enabled === 'boolean' && typeof t.muted === 'boolean', p, 'enabled・muted は真偽値');
      need(isNum(t.gain) && t.gain >= 0, p + '.gain', '0 以上の有限の数');
      if (!need(Array.isArray(t.clips), p + '.clips', '配列')) return;
      /** @type {[number, string]|null} */
      let prevClip = null;
      t.clips.forEach((/** @type {unknown} */ c, /** @type {number} */ j) => {
        const q = p + '.clips[' + j + ']';
        if (!need(isObj(c), q, 'オブジェクト')) return;
        keys(c, ['kind', 'id', 'assetId', 'streamId', 'timelineStartUs', 'timelineEndUs', 'sourceInUs', 'sourceOutUs', 'sourceChannelLayout', 'gain', 'pan', 'fadeInUs', 'fadeOutUs', 'muted'], [], q);
        need(c.kind === 'audio', q + '.kind', 'audio');
        addClipId(c.id, q + '.id');
        need(isId(c.assetId) && isId(c.streamId), q, 'assetId・streamId は ID');
        need(LAYOUTS.includes(c.sourceChannelLayout), q + '.sourceChannelLayout', LAYOUTS.join(' / '));
        need(isNum(c.gain) && c.gain >= 0, q + '.gain', '0 以上の有限の数');
        need(isNum(c.pan) && c.pan >= -1 && c.pan <= 1, q + '.pan', '−1〜1');
        need(typeof c.muted === 'boolean', q + '.muted', '真偽値');
        clipTiming(c, q, true);
        if (need(isSafeUs(c.fadeInUs) && isSafeUs(c.fadeOutUs), q, 'fadeInUs・fadeOutUs は 0 以上の安全な整数') && isSafeUs(c.timelineStartUs) && isSafeUs(c.timelineEndUs)) {
          need(c.fadeInUs + c.fadeOutUs <= Math.max(0, c.timelineEndUs - c.timelineStartUs), q, 'fadeInUs + fadeOutUs がクリップの長さを超える');
        }
        if (typeof c.assetId === 'string' && typeof c.streamId === 'string') uses.push({ assetId: c.assetId, streamId: c.streamId, kind: 'audio' });
        if (typeof c.id === 'string') planClips.set(c.id, c);
        if (isSafeUs(c.timelineStartUs)) {
          const cur = /** @type {[number, string]} */ ([c.timelineStartUs, String(c.id)]);
          if (prevClip && (cur[0] < prevClip[0] || (cur[0] === prevClip[0] && cmpStr(cur[1], prevClip[1]) <= 0))) err('NOT_CANONICAL_ORDER', q, 'クリップが開始時刻（同じなら ID）の昇順でない');
          prevClip = cur;
        }
      });
    });
  }

  // ---- 長さ（§10 の 7） ----
  if (isSafeUs(R.durationUs) && R.durationUs !== maxEnd) err('DURATION_MISMATCH', '$.durationUs', 'durationUs がクリップの終わりの最大値（' + maxEnd + '）と違う');

  // ---- assetDependencies（§8・§10 の 2・3） ----
  if (need(Array.isArray(R.assetDependencies), '$.assetDependencies', '配列')) {
    /** @type {Map<string, Record<string, any>>} */
    const deps = new Map();
    /** @type {string|null} */
    let prev = null;
    R.assetDependencies.forEach((/** @type {unknown} */ a, /** @type {number} */ i) => {
      const p = '$.assetDependencies[' + i + ']';
      if (!need(isObj(a), p, 'オブジェクト')) return;
      keys(a, ['assetId', 'assetType', 'storageRef', 'fingerprint', 'mediaIndexes'], [], p);
      if (need(isId(a.assetId), p + '.assetId', 'ID')) {
        if (deps.has(a.assetId)) err('DUPLICATE_ID', p + '.assetId', 'assetId が重複');
        deps.set(a.assetId, a);
        if (prev !== null && cmpStr(a.assetId, prev) <= 0) err('NOT_CANONICAL_ORDER', p, 'assetId の昇順でない');
        prev = a.assetId;
      }
      need(['video', 'audio', 'image'].includes(a.assetType), p + '.assetType', 'video / audio / image');
      if (need(isStr(a.storageRef), p + '.storageRef', '空でない文字列') && looksLikePathOrUrl(a.storageRef)) err('OPAQUE_REF_INVALID', p + '.storageRef', 'パス・URL に見える');
      if (need(isObj(a.fingerprint), p + '.fingerprint', 'オブジェクト')) {
        keys(a.fingerprint, ['sizeBytes'], ['sha256'], p + '.fingerprint');
        need(isSafeUs(a.fingerprint.sizeBytes), p + '.fingerprint.sizeBytes', '0 以上の安全な整数');
        if ('sha256' in a.fingerprint) need(typeof a.fingerprint.sha256 === 'string' && /^[a-fA-F0-9]{64}$/.test(a.fingerprint.sha256), p + '.fingerprint.sha256', '64桁の16進');
      }
      if (!need(Array.isArray(a.mediaIndexes), p + '.mediaIndexes', '配列')) return;
      if (a.assetType === 'image' && a.mediaIndexes.length) err('VALUE_INVALID', p + '.mediaIndexes', '画像には時刻表が無い（空の配列）');
      /** @type {string|null} */
      let prevS = null;
      a.mediaIndexes.forEach((/** @type {unknown} */ m, /** @type {number} */ j) => {
        const q = p + '.mediaIndexes[' + j + ']';
        if (!need(isObj(m), q, 'オブジェクト')) return;
        keys(m, ['streamId', 'ref', 'indexVersion', 'parserId', 'parserVersion', 'assetFingerprint'], [], q);
        need(isId(m.streamId) && isId(m.ref) && isId(m.parserId), q, 'streamId・ref・parserId は ID');
        need(isPosInt(m.indexVersion), q + '.indexVersion', '正の整数');
        need(isStr(m.parserVersion) && isStr(m.assetFingerprint), q, 'parserVersion・assetFingerprint は空でない文字列');
        if (typeof m.ref === 'string' && looksLikePathOrUrl(m.ref)) err('OPAQUE_REF_INVALID', q + '.ref', 'パス・URL に見える');
        if (typeof m.streamId === 'string') {
          if (prevS !== null && cmpStr(m.streamId, prevS) <= 0) err('NOT_CANONICAL_ORDER', q, 'streamId の昇順でない（重複も不可）');
          prevS = m.streamId;
        }
      });
    });
    // 使われている素材とストリームが、ちょうど1つずつ依存に入っているか
    /** @type {Map<string, Set<string>>} */
    const usedStreams = new Map();
    for (const u of uses) {
      const dep = deps.get(u.assetId);
      if (!dep) { err('DEPENDENCY_MISSING', '$.assetDependencies', 'クリップが使う素材 ' + u.assetId + ' の依存が無い'); continue; }
      const want = u.kind === 'image' ? ['image'] : u.kind === 'video' ? ['video'] : ['video', 'audio'];
      if (!want.includes(dep.assetType)) err('DEPENDENCY_TYPE_MISMATCH', '$.assetDependencies', '素材 ' + u.assetId + ' の assetType（' + dep.assetType + '）がクリップ（' + u.kind + '）に合わない');
      if (u.streamId !== null) {
        if (!usedStreams.has(u.assetId)) usedStreams.set(u.assetId, new Set());
        /** @type {Set<string>} */ (usedStreams.get(u.assetId)).add(u.streamId);
      }
    }
    for (const [assetId, dep] of deps) {
      if (!uses.some(u => u.assetId === assetId)) err('DEPENDENCY_UNUSED', '$.assetDependencies', 'どのクリップも使わない素材 ' + assetId + ' が依存に入っている');
      const streams = usedStreams.get(assetId) || new Set();
      const listed = Array.isArray(dep.mediaIndexes) ? dep.mediaIndexes.filter((/** @type {any} */ m) => isObj(m)).map((/** @type {any} */ m) => m.streamId) : [];
      for (const s of listed) if (!streams.has(s)) err('DEPENDENCY_UNUSED', '$.assetDependencies', '素材 ' + assetId + ' の使われていないストリーム ' + s + ' の時刻表が入っている');
      for (const s of streams) {
        const n = listed.filter((/** @type {string} */ x) => x === s).length;
        if (n === 0 && !hasDiag('MEDIA_INDEX_MISSING', 'stream', s, p => p.assetId === undefined || p.assetId === assetId)) err('MEDIA_INDEX_DEPENDENCY_MISSING', '$.assetDependencies', '(' + assetId + ', ' + s + ') の時刻表の依存が無い（MEDIA_INDEX_MISSING の診断も無い）');
      }
    }
  }

  // ---- 元の編集データとの照合（§10 の 1・2・4） ----
  if (options.project !== undefined) {
    const P = /** @type {Record<string, any>} */ (options.project);
    if (!isObj(P)) err('PROJECT_INVALID', '$', '照合用の編集データがオブジェクトでない');
    else {
      if (R.projectId !== P.projectId) err('SNAPSHOT_MISMATCH', '$.projectId', '編集データの projectId と違う');
      if (R.projectRevision !== P.revision) err('SNAPSHOT_MISMATCH', '$.projectRevision', '編集データの revision と違う');
      if (R.projectSchemaVersion !== P.schemaVersion) err('SNAPSHOT_MISMATCH', '$.projectSchemaVersion', '編集データの schemaVersion と違う');
      if (R.renderSemanticsVersion !== P.renderSemanticsVersion) err('SNAPSHOT_MISMATCH', '$.renderSemanticsVersion', '編集データの renderSemanticsVersion と違う');
      const seq = Array.isArray(P.sequences) ? P.sequences.find((/** @type {any} */ s) => isObj(s) && s.id === R.sequenceId) : undefined;
      if (!seq) err('SNAPSHOT_MISMATCH', '$.sequenceId', '編集データにこの Sequence が無い');
      else {
        if (isObj(R.sequence)) {
          for (const k of ['width', 'height', 'audioSampleRate', 'audioChannelLayout']) if (R.sequence[k] !== seq[k]) err('SNAPSHOT_MISMATCH', '$.sequence.' + k, '編集データの Sequence と違う');
          if (!isObj(R.sequence.frameRate) || !isObj(seq.frameRate) || R.sequence.frameRate.num !== seq.frameRate.num || R.sequence.frameRate.den !== seq.frameRate.den) err('SNAPSHOT_MISMATCH', '$.sequence.frameRate', '編集データの Sequence と違う');
        }
        /** @type {Map<string, Record<string, any>>} */
        const assets = new Map((Array.isArray(P.assets) ? P.assets : []).filter(isObj).map((/** @type {any} */ a) => [a.id, a]));
        /** @type {Set<string>} */
        const projClipIds = new Set();
        for (const t of Array.isArray(seq.videoTracks) ? seq.videoTracks : []) {
          const layer = Array.isArray(R.videoLayers) ? R.videoLayers.find((/** @type {any} */ l) => isObj(l) && l.trackId === t.id) : undefined;
          if (!layer) { err('SNAPSHOT_MISMATCH', '$.videoLayers', 'VideoTrack ' + t.id + ' のレイヤーが無い'); continue; }
          if (layer.zOrder !== t.zOrder || layer.enabled !== t.enabled) err('SNAPSHOT_MISMATCH', '$.videoLayers', 'レイヤー ' + t.id + ' の zOrder・enabled が編集データと違う');
          for (const c of Array.isArray(t.clips) ? t.clips : []) {
            if (!isObj(c)) continue;
            projClipIds.add(c.id);
            const pc = planClips.get(c.id);
            if (!pc) {
              if (!hasDiag('STREAM_NOT_FOUND', 'clip', c.id)) err('SNAPSHOT_MISMATCH', '$.videoLayers', 'クリップ ' + c.id + ' が計画に無い（STREAM_NOT_FOUND の診断も無い）');
              continue;
            }
            if (!layer.clips.includes(pc)) err('SNAPSHOT_MISMATCH', '$.videoLayers', 'クリップ ' + c.id + ' が別のレイヤーにある');
            for (const k of ['kind', 'assetId', 'streamId', 'timelineStartUs', 'timelineEndUs', 'sourceInUs', 'sourceOutUs']) if (k in c && pc[k] !== c[k]) err('SNAPSHOT_MISMATCH', '$.videoLayers', 'クリップ ' + c.id + ' の ' + k + ' が編集データと違う');
            if (isObj(c.transform) && isObj(pc.transform)) for (const k of Object.keys(c.transform)) if (pc.transform[k] !== c.transform[k]) err('SNAPSHOT_MISMATCH', '$.videoLayers', 'クリップ ' + c.id + ' の transform.' + k + ' が編集データと違う');
            // 向き・色は選んだストリーム（画像は Asset）から写す
            const asset = assets.get(c.assetId);
            const src = !asset ? null : c.kind === 'image' ? asset : (Array.isArray(asset.videoStreams) ? asset.videoStreams.find((/** @type {any} */ s) => isObj(s) && s.streamId === c.streamId) : null);
            if (src && (pc.sourceOrientation !== src.sourceOrientation || pc.colorInterpretation !== src.colorInterpretation)) err('SNAPSHOT_MISMATCH', '$.videoLayers', 'クリップ ' + c.id + ' の向き・色がストリームの記録と違う');
            // 範囲がストリームの長さに収まるか（§10 の 4。計画だけでは長さが分からない）
            if (src && c.kind === 'video' && isSafeUs(src.durationUs) && isSafeUs(pc.sourceOutUs) && pc.sourceOutUs > src.durationUs && !hasDiag('INVALID_CLIP_RANGE', 'clip', c.id)) err('CLIP_RANGE_INVALID', '$.videoLayers', 'クリップ ' + c.id + ' の sourceOutUs がストリームの長さを超える（INVALID_CLIP_RANGE の診断も無い）');
          }
        }
        if (Array.isArray(R.videoLayers)) for (const l of R.videoLayers) if (isObj(l) && Array.isArray(l.clips)) for (const c of l.clips) if (isObj(c) && !projClipIds.has(c.id)) err('SNAPSHOT_MISMATCH', '$.videoLayers', 'クリップ ' + c.id + ' は編集データに無い');
        if (Array.isArray(R.assetDependencies)) for (const d of R.assetDependencies) {
          if (!isObj(d)) continue;
          const a = assets.get(d.assetId);
          if (!a) { err('SNAPSHOT_MISMATCH', '$.assetDependencies', '素材 ' + d.assetId + ' は編集データに無い'); continue; }
          if (d.assetType !== a.kind || d.storageRef !== a.storageRef || !isObj(d.fingerprint) || !isObj(a.fingerprint) || d.fingerprint.sizeBytes !== a.fingerprint.sizeBytes || d.fingerprint.sha256 !== a.fingerprint.sha256) err('SNAPSHOT_MISMATCH', '$.assetDependencies', '素材 ' + d.assetId + ' の種類・storageRef・fingerprint が編集データと違う');
          if (Array.isArray(d.mediaIndexes)) for (const m of d.mediaIndexes) {
            if (!isObj(m)) continue;
            const r = Array.isArray(a.mediaIndexes) ? a.mediaIndexes.find((/** @type {any} */ x) => isObj(x) && x.streamId === m.streamId) : undefined;
            if (!r || ['ref', 'indexVersion', 'parserId', 'parserVersion', 'assetFingerprint'].some(k => r[k] !== m[k])) err('SNAPSHOT_MISMATCH', '$.assetDependencies', '素材 ' + d.assetId + ' のストリーム ' + m.streamId + ' の時刻表の参照が編集データと違う');
          }
        }
      }
    }
  }
  return done();
}
