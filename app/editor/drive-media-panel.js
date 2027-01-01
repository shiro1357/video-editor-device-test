// 素材（動画・BGM・写真）をドライブに置く・取り戻す画面（VS-39）。部品は app/cloud-store/media-drive.js（VS-28）。通信は cloud-google.js だけ。表示は textContent だけ。
// 決まり:
// - 素材を送るのは、手動（最初の設定）なら利用者がボタンを押したときだけ。自動は、プロジェクトごとに利用者が確かめてから（VS-66-share）。
//   取り戻すのは、ボタンを押したときだけ。ドライブのファイルは上書きしない。消す（ごみ箱へ移す）のは「ドライブの状態」（drive-status.js）で確かめて押したときだけ。
// - 自分から読むのは、この端末の控えで「ドライブにある」素材が、今もあるかの確かめだけ（控えが無ければ通信しない）。
// - 自動: 書き出し中は送らない。中止したら、再開を押すまで始めない。失敗したら止まり、くり返さない。
// - 再開用の控え（resume）は、許可と同じ扱い。このページのメモリーにだけ持ち、画面・記録・例外・端末の保存には出さない（ページを読み直すと、途中の 1 本は最初から）。
// - ファイルは変えない（保存庫の中身をそのまま送り、指紋が合ったものだけを保存庫に入れる）。
import { blobSource } from '../cloud-store/media-drive.js';
import { sameMedia, usedAssets } from '../edit-store/match-media.js';
import { DEFAULT_CHUNK_BYTES, ENTRY_FORMAT, SPACE_MARGIN_BYTES } from '../media-store/constants.js';
import { createCloudSettings } from './cloud-settings.js';
import { failureText } from './cloud-text.js';
import { analyzeImage, audioMime } from './materials.js';
import { createDriveStatus } from './drive-status.js';
import { cleanFileName, realName } from '../media-store/file-name.js';

export const AUTO_NOTE = '自動にすると、ログインしている間、この編集が使う素材（これから取り込んで使うものも）を、順にドライブへ送ります。ドライブの容量を使います（無料は、写真やメールなどと合わせて約 15GB）。通信量がかかります。写真や動画には、撮影した場所の情報が入っていることがあります。';
const LEAD = 'この編集が使う動画・BGM・写真を、自分の Google ドライブに置きます。送り方は、プロジェクトごとに選べます（最初は手動で、ボタンを押したときだけ送ります）。ドライブの素材は、上の「ドライブの状態」から消せます。';
/** 素材がそろっているかの 1 行。 @param {{total: number, unsent: number, unsure: number, failed: boolean, fonts: boolean, ipad: boolean}} s unsure: 控えはあるが、まだドライブで確かめていない数 */
export function readyText(s) {
  if (!s.total) return '';
  const where = s.ipad ? 'PC で' : 'ほかの端末で', fonts = s.fonts ? '取り込んだフォントは、「保存したものをそろえる」で送ります。' : '';
  if (s.unsent) return 'あと ' + s.unsent + ' 個送ると、' + where + '続きができます。' + fonts;
  if (s.unsure) return s.failed ? 'ドライブに素材があるか、確かめられませんでした。' : '';
  return '素材は、ドライブにそろっています。' + (fonts || where + '続きができます。');
}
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
  busy: '今の通信が終わってから、もう一度押してください。', 'not-found': 'ドライブに、もうありません。', missing: 'この端末の素材一覧にありません'
};
export const textOf = (/** @type {string} */ status) => TEXT[status] || failureText(status);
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

/** ドライブに置くときの名前。拡張子は、中身の種類に合わせる（変換した動画は、元の名前の拡張子と違うことがある）。 @param {string} name @param {string} mime */
export function driveName(name, mime) {
  const ext = /** @type {any} */ (EXT)[mime] || '';
  return ext ? name.replace(/\.(mp4|m4v|mov|webm|mkv|mp3|m4a|aac|wav|flac|ogg|oga|opus|aiff?|caf|wma|amr|ac3|mka|jpe?g|png|gif|webp|heic|heif)$/i, '') + ext : name;
}

/**
 * 取り戻すときの書き込み先。保存庫の <id>.bin に直接書き、合ったとき（commit）だけ印を書く。印の無いものは、保存庫の片付けが消す。
 * 呼ぶ側は backend.withWriteLock の中で使う（書いている間、ほかの画面の片付けに消されないように）。
 * @param {{backend: any, id: string, sha256: string, mimeOf: (file: Blob) => Promise<string>, name?: string, now?: () => number}} o sha256: 'sha256:…'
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
      await guard(() => o.backend.writeMeta(o.id, { format: ENTRY_FORMAT, id: o.id, size: n, sha256: o.sha256, importedAt: new Date((o.now || Date.now)()).toISOString(), chunkBytes: DEFAULT_CHUNK_BYTES, mime, ...(cleanFileName(o.name) ? { name: cleanFileName(o.name) } : {}) }));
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
 *   getProject: () => any, getWaiting: () => any, isBusy: () => boolean, isExporting: () => boolean, run: (fn: () => Promise<void>) => Promise<void>, refreshList: () => Promise<void>, newId: () => string,
 *   settings?: ReturnType<typeof createCloudSettings>}} o
 *   run: ほかの重い処理と重ならないように動かす（page.js の exclusive）
 */
export function createDriveMediaPanel(o) {
  const { $ } = o;
  const text = (/** @type {string} */ id, /** @type {string} */ v) => { const e = $(id); if (e.textContent !== v) e.textContent = v; };
  const show = (/** @type {string} */ id, /** @type {boolean} */ on) => { const e = $(id); if (e.hidden === on) e.hidden = !on; };
  /** 「素材が足りません」の欄の中へ */ $('missingBox').append($('driveRestore'));
  const settings = o.settings || createCloudSettings(() => window.localStorage);
  const status = createDriveStatus({ $, control: o.control, mediaStore: o.mediaStore, settings, getProject: o.getProject, getClient: () => media, isBusy: () => !!job || !!checking, isExporting: o.isExporting,
    onChecked: (key, on) => { if (on) confirmed.add(key); else confirmed.delete(key); settings.setSentMedia(key, on); }, redraw: () => draw() });
  const ipad = /iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

  // ---- この画面で足す部品（editor.html・editor2.html の両方に出るように、ここで作る） ----
  /** @param {string} tag @param {Record<string, any>} props @param {any[]} children */
  const make = (tag, props, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const radio = (/** @type {string} */ id, /** @type {string} */ label) => make('label', { className: 'toggle' }, make('input', { type: 'radio', name: 'driveMediaMode', id }), make('span', { textContent: label }));
  const button = (/** @type {string} */ id, /** @type {string} */ label) => make('button', { type: 'button', className: 'btn', id, textContent: label, hidden: true });
  const box = $('driveMedia'), lead = box.querySelector('p');
  if (lead) lead.textContent = LEAD;
  box.querySelector('h3').after(
    make('div', { className: 'row', role: 'radiogroup', ariaLabel: '素材の送り方' }, make('span', { textContent: '素材の送り方' }), radio('driveModeManual', '手動'), radio('driveModeAuto', '自動')),
    make('div', { id: 'driveAutoConfirm', className: 'drive-confirm', hidden: true }, make('p', { className: 'warn', textContent: AUTO_NOTE }),
      make('div', { className: 'row' }, button('driveAutoYesBtn', '分かったので、自動で送る'), button('driveAutoNoBtn', '手動のままにする'))));
  for (const id of ['driveAutoYesBtn', 'driveAutoNoBtn']) $(id).hidden = false;
  $('driveMediaTotal').after(make('p', { id: 'driveMediaReady', className: 'state', role: 'status' }));
  $('driveMediaStopBtn').after(button('driveMediaResumeBtn', '自動の送信を再開'));
  const newer = button('driveNewerBtn', 'ドライブに別の版があります。開きますか');
  newer.classList.add('drive-newer');
  // editor2.html の上の帯には「使い方」が無い（VS-74 で設定の中へ移した）ので、ドライブの状態の前に置く
  (document.querySelector('header .help-link') || document.querySelector('header #ui2Drive'))?.before(newer);

  /** @type {any} */ let auth = null;
  /** @type {any} */ let media = null;
  /** 送っている・取り戻している途中。auto: 自動で始めた送信の、プロジェクト @type {{what: 'send'|'get'|'find', ctl: AbortController, why: string, auto: string}|null} */ let job = null;
  /** 素材ごとの結果 @type {Map<string, string>} */ const results = new Map();
  /** 再開用の控え（画面に出さない） @type {Map<string, any>} */ const tickets = new Map();
  /** 前に失敗したとき、届いていた数 @type {Map<string, number>} */ const stuck = new Map();
  /** 写真の知らせを見せて、もう一度押すのを待っている素材の組 */ let photoAsked = '';
  /** ドライブの空きが分からなかった素材 */ let unknownSpace = '';
  /** 調べた結果（どの「足りない」についてか） @type {{waiting: any, hits: any[]}|null} */ let found = null;
  /** @type {any} */ let waitingSeen = null;
  let listKey = '';
  /** 今のログインで、ドライブにあると確かめた素材 @type {Set<string>} */ const confirmed = new Set();
  /** 確かめている途中 @type {AbortController|null} */ let checking = null;
  let checkFailed = false, wasReady = false;
  /** 自動の送信が失敗して止まっているプロジェクト。true: ログインし直す・つながれば、もう一度試す失敗 @type {Map<string, boolean>} */ const halted = new Map();
  /** この端末の素材一覧に無くて送れなかった素材（編集データが変わるまで、自動では試さない） @type {Set<string>} */ const absent = new Set();
  /** 確かめの箱を出しているプロジェクト */ let asking = '';
  const idOfProject = () => { const p = o.getProject(); return p ? String(p.projectId) : ''; };
  /** ドライブで分かったことを、控える。 */
  const know = (/** @type {string} */ key, /** @type {boolean} */ on) => { if (on) confirmed.add(key); else confirmed.delete(key); settings.setSentMedia(key, on); };
  /** @type {{project: any, items: ReturnType<typeof materialItems>}} */ let cache = { project: null, items: [] };
  /** 画面の更新のたびに呼ばれるので、同じ編集データの間は作り直さない。 */
  const itemsOf = () => { const p = o.getProject(); if (cache.project !== p) { cache = { project: p, items: materialItems(p) }; absent.clear(); } return cache.items; };

  const stop = (/** @type {string} */ why) => { if (job && !job.ctl.signal.aborted) { job.why = why; job.ctl.abort(); } };
  /** ログインの窓口が替わったら、前の結果と控えは使わない。 */
  function sync() {
    const view = o.control.view(), a = view.kind === 'off' ? null : o.control.mediaAuth();
    if (a !== auth) { stop(''); checking?.abort(); confirmed.clear(); halted.clear(); auth = a; media = a ? o.createMedia(a) : null; results.clear(); tickets.clear(); stuck.clear(); found = null; text('driveMediaStatus', ''); text('driveGetStatus', ''); }
    return view;
  }

  function draw() {
    const view = sync(), exporting = o.isExporting(), online = view.kind !== 'offline', nas = view.kind === 'nas' || view.kind === 'paused';
    if (nas && job && job.what === 'send') stop(''); // 保存先を NAS にした
    if (exporting && job) stop(job.auto ? '書き出しのため、止めました。終わったら、続きから送ります。' : '書き出しのため、止めました。終わったら、もう一度押してください。');
    const pid = idOfProject(), mode = pid ? settings.mediaMode(pid) : 'manual';
    if (job && job.auto && (job.auto !== pid || mode !== 'auto')) stop(''); // 別の編集に替わった・手動にした
    const ready = !!media && view.granted && online && !exporting;
    const why = !media ? '' : !online ? 'ネットにつながると使えます。' : !view.granted ? 'ログインすると使えます。' : '';
    if (ready && !wasReady) { checkFailed = false; for (const [id, passing] of halted) if (passing) halted.delete(id); } // ログインし直した・つながった: もう一度だけ試す
    wasReady = ready;
    newer.hidden = !view.newer;

    show('driveMedia', !!media && !nas);
    status.draw(ready);
    const items = itemsOf();
    const removed = new Set(settings.removedMedia());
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
    $('driveMediaSendBtn').disabled = !ready || !!job || status.working() || !items.length;
    text('driveMediaSendBtn', photoAsked && photoAsked === signature(items) ? 'もう一度押して送る' : '素材をドライブに送る');
    show('driveMediaStopBtn', sending); show('driveMediaBar', sending);
    text('driveMediaWhy', why);

    // 送り方と、そろっているか
    if (asking !== pid) asking = '';
    $('driveModeManual').checked = mode === 'manual' && !asking; $('driveModeAuto').checked = mode !== 'manual' || !!asking;
    $('driveModeManual').disabled = $('driveModeAuto').disabled = !pid;
    show('driveAutoConfirm', !!asking);
    show('driveMediaSendBtn', mode === 'manual' || items.some(i => removed.has(i.key)));
    show('driveMediaResumeBtn', mode === 'auto-stopped' || (mode === 'auto' && halted.has(pid) && !job));
    $('driveMediaResumeBtn').disabled = !ready || !!job;
    const recorded = new Set(settings.sentMedia());
    const unsent = items.filter(i => !confirmed.has(i.key) && !recorded.has(i.key)), unsure = items.filter(i => !confirmed.has(i.key) && recorded.has(i.key));
    const fonts = !!o.getProject()?.fonts?.length;
    // 画面の上のボタンと状態のカード（ui2/drive-card.js）が読む数。同じ値は書かない
    const facts = { total: items.length, unsent: nas ? 0 : unsent.length, unsentBytes: unsent.reduce((s, i) => s + i.size, 0), unsure: unsure.length, sending: sending ? '1' : '' };
    const data = $('driveMedia').dataset;
    for (const [k, v] of Object.entries(facts)) if (data[k] !== String(v)) data[k] = String(v);
    text('driveMediaReady', readyText({ total: items.length, unsent: unsent.length, unsure: unsure.length, failed: checkFailed, fonts, ipad }));

    if (nas) { /* 保存先が NAS の編集の素材は、ドライブに送らない */ }
    else if (ready && !job && !checking && !status.working() && !checkFailed && unsure.length) queueMicrotask(() => { void verify(); });
    else if (ready && !job && !checking && !status.working() && mode === 'auto' && !halted.has(pid) && (!unsure.length || checkFailed) && items.some(i => !confirmed.has(i.key) && !absent.has(i.key) && !removed.has(i.key))) queueMicrotask(() => { void send(pid); });

    const w = o.getWaiting();
    if (w !== waitingSeen) { waitingSeen = w; found = null; if (job && job.what !== 'send') stop(''); if (!job) text('driveGetStatus', ''); }
    show('driveRestore', !!media && !!w);
    const getting = !!job && job.what !== 'send';
    $('driveFindBtn').disabled = !ready || !!job || o.isBusy();
    show('driveGetBtn', !!found && found.hits.length > 0 && !getting);
    $('driveGetBtn').disabled = !ready || !!job || status.working() || o.isBusy();
    show('driveGetStopBtn', getting); show('driveGetBar', !!job && job.what === 'get');
    text('driveGetWhy', why);
  }

  const signature = (/** @type {{key: string}[]} */ items) => items.map(i => i.key).join();

  /** 押した 1 回分の通信。 @param {'send'|'get'|'find'} what @param {(signal: AbortSignal) => Promise<string>} fn 返す文を status の欄に出す */
  async function work(what, fn, auto = '') {
    if (job || status.working()) return;
    const me = job = { what, ctl: new AbortController(), why: '', auto }, line = what === 'send' ? 'driveMediaStatus' : 'driveGetStatus';
    draw();
    let done;
    try { done = await fn(me.ctl.signal); } catch (_) { done = failureText(null); }
    job = null;
    text(line, me.ctl.signal.aborted ? me.why || TEXT.cancelled : done);
    draw();
    if (what !== 'find') void status.changed();
  }

  /** 控えにある素材が、今もドライブにあるかを確かめる（読むだけ。送らない）。 */
  async function verify() {
    const client = media, recorded = new Set(settings.sentMedia());
    const todo = itemsOf().filter(i => !confirmed.has(i.key) && recorded.has(i.key));
    if (!client || job || checking || checkFailed || !todo.length) return;
    const ctl = checking = new AbortController();
    try {
      for (const item of todo) {
        const r = await client.find({ sha256: item.fingerprint.sha256, size: item.size, signal: ctl.signal });
        if (ctl.signal.aborted || media !== client) break;
        if (r.status === 'ok') know(item.key, true); else if (r.status === 'not-found') know(item.key, false); else { checkFailed = true; break; }
      }
    } catch (_) { checkFailed = true; }
    checking = null;
    draw();
  }

  /** @param {string} [auto] 自動で始めたときの、プロジェクト。空ならボタンから */
  async function send(auto = '') {
    if (job || status.working() || ['nas', 'paused'].includes(o.control.view().kind)) return;
    // 別の端末でサイトから消した素材は、自動では送らない
    const marks = o.control.homeParts?.()?.removed || null;
    if (auto && marks) try { for (const key of (await marks.list()).keys()) if (key.startsWith('sha:')) for (const i of itemsOf()) if (i.key.replace(/^sha256:/, '').startsWith(key.slice(4) + ':')) settings.setRemovedMedia(i.key, true); } catch (_) { return; }
    if (job || status.working()) return;
    // 自動は、始める時点でもう一度確かめる（待っている間に、手動にした・編集が替わった・書き出しを始めた）
    if (auto && (idOfProject() !== auto || settings.mediaMode(auto) !== 'auto' || halted.has(auto) || o.isExporting())) return;
    const removed = new Set(settings.removedMedia());
    const items = auto ? itemsOf().filter(i => !confirmed.has(i.key) && !absent.has(i.key) && !removed.has(i.key)) : itemsOf();
    if (!media || !items.length) return;
    // 写真があるときは、知らせてから、もう一度押してもらう（自動は、切り替えるときに知らせてある）
    if (!auto && items.some(i => i.kind === 'photo') && photoAsked !== signature(items)) { photoAsked = signature(items); text('driveMediaStatus', PHOTO_NOTE + 'よければ、もう一度押してください。'); draw(); return; }
    photoAsked = '';
    const client = media;
    let halt = !!auto, passing = false;
    // 自動の失敗は、くり返さない（中止・書き出し・編集の切り替えで止めたものは、失敗ではない）。次の描画より前に控える
    await work('send', async signal => { try {
      const entries = await o.mediaStore.list();
      let done = 0, missing = 0;
      for (const [n, item] of items.entries()) {
        if (signal.aborted) return TEXT.cancelled;
        const entry = entries.find((/** @type {any} */ e) => sameMedia(item.fingerprint, e));
        if (!entry) { results.set(item.key, TEXT.missing); absent.add(item.key); missing++; continue; }
        if (!auto) { settings.setRemovedMedia(item.key, false); try { await marks?.clear('sha:' + item.fingerprint.sha256.toLowerCase().replace(/^sha256:/, '')); } catch (_) { /* 記録が残っても、送った物はドライブにある */ } } // 手で送り直した
        const stored = realName(entry.name) || item.name;
        const head = item.name + '（' + (n + 1) + ' / ' + items.length + '）';
        text('driveMediaStatus', head + ' を送っています…'); $('driveMediaBar').value = 0;
        let file;
        try { file = (await o.mediaStore.open(entry.id)).file; } catch (_) { results.set(item.key, textOf('source-error')); return item.name + ': ' + textOf('source-error'); }
        const mime = entry.mime || item.mime;
        const r = await client.upload({
          source: blobSource(file), name: driveName(stored, mime), kind: item.kind, sha256: item.fingerprint.sha256, ...(mime ? { mimeType: mime } : {}),
          resume: tickets.get(item.key) || null, allowUnknownSpace: unknownSpace === item.key, signal,
          onResume: (/** @type {any} */ t) => { if (t) tickets.set(item.key, t); else tickets.delete(item.key); },
          onProgress: (/** @type {any} */ p) => { $('driveMediaBar').value = p.total ? p.done / p.total : 0; text('driveMediaStatus', head + (p.phase === 'hash' ? ' を確かめています… ' : ' を送っています… ') + Math.floor(100 * p.done / p.total) + ' %'); }
        });
        if (DONE.has(r.status)) { results.set(item.key, TEXT[r.status]); stuck.delete(item.key); know(item.key, true); done++; continue; }
        if (r.resume) {
          // 同じ所で 2 回止まったら、控えを捨てて、次は最初から送る（期限切れの返事が、通信の失敗に見えることがある）
          if ((r.status === 'network' || r.status === 'timeout') && stuck.get(item.key) === r.resume.confirmed) { tickets.delete(item.key); stuck.delete(item.key); } else { tickets.set(item.key, r.resume); stuck.set(item.key, r.resume.confirmed); }
        }
        if (r.status === 'space-unknown') unknownSpace = item.key;
        passing = r.status === 'login-required' || (r.status === 'network' && o.control.view().kind === 'offline'); // ログインし直す・つながれば、続けられる
        if (r.status !== 'cancelled') results.set(item.key, '送れていません');
        return item.name + ': ' + textOf(r.status) + (r.status !== 'space-unknown' && tickets.has(item.key) ? ' もう一度押すと、続きから送ります。' : '');
      }
      halt = false;
      return done + ' 個がドライブにあります。' + (missing ? missing + ' 個は、この端末の素材一覧に無いため送っていません。' : '');
    } finally { if (halt && !signal.aborted) halted.set(auto, passing); } }, auto);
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
      for (const h of hits) know(h.missing.fingerprint.sha256.toLowerCase() + ':' + h.missing.sizeBytes, true);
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
          const id = o.newId(), dest = createStoreDest({ backend: o.backend, id, sha256: sha, mimeOf: mimeReader(kind, o.inspectAudio), name: m.name });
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
          know(m.fingerprint.sha256.toLowerCase() + ':' + m.sizeBytes, true);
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
  $('driveMediaStopBtn').addEventListener('click', () => {
    if (job && job.auto) settings.setMediaMode(job.auto, 'auto-stopped'); // 自動を中止したら、再開を押すまで始めない
    stop(''); draw();
  });
  $('driveMediaResumeBtn').addEventListener('click', () => { const pid = idOfProject(); if (!pid) return; halted.delete(pid); absent.clear(); settings.setMediaMode(pid, 'auto'); text('driveMediaStatus', ''); draw(); });
  $('driveModeAuto').addEventListener('change', () => { const pid = idOfProject(); if (pid && settings.mediaMode(pid) === 'manual') asking = pid; draw(); });
  $('driveModeManual').addEventListener('change', () => { const pid = idOfProject(); asking = ''; if (pid) { settings.setMediaMode(pid, 'manual'); halted.delete(pid); } draw(); });
  $('driveAutoYesBtn').addEventListener('click', () => { const pid = idOfProject(); if (pid && asking === pid) { settings.setMediaMode(pid, 'auto'); halted.delete(pid); photoAsked = ''; text('driveMediaStatus', ''); } asking = ''; draw(); });
  $('driveAutoNoBtn').addEventListener('click', () => { asking = ''; draw(); });
  newer.addEventListener('click', () => {
    $('ui2Drive')?.click(); // 新しい画面では、左の欄を開く
    $('cloudSection').scrollIntoView({ block: 'start' });
    if (!$('cloudListBtn').disabled) $('cloudListBtn').click();
  });
  $('driveFindBtn').addEventListener('click', () => { void find(); });
  $('driveGetBtn').addEventListener('click', () => { void get(); });
  $('driveGetStopBtn').addEventListener('click', () => stop(''));

  return { draw };
}
