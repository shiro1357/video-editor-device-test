// 段のロック（番号 5 の locked。VS-57）を守る。ロックした段のクリップは、直接の操作でも、ほかの操作の巻き添えでも変えない。純粋な関数。
// ロックが 1 つも無い編集では、何もしない（命令の動きは変わらない）。
// 許すのは 1 つだけ: 主でない段のものが、場面についていって、長さを変えずに時刻だけ動くこと（ずれを作らないため）。
// 動画の組の音は映像から作り直すものなので、ここでは比べない（直接の操作は、ID で断る）。
import { sameValue } from './linked-audio.js';

/** @param {any} project */
const activeSeq = project => (project && Array.isArray(project.sequences) ? project.sequences.find((/** @type {any} */ s) => s.id === project.activeSequenceId) : undefined);
/** @param {any} seq @returns {any[]} */
const tracksOf = seq => [...seq.videoTracks, ...seq.audioTracks, ...(seq.textTracks || [])];
/** @param {any} c */
const timeless = c => { const { timelineStartUs: s, timelineEndUs: e, ...rest } = c; return { ...rest, lengthUs: e - s }; };

/**
 * @param {(project: any, input: any) => any} fn 命令
 * @param {new (code: string, message: string, details?: Record<string, unknown>) => Error} EditError
 * @returns {(project: any, input: any) => any}
 */
export function guardLocks(fn, EditError) {
  return (project, input) => {
    const seq = activeSeq(project);
    const locked = seq ? tracksOf(seq).filter(t => t.locked === true) : [];
    if (!locked.length) return fn(project, input);
    const refuse = (/** @type {string} */ trackId) => new EditError('TRACK_LOCKED', 'ロックした段は変えられない', { trackId });
    const named = input && typeof input === 'object'
      ? [input.clipId, input.trackId, input.textClipId, input.audioClipId, ...(Array.isArray(input.clipIds) ? input.clipIds : [])]
      : [];
    for (const t of locked) if (named.includes(t.id) || t.clips.some((/** @type {any} */ c) => named.includes(c.id))) throw refuse(t.id);
    const result = fn(project, input);
    const after = activeSeq(result.project);
    for (const before of locked) {
      const now = tracksOf(after).find(t => t.id === before.id);
      const main = before.id === seq.primaryVideoTrackId;
      const own = (/** @type {any} */ t) => t.clips.filter((/** @type {any} */ c) => c.kind !== 'audio' || c.linkedGroupId === undefined);
      const view = main ? (/** @type {any} */ c) => c : timeless;
      const a = own(before), b = now ? own(now) : [];
      if (a.length !== b.length || a.some((/** @type {any} */ c) => { const d = b.find((/** @type {any} */ x) => x.id === c.id); return !d || !sameValue(view(c), view(d)); })) throw refuse(before.id);
    }
    return result;
  };
}
