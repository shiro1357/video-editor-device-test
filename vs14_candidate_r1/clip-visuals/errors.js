// クリップの絵と波形の部品のエラー。code で種類を見分ける。動画を開けない・H.264 以外などは、再生の部品の PlaybackError がそのまま届く。

/** 種類（code）つきのエラー。INPUT_INVALID・LIBRARY_MISMATCH（Mediabunny の中の形が変わった）。 */
export class ClipVisualsError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) { super(message); this.name = 'ClipVisualsError'; this.code = code; }
}

/** エラーの code（無ければ fallback）。 @param {any} e @param {string} fallback @returns {string} */
export const codeOf = (e, fallback) => (e && typeof e.code === 'string' ? e.code : fallback);
