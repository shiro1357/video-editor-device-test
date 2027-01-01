// 編集の一覧（VS-33、D-085）: 名前を付けた編集を何本も端末に持つための、しまう仕組み。DOM に触らない。
//
// しまい方: 今の枠（current・previous）は動かさず形も変えない。同じ入れ物に鍵を足す（データベースの版は上げない）。
//   edit:<projectId>   一覧の 1 本。形は枠と同じ { saveToken, doc }
//   meta:<projectId>   一覧を本文を読まずに出すための要約。edit: と必ず一緒に書く
//   broken:<印>        上書きする所にあった、読めない中身（消さずに移す。一覧に「読めない編集」として出る）
//   library:lineage    current・previous が、一覧のどの版の続きか
// 決まり:
// - 1 つの操作は、1 つの readwrite トランザクション。途中で止まれば、始める前のまま。失敗は例外にせず status で返す。
// - 同じ projectId は 1 本。続きだと確かめられない違う中身は、黙って上書きせず 'differs' を返す（resolve か as で選ぶ）。
// - 開く・名前を変える・写し・消すは、始めに「今の枠の saveToken」を受け取り、違っていれば conflict。
//
// 画面につなぐ側が守る順番:
//   1) 入力中の文を入れ、自動保存を書き終える（saver.flush()。false なら切り替えない）
//   2) keep() で今の枠を一覧へ写す → list() で出す（keep の differs は、利用者に選んでもらう）
//   3) 開くときは peek() で中身を読み、動画がそろうか確かめてから（prepareOpen）、編集画面を片付ける（saver.stop）
//   4) open() / start() が 'ok' のときだけ、返った token・doc で編集画面を開く（'ok' でなければ、元の編集を開き直す）
//   resolve・rename で今の編集が変わったとき（返った current が true）も、返った token・project で開き直す。
//   remove で今の編集を消すときは、先に編集画面を片付ける（開いたままだと、自動保存がぶつかる）。
import { BROKEN_PREFIX, CURRENT, EDIT_PREFIX, LINEAGE_KEY, LIST_FORMAT, META_PREFIX, NAME_LIMIT, PREVIOUS } from './constants.js';
import { buildDoc, slotOk, tokenOf } from './record.js';

const BAD_NAME = /[\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;
const COPY_SUFFIX = ' の写し';
const ANCESTORS_MAX = 64, BASES_MAX = 16;

/** 名前として使える形にする（前後の空白を取る）。空・長すぎる・制御文字や表示の向きを変える文字があれば null。 @param {unknown} name @returns {string|null} */
export function cleanName(name) {
  if (typeof name !== 'string') return null;
  const s = name.trim();
  return s !== '' && [...s].length <= NAME_LIMIT && !BAD_NAME.test(s) ? s : null;
}
/** 写しの名前（上限に収まるように、元の名前を削る）。 @param {string} name */
const copyName = name => cleanName([...name].slice(0, NAME_LIMIT - [...COPY_SUFFIX].length).join('') + COPY_SUFFIX) || '編集' + COPY_SUFFIX;

/** 要約に入れる、長さと場面の数（主の映像トラック）。 @param {any} project */
function measure(project) {
  const seq = project.sequences.find((/** @type {any} */ s) => s.id === project.activeSequenceId);
  const track = seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId) || seq.videoTracks[0];
  const clips = track ? track.clips : [];
  return { durationUs: clips.reduce((/** @type {number} */ m, /** @type {any} */ c) => Math.max(m, c.timelineEndUs), 0), sceneCount: clips.length };
}
const unique = (/** @type {string[]} */ list, /** @type {number} */ max) => [...new Set(list)].slice(0, max);
const metaOk = (/** @type {any} */ m, /** @type {string} */ id) => !!m && m.format === LIST_FORMAT && m.projectId === id && typeof m.name === 'string' && typeof m.savedAt === 'string'
  && Number.isSafeInteger(m.durationUs) && Number.isSafeInteger(m.sceneCount) && typeof m.token === 'string' && Array.isArray(m.ancestors);
const metaFor = (/** @type {any} */ rec, /** @type {string[]} */ ancestors) => ({ format: LIST_FORMAT, projectId: rec.doc.project.projectId, name: rec.doc.project.name, savedAt: rec.doc.savedAt, ...measure(rec.doc.project), token: rec.saveToken, ancestors });
const pidOf = (/** @type {any} */ raw) => (slotOk(raw) ? raw.doc.project.projectId : null);
const sameContent = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a.doc.project) === JSON.stringify(b.doc.project);
const basesOf = (/** @type {any} */ lineage, /** @type {string} */ token) => ((lineage && Array.isArray(lineage.items) && lineage.items.find((/** @type {any} */ x) => x.token === token)) || { bases: [] }).bases;

/**
 * 枠の中身 s は、一覧の版（e と要約 m）に対してどれか。
 * same: 同じ。newer: s はその続き。older: s はその前の版（一覧に新しい方がある）。differs: どちらとも言えない（分かれた）。
 * @param {any} s @param {any} e @param {any} m @param {any} lineage @returns {'same'|'newer'|'older'|'differs'}
 */
function relation(s, e, m, lineage) {
  if (s.saveToken === e.saveToken || sameContent(s, e)) return 'same';
  if (basesOf(lineage, s.saveToken).includes(e.saveToken)) return 'newer';
  return m && Array.isArray(m.ancestors) && m.ancestors.includes(s.saveToken) ? 'older' : 'differs';
}

/** トランザクションの中の下書き: 読みは、書く予定の値を先に見る。 @param {Record<string, any>} v */
function draft(v) {
  /** @type {Record<string, any>} */ const puts = {};
  const t = {
    puts,
    get: (/** @type {string} */ k) => (k in puts ? puts[k] : v[k]),
    set: (/** @type {string} */ k, /** @type {any} */ x) => { puts[k] = x; },
    /** 一覧の 1 本を書く（要約も一緒に）。 @param {any} rec @param {string[]} [older] この版より前の saveToken */
    entry(rec, older = []) {
      const id = rec.doc.project.projectId;
      t.set(EDIT_PREFIX + id, rec);
      t.set(META_PREFIX + id, metaFor(rec, unique(older.filter(x => x !== rec.saveToken), ANCESTORS_MAX)));
    },
    /** 枠の中身 token が、一覧の版 token（と also）の続きだと控える。 @param {string} token @param {string[]} [also] */
    mark(token, also = []) {
      const l = t.get(LINEAGE_KEY), items = l && Array.isArray(l.items) ? l.items : [];
      t.set(LINEAGE_KEY, { items: [...items.filter((/** @type {any} */ x) => x.token !== token), { token, bases: unique([token, ...also, ...basesOf(l, token)], BASES_MAX) }] });
    },
    /** 一覧の版を、rec で置き換える（前の版の印を引き継ぐ）。 @param {any} rec @param {string[]} [also] */
    over(rec, also = []) {
      const id = rec.doc.project.projectId, e = t.get(EDIT_PREFIX + id), m = t.get(META_PREFIX + id);
      t.entry(rec, [...also, ...(e ? [tokenOf(e) || ''] : []), ...(m && Array.isArray(m.ancestors) ? m.ancestors : [])]);
    }
  };
  return t;
}

/**
 * @param {{backend: any, now?: () => number, newToken: () => string, newId: () => string,
 *   otherScreen: () => Promise<boolean>, pickUp?: () => Promise<string>}} o
 *   otherScreen: この画面のほかに、編集を開いている画面があるか（stored-media.js の editingElsewhere）。
 *   pickUp: 閉じる直前の控えを枠へ戻す（last-edit.js の pickUpLastEdit）。戻せていない間は、切り替えない。
 */
export function createEditLibrary(o) {
  if (typeof o.otherScreen !== 'function') throw new TypeError('otherScreen が要る');
  const now = o.now || (() => Date.now());

  const failure = (/** @type {any} */ e) => ({ status: e && (e.name === 'QuotaExceededError' || e.code === 22) ? 'quota-exceeded' : e && e.name === 'IdbUnsupported' ? 'unsupported' : 'write-failed' });
  const readFailure = (/** @type {any} */ e) => ({ status: e && e.name === 'IdbUnsupported' ? 'unsupported' : 'read-failed' });

  /**
   * 枠と、ids の一覧の版を読み、fn で決めて、まとめて書く。fn が status 'ok' 以外を返したら、何も書かない。
   * @param {{ids?: string[], expectedToken?: string|null, guard?: boolean}} i guard: ほかの画面・閉じる直前の控えを確かめる
   * @param {(t: ReturnType<typeof draft>) => any} fn
   * @returns {Promise<any>}
   */
  async function transact(i, fn) {
    if (i.guard) {
      let other = true;
      try { other = await o.otherScreen(); } catch (_) { /* 分からなければ、ある側にする */ }
      if (other) return { status: 'other-screen' };
      if (o.pickUp) {
        let p = 'failed';
        try { p = await o.pickUp(); } catch (_) { /* 失敗 */ }
        if (p === 'failed' || p === 'waiting') return { status: 'pending-edit' };
      }
    }
    let seen;
    try { seen = (await o.backend.scan({ keys: [CURRENT, PREVIOUS] })).get; } catch (e) { return readFailure(e); }
    const ids = [...new Set([pidOf(seen[CURRENT]), pidOf(seen[PREVIOUS]), ...(i.ids || [])].filter(x => typeof x === 'string'))];
    const keys = [CURRENT, PREVIOUS, LINEAGE_KEY, ...ids.flatMap(id => [EDIT_PREFIX + id, META_PREFIX + id])];
    try {
      return await o.backend.updateSlots(keys, (/** @type {any} */ v) => {
        // 読んだあとに枠が変わっていたら、何もしない（読んでいない版の鍵に触らないためでもある）
        if (tokenOf(v[CURRENT]) !== tokenOf(seen[CURRENT]) || tokenOf(v[PREVIOUS]) !== tokenOf(seen[PREVIOUS])
          || (i.expectedToken !== undefined && tokenOf(v[CURRENT]) !== i.expectedToken)) return { result: { status: 'conflict' } };
        const t = draft(v), result = fn(t);
        if (result.status !== 'ok') return { result };
        // 控えは、枠に残っている版の分だけにする
        if (LINEAGE_KEY in t.puts) {
          const held = [tokenOf(t.get(CURRENT)), tokenOf(t.get(PREVIOUS))];
          t.set(LINEAGE_KEY, { items: t.puts[LINEAGE_KEY].items.filter((/** @type {any} */ x) => held.includes(x.token)) });
        }
        return { puts: t.puts, result };
      });
    } catch (e) { return failure(e); }
  }

  /** 枠の中身を一覧に残す（読めるものだけ）。残せない（分かれている）なら false。 @param {ReturnType<typeof draft>} t @param {any} s */
  function preserve(t, s) {
    const id = pidOf(s);
    if (id === null) return true;
    const e = t.get(EDIT_PREFIX + id), m = t.get(META_PREFIX + id);
    if (e === undefined || !slotOk(e)) {
      if (e !== undefined) t.set(BROKEN_PREFIX + o.newToken(), e);
      t.entry(s, basesOf(t.get(LINEAGE_KEY), s.saveToken));
      t.mark(s.saveToken);
      return true;
    }
    const rel = relation(s, e, m, t.get(LINEAGE_KEY));
    if (rel === 'differs') return false;
    if (rel === 'newer') { t.over(s, basesOf(t.get(LINEAGE_KEY), s.saveToken)); t.mark(s.saveToken); } else if (!metaOk(m, id)) t.entry(e);
    // 中身が同じだけのとき（ファイルから開き直した等）も控える。控えないと、次の保存が「分かれた」に見える
    if (rel === 'same' && !basesOf(t.get(LINEAGE_KEY), s.saveToken).includes(e.saveToken)) t.mark(s.saveToken, [e.saveToken]);
    return true;
  }

  /** rec を今の編集にする（前の今の編集は 1 つ前へ）。 @param {ReturnType<typeof draft>} t @param {any} rec */
  function makeCurrent(t, rec) {
    const c = t.get(CURRENT), p = t.get(PREVIOUS);
    if (c !== undefined && slotOk(c) && c.doc.project.projectId === rec.doc.project.projectId && (c.saveToken === rec.saveToken || sameContent(c, rec)))
      return { status: 'ok', token: c.saveToken, doc: c.doc, switched: false };
    if (tokenOf(c) !== null) {
      // 1 つ前は上書きされる。先に一覧へ残す。読めない中身は、別の鍵へ移す
      if (tokenOf(p) !== null) {
        if (!slotOk(p)) t.set(BROKEN_PREFIX + o.newToken(), p);
        else if (!preserve(t, p)) return { status: 'differs', where: 'previous' };
      }
      t.set(PREVIOUS, c);
    }
    t.set(CURRENT, rec);
    t.mark(rec.saveToken);
    return { status: 'ok', token: rec.saveToken, doc: rec.doc, switched: true };
  }

  /**
   * id の「いちばん新しい中身」。今の編集がその続きならそちら。1 つ前にだけある続きも、先に一覧へ写す。
   * @param {ReturnType<typeof draft>} t @param {string} id
   * @returns {{status: 'ok', rec: any, current: boolean} | {status: 'not-found'|'unreadable'|'differs', where?: string}}
   */
  function live(t, id) {
    const c = t.get(CURRENT);
    for (const slot of [CURRENT, PREVIOUS]) if (pidOf(t.get(slot)) === id && !preserve(t, t.get(slot))) return { status: 'differs', where: slot };
    const e = t.get(EDIT_PREFIX + id);
    if (e === undefined) return { status: 'not-found' };
    if (!slotOk(e)) return { status: 'unreadable' };
    const current = pidOf(c) === id && (c.saveToken === e.saveToken || sameContent(c, e));
    return { status: 'ok', rec: current ? c : e, current };
  }

  /** project を、新しい projectId と名前を持つ記録にする。 @param {any} project @param {string} id @param {string} name */
  const recordFor = (project, id, name) => {
    const doc = buildDoc({ ...project, projectId: id, name }, now());
    return doc ? { saveToken: o.newToken(), doc } : null;
  };

  return {
    /**
     * 一覧（本文は、今の編集の 1 本しか読まない）。新しい順。
     * open: 今の編集。unreadable: 読めない（key を remove に渡して消せる）。differs: 今の枠に、この 1 本と分かれた中身がある。
     * @returns {Promise<{status: 'ok', token: string|null, items: any[]} | {status: 'read-failed'|'unsupported'}>}
     */
    async list() {
      let r;
      try { r = await o.backend.scan({ keys: [CURRENT, LINEAGE_KEY], values: [META_PREFIX], names: [EDIT_PREFIX, BROKEN_PREFIX] }); } catch (e) { return /** @type {any} */ (readFailure(e)); }
      const c = r.get[CURRENT];
      /** @type {Map<string, any>} */ const items = new Map();
      /** @type {any[]} */ const broken = [];
      for (const key of r.names) {
        if (key.startsWith(BROKEN_PREFIX)) { broken.push({ key, projectId: null, unreadable: true, open: false }); continue; }
        const id = key.slice(EDIT_PREFIX.length), m = r.values[META_PREFIX + id];
        items.set(id, metaOk(m, id) ? { key, projectId: id, name: m.name, savedAt: m.savedAt, durationUs: m.durationUs, sceneCount: m.sceneCount, token: m.token, open: false }
          : { key, projectId: id, unreadable: true, open: false });
      }
      const id = pidOf(c);
      if (id !== null) {
        const item = items.get(id), m = r.values[META_PREFIX + id];
        const mine = { key: EDIT_PREFIX + id, projectId: id, name: c.doc.project.name, savedAt: c.doc.savedAt, ...measure(c.doc.project), token: c.saveToken, open: true };
        if (!item) items.set(id, mine);
        else if (!item.unreadable) {
          if (c.saveToken === m.token || basesOf(r.get[LINEAGE_KEY], c.saveToken).includes(m.token)) items.set(id, { ...mine, token: m.token });
          else items.set(id, { ...item, open: true, ...(m.ancestors.includes(c.saveToken) ? {} : { differs: true }) });
        }
      }
      return { status: 'ok', token: tokenOf(c), items: [...[...items.values()].sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || ''))), ...broken] };
    },

    /** 一覧の 1 本の中身（開く前に、動画がそろうかを確かめるため）。 @param {string} projectId */
    async peek(projectId) {
      let raw;
      try { raw = (await o.backend.scan({ keys: [EDIT_PREFIX + projectId] })).get[EDIT_PREFIX + projectId]; } catch (e) { return /** @type {any} */ (readFailure(e)); }
      if (raw === undefined) return { status: /** @type {const} */ ('not-found') };
      return slotOk(raw) ? { status: /** @type {const} */ ('ok'), token: raw.saveToken, doc: raw.doc } : { status: /** @type {const} */ ('unreadable') };
    },

    /**
     * 一覧へ写す: 今の編集と 1 つ前を一覧に残す（枠は変えない）。初めて一覧を出すときも、これを呼ぶ。
     * differs: 一覧の中身と分かれていて写さなかった枠。unreadable: 読めない枠。
     * @returns {Promise<{status: string, differs?: string[], unreadable?: string[]}>}
     */
    keep() {
      return transact({}, t => {
        /** @type {string[]} */ const differs = [], unreadable = [];
        for (const slot of [CURRENT, PREVIOUS]) {
          const s = t.get(slot);
          if (tokenOf(s) === null) continue;
          if (!slotOk(s)) unreadable.push(slot);
          else if (!preserve(t, s)) differs.push(slot);
        }
        return { status: 'ok', differs, unreadable };
      });
    },

    /**
     * 今の枠を動かす（前の今の編集を 1 つ前へ移す）直前に呼ぶ: 読めない 1 つ前は上書きで消えるので、先に別の鍵へ移す（VS-38）。
     * 一覧を通さない枠の操作（edit-store の replace）は、読めない中身をそのまま上書きするため。
     * @returns {Promise<{status: string}>}
     */
    salvage() {
      return transact({}, t => {
        const p = t.get(PREVIOUS);
        if (tokenOf(p) !== null && !slotOk(p)) { t.set(BROKEN_PREFIX + o.newToken(), p); t.set(PREVIOUS, undefined); }
        return { status: 'ok' };
      });
    },

    /**
     * 分かれた枠の中身を、どうするか決める。copy: 別の 1 本にする（一覧の中身はそのまま。どちらも残る）。replace: 一覧の中身を、枠の中身で置き換える。
     * @param {{slot: 'current'|'previous', as: 'copy'|'replace', expectedToken: string|null}} i
     */
    resolve(i) {
      const id = o.newId();
      return transact({ ids: [id], expectedToken: i.expectedToken, guard: true }, t => {
        const s = t.get(i.slot);
        if (!slotOk(s)) return { status: 'not-found' };
        if (i.as === 'replace') { t.over(s); t.mark(s.saveToken); return { status: 'ok', token: s.saveToken, project: s.doc.project, current: i.slot === CURRENT }; }
        if (i.as !== 'copy') return { status: 'invalid-input' };
        const rec = recordFor(s.doc.project, id, copyName(s.doc.project.name));
        if (!rec) return { status: 'invalid-input' };
        t.entry(rec); t.set(i.slot, rec); t.mark(rec.saveToken);
        return { status: 'ok', token: rec.saveToken, project: rec.doc.project, current: i.slot === CURRENT, from: s.doc.project.projectId };
      });
    },

    /**
     * 開く: 一覧の 1 本を今の編集にする。前の今の編集は一覧に写してから 1 つ前へ。
     * @param {{projectId: string, expectedToken: string|null, entryToken?: string}} i entryToken: peek の token（中身が変わっていたら conflict）
     * @returns {Promise<any>} ok なら { token, doc, switched }
     */
    open(i) {
      return transact({ ids: [i.projectId], expectedToken: i.expectedToken, guard: true }, t => {
        const c = t.get(CURRENT);
        if (slotOk(c) && !preserve(t, c)) return { status: 'differs', where: 'current' };
        const e = t.get(EDIT_PREFIX + i.projectId);
        if (e === undefined) return { status: 'not-found' };
        if (!slotOk(e)) return { status: 'unreadable' };
        if (i.entryToken !== undefined && e.saveToken !== i.entryToken) return { status: 'conflict' };
        return makeCurrent(t, e);
      });
    },

    /**
     * 新しい中身（新しく作る・ファイル・ドライブ）を今の編集にし、一覧にも入れる。
     * 同じ projectId で中身の違う 1 本があれば differs（where: 'incoming'）。as で選ぶ: copy = 別の 1 本にする。replace = 一覧の中身を置き換える。
     * @param {{project: any, expectedToken: string|null, as?: 'copy'|'replace'}} i @returns {Promise<any>} ok なら { token, doc, switched }
     */
    start(i) {
      const doc = buildDoc(i.project, now());
      if (!doc) return Promise.resolve({ status: 'invalid-input' });
      const id = o.newId(), own = doc.project.projectId;
      return transact({ ids: [own, id], expectedToken: i.expectedToken, guard: true }, t => {
        // 同じ projectId の枠は、先に一覧へ写す（写していない中身を、知らずに上書きしないように）
        for (const slot of [CURRENT, PREVIOUS]) {
          const s = t.get(slot);
          if (slotOk(s) && (slot === CURRENT || pidOf(s) === own) && !preserve(t, s)) return { status: 'differs', where: slot };
        }
        const e = t.get(EDIT_PREFIX + own);
        let rec = { saveToken: o.newToken(), doc };
        if (e !== undefined && slotOk(e) && sameContent(e, rec)) rec = e;
        else if (e !== undefined && i.as === 'copy') {
          const c = recordFor(doc.project, id, copyName(doc.project.name));
          if (!c) return { status: 'invalid-input' };
          rec = c; t.entry(rec);
        } else if (e !== undefined && i.as !== 'replace') return { status: 'differs', where: 'incoming' };
        else {
          if (e !== undefined && !slotOk(e)) t.set(BROKEN_PREFIX + o.newToken(), e);
          t.over(rec);
        }
        return makeCurrent(t, rec);
      });
    },

    /**
     * 一覧にだけ入れる（今の編集は変えない）。ドライブから受け取った編集用。
     * expected: 置き換える 1 本の token。null は「まだ無いときだけ足す」。今の編集と同じものは current（触らない）。
     * @param {{project: any, savedAtMs: number, expected: string|null}} i @returns {Promise<{status: string}>}
     */
    put(i) {
      const doc = buildDoc(i.project, i.savedAtMs);
      if (!doc) return Promise.resolve({ status: 'invalid-input' });
      const id = doc.project.projectId;
      return transact({ ids: [id] }, t => {
        if (pidOf(t.get(CURRENT)) === id) return { status: 'current' };
        const p = t.get(PREVIOUS);
        if (pidOf(p) === id && !preserve(t, p)) return { status: 'differs' };
        const e = t.get(EDIT_PREFIX + id);
        if (i.expected === null ? e !== undefined : !e || e.saveToken !== i.expected) return { status: 'conflict' };
        t.over({ saveToken: o.newToken(), doc });
        return { status: 'ok' };
      });
    },

    /**
     * 名前を変える。今の編集なら、今の枠も一緒に変える（返る current が true。開いている画面は、返った token・project で開き直す）。
     * @param {{projectId: string, name: string, expectedToken: string|null}} i @returns {Promise<any>}
     */
    rename(i) {
      const name = cleanName(i.name);
      if (name === null) return Promise.resolve({ status: 'invalid-name' });
      return transact({ ids: [i.projectId], expectedToken: i.expectedToken, guard: true }, t => {
        const r = live(t, i.projectId);
        if (r.status !== 'ok') return r;
        const project = r.rec.doc.project;
        if (project.name === name) return { status: 'ok', token: r.rec.saveToken, project, current: r.current };
        const doc = buildDoc({ ...project, name, revision: project.revision + 1 }, now());
        if (!doc) return { status: 'invalid-input' };
        const rec = { saveToken: o.newToken(), doc };
        t.over(rec, [r.rec.saveToken]);
        if (r.current) { t.set(CURRENT, rec); t.mark(rec.saveToken); }
        return { status: 'ok', token: rec.saveToken, project: doc.project, current: r.current };
      });
    },

    /** 写しを作る（今の編集は変えない）。 @param {{projectId: string, name?: string}} i @returns {Promise<any>} ok なら { projectId } */
    duplicate(i) {
      const name = i.name === undefined ? undefined : cleanName(i.name);
      if (name === null) return Promise.resolve({ status: 'invalid-name' });
      const id = o.newId();
      return transact({ ids: [i.projectId, id], guard: true }, t => {
        const r = live(t, i.projectId);
        if (r.status !== 'ok') return r;
        const rec = recordFor(r.rec.doc.project, id, name ?? copyName(r.rec.doc.project.name));
        if (!rec) return { status: 'invalid-input' };
        t.entry(rec);
        return { status: 'ok', projectId: id };
      });
    },

    /**
     * 消す（取り戻せない。画面では 2 回押してもらう）。一覧の 1 本と、同じ編集が入っている枠を消す。動画は消さない。
     * force が要るとき: 読めない 1 本を消す（unreadable が返る）、枠に分かれた中身がある（differs が返る。それも消える）。
     * key は list の項目の key（読めない中身 broken: も消せる）。
     * @param {{key: string, expectedToken: string|null, force?: boolean}} i @returns {Promise<any>} ok なら { current: 今の枠も消したか }
     */
    async remove(i) {
      const broken = i.key.startsWith(BROKEN_PREFIX);
      if (!broken && !i.key.startsWith(EDIT_PREFIX)) return { status: 'invalid-input' };
      if (broken) {
        if (!i.force) return { status: 'unreadable' };
        try { await o.backend.updateSlots([i.key], () => ({ puts: { [i.key]: undefined }, result: null })); return { status: 'ok', current: false }; } catch (e) { return failure(e); }
      }
      const id = i.key.slice(EDIT_PREFIX.length);
      return transact({ ids: [id], expectedToken: i.expectedToken, guard: true }, t => {
        const e = t.get(i.key), m = t.get(META_PREFIX + id);
        const held = [CURRENT, PREVIOUS].filter(slot => pidOf(t.get(slot)) === id);
        if (e === undefined && !held.length) return { status: 'not-found' };
        if (!i.force) {
          if (e !== undefined && !slotOk(e)) return { status: 'unreadable' };
          const split = held.find(slot => e !== undefined && relation(t.get(slot), e, m, t.get(LINEAGE_KEY)) === 'differs');
          // 1 つだけの「続き」は消す対象そのもの。分かれた中身は、黙って消さない
          if (split) return { status: 'differs', where: split };
          // 一覧にまだ無い編集で、2 つの枠の中身が違う
          if (e === undefined && held.length === 2 && !sameContent(t.get(CURRENT), t.get(PREVIOUS))) return { status: 'differs', where: PREVIOUS };
        }
        for (const k of [i.key, META_PREFIX + id, ...held]) t.set(k, undefined);
        return { status: 'ok', current: held.includes(CURRENT) };
      });
    }
  };
}
