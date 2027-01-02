// SPDX-License-Identifier: GPL-2.0-or-later（ffmpeg.wasm を直接呼ぶ部分。全文は ../vendor/ffmpeg/LICENSE-GPL-2.0.txt）
// そのままでは取り込めない動画を、使える形（MP4・H.264 8 ビット 4:2:0・AAC ステレオ）に変換するときの決まり。DOM に触らない。

/** 変換すれば使えるようになる見込みのある、断る理由。HDR は色を合わせられないので入れない。 */
export const CONVERTIBLE_CODES = Object.freeze(new Set([
  'VIDEO_DECODE_UNSUPPORTED', 'NOT_H264', 'BIT_DEPTH_UNSUPPORTED', 'CHROMA_UNSUPPORTED', 'NOT_MP4', 'FRAGMENTED_MP4',
  'AUDIO_DECODE_UNSUPPORTED', 'CHANNEL_LAYOUT_UNSUPPORTED', 'ORIENTATION_UNSUPPORTED', 'SIZE_MISMATCH', 'UNSUPPORTED_EDIT_LIST',
  'SAMPLE_OVERLAP', 'SAMPLE_OUTSIDE_SEGMENT', 'DUPLICATE_PTS', 'MULTIPLE_SAMPLE_DESCRIPTIONS', 'MULTIPLE_VIDEO_TRACKS'
]));
/** 変換できる長さと大きさの上限（実験的な初期値）。出来上がりをメモリーに持つため。 */
export const CONVERT_MAX_SECONDS = 600;
export const CONVERT_MAX_SIDE = 1920;

/** @param {string} input @param {string} output @returns {string[]} */
export const convertArgs = (input, output) => ['-i', input, '-map', '0:v:0', '-map', '0:a:0?',
  // 画素を正方形にしてから、長い辺を上限まで小さくする。向きは ffmpeg が回して直す
  '-vf', "scale=trunc(iw*if(gt(sar\\,0)\\,sar\\,1)/2)*2:ih,setsar=1," +
    'scale=w=min(' + CONVERT_MAX_SIDE + '\\,iw):h=min(' + CONVERT_MAX_SIDE + '\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-maxrate', '10M', '-bufsize', '20M', '-bf', '0',
  '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000', '-movflags', '+faststart', output];

/** そのままでは使えない音のうち、WAV に変換すれば使える見込みのある、断る理由。 */
export const CONVERTIBLE_AUDIO_CODES = Object.freeze(new Set(['AUDIO_FILE_UNSUPPORTED', 'AUDIO_FILE_HAS_VIDEO', 'AUDIO_FILE_DECODE_UNSUPPORTED', 'AUDIO_FILE_CHANNELS']));
/** 変換できる音の長さの上限（実験的な初期値）。WAV は 30 分で約 350 MB になる。 */
export const CONVERT_MAX_AUDIO_SECONDS = 1800;

/**
 * 音だけを WAV（16 ビット・モノラルかステレオ・44.1 か 48 kHz）にする。映像・曲の情報は入れない。
 * 同じファイルからは、いつも同じ中身になる（足りない素材の選び直しで、元のファイルから作り直して照合するため）。
 * @param {string} input @param {string} output @returns {string[]}
 */
export const audioArgs = (input, output) => ['-i', input, '-map', '0:a:0', '-vn', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact',
  '-af', 'aformat=sample_rates=48000|44100:channel_layouts=stereo|mono', '-c:a', 'pcm_s16le', '-t', String(CONVERT_MAX_AUDIO_SECONDS + 1), output];

/** ffmpeg の記録の「00:01:02.50」→ 秒。 @param {string} line @param {'Duration: '|'time='} key @returns {number|null} */
export function logSeconds(line, key) {
  const m = new RegExp(key + '(\\d+):(\\d\\d):(\\d\\d(?:\\.\\d+)?)').exec(line);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}
