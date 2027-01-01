// ログインした端末の「編集の一覧」を、自分のドライブとそろえる。DOM に触らない。通信は storage（cloud-store/drive-storage.js）だけ。
// 決まり:
// - 消すことはそろえない。この端末で消した編集（控えはあるのに一覧に無い）は取り戻さない。ドライブで消えたものは送り直さない。
// - 片方だけが進んだときだけ、自動で追いつかせる。両方で変わっていたら何も書かない（開いたときに、今までの「ぶつかり」の画面で選ぶ）。
import { isUnchangedSinceSync } from './incoming.js';
import { readEditFile } from '../edit-store/edit-file.js';

const OK = new Set(['saved', 'saved-unverified', 'overwrote-other']);

/**
 * @param {{storage: any, library: any, settings: {link: (id: string) => any, setLink: (id: string, r: any) => void, destination: (id: string) => string,
 *   autoSync: (id: string) => boolean, reviving: (id: string) => boolean, setAutoSync: (id: string, state: 'on'|'off'|'revive') => void, forgetLink: (id: string) => void}, removed?: {list: () => Promise<Map<string, string[]>>, clear: (key: string) => Promise<void>}|null,
 *   buildText: (project: any, savedAtMs: number, timelineUs: number) => string|null, md5: (s: string) => string, now: () => number,
 *   open: () => {projectId: string, project: any}|null, replaceOpen: (text: string, link: any) => Promise<boolean>, nameOf: (project: any) => string}} o
 *   open: 今開いている編集（無ければ null）。replaceOpen: 開いている編集を、ドライブの新しい中身に入れ替える。
 * @returns {Promise<{status: string, received: number, sent: number, both: number, failed: number}>}
 */
export async function syncHome(o) {
  const out = { status: 'ok', received: 0, sent: 0, both: 0, failed: 0 };
  const hash = (/** @type {any} */ project) => o.md5(JSON.stringify(project));
  const kept = await o.library.keep();
  if (kept.status !== 'ok') return { ...out, status: kept.status };
  const local = await o.library.list();
  if (local.status !== 'ok') return { ...out, status: local.status };
  const remote = await o.storage.list({});
  if (remote.status !== 'ok') return { ...out, status: remote.status };

  /** 同じ編集のファイルが 2 つ以上あれば、合わせているもの、無ければ新しいもの。 @type {Map<string, any>} */ const drive = new Map();
  for (const e of [...remote.entries].sort((a, b) => String(b.modifiedAt || '').localeCompare(String(a.modifiedAt || '')))) {
    if (e.copy || !e.supported || !e.version) continue;
    if (!drive.has(e.projectId) || o.settings.link(e.projectId)?.link.id === e.id) drive.set(e.projectId, e);
  }

  // サイトから消した編集: 取り込まない。この端末にもあれば、同期を切る（オンにし直した分を除く）
  const marks = o.removed ? await o.removed.list().catch(() => null) : new Map();
  if (!marks) return { ...out, status: 'network' };
  for (const key of marks.keys()) {
    if (!key.startsWith('edit:')) continue;
    const id = key.slice(5);
    if (o.settings.reviving(id)) { try { o.settings.forgetLink(id); await o.removed?.clear(key); o.settings.setAutoSync(id, 'on'); } catch (_) { drive.delete(id); } continue; }
    drive.delete(id);
    if (o.settings.link(id)) { o.settings.setAutoSync(id, 'off'); o.settings.forgetLink(id); }
    else if (o.settings.autoSync(id) && local.items.some((/** @type {any} */ i) => i.projectId === id)) o.settings.setAutoSync(id, 'off');
  }

  /** ドライブの 1 つを読む。 @param {any} entry */
  async function fetch(entry) {
    const r = await o.storage.load({ id: entry.id });
    if (r.status !== 'ok' || !r.version || r.projectId !== entry.projectId) return null;
    const file = await readEditFile({ size: new TextEncoder().encode(r.text).length, text: async () => r.text });
    if (!file.ok || file.doc.project.projectId !== entry.projectId) return null;
    const savedAtMs = Date.parse(file.doc.savedAt);
    const link = { link: { projectId: entry.projectId, id: entry.id, version: r.version, fingerprint: o.md5(r.text) }, sent: { savedAtMs, timelineUs: file.timelineUs || 0 } };
    return { text: r.text, project: file.doc.project, savedAtMs, link };
  }
  const remember = (/** @type {any} */ got) => o.settings.setLink(got.project.projectId, { ...got.link, at: got.savedAtMs, seen: [hash(got.project)] });
  /** この端末の中身。開いている編集は、画面の中身。 @param {string} id */
  async function mine(id) {
    const open = o.open();
    if (open && open.projectId === id) return { project: open.project, token: null, open: true };
    const r = await o.library.peek(id);
    return r.status === 'ok' ? { project: r.doc.project, token: r.token, open: false } : r.status === 'not-found' ? null : { broken: true };
  }

  for (const [id, entry] of drive) {
    const here = /** @type {any} */ (await mine(id)), record = o.settings.link(id);
    if (here && here.broken) { out.failed++; continue; }
    if (!here) {
      if (record) continue; // この端末で消した
      const got = await fetch(entry);
      const put = got && await o.library.put({ project: got.project, savedAtMs: got.savedAtMs, expected: null });
      if (put && put.status === 'ok') { remember(got); out.received++; } else if (!put || put.status !== 'current') out.failed++;
      continue;
    }
    if (o.settings.destination(id) !== 'drive' || !o.settings.autoSync(id)) continue;
    if (!record) {
      const got = await fetch(entry);
      if (!got) out.failed++; else if (hash(got.project) === hash(here.project)) remember(got); else out.both++;
      continue;
    }
    if (record.ask || record.link.id !== entry.id) { out.both++; continue; }
    const unchanged = isUnchangedSinceSync({ project: here.project, record, buildText: o.buildText, md5: o.md5 });
    if (entry.version !== record.link.version) {
      if (!unchanged) { out.both++; continue; }
      const got = await fetch(entry);
      if (!got) { out.failed++; continue; }
      if (here.open) { if (await o.replaceOpen(got.text, got.link)) out.received++; else out.failed++; continue; }
      const put = await o.library.put({ project: got.project, savedAtMs: got.savedAtMs, expected: here.token });
      if (put.status === 'ok') { remember(got); out.received++; } else if (put.status !== 'current') out.failed++;
    } else if (!unchanged && !here.open) {
      // この端末だけが進んだ（ログインしていない間の直し・一覧での名前の変更など）。古いファイルを開き直したものは ask で除いてある
      const savedAtMs = o.now(), text = o.buildText(here.project, savedAtMs, 0);
      if (text === null) { out.failed++; continue; }
      const w = await o.storage.overwrite({ id: entry.id, projectId: id, version: record.link.version, text });
      if (OK.has(w.status) && w.version) { remember({ project: here.project, savedAtMs, link: { link: { projectId: id, id: entry.id, version: w.version, fingerprint: o.md5(text) }, sent: { savedAtMs, timelineUs: 0 } } }); out.sent++; } else out.failed++;
    }
  }

  // この端末にだけある編集を送る（開いている編集は、同期の係が送る）。一覧が全部読めなければ、二重に作らないように送らない
  if (remote.complete === false) return out;
  const anywhere = new Set(remote.entries.map((/** @type {any} */ e) => e.projectId));
  for (const item of local.items) {
    const id = item.projectId;
    if (!id || item.unreadable || item.differs || anywhere.has(id) || o.open()?.projectId === id || o.settings.link(id) || o.settings.destination(id) !== 'drive' || !o.settings.autoSync(id)) continue;
    const here = /** @type {any} */ (await mine(id));
    if (!here || here.broken) continue;
    const savedAtMs = Date.parse(item.savedAt) || o.now(), text = o.buildText(here.project, savedAtMs, 0);
    if (text === null) { out.failed++; continue; }
    const w = await o.storage.create({ projectId: id, name: o.nameOf(here.project), text });
    if (w.status === 'removed') { o.settings.setAutoSync(id, 'off'); continue; }
    if (OK.has(w.status) && w.id && w.version) { remember({ project: here.project, savedAtMs, link: { link: { projectId: id, id: w.id, version: w.version, fingerprint: o.md5(text) }, sent: { savedAtMs, timelineUs: 0 } } }); out.sent++; } else out.failed++;
  }
  return out;
}
