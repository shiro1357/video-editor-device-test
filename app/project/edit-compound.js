// コンパウンド（番号 16）の命令: まとめる・解除する・全体の見せ方と速さを変える。どれも 1 回の操作。
import { allClips } from './linked-audio.js';
import { addCompound, canJoin, compoundsOf, COMPOUND_LOOK_KEYS, COMPOUND_TRANSFORM } from './compound.js';
import { fits } from './follow-main.js';
import { sortByStart } from './linked-audio.js';
import { fitAnimation, retimeClip } from './v5.js';

/** @param {Record<string, any>} deps */
export function createCompoundCommands({ fail, open, finishInput, requireKeys, requireChange, findAny, applyLook, v2, setItemSpeed, speedInput, begin, collapse, grid, placeClip, mainTrack }) {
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

  /** @param {any} seq @param {string} clipId */
  const groupWith = (seq, clipId) => {
    const g = compoundsOf(seq).find(x => x.clipIds.includes(clipId));
    if (!g) throw fail('NO_CHANGE', 'まとまっていない');
    return g;
  };

  /**
   * まとまり全体の見せ方（transform: 位置・大きさ・回転・不透明度）と見た目（look: 色・ぼかし・効果など）を変える。渡した項目だけ。null は元に戻す。
   * @param {any} project @param {{clipId: string, transform?: Record<string, number>|null, look?: Record<string, any>|null, migration?: any}} input
   */
  function setCompound(project, input) {
    requireKeys(input, ['clipId', 'transform', 'look', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const g = groupWith(seq, input.clipId);
    const before = JSON.stringify(g);
    if (input.transform === null) delete g.transform;
    else if (input.transform !== undefined) {
      requireKeys(input.transform, Object.keys(COMPOUND_TRANSFORM));
      const next = { ...g.transform, ...input.transform };
      for (const [k, x] of Object.entries(next)) if (x === /** @type {any} */ (COMPOUND_TRANSFORM)[k]) delete next[k];
      if (Object.keys(next).length) g.transform = next; else delete g.transform;
    }
    if (input.look !== undefined) {
      if (input.look !== null) requireKeys(input.look, COMPOUND_LOOK_KEYS);
      applyLook(g, { look: input.look });
    }
    requireChange(g, before);
    return { project: finishInput(draft), clipIds: g.clipIds.slice() };
  }

  /**
   * まとまり全体の速さ。中の動画を同じ速さにして、その場面の上にある中の文字・写真・重ねた動画の位置と長さを、同じ割合で縮める（伸ばす）。
   * 速さを持たない音（BGM・声・効果音）は、速さを変えない。
   * @param {any} project @param {{clipId: string, speed?: number, rate?: {num: number, den: number}, migration?: any}} input
   */
  function setCompoundSpeed(project, input) {
    requireKeys(input, ['clipId', 'speed', 'rate', 'migration']);
    const speed = speedInput(input);
    const value = input.rate === undefined ? { speed: input.speed } : { rate: input.rate };
    const start = begin(project, input.migration);
    const first = open(start);
    const g = groupWith(first.seq, input.clipId);
    const members = g.clipIds.map(id => findAny(first.seq, id));
    const span = (/** @type {any} */ c) => ({ s: c.timelineStartUs, len: c.timelineEndUs - c.timelineStartUs });
    const scenes = members.filter(f => f.kind === 'main' && f.clip.kind === 'video').map(f => ({ id: f.clip.id, ...span(f.clip) }));
    const items = members.filter(f => f.kind !== 'main' && f.kind !== 'audio').map(f => ({ id: f.clip.id, video: f.clip.kind === 'video', ...span(f.clip) }));
    if (!scenes.length && !items.some(x => x.video)) throw fail('UNSUPPORTED_CLIP_KIND', '速さを変えられる動画が、まとまりに無い');
    let p = start;
    const keep = (/** @type {() => any} */ run) => { try { p = run().project; } catch (e) { if (/** @type {any} */ (e).code !== 'NO_CHANGE') throw e; } };
    for (const x of scenes) keep(() => v2.setClipSpeed(p, { clipId: x.id, ...value }));
    for (const x of items) if (x.video) keep(() => setItemSpeed(p, { clipId: x.id, ...value }));
    const { draft, seq } = open(p);
    const floor = (/** @type {number} */ us) => grid.frameToUs(grid.usToFrame(us, seq.frameRate), seq.frameRate);
    const now = scenes.map(x => ({ before: x, after: span(findAny(seq, x.id).clip) }));
    for (const x of items) {
      const on = now.find(n => x.s >= n.before.s && x.s < n.before.s + n.before.len);
      if (!on) continue;
      const ratio = on.after.len / on.before.len;
      const { kind, track, clip } = findAny(seq, x.id);
      const at = floor(on.after.s + Math.round((x.s - on.before.s) * ratio));
      const length = x.video ? clip.timelineEndUs - clip.timelineStartUs : Math.max(floor(Math.round(x.len * ratio)), grid.frameToUs(1, seq.frameRate));
      if (!x.video) retimeClip(clip, length, null);
      clip.timelineStartUs = at;
      clip.timelineEndUs = at + length;
      fitAnimation(clip);
      track.clips.splice(track.clips.indexOf(clip), 1);
      if (fits(track.clips, clip)) { track.clips.push(clip); sortByStart(track.clips); }
      else placeClip(seq, clip, { kind: kind === 'text' ? 'text' : 'video', followMode: track.followMode, below: track.zOrder < mainTrack(seq).zOrder });
    }
    const done = finishInput(draft);
    const result = collapse(start, done);
    requireChange(open(result).seq, JSON.stringify(first.seq));
    return { project: result, clipIds: g.clipIds.slice() };
  }

  return { makeCompound, breakCompound, setCompound, setCompoundSpeed };
}
