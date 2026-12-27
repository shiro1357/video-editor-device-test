// 使い始めの案内（VS-36）: 編集を開いていないあいだだけ、「① 動画を選ぶ」「② この動画で始める」を中央に出し、操作ボタン・タイムライン・帯を隠す。
// 取り込み・選ぶ・始める・開くの処理は持たない。どれも、下の欄にある今のボタンを押すだけ。文と進み具合も、下の欄のものを写す。
// 表示は textContent だけ。

/** 下の欄の、写して見せる文 */
const STATUS = ['importText', 'materialStatus', 'openStatus'];
/** 変わったら描き直す所（中身は page.js と分けた部品が書く） */
const WATCH = [...STATUS, 'importBtn', 'importBar', 'cancelImportBtn', 'startBtn', 'confirmText', 'resumeBtn', 'openFileBtn', 'fileConfirm', 'storeList', 'missingBox'];

/**
 * @param {{document: Document, page: any, onShow: () => void}} o
 *   page: page.js の入れ物（読むのは ed・opening・slots・picks・rows・waiting）。onShow: 隠していた所を出した直後（大きさを計り直す）
 */
export function createStartPanel({ document, page, onShow }) {
  const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
  const work = $('work'), panel = $('startPanel');
  let shownEdit = false;
  /** この画面で取り込んで、まだ始めていない動画の id（取り込んだ順） @type {string[]} */
  let imported = [];
  const text = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };
  const show = (/** @type {any} */ e, /** @type {boolean} */ on) => { if (e.hidden === on) e.hidden = !on; };
  const pickButton = (/** @type {string} */ id) => /** @type {any} */ (document.querySelector('#storeList .store-item[data-id="' + CSS.escape(id) + '"] .pick'));
  const picked = (/** @type {string} */ id) => page.picks.some((/** @type {any} */ p) => p.id === id);
  /** ② で始める本数: 下の欄で選んだ分と、取り込んでまだ選んでいない分 */
  const pending = () => imported.filter(id => !picked(id) && page.rows.some((/** @type {any} */ r) => r.id === id));

  function update() {
    // 編集を入れ替えている途中の、一瞬の「編集が無い」では出さない
    const empty = !page.ed && !(page.switching && shownEdit);
    if (work.classList.contains('no-edit') !== empty) {
      work.classList.toggle('no-edit', empty);
      if (!empty) { imported = []; onShow(); } else if (shownEdit) document.defaultView?.scrollTo(0, 0); // 片付けたあとは、案内が見える所へ
      shownEdit = !empty;
    }
    // 開いている途中・保存した編集を読めないときは、映像の所の文（page.js）を見せる
    const telling = page.opening || page.slots.broken || page.slots.current === 'unreadable';
    work.classList.toggle('start-telling', empty && telling);
    show(panel, empty && !page.opening);
    if (panel.hidden) return;
    const n = page.picks.length + pending().length, busy = $('importBtn').disabled;
    text($('startPickBtn'), n ? 'もう 1 本選ぶ' : '① 動画を選ぶ');
    $('startPickBtn').classList.toggle('main', !n);
    $('startPickBtn').disabled = busy;
    show($('startGoBtn'), n > 0);
    text($('startGoBtn'), $('startBtn').textContent === 'この動画で始める' ? '② この動画で始める（' + n + ' 本）' : $('startBtn').textContent);
    $('startGoBtn').disabled = busy;
    show($('startOld'), !n && page.rows.some((/** @type {any} */ r) => r.kind === 'video'));
    show($('startResumeBtn'), !$('resumeBtn').hidden);
    $('startResumeBtn').disabled = $('resumeBtn').disabled;
    text($('startFileBtn'), $('openFileBtn').textContent);
    $('startFileBtn').disabled = $('openFileBtn').disabled;
    show($('startMissingBtn'), !!page.waiting);
    const importing = !$('cancelImportBtn').hidden;
    show($('startBar'), importing);
    show($('startCancelBtn'), importing);
    $('startBar').value = $('importBar').value;
    const confirm = [$('confirmText'), $('fileConfirm')].filter(e => !e.hidden).map(e => e.textContent).join(' ');
    text($('startConfirm'), confirm);
    show($('startConfirm'), !!confirm);
    text($('startStatus'), STATUS.map(id => $(id).textContent).filter(t => t).join(' '));
  }

  $('startPickBtn').addEventListener('click', () => $('importBtn').click());
  // 取り込んだ動画を、下の欄の「選ぶ」で選んでから、「この動画で始める」を押す
  $('startGoBtn').addEventListener('click', () => {
    for (const id of pending()) { const b = pickButton(id); if (b) b.click(); }
    $('startBtn').click();
    update();
  });
  $('startResumeBtn').addEventListener('click', () => $('resumeBtn').click());
  $('startFileBtn').addEventListener('click', () => $('openFileBtn').click());
  $('startDriveBtn').addEventListener('click', () => $('cloudSection').scrollIntoView());
  $('startMissingBtn').addEventListener('click', () => $('missingBox').scrollIntoView());
  $('startCancelBtn').addEventListener('click', () => $('cancelImportBtn').click());
  $('clearPickBtn').addEventListener('click', () => { imported = []; update(); });
  const seen = new MutationObserver(update);
  for (const id of WATCH) seen.observe($(id), { attributes: true, childList: true, characterData: true, subtree: true });

  return {
    update,
    /** 「動画を取り込む」で 1 本取り込めた（前からある同じ動画なら、その id）。 @param {string} id */
    imported(id) { if (!page.ed && !imported.includes(id)) imported.push(id); update(); }
  };
}
