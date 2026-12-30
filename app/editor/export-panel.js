// 編集画面の「動画を書き出す」（VS-03）の画面。書き出しの中身は app/export、編集を止める・戻すのは page.js（渡された関数）が受け持つ。
// 流れ: 「動画を書き出す」→ 大きさ・速さ・長さ・見込みを見せる → 開始 →（全面の表示。％・残り・中止）→ 検査に合格したら「ダウンロード」「消す」。
// 設定（VS-06）は export-options.js が作る。選び直すたびに依頼を作り直して見込みを出し、標準と違う設定は、この端末で使えるかを先に確かめる。
// 自動でダウンロードしない。自動でやり直さない。
import { buildExportJob, canUseHevc, checkSettings, estimateBytes, exportMessage, isStandardJob, startExport, videoFileName } from '../export/index.js';
import { createExportOptions, detailText } from './export-options.js';

/** 押したあと、ダウンロード用の URL をすぐには消さない（iPad で保存に時間がかかっても無効にならないように。実験的な値）。 */
const URL_KEEP_MS = 60000;

/** 使っているクリップに、色の情報が無い動画があるか（編集データには書かない）。 @param {any} project @param {readonly {assetId: string}[]} clips */
export const usesUnknownColor = (project, clips) => clips.some(c => { const a = project.assets.find((/** @type {any} */ x) => x.id === c.assetId); return !(a && a.kind === 'image') && (!a || !a.videoStreams[0] || a.videoStreams[0].colorInterpretation === 'unknown'); });

/** 秒 → 「1 分 5 秒」。 @param {number} sec */
export const durationText = sec => { const s = Math.max(0, Math.round(sec)), m = Math.floor(s / 60); return m ? m + ' 分 ' + (s % 60) + ' 秒' : s + ' 秒'; };
/** @param {number} bytes */
export const sizeText = bytes => (bytes < 1e6 ? '1 MB 未満' : (bytes < 1e7 ? (bytes / 1e6).toFixed(1) : String(Math.round(bytes / 1e6))) + ' MB');
/** 始める前に見せる文。 @param {any} job */
export function planText(job) {
  const { width, height, frameRate: r } = job.output, fps = Math.round(r.num / r.den * 100) / 100;
  return width + '×' + height + '・' + fps + ' fps・長さ ' + durationText(job.playlist.durationUs / 1e6) + '・ファイルサイズの目安 約 ' + sizeText(estimateBytes(job));
}
/** 書き出したあとに編集が変わったときに、出来た動画の文へ添える文。 */
export const CHANGED_NOTE = 'この動画を作ったあとに、編集が変わっています。';

/** 音が限度を超えた所があったときに、出来た動画の文へ添える文（失敗にはしない）。 */
export const CLIPPED_NOTE = '音が割れている所があります。BGM か動画の音を下げてください。';

/** 進み具合の文。 @param {{phase: string, frames: number, frameCount: number, remainingMs: number|null}} s */
export function progressText(s) {
  if (s.phase === 'prepare') return { percent: 0, main: '準備しています…', sub: '' };
  if (s.phase === 'finish') return { percent: 99, main: '99 %', sub: '仕上げています…' };
  if (s.phase === 'verify') return { percent: 99, main: '99 %', sub: 'できた動画を確かめています…' };
  const percent = s.frameCount ? Math.min(99, Math.floor(s.frames / s.frameCount * 100)) : 0;
  return { percent, main: percent + ' %', sub: s.remainingMs === null ? '残り時間を計っています…' : '残り 約 ' + durationText(s.remainingMs / 1000) };
}

/**
 * @param {{
 *   $: (id: string) => any, store: any, log: any,
 *   getPlan: () => {playlist: any, project: any, unknownColor: boolean}|null,
 *   run: (fn: (ctx: {fileOf: (key: string) => Blob, saved: boolean}) => Promise<void>) => void,
 *   createOpener: (mb: any, fileOf: (key: string) => Blob) => any,
 *   getTesting: () => any, getTexts?: () => any
 * }} o
 *   getPlan: 押した時点の編集の写し（クリップが無ければ null）。run: 編集・再生を止め、保存してから fn を呼び、終わったら元に戻す。
 */
export function createExportPanel(o) {
  const { $ } = o;
  const text = (/** @type {string} */ id, /** @type {string} */ v) => { const e = $(id); if (e.textContent !== v) e.textContent = v; };
  /** 始める前の表示 @type {{job: any, choice: any, playlist: any, project: any, unknownColor: boolean, asked: boolean, checking: boolean, blocked: string|null}|null} blocked: 始められない理由（code） */ let plan = null;
  /** 書き出し中 @type {{cancel: () => void}|null} */ let work = null;
  /** 出来た動画 @type {{output: any, url: string|null, name: string, downloaded: boolean, askDelete: boolean, text: string, made: string, project: any, changed: boolean}|null} text: できたときの文。made: 書き出した並び。changed: 作ったあとに編集が変わったか（ダウンロードはできる） */ let result = null;
  let enabled = false;
  /** @type {any} */ let project = null;

  const drop = (/** @type {typeof result} */ r) => { if (r && r.url) { const u = r.url; setTimeout(() => URL.revokeObjectURL(u), URL_KEEP_MS); } };
  const options = createExportOptions({ box: $('exportPlan'), after: $('exportPlanText'), getStorage: () => window.localStorage, canUseHevc, onChange: () => { if (plan) { replan(); draw(); } } });

  /** 選んだ設定で依頼を作り直す。標準と違えば、この端末で使えるかを確かめる（確かめている間は始められない）。 */
  function replan() {
    const p = plan;
    if (!p) return;
    p.choice = options.choice(); p.blocked = null; p.checking = false;
    const job = p.job = buildExportJob(p.playlist, p.choice);
    if (isStandardJob(job)) return;
    p.checking = true;
    checkSettings(job, o.getTesting(), { store: o.store, keptBytes: result ? result.output.blob.size : 0 }).catch(() => null).then(code => { // 確かめられなければ、始めるときの確かめに任せる
      if (plan !== p || p.job !== job) return;
      p.checking = false; p.blocked = code;
      draw();
    });
  }
  /** 出来た動画の並びと、今の編集の並びが違うか。並びが同じなら（元に戻した・選んだだけ）、変わったと言わない。 @param {any} p 今の編集データ */
  function checkChanged(p) {
    const r = result;
    if (!r || !p || p === r.project) return; // 編集を閉じただけのときは、前の答えのまま
    r.project = p;
    try { const now = o.getPlan(); r.changed = !now || JSON.stringify(now.playlist) !== r.made; } catch (_) { r.changed = true; }
  }
  function draw() {
    $('videoExportBtn').disabled = !enabled || !!work;
    $('exportPlan').hidden = !plan;
    if (plan) {
      text('exportPlanText', planText(plan.job) + detailText(plan.choice));
      options.draw(plan.blocked ? exportMessage(plan.blocked) : '');
      $('exportColorNote').hidden = !plan.asked;
      $('exportReplaceNote').hidden = !result;
      text('exportStartBtn', plan.asked ? '今の色のまま書き出す' : '書き出しを始める');
      $('exportStartBtn').disabled = !enabled || plan.checking || plan.blocked !== null || options.waiting();
    }
    $('exportOverlay').hidden = !work;
    $('work').inert = $('below').inert = !!work;
    $('exportResult').hidden = !result || !!work;
    if (result) text('exportResultText', result.text + (result.changed ? CHANGED_NOTE : ''));
    text('videoDeleteBtn', result && result.askDelete ? 'ダウンロードせずに消す' : '消す');
  }
  /** @param {any} s startExport の知らせ */
  function onUpdate(s) {
    const p = progressText(s);
    $('exportBar').value = p.percent / 100;
    text('exportPercent', p.main); text('exportRemain', p.sub);
    $('exportStalled').hidden = !s.stalled;
  }

  function start() {
    if (!plan || work || !enabled || plan.checking || plan.blocked || options.waiting()) return;
    if (plan.unknownColor && !plan.asked) { plan.asked = true; draw(); return; }
    const { job, choice, asked, playlist: made, project: madeOf } = plan;
    o.run(async ({ fileOf, saved }) => {
      // 押してからここまで（保存・解読器の片付け）の間に「やめる」・選び直しがあれば、見えているものと違うので始めない
      if (!plan) return;
      if (plan.job !== job) { text('exportStatus', '設定が変わったので、まだ始めていません。もう一度「書き出しを始める」を押してください。'); return; }
      drop(result); result = null; plan = null;
      onUpdate({ phase: 'prepare', frames: 0, frameCount: 0, remainingMs: null, stalled: false });
      $('exportCancelBtn').disabled = false;
      const w = startExport({ job, createOpener: mb => o.createOpener(mb, fileOf), store: o.store, testing: o.getTesting(), texts: o.getTexts && o.getTexts(), onUpdate });
      work = w;
      text('exportStatus', '');
      draw();
      $('exportCancelBtn').focus();
      const r = await w.promise;
      work = null;
      o.log.run(r, { colorConfirmed: asked, saved, settings: { ...choice } });
      if (r.ok) {
        result = { output: r.output, url: null, name: videoFileName(new Date(), job.output.container), downloaded: false, askDelete: false,
          text: '動画ができました（' + durationText(r.stats.durationUs / 1e6) + '・' + sizeText(r.stats.bytes) + '）。' + (r.stats.clamped > 0 && made.audio ? CLIPPED_NOTE : ''), made: JSON.stringify(made), project: madeOf, changed: false };
        checkChanged(project);
      }
      text('exportStatus', r.ok ? '' : exportMessage(r.code));
      draw();
      $('exportSection').scrollIntoView({ block: 'nearest' });
    });
  }
  async function download() {
    const r = result;
    if (!r) return;
    if (!await r.output.exists()) { if (result === r) { drop(r); result = null; text('exportStatus', '出来た動画は、ほかの画面が消しました。もう一度書き出してください。'); draw(); } return; }
    if (result !== r) return;
    if (!r.url) r.url = URL.createObjectURL(r.output.blob);
    const a = document.createElement('a'); a.href = r.url; a.download = r.name; document.body.append(a); a.click(); a.remove();
    r.downloaded = true; r.askDelete = false;
    o.log.downloaded();
    text('exportStatus', '「ファイル」アプリのダウンロードに入ります（' + r.name + '）。終わってから「消す」を押してください。');
    draw();
  }
  async function remove() {
    const r = result;
    if (!r) return;
    if (!r.downloaded && !r.askDelete) { r.askDelete = true; text('exportStatus', 'まだダウンロードしていません。消してよければ、もう一度押してください。'); draw(); return; }
    result = null; drop(r); draw();
    const gone = await r.output.remove();
    o.log.deleted();
    text('exportStatus', gone ? '出来た動画を、このページの保存場所から消しました。' : '出来た動画を消せませんでした。次に書き出すときか、ページを開いたときに消します。');
  }

  $('videoExportBtn').addEventListener('click', () => {
    const p = enabled && !work ? o.getPlan() : null;
    if (!p) return;
    try { plan = { job: null, choice: null, playlist: p.playlist, project: p.project, unknownColor: p.unknownColor, asked: false, checking: false, blocked: null }; options.open(p.playlist); replan(); text('exportStatus', ''); } catch (_) { plan = null; text('exportStatus', exportMessage('JOB_INVALID')); }
    draw();
  });
  $('exportStartBtn').addEventListener('click', start);
  $('exportPlanCancelBtn').addEventListener('click', () => { plan = null; draw(); });
  $('exportCancelBtn').addEventListener('click', () => { if (work) { $('exportCancelBtn').disabled = true; text('exportRemain', '中止しています…'); work.cancel(); } });
  $('downloadBtn').addEventListener('click', () => { void download(); });
  $('videoDeleteBtn').addEventListener('click', () => { void remove(); });

  return {
    /** 画面の様子が変わった。編集が変わったら、見せていた内容は閉じる。 @param {boolean} on 書き出せるか @param {any} p 今の編集データ */
    update(on, p) {
      if (on === enabled && p === project) return;
      enabled = on; project = p;
      if (plan && plan.project !== p) plan = null;
      checkChanged(p);
      draw();
    },
    /** ページが閉じるとき。 */
    cancel() { if (work) work.cancel(); },
    isWorking: () => work !== null
  };
}
