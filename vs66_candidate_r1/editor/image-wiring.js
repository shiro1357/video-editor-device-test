// 編集画面の、写真を場面として足す所のつなぎ。page.js から分けた（VS-30）。部品は app/image。
// page: 読むのは ed・rows。
import { codeOf, messageFor } from './messages.js';

/** @param {any} page @param {any} deps 画面の道具（page.js の関数）と、取り込み・動画の音の情報の係 */
export function createImageWiring(page, { $, say, note, refuse, command, leaveText, audioInfo, importMedia }) {
  /** 写真を足す。選んだファイルを確かめて保存庫に入れ（同じ写真があれば使い回す）、今の場面のすぐ後ろに置く。 @param {File} file */
  async function addImage(file) {
    if (!page.ed) { say(messageFor('IMAGE_NEEDS_EDIT')); return; }
    const before = page.ed;
    if (!leaveText()) return;
    note('写真を取り込んでいます…');
    const got = await importMedia(file, 'image');
    if (page.ed !== before) return;
    if (!got) { say($('importText').textContent); return; }
    await useImage(got.entry);
  }
  /** 保存庫の写真を、場面として置く。 @param {any} entry */
  async function useImage(entry) {
    const e = page.ed;
    if (!e) return;
    const row = page.rows.find(r => r.id === entry.id);
    /** @type {any} */ let m;
    try { m = await e.materials.openImage({ id: entry.id, number: row ? row.number : 1 }); } catch (err) { if (page.ed === e) refuse(codeOf(err)); return; }
    const info = await audioInfo();
    if (page.ed !== e || info === undefined) return;
    command((s, f) => s.imageAdd(m.asset, f, info));
  }

  return { addImage, useImage };
}
