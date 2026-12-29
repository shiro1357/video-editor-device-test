// ノイズリダクション（VS-99、番号 12）の命令。純粋な関数。値の決まりは noise-reduction.js。createEditV5 の部品を kit で受け取る。
import { noiseFor } from './noise-reduction.js';

/** 音を分ける・もう一度リンクするとき、設定を音の持ち主へ移す（聞こえ方を変えない）。 @param {any} from @param {any} to */
export function moveNoise(from, to) {
  if (!from.noiseReduction) return;
  to.noiseReduction = from.noiseReduction;
  delete from.noiseReduction;
}

/** @param {any} kit */
export function createNoiseCommands(kit) {
  const { fail, open, finishInput, requireKeys, requireChange, findAny } = kit;
  /**
   * 音のノイズリダクションの強度を変える（0 は切）。clipId は、音のクリップか、動画（場面・重ねた動画）。速さを変えた動画にも使える。
   * 雑音は、このとき使っている元の範囲で見積もる。そのあとの分割・長さ調整では変えない。
   * @param {any} project @param {{clipId: string, strength: number, migration?: any}} input
   */
  function setNoiseReduction(project, input) {
    requireKeys(input, ['clipId', 'strength', 'migration']);
    if (!Number.isInteger(input.strength) || input.strength < 0 || input.strength > 100) throw fail('INPUT_INVALID', 'strength は 0〜100 の整数');
    const { draft, seq } = open(project, input.migration);
    const { clip: named } = findAny(seq, input.clipId), group = named.linkedGroupId;
    let clip = named;
    if (named.kind === 'audio' && group !== undefined) clip = seq.videoTracks.flatMap((/** @type {any} */ t) => t.clips).find((/** @type {any} */ c) => c.linkedGroupId === group);
    if (clip.kind !== 'video' && clip.kind !== 'audio') throw fail('UNSUPPORTED_CLIP_KIND', 'クリップ ' + clip.id + ' に音は無い');
    if (clip.kind === 'video') {
      if (group === undefined || !draft.assets.find((/** @type {any} */ a) => a.id === clip.assetId).audioStreams.length) throw fail('NO_AUDIO', 'この場面に、組の音は無い');
      const track = seq.audioTracks.find((/** @type {any} */ t) => t.locked && t.clips.some((/** @type {any} */ a) => a.linkedGroupId === group));
      if (track) throw fail('TRACK_LOCKED', 'ロックした段は変えられない', { trackId: track.id });
    }
    const before = JSON.stringify(clip);
    if (!input.strength) delete clip.noiseReduction;
    else if (clip.noiseReduction?.strength !== input.strength) clip.noiseReduction = noiseFor(clip, input.strength);
    requireChange(clip, before);
    return { project: finishInput(draft), clipId: clip.id };
  }
  return { setNoiseReduction };
}
