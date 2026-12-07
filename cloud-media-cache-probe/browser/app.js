// M1 UI wiring: P0 (environment) and P1 (remote Range handshake). No cache, decode, scrub or playback.
//
// Safety rules implemented here:
//  - Remote operations need a PASSED P0 (computeControls + a second check in every handler).
//  - Sign-in is two explicit clicks: (1) prepare/load the Google SDK, (2) request the token directly
//    from the click handler, with no await in front of it, so the popup is inside the user gesture.
//  - Every async operation runs through OperationGate. reset()/cancel invalidate in-flight work by
//    generation number: stale results never write state, and a stale token is simply not adopted.
//  - Discarding is LOCAL ONLY: references are dropped, nothing is sent to Google. This page never calls
//    Google's revoke API (it would remove every scope the user granted to the app). The M1 tool has no
//    "revoke Google authorization" feature.
import { runP0 } from '../src/p0-env.js';
import { runP1 } from '../src/p1-handshake.js';
import { KillSwitch, ConcurrencyTracker } from '../src/range-client.js';
import { buildReport, validateAlias, sanitizeText, STEP_B_REFERENCE_SIZE_BYTES } from '../src/report.js';
import { md5Hex } from '../src/md5.js';
import { OperationGate, adopt } from '../src/op-guard.js';
import { prepareAuth } from './drive-auth.js';
import { preparePicker, pickFile } from './picker.js';
import { computeControls, remoteGateMessage } from './ui-state.js';

const $ = (id) => document.getElementById(id);
const MAX_LOCAL_HASH_BYTES = 64 * 1024 * 1024;

// All secrets live in this object, in memory only. Nothing here is written to any storage.
const state = {
  token: null, fileId: null, authInfo: null, auth: null,
  p0Status: 'none', p0: null, environment: null, p1: null, fixture: null,
  killSwitch: new KillSwitch(), tracker: new ConcurrencyTracker(),
  objectUrls: { created: 0, revoked: 0 },
};
const gate = new OperationGate();
let opKind = null; // 'p0' | 'local' | 'prepare' | 'auth' | 'pick' | 'p1' (what the gate is running)

function say(id, text, cls = '') { const el = $(id); el.textContent = text; el.className = `status ${cls}`.trim(); }
const alias = () => $('alias').value.trim();
const errText = (e) => sanitizeText(e?.message ?? e);

function controls() {
  return computeControls({
    busy: gate.busy, p0Status: state.p0Status, p0Ran: !!state.p0,
    hasClientId: !!$('client-id').value.trim(), authReady: !!state.auth, token: state.token,
    hasApiKey: !!$('api-key').value.trim(), hasAppId: !!$('app-id').value.trim(),
    hasFile: !!state.fileId, aliasOk: validateAlias(alias()),
  });
}

function refresh() {
  const c = controls();
  $('btn-p0').disabled = !c.p0;
  $('btn-prepare').disabled = !c.prepare;
  $('btn-auth').disabled = !c.auth;
  $('btn-pick').disabled = !c.pick;
  $('btn-p1').disabled = !c.p1;
  $('btn-save').disabled = !c.save;
  $('btn-copy').disabled = !c.copy;
  $('btn-cancel-op').disabled = !gate.busy;
  $('remote-gate').textContent = remoteGateMessage({ p0Status: state.p0Status });
  const on = !state.killSwitch.tripped;
  $('remote-state').textContent = on ? 'Remote: 有効' : `Remote: 停止中(${state.killSwitch.reason})`;
  $('remote-state').className = on ? 'pill' : 'pill stopped';
}
gate.onChange = refresh;

function renderGates(container, gates) {
  container.textContent = '';
  for (const g of gates ?? []) {
    const li = document.createElement('li');
    li.className = g.pass === true ? 'ok' : g.pass === false ? (g.required ? 'ng' : 'warn') : 'na';
    const mark = g.pass === true ? '合格' : g.pass === false ? (g.required ? '不合格' : '注意') : '情報なし';
    const b = document.createElement('b'); b.textContent = `${mark}  ${g.id}`;
    const s = document.createElement('span'); s.textContent = g.note ?? '';
    li.append(b, s); container.appendChild(li);
  }
}

/**
 * Forget every Remote credential and prepared SDK object, LOCALLY. Used by reset and at the start of a P0 run.
 * No Google call is made here: the token reference is dropped (JavaScript cannot guarantee the string is
 * wiped from memory; the aim is that it is no longer used, stored, shown or sent) and Google-side
 * authorization is left exactly as it was.
 */
function clearRemoteState() {
  state.auth?.cancelPending('reset'); state.auth = null; // a pending sign-in is dropped; a token it delivers later is ignored
  state.token = null; state.fileId = null; state.authInfo = null; state.p1 = null;
}

/** The Remote status/results shown on screen must not outlive the state they describe. */
function clearRemoteDisplay() {
  for (const id of ['st-prep', 'st-auth', 'st-pick', 'st-p1']) say(id, '');
  $('gates-p1').textContent = ''; $('out-p1').textContent = '未実行';
}

/** A reset/cancel during a P0 run must not leave the status stuck on 'running'. */
function restoreP0Status() {
  if (state.p0Status === 'running') state.p0Status = state.p0 ? (state.p0.status === 'passed' ? 'passed' : 'failed') : 'none';
}

/**
 * Sign-in failures. A scope problem means the token was NOT adopted (fail closed): it was dropped locally and
 * never stored. Nothing was sent to Google, and Google-side authorization is unchanged.
 */
const NOT_ADOPTED_TAIL = 'Picker・P1は使えません。Google側の許可は自動的に取り消していません。② をもう一度押せます。';
function authErrorMessage(e) {
  switch (e?.code) {
    case 'scope-not-granted': return `drive.file の付与を確認できなかったため、トークンを採用せずローカルで破棄しました。${NOT_ADOPTED_TAIL}`;
    case 'extra-scopes-reported': return `応答に drive.file 以外のスコープが含まれていました。このトークンの実効権限は確認できないため、安全側で採用せず、ローカルで破棄しました(追加の権限が付与されたと断定するものではありません)。${NOT_ADOPTED_TAIL}`;
    case 'scope-unverifiable': return `スコープを確認できなかったため、トークンを採用せずローカルで破棄しました。${NOT_ADOPTED_TAIL}`;
    default: return `エラー: ${errText(e)}(もう一度 ② を押せます)`;
  }
}

function needP0(statusId) {
  if (state.p0Status === 'passed') return true;
  say(statusId, 'P0 が合格していないため Remote操作はできません。', 'ng');
  return false;
}

// ---------- P0 ----------
$('btn-p0').addEventListener('click', async () => {
  if (gate.busy) return;
  clearRemoteState();                       // a new P0 run starts from a clean LOCAL Remote state (no Google call)
  clearRemoteDisplay();
  state.p0Status = 'running'; opKind = 'p0'; refresh();
  const r = await gate.run(async (ctx) => {
    say('st-p0', 'P0を実行中…');
    const { environment, phase } = await runP0();
    if (!ctx.alive()) return;
    state.environment = environment; state.p0 = phase;
    state.p0Status = phase.status === 'passed' ? 'passed' : 'failed';
    renderGates($('gates-p0'), phase.requirements.map((q) => ({ id: q.id, pass: q.pass, required: q.required, note: q.note })));
    const st = phase.selfTest;
    $('out-p0').textContent = st.skipped ? '停止ロジックの自己テスト: 実行不可' :
      st.cases.map((c) => `${c.pass ? '合格' : '不合格'}  ${c.id}: 期待=${c.expectedCode} 観測=${c.observedCode} JS受信=${c.jsReceivedBytes}B cancel=${c.cancelResult} (合成データ)`).join('\n');
    say('st-p0', `P0: ${phase.status === 'passed' ? '合格' : '不合格'}`, phase.status === 'passed' ? 'ok' : 'ng');
  });
  if (r.status === 'error') { state.p0Status = 'failed'; say('st-p0', `エラー: ${errText(r.error)}`, 'ng'); }
  refresh();
});

// ---------- local fixture (optional) ----------
$('local-file').addEventListener('change', async () => {
  const f = $('local-file').files[0];
  state.fixture = null;
  if (!f) { say('st-local', ''); return; }
  if (f.size > MAX_LOCAL_HASH_BYTES) { say('st-local', `ファイルが大きすぎます(上限 ${MAX_LOCAL_HASH_BYTES / 1048576} MiB)。ハッシュ計算を行いません。`, 'ng'); return; }
  opKind = 'local';
  const r = await gate.run(async (ctx) => {
    say('st-local', 'ハッシュを計算中…');
    const buf = new Uint8Array(await f.arrayBuffer());
    const digest = await crypto.subtle.digest('SHA-256', buf);
    const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    const md5 = md5Hex(buf);
    if (!ctx.alive()) return;
    state.fixture = { sizeBytes: f.size, sha256, md5 };
    const same = f.size === STEP_B_REFERENCE_SIZE_BYTES;
    say('st-local', `サイズ ${f.size.toLocaleString()} bytes(Step B基準 ${STEP_B_REFERENCE_SIZE_BYTES.toLocaleString()}: ${same ? '一致' : '不一致=別素材として扱う'})\nSHA-256 ${sha256}`, same ? 'ok' : 'warn');
  });
  if (r.status === 'error') say('st-local', `エラー: ${errText(r.error)}`, 'ng');
});

// ---------- ① prepare: load Google SDKs (async is fine here; no popup) ----------
$('btn-prepare').addEventListener('click', async () => {
  if (!controls().prepare || !needP0('st-prep')) return;
  if (state.killSwitch.tripped) state.killSwitch = new KillSwitch();
  const clientId = $('client-id').value.trim();
  opKind = 'prepare';
  const r = await gate.run(async (ctx) => {
    say('st-prep', 'GoogleのSDKを読み込んでいます(ポップアップは開きません)…');
    const auth = await prepareAuth({ clientId });
    await preparePicker();
    if (!ctx.alive()) { auth.cancelPending('stale'); return; }
    state.auth = auth;
    say('st-prep', '準備完了。次に ② をクリックしてサインインしてください。', 'ok');
  });
  if (r.status === 'error') say('st-prep', `エラー: ${errText(r.error)}`, 'ng');
  refresh();
});

// ---------- ② sign-in: the token request is made DIRECTLY in this click handler ----------
$('btn-auth').addEventListener('click', () => {
  if (!controls().auth || !needP0('st-auth')) return;
  const tokenPromise = state.auth.request();   // synchronous call: nothing is awaited before it
  opKind = 'auth';
  gate.run(async (ctx) => {
    say('st-auth', 'Googleのサインイン画面を開いています…');
    const r = await tokenPromise;
    if (!adopt(ctx, r.accessToken)) return;   // stale (reset/cancel): not adopted, reference dropped locally, no Google call
    state.token = r.accessToken;
    state.authInfo = r.scopeCheck;            // what was checked (response scope list); the token's effective scope is NOT independently verified
    say('st-auth', 'サインイン済み(応答のスコープ一覧が drive.file のみであることを確認)。トークンはメモリのみで、保存・表示しません。', 'ok');
  }).then((r) => {
    if (r.status === 'error') say('st-auth', authErrorMessage(r.error), 'ng');
    refresh();
  });
});

// ---------- ③ Picker ----------
$('btn-pick').addEventListener('click', async () => {
  if (!controls().pick || !needP0('st-pick')) return;
  const accessToken = state.token;
  opKind = 'pick';
  const r = await gate.run(async (ctx) => {
    say('st-pick', 'Pickerを開いています…');
    const res = await pickFile({ accessToken, apiKey: $('api-key').value.trim(), appId: $('app-id').value.trim(), signal: ctx.signal });
    if (!ctx.alive()) return;
    if (res.status === 'picked') { state.fileId = res.fileId; say('st-pick', `ファイルを選択しました(alias: ${alias() || '未入力'})。IDは表示も保存もしません。`, 'ok'); }
    else say('st-pick', '選択されませんでした。');
  });
  if (r.status === 'error') say('st-pick', `エラー: ${errText(r.error)}(もう一度 ③ を押せます)`, 'ng');
  refresh();
});

// ---------- ④ P1 ----------
$('btn-p1').addEventListener('click', async () => {
  if (!controls().p1 || !needP0('st-p1')) return;
  if (state.killSwitch.tripped) state.killSwitch = new KillSwitch(); // manual re-run is an explicit person action
  const { token, fileId, fixture, killSwitch, tracker } = { token: state.token, fileId: state.fileId, fixture: state.fixture, killSwitch: state.killSwitch, tracker: state.tracker };
  opKind = 'p1';
  const r = await gate.run(async (ctx) => {
    say('st-p1', 'P1を実行中(小さなRange要求のみ)…');
    const phase = await runP1({ token, fileId, localFixture: fixture, killSwitch, tracker });
    if (!ctx.alive()) return;               // reset/cancel during the run: do not restore any result
    phase.auth = state.authInfo;
    state.p1 = phase;
    renderGates($('gates-p1'), phase.gates);
    const t = phase.totals;
    $('out-p1').textContent = [
      `status: ${phase.status}${phase.stopCode ? ` (${phase.stopCode})` : ''}`,
      phase.stopMessage ? sanitizeText(phase.stopMessage) : null,
      t ? `受信 ${t.totalReceivedBodyBytes} bytes / ファイル ${t.fileSizeBytes ?? '不明'} bytes(${t.fullFileFraction ?? '?'})` : null,
      phase.etagStatus ? `ETag: JS読み取り=${phase.etagStatus.readableFromJs} 安定性=${phase.etagStatus.stability}` : null,
      phase.metadata ? `同一性レベル: ${phase.metadata.identity.level}(M2のL2再利用: ${phase.metadata.l2ReuseInM2})` : null,
      phase.localComparison ? `ローカル照合: size=${phase.localComparison.size} sha256=${phase.localComparison.sha256} md5=${phase.localComparison.md5}` : null,
      'プリフライト(OPTIONS)はJavaScriptから観測できません。Windowsは DevTools > Network で確認してください。',
    ].filter(Boolean).join('\n');
    say('st-p1', `P1: ${{ passed: '合格', failed: '不合格', stopped: '停止', 'not-configured': '未設定' }[phase.status]}`, phase.status === 'passed' ? 'ok' : 'ng');
  });
  if (r.status === 'error') say('st-p1', `エラー: ${errText(r.error)}`, 'ng');
  refresh();
});

// ---------- report ----------
function currentReport() {
  if (!validateAlias(alias())) throw new Error('aliasを入力してください(1〜20文字。ファイル名やIDではなく短い呼び名)');
  if (!state.p0) throw new Error('先にP0を実行してください');
  const env = { ...state.environment, networkConditionLabel: $('net-label').value.trim().slice(0, 20) || 'unknown' };
  const phases = [state.p0, state.p1].filter(Boolean);
  return buildReport({
    alias: alias(), environment: env, phases, observedMaxHttp: state.tracker.max,
    fixture: { alias: alias(), localFile: state.fixture ? { sizeBytes: state.fixture.sizeBytes, sha256: state.fixture.sha256, md5Computed: true, sizeMatchesStepBReference: state.fixture.sizeBytes === STEP_B_REFERENCE_SIZE_BYTES } : null },
    lifecycle: { objectUrlsCreated: state.objectUrls.created, objectUrlsRevoked: state.objectUrls.revoked, probeDatabase: 'not-used-in-M1', persistedCredentials: false },
  });
}

$('btn-save').addEventListener('click', () => {
  try {
    const json = JSON.stringify(currentReport(), null, 2);
    $('out-json').textContent = json;
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    state.objectUrls.created += 1;
    const a = document.createElement('a');
    const d = new Date(); const p = (n) => String(n).padStart(2, '0');
    a.href = url; a.download = `cloud_media_cache_probe_m1_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => { URL.revokeObjectURL(url); state.objectUrls.revoked += 1; }, 30000);
    say('st-json', 'JSONを書き出しました(保存されない場合は「コピー」を使ってください)。', 'ok');
  } catch (e) { say('st-json', `保存できません: ${errText(e)}`, 'ng'); }
});

$('btn-copy').addEventListener('click', async () => {
  try {
    const json = JSON.stringify(currentReport(), null, 2);
    $('out-json').textContent = json;
    await navigator.clipboard.writeText(json);
    say('st-json', 'JSONをコピーしました。', 'ok');
  } catch (e) { say('st-json', `コピーできません(下の表示から手動でコピーしてください): ${errText(e)}`, 'warn'); }
});

// ---------- cancel current operation / reset ----------
$('btn-cancel-op').addEventListener('click', () => {
  if (!gate.busy) return;
  gate.reset();                              // frees busy, aborts the Picker, marks the operation stale
  state.auth?.cancelPending('cancelled');    // a pending sign-in is dropped; a token that still arrives is ignored (not adopted)
  if (opKind === 'p1') state.killSwitch.trip('user-cancel');   // stops any in-flight Range request
  restoreP0Status();
  for (const id of ['st-prep', 'st-auth', 'st-pick', 'st-p1']) if ($(id).textContent.includes('…')) say(id, '中止しました。');
  refresh();
});

$('btn-reset').addEventListener('click', () => {
  gate.reset();                              // 1) invalidate everything in flight (generation++), release busy
  state.killSwitch.trip('user-reset');       // 2) stop Range requests
  restoreP0Status();
  clearRemoteState();                        // 3) LOCAL ONLY: cancel pending sign-in, drop token/file references (no Google call)
  clearRemoteDisplay();
  state.fixture = null; $('local-file').value = ''; say('st-local', '');
  for (const id of ['client-id', 'api-key', 'app-id']) $(id).value = '';
  say('st-auth', 'ローカルのトークン参照・ファイル選択・入力した設定値を破棄しました。Google側の許可は取り消していません。');
  refresh();
});

// Changing the Client ID invalidates a prepared token client.
$('client-id').addEventListener('input', () => {
  if (state.auth && !state.token) { state.auth.cancelPending('client-id-changed'); state.auth = null; say('st-prep', 'Client IDが変更されました。① をやり直してください。', 'warn'); }
  refresh();
});
for (const id of ['api-key', 'app-id', 'alias']) $(id).addEventListener('input', refresh);
refresh();
