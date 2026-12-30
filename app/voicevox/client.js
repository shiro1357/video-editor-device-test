// VOICEVOX のエンジンとの通信。画面（DOM・保存）に触らない。住所を覚えるのは、呼ぶ側の仕事。
// - 使える住所は、この PC の http://127.0.0.1 と、Tailscale の https://〜.ts.net だけ。それ以外には、何も送らない。
// - 時間の打ち切りはどれも「実験的な初期値」（VS-55 の実験と同じ）。
import { normalizeWord } from './dictionary.js';
import { VoicevoxError } from './errors.js';
import { parseWav } from './wav.js';

export const DEFAULT_ADDRESS = 'http://127.0.0.1:50021';
/** ミリ秒。short は許可の確認に答える時間を含む。 */
export const TIMEOUT = Object.freeze({ short: 30000, synthesis: 120000, probe: 10000 });

/** 歌うための声の種類。これ以外は話す声として扱う（VOICEVOX 0.27.0 の話す声は 'streaming_talk'。新しい名前が増えても、声が消えないように、除く方を並べる）。 */
const SINGING_TYPES = Object.freeze(['sing', 'singing_teacher', 'frame_decode']);

/** @param {unknown} value @returns {{url: string, kind: 'loopback'|'tailscale'}|null} */
export function parseAddress(value) {
  let u;
  try { u = new URL(String(value).trim()); } catch (_) { return null; }
  if (u.username || u.password || u.search || u.hash || u.pathname !== '/') return null;
  if (u.protocol === 'http:' && u.hostname === '127.0.0.1') return { url: u.origin, kind: 'loopback' };
  if (u.protocol === 'https:' && /^([a-z0-9-]+\.)+ts\.net$/.test(u.hostname)) return { url: u.origin, kind: 'tailscale' };
  return null;
}

async function browserPermission(/** @type {string} */ kind) {
  for (const name of [kind === 'loopback' ? 'loopback-network' : 'local-network', 'local-network-access']) {
    try { return (await navigator.permissions.query(/** @type {any} */ ({ name }))).state; } catch (_) { /* 次の名前 */ }
  }
  return 'unsupported';
}

/**
 * @param {{address?: string, fetch?: typeof fetch, queryPermission?: (kind: string) => Promise<string>, siteOrigin?: string,
 *   timeouts?: Partial<typeof TIMEOUT>}} [o] fetch・queryPermission は試験で差し替える
 */
export function createClient(o = {}) {
  const target = parseAddress(o.address ?? DEFAULT_ADDRESS);
  const site = o.siteOrigin ?? globalThis.location?.origin;
  if (!target) throw new VoicevoxError('address');
  const doFetch = o.fetch ?? ((/** @type {any} */ u, /** @type {any} */ i) => globalThis.fetch(u, i));
  const queryPermission = o.queryPermission ?? browserPermission;
  const timeouts = { ...TIMEOUT, ...o.timeouts };

  /** @param {Record<string, any>} init */
  function options(init) {
    const x = { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', ...init };
    if (target.kind === 'loopback') {
      // Chrome 系の「ローカルネットワーク」の仕組み向け。知らないブラウザーは無視するか、断れば付けない
      try { new Request(target.url, /** @type {any} */ ({ targetAddressSpace: 'loopback' })); x.targetAddressSpace = 'loopback'; } catch (_) { /* 付けない */ }
    }
    return /** @type {RequestInit} */ (x);
  }

  /** 打ち切り（時間・利用者）を 1 つの signal にする。 @param {number} ms @param {AbortSignal|undefined} user */
  function limit(ms, user) {
    const c = new AbortController(), state = { timedOut: false };
    const timer = setTimeout(() => { state.timedOut = true; c.abort(); }, ms);
    const stop = () => c.abort();
    if (user?.aborted) c.abort(); else user?.addEventListener('abort', stop);
    return { signal: c.signal, state, done: () => { clearTimeout(timer); user?.removeEventListener('abort', stop); } };
  }

  /** 返事が読めなかった理由を分ける。 */
  async function diagnose() {
    let permission = 'unsupported';
    try { permission = await queryPermission(target.kind); } catch (_) { /* 分からない */ }
    if (permission === 'denied') return new VoicevoxError('lna-denied', { permission });
    const l = limit(timeouts.probe, undefined);
    try {
      // no-cors は中身を読めないが、返事があったかどうかは分かる。送るのは /version だけ
      await doFetch(target.url + '/version', options({ mode: 'no-cors', signal: l.signal }));
      return new VoicevoxError(target.kind === 'loopback' ? 'cors' : 'cors-or-engine', { permission, site });
    } catch (_) {
      return new VoicevoxError(target.kind === 'loopback' ? 'not-running' : 'unreachable', { permission });
    } finally { l.done(); }
  }

  /**
   * @param {string} path @param {{method?: string, params?: Record<string, any>, body?: any, signal?: AbortSignal, timeout?: number,
   *   read?: 'json'|'arrayBuffer'|'none'}} [c]
   * @returns {Promise<any>}
   */
  async function call(path, c = {}) {
    if (c.signal?.aborted) throw new VoicevoxError('canceled');
    const query = c.params ? '?' + new URLSearchParams(c.params) : '';
    /** @type {Record<string, any>} */
    const init = { method: c.method || 'GET', redirect: 'error' }; // 別の住所へ回されても、セリフを送らない
    if (c.body !== undefined) { init.headers = { 'Content-Type': 'application/json' }; init.body = JSON.stringify(c.body); }
    const l = limit(c.timeout ?? timeouts.short, c.signal);
    try {
      const res = await doFetch(target.url + path + query, options({ ...init, signal: l.signal }));
      if (!res.ok) {
        const status = res.status;
        if (status === 400 || status === 422) throw new VoicevoxError('invalid-input', { status });
        if (status === 404) throw new VoicevoxError('wrong-server', { status });
        if (status === 502 && target.kind === 'tailscale') throw new VoicevoxError('engine-down', { status });
        throw new VoicevoxError('engine-error', { status });
      }
      if (c.read === 'none') return undefined;
      return await res[c.read || 'json']();
    } catch (e) {
      if (e instanceof VoicevoxError) throw e;
      if (l.state.timedOut) throw new VoicevoxError('timeout');
      if (c.signal?.aborted) throw new VoicevoxError('canceled');
      if (e instanceof SyntaxError) throw new VoicevoxError('wrong-server');
      throw await diagnose();
    } finally { l.done(); }
  }

  const wrong = () => new VoicevoxError('wrong-server');

  return {
    address: target.url,
    kind: target.kind,

    /** つながるかを確かめ、版と、話す声の一覧を返す（歌の声は除く）。 @param {{signal?: AbortSignal}} [c] */
    async connect(c = {}) {
      const version = await call('/version', c);
      if (typeof version !== 'string') throw wrong();
      const speakers = await call('/speakers', c);
      if (!Array.isArray(speakers)) throw wrong();
      const voices = [];
      for (const s of speakers) {
        for (const st of s?.styles ?? []) {
          if (SINGING_TYPES.includes(st.type)) continue;
          if (typeof s.name !== 'string' || !Number.isInteger(st.id)) throw wrong();
          voices.push({ speakerName: s.name, speakerUuid: String(s.speaker_uuid ?? ''), styleId: st.id, styleName: String(st.name ?? '') });
        }
      }
      if (!voices.length) throw new VoicevoxError('wrong-server', { message: 'VOICEVOX から返事はありましたが、話せる声が 1 つも見つかりませんでした。' });
      return { version: version.slice(0, 40), voices };
    },

    /** @param {number} styleId @param {string} text @param {{signal?: AbortSignal}} [c] */
    async audioQuery(styleId, text, c = {}) {
      const q = await call('/audio_query', { ...c, method: 'POST', params: { speaker: styleId, text } });
      if (!q || !Array.isArray(q.accent_phrases)) throw wrong();
      return q;
    },

    /** アクセントを変えたあとの、音の高さと長さを作り直す。 @param {number} styleId @param {any[]} phrases @param {{signal?: AbortSignal}} [c] */
    async moraData(styleId, phrases, c = {}) {
      const r = await call('/mora_data', { ...c, method: 'POST', params: { speaker: styleId }, body: phrases });
      if (!Array.isArray(r)) throw wrong();
      return r;
    },

    /** WAV を作る。 @param {number} styleId @param {any} query @param {{signal?: AbortSignal}} [c] */
    async synthesis(styleId, query, c = {}) {
      const wav = await call('/synthesis', { ...c, method: 'POST', params: { speaker: styleId }, body: query, timeout: timeouts.synthesis, read: 'arrayBuffer' });
      const info = parseWav(wav);
      if (!info) throw new VoicevoxError('bad-audio');
      return { wav, ...info };
    },

    /** PC の VOICEVOX の辞書。同じ PC のエンジンにつなぐ端末は、同じ辞書を使う。 */
    dictionary: {
      /** @param {{signal?: AbortSignal}} [c] */
      async list(c = {}) {
        const r = await call('/user_dict', c);
        if (!r || typeof r !== 'object' || Array.isArray(r)) throw wrong();
        return Object.entries(r).map(([id, w]) => ({ id, surface: String(w.surface), pronunciation: String(w.pronunciation), accentType: Number(w.accent_type), priority: Number(w.priority ?? 5) }));
      },
      /** @param {import('./dictionary.js').Word} word @param {{signal?: AbortSignal}} [c] @returns {Promise<string>} 語の id */
      async add(word, c = {}) {
        const id = await call('/user_dict_word', { ...c, method: 'POST', params: wordParams(word) });
        if (typeof id !== 'string') throw wrong();
        return id;
      },
      /** 語の中身を丸ごと置き換える。 @param {string} id @param {import('./dictionary.js').Word} word @param {{signal?: AbortSignal}} [c] */
      async update(id, word, c = {}) {
        await call('/user_dict_word/' + encodeURIComponent(id), { ...c, method: 'PUT', params: wordParams(word), read: 'none' });
      },
      /** @param {string} id @param {{signal?: AbortSignal}} [c] */
      async remove(id, c = {}) {
        await call('/user_dict_word/' + encodeURIComponent(id), { ...c, method: 'DELETE', read: 'none' });
      }
    }
  };
}

/** @param {import('./dictionary.js').Word} word */
function wordParams(word) {
  const w = normalizeWord(word);
  return { surface: w.surface, pronunciation: w.pronunciation, accent_type: w.accentType, priority: w.priority };
}
