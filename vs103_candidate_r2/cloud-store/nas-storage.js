// NAS の保存先の「箱」。API がまだ無いので、どの操作も 'not-ready' を返すだけ（通信はしない。今はどこからも呼ばれない）。
// 中身を書くときは、drive-storage.js と同じ形（list・load・create・overwrite・trash と status）にそろえる。そうすれば sync.js をそのまま使える。
// 素材（動画・音・写真）は media-drive.js と同じ形（find・upload・download）を別に作る。README.md の「NAS」も参照。
const notReady = async () => ({ status: /** @type {const} */ ('not-ready') });

export function createNasStorage() {
  return { list: notReady, load: notReady, create: notReady, overwrite: notReady, trash: notReady };
}
