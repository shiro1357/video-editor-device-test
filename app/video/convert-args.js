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

/** ffmpeg の記録の「00:01:02.50」→ 秒。 @param {string} line @param {'Duration: '|'time='} key @returns {number|null} */
export function logSeconds(line, key) {
  const m = new RegExp(key + '(\\d+):(\\d\\d):(\\d\\d(?:\\.\\d+)?)').exec(line);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}
