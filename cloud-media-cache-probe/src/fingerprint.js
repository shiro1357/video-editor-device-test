// File identity evaluation. ETag alone is never trusted as identity.
// Values (version, checksums, ETag) are used in memory only and are never written to reports:
// reports carry booleans / categories.

const has = (v) => typeof v === 'string' && v.length > 0;

/**
 * meta: { size:number|null, version, headRevisionId, modifiedTime, md5Checksum, sha256Checksum }
 * level:
 *   strong       checksum (sha256 or md5) + a version-like field + size
 *   medium       a version-like field + size (no checksum)
 *   unverifiable anything weaker
 * version-like = version | headRevisionId | modifiedTime
 */
export function evaluateIdentity(meta) {
  const size = Number.isSafeInteger(meta?.size) && meta.size >= 0;
  const version = has(meta?.version), rev = has(meta?.headRevisionId), mtime = has(meta?.modifiedTime);
  const md5 = has(meta?.md5Checksum), sha = has(meta?.sha256Checksum);
  const versionLike = version || rev || mtime;
  const checksum = sha ? 'sha256' : md5 ? 'md5' : null;
  let level = 'unverifiable';
  if (size && versionLike && checksum) level = 'strong';
  else if (size && versionLike) level = 'medium';
  return {
    level,
    strongestChecksum: checksum,
    signals: { size, version, headRevisionId: rev, modifiedTime: mtime, md5Checksum: md5, sha256Checksum: sha },
  };
}

async function sha256Hex(str) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Salted digest of the identity-relevant metadata. Internal comparison only. */
export async function computeFingerprint(meta, salt) {
  const parts = ['size', 'version', 'headRevisionId', 'modifiedTime', 'md5Checksum', 'sha256Checksum']
    .map((k) => `${k}=${meta?.[k] ?? ''}`);
  return sha256Hex(`${salt}|${parts.join('|')}`);
}

export function compareFingerprint(stored, current, level) {
  if (level === 'unverifiable' || !stored || !current) return 'unverifiable';
  return stored === current ? 'match' : 'mismatch';
}

/**
 * Policy for reusing a persisted (L2) cache from an earlier session. L2 does not exist in M1;
 * the decision is computed and reported so that the rule is fixed before M2.
 */
export function l2ReuseDecision({ level, comparison }) {
  if (level === 'unverifiable' || comparison === 'unverifiable') return { allowed: false, reason: 'refused-unverifiable' };
  if (comparison === 'mismatch') return { allowed: false, reason: 'refused-version-mismatch' };
  if (comparison === 'match') return { allowed: true, reason: level === 'strong' ? 'allowed-strong-match' : 'allowed-medium-match' };
  return { allowed: false, reason: 'refused-unverifiable' };
}

/** ETag samples taken from separate responses. Values are never reported. */
export function evaluateEtagStability(etags) {
  const present = etags.filter((e) => typeof e === 'string' && e.length > 0);
  if (present.length === 0) return 'unavailable';
  if (present.length < etags.length) return 'unstable'; // some responses had one, some did not
  if (present.length < 2) return 'insufficient';
  return new Set(present).size === 1 ? 'stable' : 'unstable';
}

/** Same-session check: did the metadata change between two reads? */
export function metadataUnchanged(a, b) {
  return ['size', 'version', 'headRevisionId', 'modifiedTime', 'md5Checksum', 'sha256Checksum'].every((k) => (a?.[k] ?? null) === (b?.[k] ?? null));
}
