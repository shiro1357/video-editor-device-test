// ドライブの管理の一覧の中身（drive-manager.js）。ドライブにあるものと、この端末にしかないものを、種類ごとの行にする。DOM に触らない。
export const CATEGORIES = Object.freeze([['edit', '編集'], ['video', '動画'], ['audio', '音'], ['image', '画像'], ['setting', '設定']]);
const FROM_DRIVE = /** @type {Record<string, string>} */ ({ video: 'video', export: 'video', bgm: 'audio', photo: 'image', item: 'setting', font: 'setting', tachie: 'setting' });
const ITEM_TEXT = /** @type {Record<string, string>} */ ({ preset: 'プリセット', curve: 'カーブ', clip: 'クリップ', font: 'フォント', tachie: '立ち絵' });
export const hexOf = (/** @type {any} */ v) => String(v || '').toLowerCase().replace(/^sha256:/, '');
const localCategory = (/** @type {any} */ e) => (String(e.mime).startsWith('audio/') ? 'audio' : String(e.mime).startsWith('image/') ? 'image' : 'video');
/** 設定のファイル名「種類-名前.json」を、読める形に。 @param {any} f */
const settingName = f => {
  if (f.kind === 'font') return 'フォント: ' + f.name;
  if (f.kind === 'tachie') return '立ち絵: ' + f.name;
  const m = /^(preset|curve|clip)-(.*?)(\.json)?$/.exec(f.name);
  return m ? ITEM_TEXT[m[1]] + ': ' + m[2] : f.name;
};

/**
 * 行: {key, category, name, size(分からなければ null), date, where: 'both'|'drive'|'local', note, del(消せるドライブの中身。この端末だけの行は null),
 *   up(ドライブへ送れる、この端末だけのもの), local(この端末から消せるもの), projectId か sha(どのプロジェクトのものかを見分ける)}
 * @param {{edits: any[], media: any[], localEdits: any[], localMedia: any[], localSettings: {sha256: string, type: string, name: string, entry?: any}[]}} i
 * edits: drive-storage の list。media: media-drive の list。localEdits: 編集の一覧。localMedia: 素材の保存庫。localSettings: この端末の設定・フォント。
 */
export function buildRows(i) {
  /** @type {any[]} */ const rows = [];
  const here = new Map(i.localEdits.filter(x => !x.unreadable).map(x => [x.projectId, x]));
  /** @type {Map<string, any[]>} */ const projects = new Map();
  const newest = (/** @type {any} */ a, /** @type {any} */ b) => String(b.modifiedAt).localeCompare(String(a.modifiedAt));
  for (const f of [...i.edits].sort(newest)) {
    const name = String(f.name).replace(/\.json$/, '');
    if (f.copy) { rows.push({ key: 'copy:' + f.id, category: 'edit', name, size: f.bytes, date: f.modifiedAt, where: 'drive', note: '控え（写し）', projectId: f.projectId, del: { type: 'copy', ids: [f.id] } }); continue; }
    projects.set(f.projectId, [...(projects.get(f.projectId) || []), f]);
  }
  for (const [pid, files] of projects) {
    const local = here.get(pid);
    rows.push({ key: 'edit:' + pid, category: 'edit', name: local?.name && local.name !== '編集' ? local.name : String(files[0].name).replace(/\.json$/, ''), size: files.reduce((s, f) => s + (f.bytes || 0), 0), date: files[0].modifiedAt,
      where: local ? 'both' : 'drive', note: files.length > 1 ? files.length + ' ファイル' : '', projectId: pid, del: { type: 'edit', projectId: pid, ids: files.map(f => f.id) }, local: local ? { type: 'edit', projectId: pid } : null });
  }
  for (const [pid, x] of here) if (!projects.has(pid)) rows.push({ key: 'local-edit:' + pid, category: 'edit', name: x.name, size: null, date: x.savedAt, where: 'local', note: '', projectId: pid, del: null, up: { type: 'edit', projectId: pid }, local: { type: 'edit', projectId: pid } });

  /** 同じ中身の素材の、保存庫の番号 @type {Map<string, string[]>} */ const onDevice = new Map();
  for (const e of i.localMedia) { const k = hexOf(e.sha256) + ':' + e.size; onDevice.set(k, [...(onDevice.get(k) || []), e.id]); }
  const mySettings = new Set(i.localSettings.map(x => hexOf(x.sha256)));
  /** @type {Map<string, any>} */ const drive = new Map();
  for (const f of [...i.media].sort(newest)) {
    const category = FROM_DRIVE[f.kind];
    if (!category) continue;
    const sha = hexOf(f.sha256), key = sha + ':' + f.size, old = drive.get(key);
    if (old) { old.del.ids.push(f.id); continue; }
    const setting = category === 'setting';
    const row = { key: 'media:' + key, category, name: setting ? settingName(f) : f.name, size: f.size, date: f.modifiedAt, where: (setting ? mySettings.has(sha) : onDevice.has(key)) ? 'both' : 'drive',
      note: f.kind === 'export' ? '書き出した動画' : '', sha, del: { type: setting ? 'setting' : 'media', ids: [f.id], sha, size: f.size }, local: !setting && onDevice.has(key) ? { type: 'media', ids: onDevice.get(key) } : null };
    drive.set(key, row); rows.push(row);
  }
  const inDrive = new Set([...drive.keys()].map(k => k.split(':')[0]));
  const seen = new Set();
  for (const e of i.localMedia) {
    const key = hexOf(e.sha256) + ':' + e.size;
    if (drive.has(key) || seen.has(key)) continue;
    seen.add(key);
    const category = localCategory(e), sha = hexOf(e.sha256);
    rows.push({ key: 'local-media:' + key, category, name: e.name || '名前のない素材', size: e.size, date: e.importedAt || null, where: 'local', note: '', sha, del: null,
      up: { type: 'media', id: e.id, kind: category === 'audio' ? 'bgm' : category === 'image' ? 'photo' : 'video', sha, size: e.size, name: e.name || '素材', mime: e.mime || '' }, local: { type: 'media', ids: onDevice.get(key) } });
  }
  for (const x of i.localSettings) {
    const sha = hexOf(x.sha256);
    if (inDrive.has(sha)) continue;
    rows.push({ key: 'local-setting:' + sha, category: 'setting', name: (ITEM_TEXT[x.type] || x.type) + ': ' + x.name, size: null, date: null, where: 'local', note: '', sha, del: null, up: x.entry ? { type: 'setting', entry: x.entry, sha } : null });
  }
  return rows;
}

/** 1 つのプロジェクトに関係する行だけにする。shas: 使っている素材とフォントの指紋（64 桁）。 @param {any[]} rows @param {string} projectId @param {Set<string>} shas */
export const projectRows = (rows, projectId, shas) => rows.filter(r => (r.category === 'edit' ? r.projectId === projectId : shas.has(r.sha)));
/** 編集データが使う素材とフォントの指紋。 @param {any} project */
export const shasOf = project => new Set([...(project?.assets || []).map((/** @type {any} */ a) => hexOf(a.fingerprint?.sha256)), ...(project?.fonts || []).map((/** @type {any} */ f) => hexOf(f.sha256))].filter(Boolean));

/** 種類ごとの件数と、ドライブで使っている大きさ。 @param {any[]} rows */
export function summarize(rows) {
  return CATEGORIES.map(([id, label]) => {
    const mine = rows.filter(r => r.category === id), drive = mine.filter(r => r.where !== 'local');
    return { id, label, count: drive.length, localOnly: mine.length - drive.length, bytes: drive.reduce((s, r) => s + (r.size || 0), 0) };
  });
}

/**
 * 選んだ行を、ドライブから消す（ごみ箱へ移す）。勝手に送り直されないように、先に記録を置く。写しの控えには記録を置かない。
 * @param {{rows: any[], storage: any, media: any, removed: {add: (key: string) => Promise<void>, clear: (key: string) => Promise<void>},
 *   onEdit: (projectId: string) => void, onMedia: (key: string) => void}} i
 * @returns {Promise<{gone: number, failed: number, reason: string}>}
 */
export async function removeRows(i) {
  let gone = 0, failed = 0, reason = '';
  for (const row of i.rows) {
    const del = row.del;
    if (!del) continue;
    const mark = del.type === 'edit' ? 'edit:' + del.projectId : del.type === 'copy' ? null : 'sha:' + del.sha;
    let moved = 0, bad = '';
    try {
      if (mark) await i.removed.add(mark);
      for (const id of del.ids) {
        const r = await (del.type === 'edit' || del.type === 'copy' ? i.storage : i.media).trash({ id });
        if (!['ok', 'trashed', 'not-found'].includes(r.status)) { bad = r.status; break; }
        moved++;
      }
    } catch (_) { bad = 'error'; }
    // 1 つも移せなければ、記録を戻す
    if (bad && !moved && mark) { try { await i.removed.clear(mark); } catch (_) { /* 次に送り直すときに外れる */ } }
    if (moved && del.type === 'edit') i.onEdit(del.projectId);
    if (moved && del.type === 'media') i.onMedia(del.sha + ':' + del.size);
    if (bad) { failed++; reason = bad; } else gone++;
  }
  return { gone, failed, reason };
}
