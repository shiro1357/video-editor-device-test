// 失敗は code で区別する。画面に出す言葉は、つなぐ側で決める。
export class TrackerError extends Error {
  /** @param {string} code @param {string} [message] */
  constructor(code, message = code) {
    super(message);
    this.name = 'TrackerError';
    this.code = code;
  }
}
