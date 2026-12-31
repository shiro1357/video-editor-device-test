// プロフィール（端末内のデータの分け）とアカウントの結びつき。DOM に触らない。
// 形: { active: ns, profiles: [{ ns, identities: [{provider, subject, label}] }] }
//   ns '' は、今までの端末内のデータ。初めてログインしたアカウントが、そのまま引き継ぐ。
// identities は配列: あとでサイトのアカウントや他のサービスを、同じプロフィールに足せる（provider を増やすだけ）。
/** @typedef {{provider: string, subject: string, label: string}} Identity */
/** @typedef {{ns: string, identities: Identity[]}} Profile */

const same = (/** @type {Identity} */ a, /** @type {Identity} */ b) => a.provider === b.provider && a.subject === b.subject;

/** @param {{ns: string, read: () => any, write: (r: any) => void}} scope @param {{newNs: () => string}} o */
export function createProfiles(scope, o) {
  /** 今の控え。今開いているプロフィールと初めのもの（''）は、必ず入れる。 @returns {{active: string, profiles: Profile[]}} */
  function read() {
    const r = scope.read();
    const profiles = r.profiles.filter((/** @type {any} */ p) => p && typeof p.ns === 'string' && Array.isArray(p.identities));
    for (const ns of ['', scope.ns]) if (!profiles.some((/** @type {Profile} */ p) => p.ns === ns)) profiles.push({ ns, identities: [] });
    return { active: typeof r.active === 'string' ? r.active : '', profiles };
  }
  const find = (/** @type {Profile[]} */ list, /** @type {Identity} */ id) => list.find(p => p.identities.some(x => same(x, id)));
  return {
    list: () => read().profiles,
    current: () => /** @type {Profile} */ (read().profiles.find(p => p.ns === scope.ns)),
    /**
     * このページでのログインを受け付けてよいか。まだ何も結びついていないプロフィールは、ここで結びつける。
     * other: このアカウントは別のプロフィールのもの、または今のプロフィールは別のアカウントのもの（受け付けない）。
     * @param {Identity} id @returns {'ok'|'other'}
     */
    admit(id) {
      const r = read(), mine = /** @type {Profile} */ (r.profiles.find(p => p.ns === scope.ns)), owner = find(r.profiles, id);
      if (owner && owner !== mine) return 'other';
      const at = mine.identities.findIndex(x => x.provider === id.provider);
      if (at >= 0 && !same(mine.identities[at], id)) return 'other';
      if (at >= 0) mine.identities[at] = id; else mine.identities.push(id);
      scope.write({ active: r.active, profiles: r.profiles });
      return 'ok';
    },
    /**
     * このアカウントのプロフィールに切り替える。無ければ作る（今のプロフィールが未紐付けなら、今のものを使う）。
     * @param {Identity} id @returns {boolean} true なら読み直しが要る
     */
    use(id) {
      const r = read(), mine = /** @type {Profile} */ (r.profiles.find(p => p.ns === scope.ns));
      let target = find(r.profiles, id);
      if (!target && !mine.identities.length) target = mine;
      if (!target) { target = { ns: o.newNs(), identities: [] }; r.profiles.push(target); }
      target.identities = [...target.identities.filter(x => x.provider !== id.provider), id];
      scope.write({ active: target.ns, profiles: r.profiles });
      return target.ns !== scope.ns;
    },
    /** 端末にあるプロフィールへ切り替える。 @param {string} ns @returns {boolean} */
    select(ns) {
      const r = read();
      if (!r.profiles.some(p => p.ns === ns)) return false;
      scope.write({ active: ns, profiles: r.profiles });
      return ns !== scope.ns;
    },
    /** 今のプロフィールの紐付けを外す（データは残る）。 */
    unlink() {
      const r = read();
      for (const p of r.profiles) if (p.ns === scope.ns) p.identities = [];
      scope.write({ active: r.active, profiles: r.profiles });
    }
  };
}
