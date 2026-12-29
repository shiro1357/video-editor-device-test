/** 描けない理由つきのエラー。code: WEBGL2_UNAVAILABLE・CONTEXT_LOST・DISPOSED・UNKNOWN_TYPE・SOURCE_TOO_LARGE・INVALID_INPUT・GL_ERROR */
export class GpuRenderError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) { super(message); this.name = 'GpuRenderError'; this.code = code; }
}
