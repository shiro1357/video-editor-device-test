// 編集画面の「新しい版があります」。
// 入口ページ（index.html）を開いたことがある端末では Service Worker が保存した版を先に出すので、ここで知らせないと古い版のままになる。
// 登録はしない（登録が無い端末は、いつもサーバーから読むので何も出さない）。切り替えるのは、利用者がボタンを押したときだけ。
// 表示は textContent だけ。
const sw = navigator.serviceWorker;

async function start() {
  const reg = await sw?.getRegistration('./').catch(() => null);
  if (!reg) return;
  let switching = false, later = null, box = null;
  sw.addEventListener('controllerchange', () => { if (switching) { switching = false; location.reload(); } });

  const show = () => {
    const w = reg.waiting;
    if (!w || !reg.active || w === later) return;
    if (!box) {
      box = document.createElement('div');
      box.id = 'updateNotice'; box.className = 'update-notice'; box.setAttribute('role', 'status');
      const text = document.createElement('p');
      const apply = document.createElement('button'), close = document.createElement('button');
      apply.type = close.type = 'button'; apply.className = 'btn main'; close.className = 'btn';
      apply.textContent = '切り替える'; close.textContent = 'あとで';
      apply.addEventListener('click', () => {
        const why = blocked();
        if (why) { text.textContent = why; return; }
        if (!reg.waiting) { location.reload(); return; } // ほかの画面で、もう切り替わった
        switching = true; // 読み直しの直前の保存は、page.js の beforeunload・pagehide が行う
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      });
      close.addEventListener('click', () => { later = reg.waiting; box.hidden = true; });
      box.append(text, apply, close);
      document.body.append(box);
    }
    box.querySelector('p').textContent = '新しい版があります。切り替えると、画面を読み直します。';
    box.hidden = false;
  };

  const watch = w => w?.addEventListener('statechange', () => { if (w.state === 'installed') show(); });
  reg.addEventListener('updatefound', () => watch(reg.installing));
  watch(reg.installing);
  show();
  const check = () => { if (navigator.onLine !== false) reg.update().catch(() => {}); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  check();
}

/** 今は読み直せない理由（無ければ空）。 */
function blocked() {
  const closeExport = /** @type {HTMLButtonElement|null} */ (document.getElementById('ex2Close'));
  if (window['__editorBusy']?.() || closeExport?.disabled) return '書き出しや取り込みの途中です。終わってから、もう一度押してください。';
  if (document.getElementById('saveStatus')?.classList.contains('bad')) return '編集内容がまだ保存できていません。保存の表示を確かめてから、もう一度押してください。';
  return '';
}

void start();
