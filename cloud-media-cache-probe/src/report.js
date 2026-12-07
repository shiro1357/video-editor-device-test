// Result JSON assembly and secret/identifier screening.
// The report may contain: booleans, categories, counts, timings, sizes, short alias.
// It must never contain: tokens, API keys, client IDs, Drive file IDs, URLs, ETag values,
// checksum values of Drive objects, Authorization headers.
export const TOOL = Object.freeze({
  name: 'cloud-media-cache-probe',
  version: '0.1.3-m1',
  milestone: 'M1',
  schema: 'cloud-media-cache-probe-result/1',
});

export const STEP_B_REFERENCE_SIZE_BYTES = 7590582; // test_video_h264.mp4 in Step B records

const FORBIDDEN_KEYS = new Set(['token', 'accesstoken', 'authorization', 'apikey', 'api_key', 'clientid', 'client_id', 'fileid', 'file_id', 'url', 'etag', 'md5checksum', 'sha256checksum', 'secret', 'password']);
const FORBIDDEN_VALUE_PATTERNS = [
  [/ya29\./, 'oauth-access-token'],
  [/\bBearer\s+\S/i, 'authorization-header'],
  [/https?:\/\//i, 'url'],
  [/AIza[\w-]{20,}/, 'api-key'],
  [/\.apps\.googleusercontent\.com/i, 'oauth-client-id'],
];

// Identifier-like = 25+ chars of [A-Za-z0-9_-] that look random: contains a digit, or mixes upper and
// lower case. Plain kebab-case ids ("content-range-consistent") and UPPER_SNAKE codes are not flagged.
const LONG_TOKEN = /(?<![\w-])[A-Za-z0-9_-]{25,}(?![\w-])/g;
function hasIdentifierLikeToken(str) {
  for (const m of str.matchAll(LONG_TOKEN)) {
    const t = m[0];
    if (/\d/.test(t) || (/[a-z]/.test(t) && /[A-Z]/.test(t))) return true;
  }
  return false;
}

/** Returns a list of violations: { path, kind }. Allowed paths may hold otherwise identifier-like strings. */
export function findSecrets(value, { allowPaths = [] } = {}) {
  const out = [];
  const walk = (v, path) => {
    if (v === null || v === undefined) return;
    if (typeof v === 'string') {
      if (allowPaths.some((re) => re.test(path))) return;
      let hit = false;
      for (const [re, kind] of FORBIDDEN_VALUE_PATTERNS) if (re.test(v)) { out.push({ path, kind }); hit = true; break; }
      if (!hit && hasIdentifierLikeToken(v)) out.push({ path, kind: 'long-identifier-like-string' });
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${path}[${i}]`));
    } else if (typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        // A forbidden key is fine only as a presence flag (boolean/null); any other value could be a secret.
        if (FORBIDDEN_KEYS.has(k.toLowerCase()) && !(x === null || typeof x === 'boolean')) out.push({ path: `${path}.${k}`, kind: 'forbidden-key' });
        walk(x, `${path}.${k}`);
      }
    }
  };
  walk(value, '$');
  return out;
}

// The local fixture's own SHA-256 is intentionally recorded (identifies the user's test video).
export const REPORT_ALLOW_PATHS = [/^\$\.fixture\.localFile\.sha256$/];

export function assertNoSecrets(report) {
  const v = findSecrets(report, { allowPaths: REPORT_ALLOW_PATHS });
  if (v.length) throw new Error(`Report contains forbidden content: ${v.map((x) => `${x.path}(${x.kind})`).join(', ')}`);
}

export function sanitizeText(text) {
  return String(text)
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/ya29\.[\w.-]+/g, '[token]')
    .replace(/AIza[\w-]{20,}/g, '[key]')
    .replace(LONG_TOKEN, (t) => (/\d/.test(t) || (/[a-z]/.test(t) && /[A-Z]/.test(t)) ? '[id]' : t));
}

export function validateAlias(alias) {
  return typeof alias === 'string' && /^[A-Za-z0-9 _.\-\u3040-\u30ff\u4e00-\u9fff]{1,20}$/.test(alias);
}

export function buildConcurrencyBlock({ observedMaxHttp }) {
  return {
    webWorkers: { value: 0, note: 'M1 runs on the main thread; the probe creates no Web Worker.' },
    sourceInternalReadParallelism: {
      blobSource: 4, customSource: 2,
      basis: 'static reading of vendored mediabunny 1.64.0 (orchestrator maxWorkerCount)',
      exercisedInM1: false,
      note: 'Asynchronous read tasks inside Mediabunny. These are NOT Web Workers.',
    },
    httpConcurrent: { configuredMax: 1, observedMax: observedMaxHttp },
    decodeConcurrent: { configuredMax: 0, observedMax: 0, note: 'No decoding in M1.' },
    browserInternalDecodeThreads: 'unknown',
  };
}

export function buildReport({ createdAt = new Date().toISOString(), alias, environment, phases, fixture = null, observedMaxHttp = 0, lifecycle = null, notes = [] }) {
  if (!validateAlias(alias)) throw new Error('alias must be 1-20 characters (letters, digits, space, _ . -, Japanese)');
  const report = {
    schema: TOOL.schema,
    tool: { name: TOOL.name, version: TOOL.version, milestone: TOOL.milestone },
    createdAt,
    alias,
    environment,
    library: { name: 'mediabunny', version: '1.64.0', loadedInThisMilestone: false, note: 'Vendored file is not loaded in M1 (no demux/decode).' },
    concurrency: buildConcurrencyBlock({ observedMaxHttp }),
    fixture,
    phases,
    lifecycle: lifecycle ?? { objectUrlsCreated: 0, objectUrlsRevoked: 0, probeDatabase: 'not-used-in-M1', persistedCredentials: false },
    notes: ['This is a verification probe, not a product implementation.', 'No cache, decode, scrub or playback in M1.', ...notes],
  };
  assertNoSecrets(report);
  return report;
}
