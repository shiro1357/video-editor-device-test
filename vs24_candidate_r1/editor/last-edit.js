// 編集の直後（枠に書き終わる前）に閉じる・読み直すときの控え（VS-14）。DOM に触らない。置き場（localStorage）・枠の窓口は外から渡す。
// 枠（IndexedDB）への書き込みは、ページが消えるまでに間に合わないことがある。localStorage はその場で書き終わるので、間に合わなかった 1 件だけをここに残す。
// 決まり:
// - 残すのは、まだ枠に書き終わっていない編集があるときだけ。書き終わったら消す。別の画面とぶつかっている間は残さない。
// - 拾うのは、次に開いたとき、枠の中身が「この控えが続いている元」だと確かめられたときだけ（同じ編集で、saveToken が控えのものと同じ）。
//   確かめられなければ使わずに消し、枠を優先する（別のタブの新しい保存を上書きしない）。
// - 置き場が使えない・大きすぎるときは、何もしない（例外を外へ出さない）。
export const LAST_EDIT_KEY = 'editor.last-edit/1';
export const LAST_EDIT_FORMAT = 'last-edit/1';
/** 残す大きさの上限（文字数。localStorage は、ふつう全部で約 500 万文字まで。実験的な初期値）。 */
export const LAST_EDIT_MAX = 2000000;

/**
 * @typedef {{format: string, owner: string, bases: string[], project: any}} LastEdit
 *   owner: 残した画面の印。bases: 枠がこの saveToken のどれかなら、控えはその続き（最後に書けたもの・書いている途中だったもの）。
 * @param {() => {getItem: (k: string) => string|null, setItem: (k: string, v: string) => void, removeItem: (k: string) => void}} getStorage 取り出すだけで例外になる環境があるので関数で受け取る
 * @param {string} owner この画面の印
 */
export function createLastEdit(getStorage, owner) {
  /** この画面が残したか（ふだんは localStorage を読まずに済ませる） */ let kept = false;
  const drop = () => { try { getStorage().removeItem(LAST_EDIT_KEY); } catch (_) { /* 使えない */ } };
  /** 残っている控え。形が違えば消して null。 @returns {LastEdit|null} */
  function read() {
    let raw;
    try { raw = getStorage().getItem(LAST_EDIT_KEY); } catch (_) { return null; }
    if (raw === null || raw === undefined) return null;
    try {
      const r = JSON.parse(raw);
      if (r.format === LAST_EDIT_FORMAT && typeof r.owner === 'string' && Array.isArray(r.bases) && r.project && typeof r.project.projectId === 'string') return r;
    } catch (_) { /* 壊れている */ }
    drop(); return null;
  }
  return {
    read, drop,
    /** その場で残す。残せたら true。 @param {any} project @param {(string|null|undefined)[]} bases */
    keep(project, bases) {
      const list = [...new Set(bases.filter(b => typeof b === 'string'))];
      if (!list.length) return false;
      try {
        const text = JSON.stringify({ format: LAST_EDIT_FORMAT, owner, bases: list, project });
        if (text.length > LAST_EDIT_MAX) { this.clear(); return false; }
        getStorage().setItem(LAST_EDIT_KEY, text); kept = true; return true;
      } catch (_) { this.clear(); return false; }
    },
    /** 枠に書き終わった・要らなくなった。ほかの画面が残したものは消さない。 */
    clear() { if (!kept) return; kept = false; const r = read(); if (r && r.owner === owner) drop(); }
  };
}

/**
 * 残っている控えを、続きだと確かめられたときだけ、枠へ入れる。
 * @param {{box: ReturnType<typeof createLastEdit>, store: any, isGone: (owner: string) => Promise<boolean>}} o store: edit-store の窓口。isGone: 残した画面が、もう閉じているか（開いているなら、その画面が自分で書く）
 * @returns {Promise<'none'|'restored'|'dropped'|'waiting'|'failed'>} waiting: 今は決められないので残した。failed: 続きだと分かったが、書けなかった（控えは残る）
 */
export async function pickUpLastEdit(o) {
  const r = o.box.read();
  if (!r) return 'none';
  if (!await o.isGone(r.owner)) return 'waiting';
  const cur = await o.store.load();
  if (cur.status === 'unreadable' && cur.reason === 'read-failed') return 'waiting';
  if (cur.status !== 'ok' || cur.doc.project.projectId !== r.project.projectId || !r.bases.includes(cur.token) || JSON.stringify(cur.doc.project) === JSON.stringify(r.project)) { o.box.drop(); return 'dropped'; }
  const w = await o.store.save({ project: r.project, expectedToken: cur.token });
  if (w.status === 'saved') { o.box.drop(); return 'restored'; }
  if (w.status === 'conflict' || w.status === 'invalid-input') { o.box.drop(); return 'dropped'; }
  return 'failed';
}
