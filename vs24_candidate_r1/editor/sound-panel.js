// 音の欄: 選んでいる BGM（音量・始まりと終わりのフェード・消す）と、動画の音（音量・消音。動画全体で 1 つ）。編集データには触らず、決まったことだけを知らせる。
// つまみを動かしている間は、数字だけを変える。編集データに入れるのは、指を離したとき（change）に 1 回だけ。だから、保存も「元に戻す」も 1 回。
// 離す前に、ほかの操作・保存・ページを離れることがあれば、commit で先に入れる。
import { FADE_SEC_MAX, GAIN_PERCENT_MAX } from './bgm-plan.js';

const percent = (/** @type {number} */ gain) => Math.round(gain * 100);
const sec = (/** @type {number} */ us) => Math.round(us / 1e5) / 10;

/**
 * @param {{$: (id: string) => any, onBgm: (change: {gain?: number, fadeInUs?: number, fadeOutUs?: number}) => boolean, onVideo: (change: {gain?: number, muted?: boolean}) => void, onDelete: () => void, onToStart: () => void, onPickSilent: () => void, onClose: () => void}} o
 */
export function createSoundPanel(o) {
  const { $ } = o;
  /** 動かしている途中のつまみ（まだ入れていない） @type {string|null} */ let dirty = null;
  /** @type {any} */ let now = null;
  const text = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };
  /** つまみ → 表示と、入れる値 @type {Record<string, {max: number, show: (v: number) => string, send: (v: number) => void}>} */
  const sliders = {
    bgmGain: { max: GAIN_PERCENT_MAX, show: v => v + ' %', send: v => { o.onBgm({ gain: v / 100 }); } },
    bgmFadeIn: { max: FADE_SEC_MAX, show: v => v + ' 秒', send: v => { o.onBgm({ fadeInUs: Math.round(v * 1e6) }); } },
    bgmFadeOut: { max: FADE_SEC_MAX, show: v => v + ' 秒', send: v => { o.onBgm({ fadeOutUs: Math.round(v * 1e6) }); } },
    videoGain: { max: GAIN_PERCENT_MAX, show: v => v + ' %', send: v => { o.onVideo({ gain: v / 100 }); } }
  };
  const label = (/** @type {string} */ id, /** @type {number} */ v) => text($(id + 'Text'), sliders[id].show(v));
  function commit() {
    if (!dirty || !now) return;
    const id = dirty, v = Number($(id).value);
    dirty = null;
    sliders[id].send(v);
  }
  for (const id of Object.keys(sliders)) {
    $(id).max = String(sliders[id].max);
    $(id).addEventListener('input', () => { if (dirty && dirty !== id) commit(); dirty = id; label(id, Number($(id).value)); });
    $(id).addEventListener('change', () => { dirty = id; commit(); });
  }
  $('videoMute').addEventListener('change', () => { commit(); o.onVideo({ muted: $('videoMute').checked }); });
  $('bgmDeleteBtn').addEventListener('click', () => { if (now) o.onDelete(); });
  $('bgmToStartBtn').addEventListener('click', () => { if (now) o.onToStart(); });
  $('bgmPickSilentBtn').addEventListener('click', () => { if (now) o.onPickSilent(); });
  $('soundCloseBtn').addEventListener('click', () => o.onClose());
  /** @param {string} id @param {number} v 編集データの値（つまみの範囲を超えることもある。数字はそのまま見せる） */
  const set = (id, v) => { if (dirty === id) return; const s = String(Math.min(v, sliders[id].max)); if ($(id).value !== s) $(id).value = s; label(id, v); };
  return {
    commit,
    isDragging: () => dirty !== null,
    /**
     * @param {{bgm: {number: number, clip: any, silent: null|'part'|'all'}|null, video: {gain: number, muted: boolean}, videoReady: boolean, hasSilent: boolean}|null} next 欄を出さないなら null。videoReady: 動画の音を変えられるか（番号 1 では、音の情報を読み終えてから） @param {boolean} locked
     */
    update(next, locked) {
      // 選んでいる BGM が替わったら、入れていないつまみの値は捨てる（別の BGM に入れない）
      if (dirty && (!next || (dirty !== 'videoGain' && (!next.bgm || !now || !now.bgm || now.bgm.clip.id !== next.bgm.clip.id)))) dirty = null;
      now = next;
      $('soundPanel').hidden = !next;
      if (!next) return;
      const { bgm, video } = next;
      $('bgmBox').hidden = !bgm;
      if (bgm) {
        text($('bgmName'), 'BGM ' + bgm.number);
        set('bgmGain', percent(bgm.clip.gain)); set('bgmFadeIn', sec(bgm.clip.fadeInUs)); set('bgmFadeOut', sec(bgm.clip.fadeOutUs));
        $('bgmSilent').hidden = !bgm.silent; $('bgmToStartBtn').hidden = bgm.silent !== 'all';
        text($('bgmSilentText'), bgm.silent === 'all' ? '動画の終わりより後ろにあるので、鳴りません。' : '動画の終わりより後ろに、鳴らない部分があります。');
      }
      $('bgmPickSilentBtn').hidden = !next.hasSilent || (!!bgm && bgm.silent === 'all');
      set('videoGain', percent(video.gain));
      if ($('videoMute').checked !== video.muted) $('videoMute').checked = video.muted;
      for (const id of [...Object.keys(sliders), 'videoMute', 'bgmDeleteBtn', 'bgmToStartBtn', 'bgmPickSilentBtn']) $(id).disabled = locked || (id.startsWith('video') && !next.videoReady);
    }
  };
}
