// 編集画面の「Google ドライブ」の節と、上の短い知らせ（VS-05）。DOM だけを受け持つ。中身は cloud-control.js、文は cloud-text.js。書き込みは textContent だけ。
import { ACTION_TEXT, CHANGED_TEXT, CHOICE_TEXT, CLIENT_ID_TEXT, cloudText, CONFIRM_MAYBE, CONFIRM_OPEN, CONFIRM_UNSENT, CONFLICT_TEXT, entryText, failureText, LEFT_TEXT, loginText, MISSING_CHOICE, newestFirst, noticeText } from './cloud-text.js';
import { checkClientId } from './cloud-settings.js';
import { BUILT_IN_CLIENT_ID } from './client-id.js';
import { messageFor } from './messages.js';

const SLOT_TEXT = messageFor('SLOT_CHANGED');
const CHOICES = /** @type {const} */ (['keep-mine', 'open-cloud', 'keep-both']);

/**
 * @param {{$: (id: string) => any, control: ReturnType<typeof import('./cloud-control.js').createCloudControl>, now: () => number, isBusy: () => boolean, hasEdit: () => boolean, getProject: () => any, openId: () => any,
 *   seen: () => any, claim: (seen: any) => Promise<{state: 'ok'|'ask'|'changed', token?: any}>, open: (text: string, cloud: any, token: any) => Promise<boolean>}} o
 *   seen: 1 回目に押したときの、端末の枠の様子（2 回目に claim へ渡す）。claim: 枠を読み直し、進んでよいか・もう一度聞くか・変わっていたかを答える。token は open に渡す。
 *   openId: 開いている編集の印（開き直すたびに変わる。無ければ null）。
 *   open: 読んだ編集を「ファイルから開く」と同じ道で開く（ほかの処理の途中なら false）。
 */
export function createCloudPanel(o) {
  const { $, control, openId } = o;
  const text = (/** @type {string} */ id, /** @type {string} */ v) => { const e = $(id); if (e.textContent !== v) e.textContent = v; };
  /** 始める前の説明を見せているか */ let intro = false;
  /** 一覧・読み込み・選択の途中 */ let working = false;
  /** 一覧（まだなら null） @type {any[]|null} */ let entries = null;
  /** もう一度押すのを待っているもの @type {{key: string, project: any, seen: any}|null} */ let asked = null;
  /** 2 つ以上あるとき、選んだファイル @type {string|undefined} */ let picked;
  let listKey = '', pickKey = '';
  const say = (/** @type {string} */ v) => text('cloudMessage', v);

  const ask = (/** @type {string} */ key) => { asked = { key, project: o.getProject(), seen: o.seen() }; draw(); };
  /** 1 回目なら、知らせて null。編集が変わっていたら、1 回目から。 @param {string} key @returns {{seen: any}|null} seen: 1 回目に見た様子（聞かずに進んだなら null） */
  function confirmed(key) {
    if (asked && asked.key === key && asked.project === o.getProject()) { const { seen } = asked; asked = null; return { seen }; }
    if (!o.hasEdit()) return { seen: null };
    ask(key); return null;
  }
  /** 別の画面で枠が変わっていないかを確かめる。だめなら、知らせて null。 @param {string} key @param {any} seen */
  async function claimed(key, seen) {
    const c = await o.claim(seen);
    if (c.state === 'ok') return c;
    if (c.state === 'ask') ask(key); else say(SLOT_TEXT);
    return null;
  }
  /** @param {() => Promise<void>} fn */
  async function work(fn) {
    if (working) return;
    working = true; draw();
    try { await fn(); } catch (_) { say(failureText(null)); } finally { working = false; draw(); }
  }

  /** @type {Record<import('./cloud-text.js').Action, () => void>} */
  const actions = {
    // 押したその場で窓を開く。control.login() の前に await を入れない
    login() { const p = control.login(); say(''); void p.then(r => say(r === 'ok' ? '' : loginText(r))); },
    cancel: () => control.cancelLogin(),
    setup() { $('cloudSetup').open = true; $('cloudSection').scrollIntoView({ block: 'start' }); },
    prepare: () => { void control.prepare(); },
    retry: () => { void control.retry(); },
    choose: () => $('cloudConflictBox').scrollIntoView({ block: 'start' })
  };
  /** @type {import('./cloud-text.js').Action|null} */ let action = null;
  const act = () => { if (action) actions[action](); };

  function drawList(/** @type {any} */ v, /** @type {boolean} */ stuck) {
    const key = entries === null ? '' : JSON.stringify([entries.map(e => entryText(e, v, o.now())), asked && asked.key, stuck, v.unsent]);
    if (key === listKey) return;
    listKey = key;
    $('cloudList').replaceChildren(...(entries || []).map((e, i) => {
      const li = document.createElement('li'), name = document.createElement('span'), b = document.createElement('button'), ask = asked !== null && asked.key === 'open:' + e.id;
      li.className = 'store-item'; name.className = 'name'; name.textContent = entryText(e, v, o.now());
      b.type = 'button'; b.className = 'btn cloud-open'; b.textContent = ask ? '1 つ前に移して開く' : '開く'; b.setAttribute('aria-label', (i + 1) + ' 番目のファイルを' + (ask ? '、今の編集を 1 つ前に移して開く' : '開く'));
      b.disabled = stuck || e.supported === false;
      b.addEventListener('click', () => onOpen(e.id));
      li.append(name, b);
      if (ask) { const n = document.createElement('p'); n.className = 'warn del-note'; n.setAttribute('role', 'status'); n.textContent = (o.getProject() === null ? CONFIRM_MAYBE : v.unsent ? CONFIRM_UNSENT : '') + CONFIRM_OPEN; li.append(n); }
      return li;
    }));
  }
  function drawConflict(/** @type {any} */ v, /** @type {boolean} */ stuck) {
    const c = v.kind === 'off' ? null : v.conflict;
    $('cloudConflictBox').hidden = !c;
    if (!c) { picked = undefined; pickKey = ''; return; }
    const missing = c.reason === 'missing', many = c.entries.length > 1;
    text('cloudConflictText', CONFLICT_TEXT[c.reason]);
    if (picked !== undefined && !c.entries.some((/** @type {any} */ e) => e.id === picked)) picked = undefined;
    const key = many ? JSON.stringify(c.entries.map((/** @type {any} */ e) => e.id)) : '';
    if (key !== pickKey) {
      pickKey = key;
      $('cloudPick').replaceChildren(...(many ? newestFirst(c.entries) : []).map(e => {
        const l = document.createElement('label'), r = document.createElement('input'), s = document.createElement('span');
        l.className = 'toggle'; r.type = 'radio'; r.name = 'cloudPick'; r.checked = e.id === picked; s.textContent = entryText(e, { linkId: null, projectId: null }, o.now());
        r.addEventListener('change', () => { picked = e.id; asked = null; draw(); });
        l.append(r, s); return l;
      }));
    }
    const off = stuck || v.kind !== 'conflict' || (many && picked === undefined);
    for (const k of CHOICES) {
      const t = missing && k === 'keep-mine' ? MISSING_CHOICE : CHOICE_TEXT[k], again = asked !== null && asked.key === k;
      $('cloudChoice-' + k).hidden = missing && k !== 'keep-mine';
      text('cloudChoiceBtn-' + k, again ? '1 つ前に移して開く' : t.label); text('cloudChoiceText-' + k, again ? CONFIRM_OPEN : t.text);
      $('cloudChoiceBtn-' + k).disabled = off;
    }
  }
  function draw() {
    const v = control.view(), t = cloudText(v, o.now()), nas = v.kind === 'nas', on = nas ? v.enabled : v.kind !== 'off', shown = nas || on, stuck = working || o.isBusy();
    if (asked && asked.project !== o.getProject()) asked = null;
    if (!v.canList && !working) entries = null;
    action = t.action;
    $('cloudStatus').hidden = !shown; text('cloudStatus', t.text); $('cloudStatus').classList.toggle('bad', t.bad);
    for (const id of ['cloudTopBtn', 'cloudMainBtn']) { $(id).hidden = !t.action || (id === 'cloudMainBtn' && t.action === 'setup'); if (t.action) text(id, ACTION_TEXT[t.action]); }
    text('cloudState', shown ? t.text : '今は使っていません。'); const detail = t.detail + (shown && v.left ? LEFT_TEXT : ''); text('cloudDetail', detail); $('cloudDetail').hidden = detail === '';
    $('cloudStartBtn').hidden = shown || intro; $('cloudIntro').hidden = shown || !intro;
    $('cloudOn').hidden = !on;
    $('cloudSetup').hidden = !!BUILT_IN_CLIENT_ID || (!on && !intro);
    $('cloudListBtn').disabled = stuck || !v.canList;
    const has = control.hasClientId();
    text('cloudIdState', has ? 'この端末に覚えています。貼り直すと入れ替わります。' : 'まだ覚えていません。');
    $('cloudIdForgetBtn').hidden = !has;
    const n = control.notice();
    $('cloudNoticeBox').hidden = !n; if (n) text('cloudNoticeText', noticeText(n));
    text('cloudListText', working ? '通信しています…' : entries === null ? '' : entries.length === 0 ? 'ドライブに、このアプリの編集はありません。' : partial ? '全部は読めませんでした。出ているもののほかにも、ファイルがあるかもしれません。' : '新しい順に ' + entries.length + ' 件');
    drawList(v, stuck); drawConflict(v, stuck);
  }
  let partial = false;

  /** @param {string} id */
  function onOpen(id) {
    if (working || o.isBusy()) return;
    const go = confirmed('open:' + id);
    if (!go) return;
    void work(async () => {
      say('');
      const id0 = openId(), r = await control.load(id);
      if (r.status !== 'ok') { say('開けませんでした。' + failureText(r.status)); return; }
      if (openId() !== id0) { say(CHANGED_TEXT); return; } // 確かめたのは、前の編集について
      const c = await claimed('open:' + id, go.seen);
      if (!c) return;
      if (!await o.open(/** @type {string} */ (r.text), r.cloud, c.token)) say(failureText('busy'));
    });
  }
  /** @param {'keep-mine'|'open-cloud'|'keep-both'} choice */
  function onChoice(choice) {
    if (working || o.isBusy()) return;
    const go = choice === 'open-cloud' ? confirmed(choice) : { seen: null };
    if (!go) return;
    asked = null;
    void work(async () => {
      say('');
      const id0 = openId(), c = choice === 'open-cloud' ? await claimed(choice, go.seen) : { token: null };
      if (!c) return;
      const r = await control.resolve(choice, picked);
      if (r.status === 'ok') { if (openId() !== id0) say(CHANGED_TEXT); else if (!await o.open(/** @type {string} */ (r.text), r.cloud, c.token)) say(failureText('busy')); return; }
      say(['saved', 'saved-unverified', 'overwrote-other'].includes(r.status) ? (choice === 'keep-both' ? '両方残しました。' : 'この端末の内容を残しました。') : failureText(r.status));
    });
  }

  $('cloudTopBtn').addEventListener('click', act);
  $('cloudMainBtn').addEventListener('click', act);
  $('cloudStartBtn').addEventListener('click', () => { intro = true; $('cloudSetup').open = !control.hasClientId(); draw(); });
  $('cloudIntroCancelBtn').addEventListener('click', () => { intro = false; draw(); });
  $('cloudEnableBtn').addEventListener('click', () => {
    if ($('cloudIdInput').value.trim() !== '' && !saveId()) return;
    if (!control.hasClientId()) { say(CLIENT_ID_TEXT.empty); $('cloudSetup').open = true; $('cloudIdInput').focus(); return; }
    intro = false; $('cloudSetup').open = false; say(''); control.enable(); draw();
  });
  $('cloudDisableBtn').addEventListener('click', () => { control.disable(); entries = null; asked = null; say('使うのをやめました。ドライブのファイルと、この端末の編集はそのままです。'); draw(); });
  /** 入力欄の ID を確かめて覚える。欄はすぐ空にする（形が違うだけのときは、直せるように残す）。 */
  function saveId() {
    const c = control.setClientId($('cloudIdInput').value), code = c.ok ? 'ok' : c.code;
    if (code === 'ok' || code === 'secret') $('cloudIdInput').value = '';
    if (code === 'ok') $('cloudSetup').open = false;
    say(CLIENT_ID_TEXT[code]); draw();
    return c.ok;
  }
  $('cloudIdSaveBtn').addEventListener('click', saveId);
  $('cloudIdInput').addEventListener('input', () => { const c = checkClientId($('cloudIdInput').value); if (!c.ok && c.code === 'secret') { $('cloudIdInput').value = ''; say(CLIENT_ID_TEXT.secret); } });
  $('cloudIdForgetBtn').addEventListener('click', () => { control.forgetClientId(); $('cloudIdInput').value = ''; say('クライアント ID を、この端末から消しました。'); draw(); });
  $('cloudListBtn').addEventListener('click', () => { asked = null; void work(async () => {
    say('');
    const r = await control.list();
    if (r.status !== 'ok') { entries = null; say('一覧を読めませんでした。' + failureText(r.status)); return; }
    entries = newestFirst(r.entries || []); partial = r.complete === false;
  }); });
  for (const k of CHOICES) $('cloudChoiceBtn-' + k).addEventListener('click', () => onChoice(k));
  $('cloudNoticeBtn').addEventListener('click', () => { control.readNotice(); draw(); });

  return { draw, /** 開いたあと・編集が替わったあと: 前の一覧と確かめを閉じる。 */ reset() { entries = null; asked = null; draw(); } };
}
