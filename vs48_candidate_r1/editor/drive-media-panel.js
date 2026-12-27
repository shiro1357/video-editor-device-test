// 素材（動画・BGM・写真）をドライブに置く・取り戻す画面（VS-39）。部品は app/cloud-store/media-drive.js（VS-28）。通信は cloud-google.js だけ。表示は textContent だけ。
// 決まり:
// - 通信するのは、利用者がボタンを押したときだけ（送る・ドライブにあるか調べる・取り戻す）。自動では送らない。ドライブのファイルは消さない・上書きしない。
// - 再開用の控え（resume）は、許可と同じ扱い。このページのメモリーにだけ持ち、画面・記録・例外・端末の保存には出さない（ページを読み直すと、途中の 1 本は最初から）。
// - ファイルは変えない（保存庫の中身をそのまま送り、指紋が合ったものだけを保存庫に入れる）。
import { blobSource } from '../cloud-store/media-drive.js';
import { sameMedia, usedAssets } from '../edit-store/match-media.js';
import { DEFAULT_CHUNK_BYTES, ENTRY_FORMAT, SPACE_MARGIN_BYTES } from '../media-store/constants.js';
import { failureText } from './cloud-text.js';
import { analyzeImage, audioMime } from './materials.js';

export const PHOTO_NOTE = '写真には撮影した場所の情報が入っていることがあります。写真のファイルは変えずに、そのまま送ります。';
const DONE = new Set(['saved', 'exists', 'saved-unverified']);
const KIND = Object.freeze({ video: 'video', audio: 'bgm', image: 'photo' });
const EXT = Object.freeze({ 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/wav': '.wav', 'image/jpeg': '.jpg', 'image/png': '.png' });
/** @type {Record<string, string>} */
const TEXT = {
  saved: '送りました', exists: 'もうドライブにあります', 'saved-unverified': '送りました（ドライブ側の指紋は確かめられていません）',
  cancelled: '中止しました。', 'source-error': 'この端末の素材を読めませんでした。', 'sink-error': 'この端末に書けませんでした。',
  mismatch: '中身が合わないため、使えません。', 'not-ours': 'このアプリの素材ではないようです。', 'invalid-input': '送れない形の素材です。',
  'no-session-url': 'このブラウザーでは、素材を送る方法が使えませんでした。', 'space-unknown': 'ドライブの空きが分かりません。よければ、もう一度押すと送ります。',
  busy: '今の通信が終わってから、もう一度押してください。', 'not-found': 'ドライブに、もうありません。', missing: 'この端末の保存庫にありません'
};
const textOf = (/** @type {string} */ status) => TEXT[status] || failureText(status);
/** @param {number} b */
export const sizeText = b => (b < 1e6 ? Math.max(1, Math.round(b / 1000)) + ' KB' : b < 1e9 ? (b / 1e6).toFixed(1) + ' MB' : (b / 1e9).toFixed(2) + ' GB');

/** 今の編集が使う素材（同じ中身は 1 つ）。 @param {any} project @returns {{key: string, kind: 'video'|'bgm'|'photo', name: string, size: number, fingerprint: any, mime: string}[]} */
export function materialItems(project) {
  /** @type {Map<string, any>} */ const out = new Map();
  for (const a of project ? usedAssets(project) : []) {
    const fp = a.fingerprint;
    if (!fp || typeof fp.sha256 !== 'string') continue;
    const key = fp.sha256.toLowerCase() + ':' + fp.sizeBytes;
    if (!out.has(key)) out.set(key, { key, kind: /** @type {any} */ (KIND)[a.kind], name: a.displayName, size: fp.sizeBytes, fingerprint: fp, mime: a.mimeType || '' });
  }
  return [...out.values()];
}

/**
 * 取り戻すときの書き込み先。保存庫の <id>.bin に直接書き、合ったとき（commit）だけ印を書く。印の無いものは、保存庫の片付けが消す。
 * 呼ぶ側は backend.withWriteLock の中で使う（書いている間、ほかの画面の片付けに消されないように）。
 * @param {{backend: any, id: string, sha256: string, mimeOf: (file: Blob) => Promise<string>, now?: () => number}} o sha256: 'sha256:…'
 */
export function createStoreDest(o) {
  /** @type {any} */ let sink = null;
  let n = 0, committed = false, full = false;
  /** @template T @param {() => Promise<T>} f */
  const guard = async f => { try { return await f(); } catch (e) { const x = /** @type {any} */ (e); if (x && (x.name === 'QuotaExceededError' || x.code === 22 || x.kind === 'quota-exceeded')) full = true; throw e; } };
  const close = () => guard(async () => { if (sink) { const s = sink; await s.close(); sink = null; } });
  async function drop() {
    const s = sink; sink = null; n = 0;
    if (s) try { await s.abort(); } catch (_) { /* 下で消す */ }
    await o.backend.remove(o.id);
  }
  return {
    size: async () => n,
    write: (/** @type {Uint8Array} */ bytes) => guard(async () => { if (!sink) sink = await o.backend.createSink(o.id); await sink.write(bytes); n += bytes.length; }),
    read: async (/** @type {number} */ a, /** @type {number} */ b) => { await close(); return new Uint8Array(await (await o.backend.getFile(o.id)).slice(a, b).arrayBuffer()); },
    reset: drop,
    async commit() {
      await close();
      const file = await o.backend.getFile(o.id);
      if (file.size !== n) throw new Error('size');
      const mime = await o.mimeOf(file);
      await guard(() => o.backend.writeMeta(o.id, { format: ENTRY_FORMAT, id: o.id, size: n, sha256: o.sha256, importedAt: new Date((o.now || Date.now)()).toISOString(), chunkBytes: DEFAULT_CHUNK_BYTES, mime }));
      committed = true;
    },
    /** 完成しなかったら、書きかけを消す。 */
    discard: async () => { if (!committed) try { await drop(); } catch (_) { /* 残っても、次の起動の片付けが消す */ } },
    full: () => full
  };
}

/** 中身で見分けた保存庫の印（取り込みと同じ）。調べられなければ、種類だけ分かる値。 @param {'video'|'audio'|'image'} kind @param {(file: Blob) => Promise<any>} inspectAudio */
const mimeReader = (kind, inspectAudio) => async (/** @type {Blob} */ file) => {
  try {
    if (kind === 'audio') return audioMime((await inspectAudio(file)).stream.codec);
    if (kind === 'image') return (await analyzeImage(file)).mimeType;
  } catch (_) { return kind === 'audio' ? 'audio/wav' : 'image/jpeg'; }
  const head = new Uint8Array(await file.slice(4, 12).arrayBuffer());
  return String.fromCharCode(...head) === 'ftypqt  ' ? 'video/quicktime' : 'video/mp4';
};

/**
 * @param {{$: (id: string) => any, control: any, createMedia: (auth: any) => any, mediaStore: any, backend: any, inspectAudio: (file: Blob) => Promise<any>,
 *   getProject: () => any, getWaiting: () => any, isBusy: () => boolean, isExporting: () => boolean, run: (fn: () => Promise<void>) => Promise<void>, refreshList: () => Promise<void>, newId: () => string}} o
 *   run: ほかの重い処理と重ならないように動かす（page.js の exclusive）
 */
export function createDriveMediaPanel(o) {
  const { $ } = o;
  const text = (/** @type {string} */ id, /** @type {string} */ v) => { const e = $(id); if (e.textContent !== v) e.textContent = v; };
  const show = (/** @type {string} */ id, /** @type {boolean} */ on) => { const e = $(id); if (e.hidden === on) e.hidden = !on; };
  /** 「素材が足りません」の欄の中へ */ $('missingBox').append($('driveRestore'));

  /** @type {any} */ let auth = null;
  /** @type {any} */ let media = null;
  /** 送っている・取り戻している途中 @type {{what: 'send'|'get'|'find', ctl: AbortController, why: string}|null} */ let job = null;
  /** 素材ごとの結果 @type {Map<string, string>} */ const results = new Map();
  /** 再開用の控え（画面に出さない） @type {Map<string, any>} */ const tickets = new Map();
  /** 前に失敗したとき、届いていた数 @type {Map<string, number>} */ const stuck = new Map();
  /** 写真の知らせを見せて、もう一度押すのを待っている素材の組 */ let photoAsked = '';
  /** ドライブの空きが分からなかった素材 */ let unknownSpace = '';
  /** 調べた結果（どの「足りない」についてか） @type {{waiting: any, hits: any[]}|null} */ let found = null;
  /** @type {any} */ let waitingSeen = null;
  let listKey = '';
  /** @type {{project: any, items: ReturnType<typeof materialItems>}} */ let cache = { project: null, items: [] };
  /** 画面の更新のたびに呼ばれるので、同じ編集データの間は作り直さない。 */
  const itemsOf = () => { const p = o.getProject(); if (cache.project !== p) cache = { project: p, items: materialItems(p) }; return cache.items; };

  const stop = (/** @type {string} */ why) => { if (job && !job.ctl.signal.aborted) { job.why = why; job.ctl.abort(); } };
  /** ログインの窓口が替わったら、前の結果と控えは使わない。 */
  function sync() {
    const view = o.control.view(), a = view.kind === 'off' ? null : o.control.mediaAuth();
    if (a !== auth) { stop(''); auth = a; media = a ? o.createMedia(a) : null; results.clear(); tickets.clear(); stuck.clear(); found = null; text('driveMediaStatus', ''); text('driveGetStatus', ''); }
    return view;
  }

  function draw() {
    const view = sync(), exporting = o.isExporting(), online = view.kind !== 'offline';
    if (exporting && job) stop('書き出しのため、止めました。終わったら、もう一度押してください。');
    const ready = !!media && view.granted && online && !exporting;
    const why = !media ? '' : !online ? 'ネットにつながると使えます。' : !view.granted ? 'ログインすると使えます。' : '';

    show('driveMedia', !!media);
    const items = itemsOf();
    const key = JSON.stringify(items.map(i => [i.name, i.size, results.get(i.key) || '']));
    if (key !== listKey) {
      listKey = key;
      $('driveMediaList').replaceChildren(...items.map(i => { const li = document.createElement('li'); li.textContent = i.name + '（' + sizeText(i.size) + '）' + (results.has(i.key) ? '— ' + results.get(i.key) : ''); return li; }));
    }
    const total = items.reduce((s, i) => s + i.size, 0);
    text('driveMediaTotal', items.length ? '全部で ' + items.length + ' 個・' + sizeText(total) : '今の編集に、素材はありません。');
    const photos = items.some(i => i.kind === 'photo');
    show('driveMediaPhoto', photos); if (photos) text('driveMediaPhoto', PHOTO_NOTE);
    const sending = !!job && job.what === 'send';
    $('driveMediaSendBtn').disabled = !ready || !!job || !items.length;
    text('driveMediaSendBtn', photoAsked && photoAsked === signature(items) ? 'もう一度押して送る' : '素材をドライブに送る');
    show('driveMediaStopBtn', sending); show('driveMediaBar', sending);
    text('driveMediaWhy', why);

    const w = o.getWaiting();
    if (w !== waitingSeen) { waitingSeen = w; found = null; if (job && job.what !== 'send') stop(''); if (!job) text('driveGetStatus', ''); }
    show('driveRestore', !!media && !!w);
    const getting = !!job && job.what !== 'send';
    $('driveFindBtn').disabled = !ready || !!job || o.isBusy();
    show('driveGetBtn', !!found && found.hits.length > 0 && !getting);
    $('driveGetBtn').disabled = !ready || !!job || o.isBusy();
    show('driveGetStopBtn', getting); show('driveGetBar', !!job && job.what === 'get');
    text('driveGetWhy', why);
  }

  const signature = (/** @type {{key: string}[]} */ items) => items.map(i => i.key).join();

  /** 押した 1 回分の通信。 @param {'send'|'get'|'find'} what @param {(signal: AbortSignal) => Promise<string>} fn 返す文を status の欄に出す */
  async function work(what, fn) {
    if (job) return;
    const me = job = { what, ctl: new AbortController(), why: '' }, line = what === 'send' ? 'driveMediaStatus' : 'driveGetStatus';
    draw();
    let done;
    try { done = await fn(me.ctl.signal); } catch (_) { done = failureText(null); }
    job = null;
    text(line, me.ctl.signal.aborted ? me.why || TEXT.cancelled : done);
    draw();
  }

  async function send() {
    if (job) return;
    const items = itemsOf();
    if (!media || !items.length) return;
    // 写真があるときは、知らせてから、もう一度押してもらう
    if (items.some(i => i.kind === 'photo') && photoAsked !== signature(items)) { photoAsked = signature(items); text('driveMediaStatus', PHOTO_NOTE + 'よければ、もう一度押してください。'); draw(); return; }
    photoAsked = '';
    const client = media;
    await work('send', async signal => {
      const entries = await o.mediaStore.list();
      let done = 0, missing = 0;
      for (const [n, item] of items.entries()) {
        if (signal.aborted) return TEXT.cancelled;
        const entry = entries.find((/** @type {any} */ e) => sameMedia(item.fingerprint, e));
        if (!entry) { results.set(item.key, TEXT.missing); missing++; continue; }
        const head = item.name + '（' + (n + 1) + ' / ' + items.length + '）';
        text('driveMediaStatus', head + ' を送っています…'); $('driveMediaBar').value = 0;
        let file;
        try { file = (await o.mediaStore.open(entry.id)).file; } catch (_) { results.set(item.key, textOf('source-error')); return item.name + ': ' + textOf('source-error'); }
        const mime = entry.mime || item.mime;
        const r = await client.upload({
          source: blobSource(file), name: item.name + (/** @type {any} */ (EXT)[mime] || ''), kind: item.kind, sha256: item.fingerprint.sha256, ...(mime ? { mimeType: mime } : {}),
          resume: tickets.get(item.key) || null, allowUnknownSpace: unknownSpace === item.key, signal,
          onResume: (/** @type {any} */ t) => { if (t) tickets.set(item.key, t); else tickets.delete(item.key); },
          onProgress: (/** @type {any} */ p) => { $('driveMediaBar').value = p.total ? p.done / p.total : 0; text('driveMediaStatus', head + (p.phase === 'hash' ? ' を確かめています… ' : ' を送っています… ') + Math.floor(100 * p.done / p.total) + ' %'); }
        });
        if (DONE.has(r.status)) { results.set(item.key, TEXT[r.status]); stuck.delete(item.key); done++; continue; }
        if (r.resume) {
          // 同じ所で 2 回止まったら、控えを捨てて、次は最初から送る（期限切れの返事が、通信の失敗に見えることがある）
          if ((r.status === 'network' || r.status === 'timeout') && stuck.get(item.key) === r.resume.confirmed) { tickets.delete(item.key); stuck.delete(item.key); } else { tickets.set(item.key, r.resume); stuck.set(item.key, r.resume.confirmed); }
        }
        if (r.status === 'space-unknown') unknownSpace = item.key;
        if (r.status !== 'cancelled') results.set(item.key, '送れていません');
        return item.name + ': ' + textOf(r.status) + (r.status !== 'space-unknown' && tickets.has(item.key) ? ' もう一度押すと、続きから送ります。' : '');
      }
      return done + ' 個がドライブにあります。' + (missing ? missing + ' 個は、この端末の保存庫に無いため送っていません。' : '');
    });
  }

  async function find() {
    const w = o.getWaiting(), client = media;
    if (!w || !client) return;
    found = null;
    await work('find', async signal => {
      text('driveGetStatus', 'ドライブを調べています…');
      const hits = [];
      for (const m of w.missing) {
        const r = await client.find({ sha256: m.fingerprint.sha256, size: m.sizeBytes, signal });
        if (r.status === 'ok') hits.push({ missing: m, entry: r.entry });
        else if (r.status !== 'not-found') return '調べられませんでした。' + textOf(r.status);
      }
      if (o.getWaiting() !== w) return '';
      found = { waiting: w, hits };
      return !hits.length ? 'ドライブに、同じ素材はありませんでした。' : w.missing.length + ' 個のうち ' + hits.length + ' 個がドライブにあります（' + sizeText(hits.reduce((s, h) => s + h.entry.size, 0)) + '）。';
    });
  }

  async function get() {
    const f = found, client = media;
    if (!f || !client || job || o.getWaiting() !== f.waiting) return;
    await o.run(async () => {
      let got = 0;
      await work('get', async signal => {
        const need = f.hits.reduce((s, h) => s + h.entry.size, 0), est = await o.mediaStore.estimate();
        if (est && est.quota !== null && est.usage !== null && est.quota - est.usage < need + SPACE_MARGIN_BYTES) return 'この端末の空きが足りないため、始めませんでした（要る量 ' + sizeText(need) + '・空き ' + sizeText(Math.max(0, est.quota - est.usage)) + '）。使わない素材を消すと、空きができます。';
        let failed = '';
        for (const [n, h] of f.hits.entries()) {
          const m = h.missing, kind = m.audio ? 'audio' : m.image ? 'image' : 'video', sha = 'sha256:' + m.fingerprint.sha256.toLowerCase();
          const head = (n + 1) + ' / ' + f.hits.length + ' 個目';
          const id = o.newId(), dest = createStoreDest({ backend: o.backend, id, sha256: sha, mimeOf: mimeReader(kind, o.inspectAudio) });
          /** @type {any} */ let r;
          try {
            r = (await o.backend.withWriteLock(async () => {
              try {
                const x = await client.download({ id: h.entry.id, dest, signal, onProgress: (/** @type {any} */ p) => { $('driveGetBar').value = p.total ? p.done / p.total : 0; text('driveGetStatus', head + (p.phase === 'verify' ? 'を確かめています… ' : 'を取り戻しています… ') + Math.floor(100 * p.done / p.total) + ' %'); } });
                if (x.status === 'ok' && x.sha256 !== sha) { await o.backend.remove(id); return { status: 'mismatch' }; }
                return x;
              } finally { await dest.discard(); }
            }, { signal })).value;
          } catch (_) { r = { status: signal.aborted ? 'cancelled' : 'sink-error' }; }
          if (r.status !== 'ok') { failed = dest.full() ? 'この端末の空きが足りなくなったため、止めました。使わない素材を消してから、もう一度押してください。' : textOf(r.status); break; }
          got++;
        }
        await o.refreshList();
        return failed || got + ' 個を取り戻しました。';
      });
      // 編集を開き直すと欄が切り替わるので、通信の区切りのあとで呼ぶ（中止と取り違えないように）
      if (got && o.getWaiting() === f.waiting) {
        const said = $('driveGetStatus').textContent;
        await f.waiting.resume(f.waiting.relinked + got);
        draw(); text('driveGetStatus', said); // まだ足りなければ、止めた理由を残す
      }
    });
  }

  $('driveMediaSendBtn').addEventListener('click', () => { void send(); });
  $('driveMediaStopBtn').addEventListener('click', () => stop(''));
  $('driveFindBtn').addEventListener('click', () => { void find(); });
  $('driveGetBtn').addEventListener('click', () => { void get(); });
  $('driveGetStopBtn').addEventListener('click', () => stop(''));

  return { draw };
}
