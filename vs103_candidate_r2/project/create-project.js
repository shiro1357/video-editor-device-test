// 時刻表（Media Index・映像）から、クリップ1つの編集データ（Project Model v1）を作る。
// 1本の動画・1つの Sequence・1つの VideoTrack・1つの VideoClip だけ。音声はこの段階では扱わない（省いたトラックの数を返す）。
// 仕様: docs/design/project-model-v1.md。DOM を使わない（Node とブラウザーの両方で動く）。外部への通信はしない。

import { validateVideoIndex } from '../media-index/validate-video-index.js';
import { usableEndUs } from '../media-index/lookup.js';
import { ProjectError } from './errors.js';
import { opaqueRefProblem } from './opaque-ref.js';
import { colorInterpretationFromIndex } from './color-interpretation.js';
import { validateProject, canonicalFingerprintKey } from './validate-project.js';
import { deepFreeze } from './deep-freeze.js';

/**
 * @typedef {import('../media-index/build-video-index.js').VideoMediaIndex} VideoMediaIndex
 * @typedef {{num: number, den: number}} Rational
 * @typedef {'project'|'sequence'|'video-track'|'video-clip'} IdKind
 * @typedef {{projectId: string, sequenceId: string, videoTrackId: string, videoClipId: string}} IdSet
 * @typedef {{
 *   index: VideoMediaIndex,
 *   diagnostics: {codedWidth?: unknown, codedHeight?: unknown, orientation?: any, trackHeaderSize?: any, audioTrackCount?: unknown},
 *   displayName: string,
 *   originalFileName: string,
 *   sizeBytes: number,
 *   storageRef: string,
 *   mediaIndexRef: string,
 *   ids: IdSet | ((kind: IdKind) => string),
 *   mimeType?: string,
 *   projectName?: string,
 *   sequenceName?: string,
 *   videoTrackName?: string,
 *   frameRate?: Rational
 * }} CreateProjectInput
 * @typedef {{project: any, omittedAudioTrackCount: number, frameRateSource: 'uniform-ticks'|'caller'}} CreateProjectResult
 */

const NAME_MAX = 1024;
const ID_MAX = 256;
const IDENTITY_TRANSFORM = { positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 };

/** @param {bigint} a @param {bigint} b @returns {bigint} */
function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a < 0n ? -a : a; }

/** @param {string} msg @param {Record<string, unknown>} [details] */
const bad = (msg, details) => new ProjectError('INPUT_INVALID', msg, details);

/** @param {unknown} v @param {string} name @param {number} max */
function requireString(v, name, max) {
  if (typeof v !== 'string' || [...v].length < 1 || [...v].length > max) throw bad(name + ' は 1〜' + max + ' 文字の文字列');
  return v;
}

/**
 * 表示順のコマの間隔（tick）がすべて同じなら、timeBase から正確な分数でコマの速さを求める。違えば null。
 * @param {VideoMediaIndex} index
 * @returns {Rational|null}
 */
export function uniformFrameRateFromIndex(index) {
  const disp = index.samples.slice().sort((a, b) => a.displayOrderIndex - b.displayOrderIndex);
  if (disp.length < 2) return null;
  let tick = null;
  for (let k = 1; k < disp.length; k++) {
    const d = BigInt(disp[k].ptsTicks) - BigInt(disp[k - 1].ptsTicks);
    if (tick === null) tick = d;
    else if (d !== tick) return null;
  }
  if (tick === null || tick <= 0n) return null;
  // 1コマ = tick × timeBase.num / timeBase.den 秒 → 速さ = timeBase.den / (tick × timeBase.num)
  let num = BigInt(index.timeBase.den), den = tick * BigInt(index.timeBase.num);
  const g = gcd(num, den);
  num /= g; den /= g;
  if (num > BigInt(Number.MAX_SAFE_INTEGER) || den > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return { num: Number(num), den: Number(den) };
}

/** @param {unknown} r @returns {r is Rational} */
const isRational = r => !!r && typeof r === 'object' && Number.isSafeInteger(/** @type {any} */ (r).num) && Number.isSafeInteger(/** @type {any} */ (r).den) && /** @type {any} */ (r).num > 0 && /** @type {any} */ (r).den > 0;

/** @param {Rational} a @param {Rational} b */
const sameRational = (a, b) => BigInt(a.num) * BigInt(b.den) === BigInt(b.num) * BigInt(a.den);

/** @param {Rational} r @returns {Rational} */
function reduce(r) {
  const g = gcd(BigInt(r.num), BigInt(r.den));
  return { num: Number(BigInt(r.num) / g), den: Number(BigInt(r.den) / g) };
}

/**
 * 編集データを作る。
 * @param {CreateProjectInput} input
 * @returns {CreateProjectResult} project は深く freeze 済み（変更できない）
 */
export function createSingleClipProject(input) {
  if (!input || typeof input !== 'object') throw bad('入力がない');
  const { index, diagnostics } = input;

  // ---- 時刻表 ----
  const check = validateVideoIndex(index);
  if (!check.valid) throw new ProjectError('MEDIA_INDEX_INVALID', '時刻表が検査に通らない: ' + check.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: check.errors.slice(0, 20) });
  const fpMatch = /^sha256:([0-9a-f]{64})$/.exec(index.assetFingerprint);
  if (!fpMatch) throw new ProjectError('MEDIA_INDEX_INVALID', '時刻表の assetFingerprint が sha256:<64桁> でない');

  // ---- 呼び出し側の値 ----
  const displayName = requireString(input.displayName, 'displayName', NAME_MAX);
  const originalFileName = requireString(input.originalFileName, 'originalFileName', NAME_MAX);
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 0) throw bad('sizeBytes は 0 以上の安全な整数');
  for (const [name, v] of /** @type {[string, unknown][]} */ ([['storageRef', input.storageRef], ['mediaIndexRef', input.mediaIndexRef]])) {
    const p = opaqueRefProblem(v);
    if (p) throw new ProjectError('OPAQUE_REF_INVALID', name + ' は中身を解釈しない鍵（パス・URL は不可）: ' + p, { field: name });
    if ([...(/** @type {string} */ (v))].length > ID_MAX && name === 'mediaIndexRef') throw bad('mediaIndexRef は ' + ID_MAX + ' 文字まで');
  }
  if (input.mimeType !== undefined && (typeof input.mimeType !== 'string' || input.mimeType === '')) throw bad('mimeType は空でない文字列（説明用。再生できるかの根拠にしない）');
  /** @param {IdKind} kind @param {keyof IdSet} key */
  const getId = (kind, key) => {
    const v = typeof input.ids === 'function' ? input.ids(kind) : (input.ids && typeof input.ids === 'object' ? input.ids[key] : undefined);
    return requireString(v, 'ID（' + kind + '）', ID_MAX);
  };
  const projectId = getId('project', 'projectId');
  const sequenceId = getId('sequence', 'sequenceId');
  const videoTrackId = getId('video-track', 'videoTrackId');
  const videoClipId = getId('video-clip', 'videoClipId');
  const projectName = input.projectName === undefined ? displayName : requireString(input.projectName, 'projectName', NAME_MAX);
  const sequenceName = input.sequenceName === undefined ? 'Sequence 1' : requireString(input.sequenceName, 'sequenceName', NAME_MAX);
  const videoTrackName = input.videoTrackName === undefined ? 'Video 1' : requireString(input.videoTrackName, 'videoTrackName', NAME_MAX);

  // ---- diagnostics（buildVideoIndex の戻り値）: 幅・高さ・向き・音声トラックの数 ----
  if (!diagnostics || typeof diagnostics !== 'object') throw bad('diagnostics（buildVideoIndex の戻り値）がない');
  const width = diagnostics.codedWidth, height = diagnostics.codedHeight;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || /** @type {number} */ (width) < 1 || /** @type {number} */ (height) < 1) throw bad('diagnostics.codedWidth / codedHeight が正の整数でない');
  const ori = diagnostics.orientation;
  if (!ori || typeof ori !== 'object') throw bad('diagnostics.orientation がない（向きを推測しない）');
  if (ori.status !== 'supported') throw new ProjectError('ORIENTATION_UNSUPPORTED', '動画の向き（tkhd の行列）が未対応: ' + String(ori.reason), { tkhdMatrix: ori.tkhdMatrix, mvhdMatrix: ori.mvhdMatrix });
  const sourceOrientation = ori.sourceOrientation;
  if (!['normal', 'rotate-90', 'rotate-180', 'rotate-270'].includes(sourceOrientation)) throw new ProjectError('ORIENTATION_UNSUPPORTED', '向きが回転だけの4種類でない: ' + String(sourceOrientation));
  const ths = diagnostics.trackHeaderSize;
  if (!ths || typeof ths !== 'object') throw bad('diagnostics.trackHeaderSize がない');
  // tkhd の幅・高さ（向きを直す前・16.16）と、サンプル記述の幅・高さが違えば、非正方画素などとみなして止める（推測で合わせない）
  if (ths.widthFixed16 !== /** @type {number} */ (width) * 65536 || ths.heightFixed16 !== /** @type {number} */ (height) * 65536) {
    throw new ProjectError('SIZE_MISMATCH', 'tkhd の幅・高さ（' + ths.widthFixed16 / 65536 + '×' + ths.heightFixed16 / 65536 + '）がサンプル記述（' + width + '×' + height + '）と違う', { trackHeaderSize: ths, codedWidth: width, codedHeight: height });
  }
  const audioTrackCount = diagnostics.audioTrackCount;
  if (!Number.isSafeInteger(audioTrackCount) || /** @type {number} */ (audioTrackCount) < 0) throw bad('diagnostics.audioTrackCount が 0 以上の整数でない');
  const rotated = sourceOrientation === 'rotate-90' || sourceOrientation === 'rotate-270';

  // ---- コマの速さ ----
  const derived = uniformFrameRateFromIndex(index);
  /** @type {Rational} */
  let frameRate;
  /** @type {'uniform-ticks'|'caller'} */
  let frameRateSource;
  if (derived) {
    if (input.frameRate !== undefined) {
      if (!isRational(input.frameRate)) throw bad('frameRate は {num, den}（正の安全な整数）');
      if (!sameRational(input.frameRate, derived)) throw new ProjectError('FRAME_RATE_MISMATCH', '指定の frameRate（' + input.frameRate.num + '/' + input.frameRate.den + '）が動画のコマの間隔から求めた値（' + derived.num + '/' + derived.den + '）と違う', { derived });
    }
    frameRate = derived;
    frameRateSource = 'uniform-ticks';
  } else {
    if (input.frameRate === undefined) throw new ProjectError('FRAME_RATE_REQUIRED', 'コマの間隔が一定でない（またはコマが1つ）ので、Sequence の frameRate を呼び出す側が指定する必要がある');
    if (!isRational(input.frameRate)) throw bad('frameRate は {num, den}（正の安全な整数）');
    frameRate = reduce(input.frameRate);
    frameRateSource = 'caller';
  }
  // 1コマが 1 µs より短い速さは扱わない（コマ番号と時刻の往復が成り立たない）
  if (BigInt(frameRate.num) > 1000000n * BigInt(frameRate.den)) throw bad('frameRate が 1,000,000 fps を超える');

  // ---- 使える終わり（segment の終わりではなく、最後のコマの終わりとの早い方） ----
  const endUs = usableEndUs(index);
  if (!Number.isSafeInteger(endUs) || endUs <= 0) throw new ProjectError('MEDIA_INDEX_INVALID', '使える終わりの時刻が正でない');

  /** @type {Record<string, unknown>} */
  const videoStream = {
    streamId: index.streamId,
    streamIndex: index.streamIndex,
    codec: index.codec,
    durationUs: index.durationUs,
    width, height,
    sourceOrientation,
    colorInterpretation: colorInterpretationFromIndex(index),
    timeBase: { num: index.timeBase.num, den: index.timeBase.den }
  };
  if (derived) { videoStream.averageFrameRate = { num: derived.num, den: derived.den }; videoStream.isVariableFrameRate = false; }
  else if (index.samples.length >= 2) videoStream.isVariableFrameRate = true; // 間隔が違うことは確か。平均は定義が決まっていないので入れない

  /** @type {Record<string, unknown>} */
  const asset = {
    kind: 'video',
    id: index.assetId,
    displayName,
    originalFileName,
    storageRef: input.storageRef,
    fingerprint: { sizeBytes: input.sizeBytes, sha256: fpMatch[1] },
    durationUs: index.durationUs,
    videoStreams: [videoStream],
    audioStreams: [],
    mediaIndexes: [{
      streamId: index.streamId,
      ref: input.mediaIndexRef,
      indexVersion: index.indexVersion,
      parserId: index.parserId,
      parserVersion: index.parserVersion,
      assetFingerprint: index.assetFingerprint
    }]
  };
  if (input.mimeType !== undefined) asset.mimeType = input.mimeType;
  if (canonicalFingerprintKey(/** @type {any} */ (asset.fingerprint)) !== index.assetFingerprint) throw new ProjectError('MEDIA_INDEX_INVALID', '指紋の形が合わない');

  const project = {
    schemaVersion: 1,
    renderSemanticsVersion: 1,
    projectId,
    name: projectName,
    revision: 0,
    activeSequenceId: sequenceId,
    assets: [asset],
    sequences: [{
      id: sequenceId,
      name: sequenceName,
      width: rotated ? height : width,
      height: rotated ? width : height,
      frameRate: { num: frameRate.num, den: frameRate.den },
      audioSampleRate: 48000,
      audioChannelLayout: 'stereo',
      colorPipeline: { inputPolicy: 'sdr-rec709-srgb-only', workingSpace: 'linear-rec709', outputSpace: 'rec709-sdr', compositing: 'source-over', alphaRepresentation: 'premultiplied' },
      videoTracks: [{
        id: videoTrackId,
        name: videoTrackName,
        zOrder: 0,
        enabled: true,
        clips: [{
          kind: 'video',
          id: videoClipId,
          assetId: index.assetId,
          streamId: index.streamId,
          timelineStartUs: 0,
          timelineEndUs: endUs,
          sourceInUs: 0,
          sourceOutUs: endUs,
          transform: { ...IDENTITY_TRANSFORM }
        }]
      }],
      audioTracks: []
    }]
  };
  const v = validateProject(project);
  if (!v.valid) throw new ProjectError('PROJECT_INVALID', '作った編集データが検査に通らない: ' + v.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: v.errors });
  return { project: deepFreeze(project), omittedAudioTrackCount: /** @type {number} */ (audioTrackCount), frameRateSource };
}
