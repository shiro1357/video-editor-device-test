// 右の欄の「速度」に「逆再生」を足す（VS-84）。編集は setReverse を 1 回呼ぶだけ（「元に戻す」1 回）。表示は textContent だけ。
import { REVERSE_MAX_US, reverseTooLong } from '../project/media-limits.js';
import { messageFor } from '../editor/messages.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const page = () => /** @type {any} */ (window).__editorPage;

const button = document.createElement('button'), note = document.createElement('p');
button.type = 'button'; button.className = 'btn'; button.id = 'reverseBtn'; button.textContent = '逆再生'; button.setAttribute('aria-pressed', 'false');
note.className = 'text-help'; note.id = 'reverseNote';
$('speedPanel').append(button, note);

const selected = () => { const c = page().get()?.session.selected(); return c && c.kind === 'video' ? c : null; };
let busy = false;
button.addEventListener('click', () => {
  const c = selected();
  if (!c || busy) return;
  if (!c.reversed && reverseTooLong(c)) { note.textContent = messageFor('REVERSE_TOO_LONG'); return; }
  busy = true;
  void /** @type {any} */ (window).__editorV5.apply('setReverse', { clipId: c.id, reversed: !c.reversed }).then(() => { drawn = ''; }).finally(() => { busy = false; });
});

let drawn = '';
function draw() {
  requestAnimationFrame(draw);
  if ($('speedPanel').hidden) { drawn = ''; return; }
  const c = selected(), off = !page().idle();
  if (!c) return;
  const key = [c.id, !!c.reversed, c.sourceInUs, c.sourceOutUs, off].join('|');
  if (key === drawn) return;
  drawn = key;
  button.setAttribute('aria-pressed', String(!!c.reversed));
  button.disabled = off;
  note.textContent = c.reversed ? '映像と音を、後ろから再生します。帯の絵は、前向きのままです。' : '逆再生にできるのは、元の動画で ' + REVERSE_MAX_US / 1e6 + ' 秒までの場面です。';
}
requestAnimationFrame(draw);
