// 【VS-01e-2b】app/preview/host.js の写し（動画1本分の開閉）に、保存庫の動画の開き方を足したもの。
// app/preview/host.js は prepareSource に fingerprint・createSha256 を渡せない（渡さないと動画を丸ごと読む経路になる）うえ、app/preview/** は触れない決まりなので、
// 開閉の順番・片付けの手順はそのまま写し、open() が prepareSource に fingerprint（保存庫の印の SHA-256）か createSha256（ファイルを直接選んだとき）を渡せるようにした。
// 違い: ①open(file, source) の第 2 引数 ②時刻表づくりの時間・読んだ量（file.slice の回数と大きさ）を測って返す。それ以外（順番・片付け・イベント）は写しのまま。
// 動画1本分の開閉をまとめる: 読み込みの順番を守り、片付けを1回だけ確実に行う。
// 順番: バイト列 → 時刻表 → 編集データ → 再生計画 → planStatus の確認 → ここで初めて Object URL を作って video 要素に渡す。
// 片付け: 待っている依頼の取り消し → pause → rVFC・イベント・タイマーの解除 → src の取り外しと load() → Object URL の解放
//        → video 要素が空に戻ったこと（readyState=0 かつ networkState=0 または 3）を最大 2.5 秒待って確かめる。
//        確かめられなければ、次の video 要素を作らない（ページの再読み込みを案内する）。片付けた後に遅れて届いた結果は無視する。

import { prepareSource } from '../preview/load-source.js';
import { createPreviewController } from '../preview/controller.js';
import { createResourceTracker } from '../preview/resources.js';
import { refusalMessage } from '../preview/messages.js';
import { CLEANUP_CONFIRM_MS, CLEANUP_POLL_MS } from '../preview/constants.js';

/**
 * @typedef {{
 *   ok: true, generation: number,
 *   controller: ReturnType<typeof createPreviewController>,
 *   source: import('../preview/load-source.js').PreparedSource,
 *   firstFrame: import('../preview/controller.js').SeekResult,
 *   indexStats: {ms: number, readBytes: number, readCalls: number, streamedForSha256: boolean, usedGivenFingerprint: boolean}
 * }} OpenSuccess
 * @typedef {{ok: false, generation: number, code: string, message: string, stage: string, details: Record<string, unknown>, videoAttached: boolean, cleanup?: CleanupResult}} OpenFailure
 * @typedef {{confirmed: boolean, readyState: number|null, networkState: number|null, waitedMs: number, reason: string, alreadyClosed?: boolean}} CleanupResult
 */

/**
 * @param {{
 *   createVideoElement: () => any,
 *   removeVideoElement?: (video: any) => void,
 *   clock: import('../preview/resources.js').Clock,
 *   urlApi: import('../preview/resources.js').UrlApi,
 *   visibility?: import('../preview/controller.js').VisibilitySource,
 *   onEvent?: (ev: {type: string, [k: string]: any}) => void,
 *   timing?: Record<string, number>
 * }} deps
 */
export function createProjectHost(deps) {
  const tracker = createResourceTracker({ clock: deps.clock, urlApi: deps.urlApi });
  let generation = 0;
  let cleanupFailed = false;
  /** @type {null | {generation: number, video: any, url: string|null, controller: any, closing: Promise<CleanupResult>|null}} */
  let session = null;
  const emit = (/** @type {any} */ ev) => { if (deps.onEvent) { try { deps.onEvent(ev); } catch (_) { /* 表示側の失敗で止めない */ } } };

  /**
   * 動画を開く。前の動画は先に片付ける。
   * @param {Blob & {size: number}} file 動画（File）。Object URL を作って再生にも使う
   * @param {{fingerprint?: string, createSha256?: () => {update: (b: Uint8Array) => void, digest: () => string}, colorAssignment?: {range: 'limited'|'full'}}} source
   *   colorAssignment（VS-01h）: 色の手動指定（色の情報が丸ごと無い動画だけ。渡さなければ今までと同じ）。
   *   fingerprint: 保存庫の印の SHA-256（'sha256:' + 64 桁）。渡せば SHA-256 は計算しない。無ければ createSha256 でファイルを流して計算する（時間がかかる）。
   * @returns {Promise<OpenSuccess|OpenFailure>}
   */
  async function open(file, source) {
    if (session) await close();
    const gen = ++generation;
    /** @param {string} code @param {string} stage @param {Record<string, unknown>} [details] @param {boolean} [videoAttached] @returns {OpenFailure} */
    const fail = (code, stage, details, videoAttached) => {
      const r = { ok: /** @type {false} */ (false), generation: gen, code, stage, message: refusalMessage(code, details), details: details || {}, videoAttached: !!videoAttached };
      emit({ type: 'open-failed', result: r });
      return r;
    };
    if (cleanupFailed) return fail('CLEANUP_UNCONFIRMED', 'cleanup');
    emit({ type: 'loading', generation: gen });

    // ---- 1〜5. 表示してよいかを決める（ここまで video 要素・Object URL に触らない） ----
    // 時刻表づくりで file.slice が何回・何バイト要求されたかを数える（e-2a の診断。動画の中身は見ない）。再生用の Object URL は元の file から作る。
    const counter = { readBytes: 0, readCalls: 0, streamed: false };
    const counted = {
      size: file.size,
      slice: (/** @type {number} */ a, /** @type {number} */ b) => { const e = Math.min(b, file.size), s0 = Math.max(0, a); counter.readCalls++; counter.readBytes += Math.max(0, e - s0); return file.slice(a, b); },
      stream: () => { counter.streamed = true; return file.stream(); }
    };
    const t0 = tracker.now();
    const prep = await prepareSource({ file: /** @type {any} */ (counted), fingerprint: source && source.fingerprint, createSha256: source && source.createSha256, ...(source && source.colorAssignment ? { colorAssignment: source.colorAssignment } : {}) });
    const indexStats = { ms: Math.round((tracker.now() - t0) * 10) / 10, readBytes: counter.readBytes, readCalls: counter.readCalls, streamedForSha256: counter.streamed, usedGivenFingerprint: !!(source && source.fingerprint) };
    if (gen !== generation) return fail('CLOSED', 'read'); // 読み込み中に別のファイル・閉じるが選ばれた
    if (!prep.ok) {
      const r = { ok: /** @type {false} */ (false), generation: gen, code: prep.code, stage: prep.stage, message: prep.message, details: prep.details, videoAttached: false };
      emit({ type: 'open-failed', result: r });
      return r;
    }
    if (cleanupFailed) return fail('CLEANUP_UNCONFIRMED', 'cleanup');

    // ---- 6. ここで初めて video 要素を作り、Object URL を渡す ----
    const video = deps.createVideoElement();
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    if (typeof video.setAttribute === 'function') { video.setAttribute('playsinline', ''); video.setAttribute('muted', ''); }
    video.preload = 'auto';
    video.autoplay = false;
    const s = { generation: gen, video, url: /** @type {string|null} */ (null), controller: /** @type {any} */ (null), closing: /** @type {Promise<CleanupResult>|null} */ (null) };
    session = s;
    s.controller = createPreviewController({
      video, timeline: prep.timeline, resources: tracker, visibility: deps.visibility, timing: deps.timing,
      onEvent: ev => {
        if (session !== s) return; // 片付けた後に遅れて届いた結果は無視する
        emit(Object.assign({ generation: gen }, ev));
        if (ev.type === 'fatal') void closeAfterError(s, ev);
      }
    });
    s.url = tracker.createObjectURL(file);
    video.src = s.url;

    const loaded = await s.controller.waitLoaded();
    if (session !== s) return fail('CLOSED', 'load', {}, true);
    if (!loaded.ok) {
      const cleanup = await close();
      const r = fail(loaded.code, 'load', { mediaErrorCode: loaded.mediaErrorCode ?? null }, true);
      r.cleanup = cleanup;
      return r;
    }
    const firstFrame = await s.controller.showFirstFrame();
    if (session !== s) return fail('CLOSED', 'first-frame', {}, true);
    if (firstFrame.loadError) {
      // 読み込み完了から最初のコマを待つ間に video の error が起きた: 読み込みの失敗として片付ける（自動でやり直さない）
      const cleanup = await close();
      const r = fail('MEDIA_ERROR', 'first-frame', { mediaErrorCode: firstFrame.loadError.mediaErrorCode }, true);
      r.cleanup = cleanup;
      return r;
    }
    /** @type {OpenSuccess} */
    const ok = { ok: true, generation: gen, controller: s.controller, source: prep, firstFrame, indexStats };
    emit({ type: 'opened', generation: gen, summary: prep.summary, warnings: prep.warnings, firstFrame });
    return ok;
  }

  /** @param {any} s @param {any} ev */
  async function closeAfterError(s, ev) {
    if (session !== s) return;
    const cleanup = await close();
    emit({ type: 'closed-after-error', generation: s.generation, code: ev.code, message: refusalMessage(ev.code, { mediaErrorCode: ev.mediaErrorCode }), cleanup });
  }

  /**
   * 片付ける（何度呼んでも1回だけ行う）。読み込み中なら、読み込みの結果を捨てる。
   * @returns {Promise<CleanupResult>}
   */
  function close() {
    const s = session;
    if (!s) { generation++; return Promise.resolve({ confirmed: !cleanupFailed, readyState: null, networkState: null, waitedMs: 0, reason: 'no-video', alreadyClosed: true }); }
    if (s.closing) return s.closing;
    s.closing = (async () => {
      generation++;
      // 待っている依頼の取り消し・pause・rVFC・イベント・タイマーの解除
      if (s.controller) s.controller.dispose();
      const v = s.video;
      try { v.pause(); } catch (_) { /* 続ける */ }
      // src の取り外しと load()
      try { v.removeAttribute('src'); } catch (_) { /* 続ける */ }
      try { if (typeof v.load === 'function') v.load(); } catch (_) { /* 続ける */ }
      // Object URL の解放
      if (s.url) { tracker.revokeObjectURL(s.url); s.url = null; }
      // 空に戻ったかを確かめる
      const t0 = tracker.now();
      let confirmed = false;
      for (;;) {
        if (v.readyState === 0 && (v.networkState === 0 || v.networkState === 3)) { confirmed = true; break; }
        if (tracker.now() - t0 >= CLEANUP_CONFIRM_MS) break;
        await tracker.sleep(CLEANUP_POLL_MS);
      }
      if (deps.removeVideoElement) { try { deps.removeVideoElement(v); } catch (_) { /* 続ける */ } }
      if (!confirmed) cleanupFailed = true;
      if (session === s) session = null;
      /** @type {CleanupResult} */
      const r = { confirmed, readyState: typeof v.readyState === 'number' ? v.readyState : null, networkState: typeof v.networkState === 'number' ? v.networkState : null, waitedMs: tracker.now() - t0, reason: confirmed ? 'empty' : 'not-empty-after-wait' };
      emit({ type: 'closed', generation: s.generation, cleanup: r, resources: tracker.counts() });
      return r;
    })();
    return s.closing;
  }

  return {
    open,
    close,
    /** 残っている Object URL・イベント・タイマー・rVFC の数。 */
    getResourceCounts: () => tracker.counts(),
    /** 片付けを確かめられなかった（次の video 要素を作らない）。 */
    isCleanupFailed: () => cleanupFailed,
    /** 開いている動画の操作（無ければ null）。 */
    getController: () => (session && !session.closing ? session.controller : null),
    /** ページの保存用など、同じ記帳で Object URL を作る（数に入る）。 */
    resources: tracker
  };
}
