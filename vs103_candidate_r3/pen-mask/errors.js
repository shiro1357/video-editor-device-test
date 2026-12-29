// ペンツールの部品の失敗。code で区別する（画面の文言は、配線の作業で決める）。
export class PenMaskError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) { super(message); this.name = 'PenMaskError'; this.code = code; }
}
