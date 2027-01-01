// Google ドライブの欄の上の「状態のカード」。今の部品が書いた文と数を読んで写すだけ。通信はしない。表示は textContent だけ。
// 「素材を送る」「中止」は、「くわしい設定」の中の今のボタンを押す。
import { cardModel } from './drive-card-model.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const setText = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };
const setHidden = (/** @type {any} */ e, /** @type {boolean} */ on) => { if (e.hidden !== on) e.hidden = on; };
const MARKS = { ok: '✓', wait: '!', busy: '', none: '−' };

function draw() {
  const data = $('driveMedia').dataset, status = $('driveEditState');
  const editLine = status ? status.textContent : '';
  const page = /** @type {any} */ (window).__editorPage;
  const m = cardModel({
    cloudShown: !$('cloudStatus').hidden, cloudText: $('cloudStatus').textContent, saveText: $('saveStatus').textContent, saveBad: $('saveStatus').classList.contains('bad'),
    editLine, hasEdit: !!page?.get(),
    total: Number(data.total) || 0, unsent: Number(data.unsent) || 0, unsentBytes: Number(data.unsentBytes) || 0, unsure: Number(data.unsure) || 0,
    sending: data.sending === '1', auto: $('driveModeAuto')?.checked === true
  });
  setText($('dcHead'), m.head);
  m.rows.forEach(([dot, name, value], n) => {
    const e = $('dcDot' + (n + 1));
    if (e.dataset.dot !== dot) { e.dataset.dot = dot; e.textContent = MARKS[dot]; }
    setText($('dcName' + (n + 1)), name); setText($('dcValue' + (n + 1)), value);
  });
  for (const n of [1, 2, 3]) $('dcNode' + n).classList.toggle('lit', m.nodes.includes(n));
  for (const n of [2, 3]) $('dcMark' + n).classList.toggle('on', m.marks.includes(n));
  $('dcFlowEdit').classList.toggle('on', m.flowEdit);
  $('dcFlowMedia').classList.toggle('on', m.flowMedia);

  // 素材の送信: 今のボタンの様子を写す（写真の知らせのあとは「もう一度押して送る」になる）
  const send = $('driveMediaSendBtn'), connected = !$('driveMedia').hidden, again = send.textContent.startsWith('もう一度');
  setHidden($('dcSendBtn'), !connected || !m.canSend || send.hidden || send.disabled);
  setText($('dcSendBtn'), again ? send.textContent : '素材を ' + (Number(data.unsent) || 0) + ' 個送る');
  setHidden($('dcStopBtn'), !m.flowMedia);
  setHidden($('dcBar'), !m.flowMedia);
  if (m.flowMedia) $('dcBar').value = $('driveMediaBar').value;
  const note = again || m.flowMedia || m.rows[1][0] === 'wait' ? $('driveMediaStatus').textContent : '';
  const fonts = !m.flowMedia && $('driveMediaReady')?.textContent.includes('フォント') ? '取り込んだフォントは、「くわしい設定」の「保存したものをそろえる」で送ります。' : '';
  setText($('dcNote'), note || fonts); setHidden($('dcNote'), !(note || fonts));

  setHidden($('dcOffRow'), $('cloudOn').hidden);
  // 「下の『アカウント』で切り替えて」と出たときは、その欄が見えるように開く
  if (/別の Google アカウント|別のアカウントです/.test($('cloudMessage').textContent + $('cloudStatus').textContent) && !$('driveMore').open) $('driveMore').open = true;
}
$('dcSendBtn').addEventListener('click', () => { $('driveMediaSendBtn').click(); draw(); });
$('dcStopBtn').addEventListener('click', () => $('driveMediaStopBtn').click());

let queued = false;
const later = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; draw(); }); };
const watch = (/** @type {string} */ id) => new MutationObserver(later).observe($(id), { attributes: true, childList: true, characterData: true, subtree: true });
// カードの中は見張らない（自分の書き込みでくり返さないように）
for (const id of ['cloudStatus', 'saveStatus', 'cloudOn', 'cloudMessage', 'driveMore']) watch(id);
new MutationObserver(later).observe($('below'), { attributes: true, attributeFilter: ['data-view'] });
draw();
