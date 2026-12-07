// Which controls are enabled. Pure function of the UI state so that the P0 gate is testable.
//
// Remote operations (prepare / sign-in / Picker / P1) require P0 to have PASSED.
// While P0 is not run, running, or failed, none of them can be started.
export function computeControls(s) {
  const remoteAllowed = s.p0Status === 'passed' && !s.busy;
  return {
    p0: !s.busy,
    prepare: remoteAllowed && s.hasClientId && !s.authReady && !s.token,
    auth: remoteAllowed && s.authReady && !s.token,
    pick: remoteAllowed && !!s.token && s.hasApiKey && s.hasAppId,
    p1: remoteAllowed && !!s.token && s.hasFile && s.aliasOk,
    save: !s.busy && s.p0Ran && s.aliasOk,
    copy: !s.busy && s.p0Ran && s.aliasOk,
    reset: true, // always available, also while an operation is in flight
  };
}

export function remoteGateMessage(s) {
  if (s.p0Status === 'passed') return 'P0 合格: Remote操作(①〜④)を実行できます。';
  if (s.p0Status === 'running') return 'P0 実行中: Remote操作は待機中です。';
  if (s.p0Status === 'failed') return 'P0 不合格: Remote操作(①〜④)は無効です。環境を確認して P0 をやり直してください。';
  return 'P0 未実行: 先に P0 を実行してください。合格するまで Remote操作(①〜④)は押せません。';
}
