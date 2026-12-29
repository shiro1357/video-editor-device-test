// 作っておいた映像（app/prerender）へ、再生の 1 コマごとに差し替えるかを決める（VS-100）。video-engine.js から使う。
// 区間に入って映像のコマが来てから差し替え、終わりが近づいたら本物の読み手を用意しておく（境目で絵を飛ばさない・黒くしない）。
import { locate } from './frame-pick.js';

/**
 * @param {{player: any, playlist: any, leadUs: number, enter: () => void, draw: (sample: any) => void, pass: (clipIndex: number) => void, warm: (atUs: number) => void}} o
 *   player: app/prerender/player.js（無ければ、いつも本物）
 */
export function createPrerendered(o) {
  let on = false;
  return {
    /** この時刻を、作っておいた映像で見せたか。false なら本物を描く。 @param {number} tUs */
    tick(tUs) {
      const r = o.player ? o.player.tick(tUs, o.playlist, o.leadUs) : null;
      if (!r) { on = false; return false; }
      if (!on) { on = true; o.enter(); }
      if (r.frame) o.draw(r.frame.sample);
      const loc = locate(o.playlist, Math.max(0, Math.min(tUs, o.playlist.durationUs)));
      if (loc.kind === 'clip') o.pass(loc.clipIndex);
      if (r.endUs < o.playlist.durationUs && r.endUs - tUs <= o.leadUs) o.warm(r.endUs);
      return true;
    },
    reset() { on = false; },
    isOn: () => on
  };
}
