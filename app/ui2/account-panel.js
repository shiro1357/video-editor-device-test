// ドライブの欄の「アカウント」。端末内のデータ（プロジェクト一覧・自分の設定・フォントなど）は、アカウントごとに分かれる。
// 切り替えは、今の編集を書き終えてから、ページを読み直す。表示は textContent だけ。
import { appProfiles } from '../account/app-profiles.js';
import { googleSwitchAuth } from '../editor/cloud-google.js';
import { createCloudSettings } from '../editor/cloud-settings.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const box = $('accountBox');
if (box && appProfiles) {
  const settings = createCloudSettings(() => window.localStorage);
  const say = (/** @type {string} */ t) => { $('accountMessage').textContent = t; };
  const nameOf = (/** @type {any} */ p) => p.identities.map((/** @type {any} */ i) => i.label).join('・') || (p.ns ? '紐付けなし' : 'この端末のデータ（紐付けなし）');
  /** @type {any} */ let auth = null;
  let authFor = '', unlinkAsked = false;
  /** @type {any} */ let found = null;

  const editor = () => /** @type {any} */ (window).__editorPage;
  /** 書き出しなどの途中でなく、今の編集を書き終えていれば true。 */
  async function ready() {
    const page = editor()?.get();
    if (page && !editor().idle()) { say('ほかの処理が終わってから、もう一度押してください。'); return false; }
    if (page && !await page.saver.flush()) { say('今の編集を保存できないので、切り替えませんでした。'); return false; }
    return true;
  }
  const reload = () => window.location.reload();

  function prepare() {
    const id = settings.enabled() ? settings.clientId() : null;
    if (!id) { auth = null; authFor = ''; return; }
    if (authFor !== id) { authFor = id; auth = googleSwitchAuth(id, x => { found = x; }); }
    void auth.prepare();
  }
  function draw() {
    const mine = appProfiles.current(), others = appProfiles.list().filter(p => p.ns !== mine.ns);
    const linked = mine.identities.length > 0;
    $('accountNow').textContent = linked ? '今のアカウント: ' + nameOf(mine) : 'まだ紐付けていません。最初にログインした Google アカウントに、この端末の今のデータを紐付けます。';
    $('accountAddBtn').hidden = !settings.enabled() || !settings.clientId();
    $('accountUnlinkBtn').hidden = !linked;
    $('accountUnlinkBtn').textContent = unlinkAsked ? 'もう一度押すと外します' : '紐付けを外す';
    $('accountList').replaceChildren(...others.map(p => {
      const li = document.createElement('li'), name = document.createElement('span'), b = document.createElement('button');
      li.className = 'store-item'; name.className = 'name'; name.textContent = nameOf(p);
      b.type = 'button'; b.className = 'btn'; b.textContent = '切り替える';
      b.addEventListener('click', () => { void ready().then(ok => { if (ok && appProfiles.select(p.ns)) reload(); }); });
      li.append(name, b);
      return li;
    }));
  }
  $('accountAddBtn').addEventListener('click', () => {
    if (!auth) prepare();
    if (!auth) return;
    found = null;
    const result = auth.login(); // 押したその場で窓を開く（この前に await を入れない）
    say('');
    void result.then(async (/** @type {any} */ r) => {
      if (r.status === 'not-ready') { await auth.prepare(); say('準備ができました。もう一度押してください。'); return; }
      if (r.status !== 'picked' || !found) { say('切り替えませんでした。もう一度押してください。'); return; }
      if (!await ready()) return;
      if (appProfiles.use(found)) reload(); else { say('このアカウントを使っています。上の「ログイン」を押してください。'); draw(); }
    });
  });
  $('accountUnlinkBtn').addEventListener('click', () => {
    if (!unlinkAsked) { unlinkAsked = true; draw(); return; }
    unlinkAsked = false;
    void ready().then(ok => { if (ok) { appProfiles.unlink(); reload(); } });
  });
  // ログインの状態が変わった（初めての紐付けなど）・欄を開いたときに、描き直す
  const redraw = () => { unlinkAsked = false; prepare(); draw(); };
  new MutationObserver(redraw).observe($('cloudState'), { childList: true });
  new MutationObserver(redraw).observe($('below'), { attributes: true, attributeFilter: ['data-view'] });
  box.hidden = false;
  redraw();
}
