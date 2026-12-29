// 別の端末の内容（ドライブから読んだ編集）を受け取る（VS-61）。DOM に触らず、通信もしない。editor/slots-open.js から呼ぶ（VS-66-share。経緯は docs/design/sharing-plan.md）。
// 今の画面は枠を直接入れ替える（edit-store の replace）ので、端末の編集の一覧が、受け取るたびに「分かれている」になる。
// ここでは、この端末の写しが「最後にドライブと合わせた中身のまま」だと確かめられたときだけ、一覧の 1 本も新しい中身に置き換える。
// 確かめられないときは、何も書かず differs を返す（library.start のまま。呼ぶ側が、写し copy か置き換え replace かを利用者に選んでもらう）。

/**
 * この端末の編集が、最後にドライブと合わせた中身から変わっていないか。cloud-control.js の控えの見方と同じ。
 * @param {{project: any, record: {link: {fingerprint: string|null}, sent: {savedAtMs: number, timelineUs: number}|null}|null,
 *   buildText: (project: any, savedAtMs: number, timelineUs: number) => string|null, md5: (s: string) => string}} i
 */
export function isUnchangedSinceSync(i) {
  const r = i.record;
  if (!r || !r.sent || !r.link.fingerprint) return false;
  const text = i.buildText(i.project, r.sent.savedAtMs, r.sent.timelineUs);
  return text !== null && i.md5(text) === r.link.fingerprint;
}

/**
 * ドライブから読んだ編集を、この端末の「今の編集」にする。前の今の編集は「1 つ前」に残る。
 * @param {{library: any, store: any, project: any, expectedToken: string|null, record: any,
 *   buildText: (project: any, savedAtMs: number, timelineUs: number) => string|null, md5: (s: string) => string, as?: 'copy'|'replace'}} i
 *   record: cloud-settings.js の link(projectId)。as: differs のあとで利用者が選んだもの。
 * @returns {Promise<any>} library.start の返り値（ok なら { token, doc, switched }）。端末の写しが読めなければ、その status。
 */
export async function receiveFromDrive(i) {
  const id = i.project.projectId;
  let as = i.as;
  if (as === undefined) {
    // この端末にある、同じ編集の写し（今の編集・1 つ前・一覧）。いちばん新しいものが、最後に合わせた中身のままのときだけ置き換える
    /** @type {any[]} */ const copies = [];
    for (const slot of ['current', 'previous']) {
      const r = await i.store.load(slot);
      if (r.status === 'ok' && r.doc.project.projectId === id) copies.push(r.doc);
    }
    const peek = await i.library.peek(id);
    if (peek.status === 'ok') copies.push(peek.doc);
    else if (peek.status !== 'not-found' && peek.status !== 'unreadable') return { status: peek.status };
    const newest = copies.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt))[0];
    if (newest && isUnchangedSinceSync({ project: newest.project, record: i.record, buildText: i.buildText, md5: i.md5 })) as = 'replace';
  }
  return i.library.start({ project: i.project, expectedToken: i.expectedToken, ...(as ? { as } : {}) });
}
