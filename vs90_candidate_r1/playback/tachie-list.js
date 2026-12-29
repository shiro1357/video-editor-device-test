// 編集データのキャラクターの立ち絵と声の組から、再生リストの tachie を作る。純粋な関数。
// 声がどのキャラクターかは、組の characterId。無ければ、キャラクターの声（engine と speaker）が同じもの。

/** @param {any} character @param {any} group */
export const isVoiceOf = (character, group) => (group.characterId !== undefined ? group.characterId === character.id
  : !!character.voice && character.voice.engine === group.voice.engine && character.voice.speaker === group.voice.speaker);

/**
 * 出すものが無ければ空。
 * @param {any} project @param {any} seq @param {(assetId: string) => string} keyOf @param {number} durationUs
 */
export function tachieOf(project, seq, keyOf, durationUs) {
  const audio = new Map(seq.audioTracks.flatMap((/** @type {any} */ t) => t.clips.map((/** @type {any} */ c) => [c.id, { clip: c, track: t }])));
  /** 場所ごとの人数 @type {Record<string, number>} */ const used = {};
  const list = [], claimed = new Set();
  for (const c of project.characters || []) {
    const mine = (seq.voiceGroups || []).filter((/** @type {any} */ g) => !claimed.has(g.id) && isVoiceOf(c, g));
    for (const g of mine) claimed.add(g.id);
    const t = c.tachie;
    if (!t || t.show === 'hidden') continue;
    const voices = mine.flatMap((/** @type {any} */ g) => {
      const a = audio.get(g.audioClipId);
      if (!a || a.clip.timelineStartUs >= durationUs) return [];
      const silent = a.clip.muted || a.clip.gain === 0 || a.track.muted === true || a.track.enabled === false;
      return [{ startUs: a.clip.timelineStartUs, endUs: Math.min(a.clip.timelineEndUs, durationUs), sourceInUs: a.clip.sourceInUs, ...(silent ? {} : { sourceKey: keyOf(a.clip.assetId) }), ...(g.voice.expression ? { expression: g.voice.expression } : {}) }];
    }).sort((/** @type {any} */ a, /** @type {any} */ b) => a.startUs - b.startUs);
    if (t.show === 'speaking' && !voices.length) continue;
    const slot = used[t.side] || 0;
    used[t.side] = slot + 1;
    list.push({ characterId: c.id, packSha256: t.packSha256, mapping: t.mapping, show: t.show, side: t.side, slot, size: t.size, flip: t.flip, lipSync: t.lipSync, voices });
  }
  return list;
}
