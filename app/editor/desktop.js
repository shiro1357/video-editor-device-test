// パソコンでの操作（VS-46-pc）: キーボード・帯の上のホイール・ファイルのドロップ。どれも、画面のボタンや下の欄と同じ処理を呼ぶだけで、編集の中身はここでは作らない。
// タイムライン（iframe）の中身は変えず、中の文書に親から聞き耳を付ける。指（タッチ）の操作には何もしない。
// 数値（ホイールの量と拡大の速さ）は「実験的な初期値」で、ユーザーの承認済みの値ではない。

/** ホイールの 1 行・1 ページぶんの px */
const LINE_PX = 16, PAGE_PX = 400;
/** 拡大の速さ: 1 回の量の上限（px）と、1 px あたりの倍率（指数） */
const ZOOM_MAX_PX = 50, ZOOM_PER_PX = 0.004;

/**
 * キーの押し方 → することの名前。使わない押し方は null。
 * @param {{key: string, ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean, shiftKey?: boolean}} e
 * @returns {'play'|'split'|'delete'|'undo'|'redo'|'back'|'forward'|null}
 */
export function keyAction(e) {
  if (e.altKey) return null;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (e.ctrlKey || e.metaKey) {
    if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
    return k === 'y' && !e.shiftKey ? 'redo' : null;
  }
  if (e.shiftKey) return null;
  return k === ' ' ? 'play' : k === 's' ? 'split' : k === 'Delete' || k === 'Backspace' ? 'delete' : k === 'ArrowLeft' ? 'back' : k === 'ArrowRight' ? 'forward' : null;
}

/** フォーカスのある所 → 'field'（文字の入力欄・つまみ・選択欄。キーは全部そちらのもの）・'press'（ボタンなど。スペースはそちらのもの）・''。 @param {any} el */
export function focusKind(el) {
  if (!el || !el.tagName) return '';
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return 'field';
  if (tag === 'INPUT') return ['checkbox', 'radio', 'button', 'submit', 'reset', 'file'].includes(el.type) ? (el.type === 'radio' ? 'field' : 'press') : 'field';
  return tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' ? 'press' : '';
}

/**
 * 落とされたファイルを、どの取り込みに回すか。ここは行き先を決めるだけで、使えるかどうかは取り込みが中身を見て決める（ボタンから選んだときと同じ）。
 * @param {{name: string, type: string}} f @returns {'video'|'audio'|'image'|null}
 */
export function dropKind(f) {
  const major = String(f.type || '').split('/')[0];
  if (major === 'video' || major === 'audio' || major === 'image') return major;
  const ext = (/\.([^.]+)$/.exec(f.name || '') || ['', ''])[1].toLowerCase();
  return ['mp4', 'mov', 'm4v', 'mkv', 'webm'].includes(ext) ? 'video' : ['mp3', 'm4a', 'wav', 'aac', 'flac', 'ogg', 'oga', 'opus', 'aif', 'aiff', 'caf', 'wma', 'amr', 'ac3', 'mka'].includes(ext) ? 'audio' : ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif'].includes(ext) ? 'image' : null;
}

/**
 * @param {{document: Document, frameEl: HTMLIFrameElement, timelineReady: Promise<any>, page: any, dragging: () => boolean,
 *   stopPlayback: (snap: boolean) => void, showFrame: (frame: number) => void, refresh: () => void, commitText: () => void,
 *   onFiles: (files: File[], at?: {x: number, y: number}) => void}} o
 */
export function createDesktopInput(o) {
  const { document, page } = o;
  const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
  /** 書き出し・読み込み（取り込み・開く）の間 */
  const locked = () => page.exporting || page.busy || page.switching || page.opening || !!page.importCtl;
  const press = (/** @type {any} */ b) => { if (b && !b.disabled) b.click(); };

  /** 1 コマ: タイムラインの「◀ 1」「1 ▶」を押す（絵も時間の表示も、指で押したときと同じ道で変わる）。 @param {'bk'|'fw'} id */
  function step(id) {
    if (!page.ed || !page.ed.session.clips.length || o.dragging() || page.ed.bridge.isTouching()) return;
    o.commitText();
    page.ed.bridge.flush();
    press(/** @type {any} */ (o.frameEl.contentDocument).getElementById(id));
  }
  function remove() {
    const s = page.ed.session;
    press(s.selectedId !== null ? $('deleteBtn') : s.selectedTextId !== null ? $('textDeleteBtn') : s.selectedBgmId !== null ? $('bgmDeleteBtn') : s.selectedVoiceId !== null ? $('voiceDeleteBtn') : s.selectedPhotoId !== null ? $('photoDeleteBtn') : $('deleteBtn'));
  }
  const ACTIONS = {
    play: () => press($('playBtn')), split: () => press($('splitBtn')), delete: remove,
    undo: () => press($('undoBtn')), redo: () => press($('redoBtn')), back: () => step('bk'), forward: () => step('fw')
  };

  /** @param {any} e */
  function onKey(e) {
    // 229: 日本語入力の変換中
    if (!page.ed || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    const action = keyAction(e);
    if (!action) return;
    const focus = focusKind(e.currentTarget.activeElement);
    if (focus === 'field' || (focus === 'press' && action === 'play')) return; // ボタンのスペースは、ブラウザーがそのボタンを押す（二重に動かさない）
    if (locked()) return;
    e.preventDefault(); // スペース・矢印でページが動かないように
    if (e.repeat && (action === 'play' || action === 'split' || action === 'delete')) return;
    ACTIONS[action]();
  }

  // ---- ホイール（帯とタイムラインの上だけ） ----
  let rest = 0;
  /** @param {any} e */
  function onWheel(e) {
    const ed = page.ed;
    if (!ed || !ed.session.clips.length) return; // 帯が無いときは、ふつうのページの動き
    e.preventDefault(); // ページを動かさない・ブラウザーを拡大しない
    if (locked() || o.dragging() || ed.bridge.isTouching()) return;
    const unit = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? PAGE_PX : 1;
    const dx = e.deltaX * unit, dy = e.deltaY * unit, px = ed.bridge.view().pxPerFrame;
    if (ed.bridge.isInteracting()) ed.bridge.halt(); // 慣性は止める（止まるまでの分は、次の知らせで進む）
    if (e.ctrlKey || e.metaKey) {
      ed.bridge.setView(px * Math.exp(-Math.max(-ZOOM_MAX_PX, Math.min(ZOOM_MAX_PX, dy)) * ZOOM_PER_PX));
      return;
    }
    const d = Math.abs(dx) > Math.abs(dy) ? dx : dy;
    if (d * rest < 0) rest = 0; // 向きを変えたら、たまった分は捨てる
    rest += d; // 指で動かすのと同じ量: px ÷ 1 コマの幅
    const move = Math.trunc(rest / px + Math.sign(rest) * 0.01); // 端数の丸めで 1 コマ足りなくならないように
    if (!move || ed.bridge.isInteracting()) return;
    rest -= move * px;
    const from = ed.bridge.getFrame(), to = ed.session.clampFrame(from + move);
    if (to === from) { rest = 0; return; }
    o.commitText();
    o.stopPlayback(false);
    if (!ed.bridge.follow(to)) return;
    o.showFrame(to); // timelineApi.setFrame は知らせを出さないので、絵は自分で変える
    o.refresh();
  }

  // ---- ファイルのドロップ（画面のどこでも。ブラウザーがファイルを開かないように、いつも受ける） ----
  const hasFiles = (/** @type {any} */ e) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  /** 落とした所（この画面の座標）。タイムライン（iframe）の中の知らせは、枠の位置を足す。 @param {any} e */
  const pointOf = e => {
    const inside = e.currentTarget !== document, r = inside ? o.frameEl.getBoundingClientRect() : null;
    return { x: e.clientX + (r ? r.left : 0), y: e.clientY + (r ? r.top : 0) };
  };
  const place = () => /** @type {any} */ (window).__ui2Place;
  /** @param {any} e */
  const onOver = e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; const at = pointOf(e); place()?.hover(at.x, at.y); };
  /** @param {any} e */
  const onLeave = e => { if (hasFiles(e) && !e.relatedTarget) place()?.leave(); };
  /** @param {any} e */
  const onDrop = e => { if (!hasFiles(e)) return; e.preventDefault(); // タイムラインの上に落としたファイルは iframe の側の物で、そのままでは取り込みが「ファイルでない」と扱う。この画面の File にする
    const files = [...e.dataTransfer.files].map((/** @type {any} */ f) => (f instanceof File ? f : new File([f], f.name, { type: f.type, lastModified: f.lastModified })));
    const at = pointOf(e);
    if (files.length) o.onFiles(files, at);
    place()?.leave(); };

  /** マウスで押したボタン・つまみ・チェックは、フォーカスを残さない（次のスペースが「再生」になるように）。キーで選んだとき・指のときは、そのまま。 @param {any} doc */
  function releaseAfterMouse(doc) {
    let mouse = false;
    doc.addEventListener('pointerdown', (/** @type {any} */ e) => { mouse = e.pointerType === 'mouse'; }, true);
    doc.addEventListener('click', (/** @type {any} */ e) => {
      const a = doc.activeElement, t = e.target;
      if (!mouse || !e.detail || !a || !t || !t.closest) return;
      if (!(a.tagName === 'BUTTON' || (a.tagName === 'INPUT' && (a.type === 'range' || a.type === 'checkbox')))) return;
      if (a.contains(t) || t.closest('label')?.contains(a)) a.blur();
    });
  }

  /** @param {any} doc */
  function listen(doc) {
    doc.addEventListener('keydown', onKey);
    doc.addEventListener('dragover', onOver);
    doc.addEventListener('drop', onDrop);
    doc.addEventListener('dragleave', onLeave);
    releaseAfterMouse(doc);
  }
  listen(document);
  for (const id of ['strip', 'textStrip', 'bgmStrip', 'voiceStrip', 'photoStrip']) $(id).addEventListener('wheel', onWheel, { passive: false });
  void o.timelineReady.then(() => {
    const doc = /** @type {any} */ (o.frameEl.contentDocument);
    listen(doc);
    doc.addEventListener('wheel', onWheel, { passive: false });
  });
}
