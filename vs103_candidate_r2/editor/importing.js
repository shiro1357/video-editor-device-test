// 編集画面の、動画・音・写真の取り込みと、足りない素材の選び直し。page.js から分けた（VS-30）。
// page: page.js と分けた部品が一緒に使う値の入れ物（読むのは ed・waiting・importCtl）。deps: 画面の道具と、保存庫・調べる係。
import { sameMedia } from '../edit-store/index.js';
import { toStillFile } from '../image/index.js';
import { toSdrVideoFile } from '../video/hdr-to-sdr.js';
import { analyzeImage, audioMime, checkBeforeImport } from './materials.js';
import { importCodeOf, messageFor } from './messages.js';
import { dropDuplicate } from './stored-media.js';

export const KIND_NAME = Object.freeze({ video: '動画', audio: '音', image: '画像' });

/** @param {any} page @param {{$: (id: string) => any, setText: (el: any, v: string) => void, redraw: () => void, refreshList: () => Promise<void>, mediaStore: any, inspect: (file: Blob) => Promise<any>, inspectAudio: (file: Blob) => Promise<any>, storageLog: any}} deps */
export function createImporting(page, { $, setText, redraw, refreshList, mediaStore, inspect, inspectAudio, storageLog }) {
  /** @param {any[]} missing */
  function showMissing(missing) {
    $('missingList').replaceChildren(...missing.map(m => {
      const li = document.createElement('li'); li.className = 'store-item';
      const sec = Math.round(m.durationUs / 1e6);
      li.textContent = KIND_NAME[missingKind(m)] + ' ' + m.number + '（約 ' + (m.sizeBytes < 1e6 ? '1 MB 未満' : Math.round(m.sizeBytes / 1e6) + ' MB') + (m.image ? '' : '・' + Math.floor(sec / 60) + ' 分 ' + (sec % 60) + ' 秒') + '）';
      return li;
    }));
    $('relinkBtn').hidden = !missing.some(m => missingKind(m) === 'video'); $('relinkAudioBtn').hidden = !missing.some(m => m.audio); $('relinkImageBtn').hidden = !missing.some(m => m.image);
  }
  /** @param {any} m @returns {'video'|'audio'|'image'} */
  const missingKind = m => (m.audio ? 'audio' : m.image ? 'image' : 'video');
  const importVideo = (/** @type {File} */ file) => importMedia(file, 'video');
  /**
   * 動画（kind が audio なら音のファイル、image なら写真）を 1 本、保存庫へ取り込む。使えない動画は、写し始める前に断る。同じ動画が前からあれば、取り込んだ方だけを消して、前からある方を返す。だめなら null。
   * @param {File} file @param {'video'|'audio'|'image'} kind @returns {Promise<{entry: any, duplicate: boolean, left: boolean}|null>}
   */
  async function importMedia(file, kind) {
    const t0 = performance.now(), ctl = page.importCtl = new AbortController();
    $('importBar').value = 0;
    setText($('importText'), KIND_NAME[kind] + 'を調べています…');
    redraw();
    /** @type {string|null} */ let code = null;
    /** @type {{entry: any, duplicate: boolean, left: boolean}|null} */ let got = null;
    try {
      if (kind === 'image') file = await toStillFile(file); // WebP・GIF・HEIC は、PNG・JPEG に作り直してから
      if (kind === 'video') file = await toSdrVideoFile(file, { signal: ctl.signal, onProgress: r => { $('importBar').value = r; setText($('importText'), 'HDR の動画を、ふつうの明るさに作り直しています… ' + Math.round(r * 100) + '%'); } });
      let mime = file.type;
      if (kind === 'audio') mime = audioMime((await inspectAudio(file)).stream.codec);
      else if (kind === 'image') mime = (await analyzeImage(file)).mimeType; // 中身で見分けた種類
      else await checkBeforeImport(file, { inspect, signal: ctl.signal });
      const { entry: added } = await mediaStore.importFile(file, {
        signal: ctl.signal, mime,
        onProgress: p => { $('importBar').value = p.total ? p.bytes / p.total : 1; setText($('importText'), '取り込んでいます… ' + (p.bytes / 1048576).toFixed(1) + ' / ' + (p.total / 1048576).toFixed(1) + ' MB'); }
      });
      got = await dropDuplicate(mediaStore, added);
      // 端末の保存が消されにくくなるように、取り込みのあとにも頼む（点検の低-8。断られても続ける）
      void mediaStore.requestPersist().then((/** @type {any} */ x) => storageLog.persist(x));
    } catch (e) { code = importCodeOf(e); } finally { page.importCtl = null; }
    storageLog.imported(performance.now() - t0, code);
    if (code !== null && kind === 'image' && page.ed) page.ed.session.countRefusal(code); // 断った理由の code を記録に数える
    setText($('importText'), code !== null ? messageFor(code) : got && got.duplicate ? messageFor(got.left ? (kind === 'image' ? 'DUPLICATE_IMAGE_LEFT' : 'DUPLICATE_MEDIA_LEFT') : kind === 'image' ? 'DUPLICATE_IMAGE' : kind === 'audio' ? 'DUPLICATE_AUDIO' : 'DUPLICATE_MEDIA') : KIND_NAME[kind] + 'を取り込みました。');
    if (got) await refreshList();
    redraw();
    return got;
  }
  /** @param {string} code @param {'video'|'audio'|'image'} kind */
  const wrongText = (code, kind) => messageFor(code).replace('別の動画', '別の' + KIND_NAME[kind]);
  /** 足りない動画（kind が audio なら音、image なら写真）を選び直す。違うものなら、今取り込んだ分だけを消す。 @param {File} file @param {'video'|'audio'|'image'} [kind] */
  async function relink(file, kind = 'video') {
    const w = page.waiting;
    if (!w) return;
    if (kind === 'image') { try { file = await toStillFile(file); } catch (e) { const t = messageFor(importCodeOf(e)); setText($('importText'), t); setText($('openStatus'), t); return; } }
    const same = w.missing.filter(m => missingKind(m) === kind && m.sizeBytes === file.size);
    if (!same.length) { const t = wrongText('WRONG_SIZE', kind); setText($('importText'), t); setText($('openStatus'), t); return; }
    const got = await importMedia(file, kind);
    if (!got) { setText($('openStatus'), $('importText').textContent); return; }
    const { entry } = got;
    if (!same.some(m => sameMedia(m.fingerprint, entry))) {
      let code = 'WRONG_MEDIA';
      // 前からある動画と同じだったときは、取り込んだ方はもう消えている。前からある方は消さない
      if (got.duplicate) code = got.left ? 'WRONG_MEDIA_LEFT' : code;
      else try { await mediaStore.remove(entry.id); } catch (_) { code = 'WRONG_MEDIA_LEFT'; }
      await refreshList();
      setText($('importText'), wrongText(code, kind)); setText($('openStatus'), wrongText(code, kind));
      return;
    }
    await w.resume(w.relinked + 1);
  }

  /**
   * 声・効果音のファイルを、まとめて保存庫へ入れる。1 本がだめでも続ける。空きが足りないときと、中止は、そこで止める。
   * 一覧の描き直しは、呼ぶ側が終わりに 1 回する。ファイル名は、記録に入れない。
   * @param {readonly File[]} files @param {{signal: AbortSignal, onProgress: (n: number, total: number) => void}} o
   * @returns {Promise<{got: {file: File, entry: any, fresh: boolean}[], failures: Record<string, number>}>} fresh: 今回新しく入れた（前から無かった）
   */
  async function importVoices(files, o) {
    /** @type {{file: File, entry: any, fresh: boolean}[]} */ const got = [];
    /** @type {Record<string, number>} */ const failures = {};
    for (const [i, file] of files.entries()) {
      if (o.signal.aborted) break;
      o.onProgress(i + 1, files.length);
      const t0 = performance.now();
      /** @type {string|null} */ let code = null;
      try {
        const mime = audioMime((await inspectAudio(file)).stream.codec);
        const { entry: added } = await mediaStore.importFile(file, { signal: o.signal, mime });
        const r = await dropDuplicate(mediaStore, added);
        got.push({ file, entry: r.entry, fresh: !r.duplicate });
      } catch (e) { code = importCodeOf(e); }
      storageLog.imported(performance.now() - t0, code);
      if (code === null || code === 'IMPORT_ABORTED') continue;
      failures[code] = (failures[code] || 0) + 1;
      if (code === 'IMPORT_NO_SPACE') { const rest = files.length - i - 1; if (rest) failures[code] += rest; break; }
    }
    return { got, failures };
  }

  /** 足りない音をまとめて選び直す。違うものは取り込まない。全部見てから、1 回だけ開き直す。 @param {readonly File[]} files */
  async function relinkManyAudio(files) {
    const w = page.waiting;
    if (!w) return;
    if (files.length === 1) { await relink(files[0], 'audio'); return; }
    let found = 0, other = 0;
    for (const [i, file] of files.entries()) {
      setText($('importText'), '音を選び直しています… ' + (i + 1) + ' / ' + files.length);
      const same = w.missing.filter(m => missingKind(m) === 'audio' && m.sizeBytes === file.size);
      if (!same.length) { other++; continue; }
      const got = await importMedia(file, 'audio');
      if (!got) continue;
      if (same.some(m => sameMedia(m.fingerprint, got.entry))) { found++; continue; }
      other++;
      if (!got.duplicate) try { await mediaStore.remove(got.entry.id); } catch (_) { /* 消せなければ、一覧の「消す」で消せる */ }
    }
    await refreshList();
    const text = found + ' 個の音を選び直しました。' + (other ? other + ' 個は、この編集の音ではないため取り込んでいません。' : '');
    setText($('importText'), text);
    if (found) await w.resume(w.relinked + found);
    else setText($('openStatus'), text);
  }

  return { showMissing, importVideo, importMedia, relink, importVoices, relinkManyAudio };
}
