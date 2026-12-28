// 立ち絵の部品の失敗。code で区別する（画面の文言は、配線の作業で決める）。
export class TachieError extends Error {
  /** @param {string} code @param {string} message @param {Record<string, unknown>} [details] */
  constructor(code, message, details = {}) { super(message); this.name = 'TachieError'; this.code = code; this.details = details; }
}
