// スライダーのつまみの書き換えを、ユーザーが触っている間だけ止める（確認用ページ用）。
// 動かしている間にページが「移動中のコマ」の位置へつまみを戻すと、つまみがちらつく。
// 触っている間（指・マウスのポインター、またはキーボード）は書き換えず、離したら実際の位置に合わせる。
// DOM には触らない。書き込みは外から渡された write(コマ番号) で行う。

/**
 * @param {{write: (frameIndex: number) => void}} deps
 */
export function createSliderGuard(deps) {
  /** @type {Set<string>} 触っている操作の種類（'pointer' / 'key'） */
  const held = new Set();
  return {
    /** 触り始めた（pointerdown・keydown）。同じ種類を何度呼んでも1つ。 @param {'pointer'|'key'} kind */
    hold(kind) { held.add(kind); },
    /**
     * 離した（pointerup・pointercancel・change・keyup・blur）。すべて離れていたら、実際の位置に合わせて書く。
     * 触っていない種類の release は何もしない。
     * @param {'pointer'|'key'} kind @param {number} frameIndex
     */
    release(kind, frameIndex) {
      if (!held.delete(kind)) return;
      if (held.size === 0) deps.write(frameIndex);
    },
    /** 位置の表示。触っていなければ書く。 @param {number} frameIndex @returns {boolean} 書いたか */
    show(frameIndex) {
      if (held.size > 0) return false;
      deps.write(frameIndex);
      return true;
    },
    isHeld: () => held.size > 0,
    /** 触っている状態を忘れる（動画を閉じたとき・操作を無効にしたとき）。書き込みはしない。 */
    reset() { held.clear(); }
  };
}
