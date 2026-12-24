// 入力した結果と数字を、このブラウザーの中に残す（別のアプリを見に行っている間に、ページが読み直されても消えないように）。
// 動画は残さない（大きいので）。自分のキー以外には触らない。
import { cleanAnswers, FORMAT, VARIANTS } from './core.js';
export const KEY = FORMAT;

/** @param {() => Storage} open localStorage を返す（使えない設定では例外になる） */
export function createKeep(open) {
  /** @type {{answers: Record<string, string>, runs: Record<string, any>}} */ let memory = { answers: {}, runs: {} };
  let works = true;
  const load = () => {
    if (!works) return memory;
    try {
      const v = JSON.parse(open().getItem(KEY) || '{}') || {}, runs = v.runs && typeof v.runs === 'object' ? v.runs : {};
      memory = { answers: cleanAnswers(v.answers), runs: Object.fromEntries(VARIANTS.filter(x => { const r = runs[x.id]; return r && r.id === x.id && r.made?.perFrameMs?.createFrame; }).map(x => [x.id, runs[x.id]])) };
    } catch (_) { /* 読めないときは、手元のもの */ }
    return memory;
  };
  const save = () => { try { open().setItem(KEY, JSON.stringify(memory)); works = true; } catch (_) { works = false; } return works; };
  return {
    load,
    /** 1 つの欄だけを変える（ほかのタブで入れた欄を消さない）。空なら未記入に戻す。残せなければ false。 @param {string} k @param {string} v */
    answer(k, v) { load(); const a = { ...memory.answers }; if (v) a[k] = v; else delete a[k]; memory = { ...memory, answers: cleanAnswers(a) }; return save(); },
    /** @param {any} r */
    run(r) { load(); memory = { ...memory, runs: { ...memory.runs, [r.id]: r } }; return save(); },
    clear() { memory = { answers: {}, runs: {} }; try { open().removeItem(KEY); } catch (_) { /* 使えない */ } }
  };
}
