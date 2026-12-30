// コンパウンド（番号 16）の命令: まとめる・解除する。どちらも 1 回の操作。
import { allClips } from './linked-audio.js';
import { addCompound, canJoin, compoundsOf } from './compound.js';

/** @param {{fail: any, open: any, finishInput: any, requireKeys: any, findAny: any}} deps */
export function createCompoundCommands({ fail, open, finishInput, requireKeys, findAny }) {
  /** 選んだ物を 1 つのまとまりにする。動画の組の音は映像に、声と字幕の組は相手も一緒に。すでにあるまとまりの物を含めば、合わせて 1 つにする。 @param {any} project @param {{clipIds: string[], migration?: any}} input */
  function makeCompound(project, input) {
    requireKeys(input, ['clipIds', 'migration']);
    if (!Array.isArray(input.clipIds) || !input.clipIds.length) throw fail('INPUT_INVALID', 'clipIds が要る');
    const { draft, seq } = open(project, input.migration);
    const set = new Set();
    for (const id of input.clipIds) {
      let { clip } = findAny(seq, id);
      if (!canJoin(clip)) clip = allClips(seq).find((/** @type {any} */ c) => c.kind === 'video' && c.linkedGroupId === clip.linkedGroupId) || clip;
      set.add(clip.id);
      const g = (seq.voiceGroups || []).find((/** @type {any} */ x) => x.textClipId === clip.id || x.audioClipId === clip.id);
      if (g) { set.add(g.textClipId); set.add(g.audioClipId); }
    }
    const merged = compoundsOf(seq).filter(g => g.clipIds.some(id => set.has(id)));
    for (const g of merged) for (const id of g.clipIds) set.add(id);
    if (merged.length === 1 && merged[0].clipIds.length === set.size) throw fail('NO_CHANGE', 'もうまとまっている');
    if (set.size < 2) throw fail('INPUT_INVALID', '2 つ以上を選ぶ');
    seq.compounds = compoundsOf(seq).filter(g => !merged.includes(g));
    const clipIds = allClips(seq).filter((/** @type {any} */ c) => set.has(c.id)).map((/** @type {any} */ c) => c.id);
    addCompound(seq, clipIds);
    return { project: finishInput(draft), clipIds };
  }

  /** clipId を含むまとまりを解除する（物はそのまま）。 @param {any} project @param {{clipId: string, migration?: any}} input */
  function breakCompound(project, input) {
    requireKeys(input, ['clipId', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const g = compoundsOf(seq).find(x => x.clipIds.includes(input.clipId));
    if (!g) throw fail('NO_CHANGE', 'まとまっていない');
    seq.compounds = compoundsOf(seq).filter(x => x !== g);
    if (!seq.compounds.length) delete seq.compounds;
    return { project: finishInput(draft), clipIds: g.clipIds.slice() };
  }

  return { makeCompound, breakCompound };
}
