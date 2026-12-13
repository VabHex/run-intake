/* Run intake: encrypted calibration store.
   Your weigh-in records are encrypted in the browser and saved as one file in a private GitHub repository
   that you own. GitHub only ever holds ciphertext. No third-party code: Web Crypto, IndexedDB and fetch only.

   Two secrets, both protected by your passphrase:
   - the access key (RIK1....) holds a fine-grained GitHub token and the file's location;
   - the data file holds your records, encrypted with a key derived from the same passphrase. */

const API = 'https://api.github.com';
export const KEY_PREFIX = 'RIK1.';
export const ENC_FORMAT = 'run-intake-calibration-encrypted';
export const DOC_FORMAT = 'run-intake-calibration';
export const DEFAULT_PATH = 'calibration.enc.json';
export const KDF_ITERATIONS = 600000;     // PBKDF2-SHA256, OWASP password storage guidance (2023)
export const MIN_PASSPHRASE = 12;
const enc = new TextEncoder(), dec = new TextDecoder();

export class VaultError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// ---------- encoding ----------
export function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(str) {
  const s = atob(String(str).replace(/\s+/g, ''));
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}
const toB64u = bytes => toB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = str => fromB64(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));

// ---------- keys ----------
export const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
export const PATH_RE = /^(?!.*\.\.)(?!\/)[A-Za-z0-9._\/-]{1,200}\.json$/;
export const TOKEN_RE = /^github_pat_[A-Za-z0-9_]{20,}$/;
const BRANCH_RE = /^[A-Za-z0-9._\/-]{1,100}$/;

async function passKey(pass, salt, iterations = KDF_ITERATIONS) {
  const base = await crypto.subtle.importKey('raw', enc.encode(String(pass).normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name: 'PBKDF2', salt, iterations, hash: 'SHA-256'},
    base, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
}
export const newSalt = () => crypto.getRandomValues(new Uint8Array(16));

export function checkPayload(p) {
  if (!p || typeof p !== 'object' || typeof p.token !== 'string' || p.token.length < 20 || p.token.length > 255 ||
      !REPO_RE.test(p.repo || '') || !PATH_RE.test(p.path || '') || !BRANCH_RE.test(p.branch || '')) {
    throw new VaultError('badkey', 'This access key is damaged or from an unknown version.');
  }
  return {v: 1, token: p.token, repo: p.repo, path: p.path, branch: p.branch};
}
export async function makeAccessKey(payload, pass) {
  const p = checkPayload(payload);
  const salt = newSalt(), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: enc.encode(KEY_PREFIX)},
    await passKey(pass, salt), enc.encode(JSON.stringify(p))));
  const out = new Uint8Array(28 + ct.length);
  out.set(salt); out.set(iv, 16); out.set(ct, 28);
  return KEY_PREFIX + toB64u(out);
}
export async function openAccessKey(key, pass) {
  const k = String(key || '').replace(/\s+/g, '');
  if (!k.startsWith(KEY_PREFIX)) throw new VaultError('badkey', 'That is not an access key for this app. Access keys start with RIK1.');
  let raw;
  try { raw = fromB64u(k.slice(KEY_PREFIX.length)); } catch (e) { raw = null; }
  if (!raw || raw.length < 60) throw new VaultError('badkey', 'The access key looks cut short. Copy it again in full.');
  let text;
  try {
    const pt = await crypto.subtle.decrypt({name: 'AES-GCM', iv: raw.slice(16, 28), additionalData: enc.encode(KEY_PREFIX)},
      await passKey(pass, raw.slice(0, 16)), raw.slice(28));
    text = dec.decode(pt);
  } catch (e) {
    throw new VaultError('passphrase', 'Wrong passphrase, or the access key was not copied in full.');
  }
  let p;
  try { p = JSON.parse(text); } catch (e) { throw new VaultError('badkey', 'This access key is damaged.'); }
  return checkPayload(p);
}

// ---------- the encrypted data file ----------
const aad = v => enc.encode(`${ENC_FORMAT}/${v}`);
export async function deriveDataKey(pass, salt, iterations = KDF_ITERATIONS) {
  return passKey(pass, salt, iterations);
}
export async function sealDoc(doc, dataKey, salt, iterations = KDF_ITERATIONS) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: aad(1)}, dataKey,
    enc.encode(JSON.stringify(normaliseDoc(doc)))));
  return {format: ENC_FORMAT, version: 1,
    kdf: {name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toB64(salt)},
    cipher: {name: 'AES-GCM', iv: toB64(iv)}, data: toB64(ct)};
}
export function envelopeSalt(env) {
  checkEnvelope(env);
  return {salt: fromB64(env.kdf.salt), iterations: env.kdf.iterations};
}
function checkEnvelope(env) {
  if (!env || env.format !== ENC_FORMAT) throw new VaultError('format', 'The file in the repository is not a Run intake calibration file.');
  if (+env.version !== 1) throw new VaultError('format', 'The calibration file was saved by a newer version of this app. Reload the page to update it.');
  const it = env.kdf && env.kdf.iterations;
  if (!env.kdf || env.kdf.name !== 'PBKDF2' || env.kdf.hash !== 'SHA-256' || !(it >= 100000 && it <= 10000000) ||
      !env.cipher || env.cipher.name !== 'AES-GCM' || typeof env.data !== 'string') {
    throw new VaultError('format', 'The calibration file is damaged.');
  }
}
// Opens a file with a key; throws 'passphrase' when the key does not fit.
export async function openDoc(env, dataKey) {
  checkEnvelope(env);
  let text;
  try {
    const pt = await crypto.subtle.decrypt({name: 'AES-GCM', iv: fromB64(env.cipher.iv), additionalData: aad(1)}, dataKey, fromB64(env.data));
    text = dec.decode(pt);
  } catch (e) {
    throw new VaultError('passphrase', 'This passphrase does not open the calibration file.');
  }
  let doc;
  try { doc = JSON.parse(text); } catch (e) { throw new VaultError('format', 'The calibration file is damaged.'); }
  return normaliseDoc(doc);
}

// ---------- records ----------
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const numOr = (v, lo, hi, dflt = null) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? dflt : Math.min(hi, Math.max(lo, +v)));
export function newId() { return toB64u(crypto.getRandomValues(new Uint8Array(9))); }
export function emptyDoc() { return {format: DOC_FORMAT, version: 1, updated: new Date().toISOString(), runs: [], deleted: {}}; }

export function normaliseRun(r) {
  if (!r || typeof r !== 'object' || !ID_RE.test(String(r.id || ''))) return null;
  return {
    id: String(r.id),
    date: DAY_RE.test(r.date || '') ? r.date : '',
    distanceKm: numOr(r.distanceKm, 0, 300, 0),
    durationMin: numOr(r.durationMin, 0, 2000, 0),
    tempC: numOr(r.tempC, -30, 50, null),
    dewPointC: numOr(r.dewPointC, -40, 40, null),
    humidityPct: numOr(r.humidityPct, 0, 100, null),
    sun: [0, 1, 2].includes(+r.sun) ? +r.sun : 0,
    windKmh: numOr(r.windKmh, 0, 150, null),
    kit: ['light', 'tee', 'long'].includes(r.kit) ? r.kit : 'light',
    preKg: numOr(r.preKg, 0, 300, null),
    lostKg: numOr(r.lostKg, -10, 15, null),
    fluidL: numOr(r.fluidL, 0, 20, 0),
    urineL: numOr(r.urineL, 0, 10, 0),
    note: String(r.note == null ? '' : r.note).slice(0, 200),
    exclude: !!r.exclude,
    t: numOr(r.t, 0, 1e15, 0)
  };
}
export function normaliseDoc(d) {
  if (!d || typeof d !== 'object' || d.format !== DOC_FORMAT) throw new VaultError('format', 'The calibration data is not in the expected format.');
  if (+d.version > 1) throw new VaultError('format', 'Your records were saved by a newer version of this app. Reload the page to update it.');
  const seen = new Set(), runs = [];
  for (const r of (Array.isArray(d.runs) ? d.runs : []).slice(0, 2000)) {
    const n = normaliseRun(r);
    if (n && !seen.has(n.id)) { seen.add(n.id); runs.push(n); }
  }
  const deleted = {};
  if (d.deleted && typeof d.deleted === 'object') for (const [k, v] of Object.entries(d.deleted)) if (ID_RE.test(k)) deleted[k] = numOr(v, 0, 1e15, 0);
  runs.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return {format: DOC_FORMAT, version: 1, updated: typeof d.updated === 'string' ? d.updated.slice(0, 40) : '', runs, deleted};
}
// Two copies merge run by run: the newer edit of each run wins, and a deletion wins over older edits.
export function mergeDocs(a, b) {
  const deleted = {...(b.deleted || {})};
  for (const [k, v] of Object.entries(a.deleted || {})) deleted[k] = Math.max(deleted[k] || 0, v);
  const byId = new Map();
  for (const r of [...a.runs, ...b.runs]) {
    const cur = byId.get(r.id);
    if (!cur || (r.t || 0) > (cur.t || 0)) byId.set(r.id, r);
  }
  const runs = [...byId.values()].filter(r => !(deleted[r.id] >= (r.t || 0)));
  return normaliseDoc({format: DOC_FORMAT, version: 1, updated: new Date().toISOString(), runs, deleted});
}
export const sameDoc = (a, b) => JSON.stringify([a.runs, a.deleted]) === JSON.stringify([b.runs, b.deleted]);

// ---------- "stay unlocked on this device" ----------
// The settings are re-encrypted with a random key that the browser keeps in IndexedDB and cannot export,
// and the derived data key is stored the same way. The plain token and passphrase are never written down.
const DB_NAME = 'run-intake', STORE = 'keys';
function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction(STORE, mode), req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}
export async function rememberDevice(payload, dataKey, salt, iterations = KDF_ITERATIONS) {
  const key = await crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, enc.encode(JSON.stringify(checkPayload(payload))));
  await idb('readwrite', st => st.put({key, iv, ct, dataKey, salt: toB64(salt), iterations}, 'device'));
}
export async function recallDevice() {
  try {
    const rec = await idb('readonly', st => st.get('device'));
    if (!rec) return null;
    const pt = await crypto.subtle.decrypt({name: 'AES-GCM', iv: rec.iv}, rec.key, rec.ct);
    return {payload: checkPayload(JSON.parse(dec.decode(pt))), dataKey: rec.dataKey, salt: fromB64(rec.salt), iterations: rec.iterations};
  } catch (e) { return null; }
}
export async function forgetDevice() {
  try { await idb('readwrite', st => st.delete('device')); } catch (e) { /* nothing stored */ }
}

// ---------- GitHub contents API ----------
function fileUrl(cfg, withRef) {
  const path = cfg.path.split('/').map(encodeURIComponent).join('/');
  return `${API}/repos/${cfg.repo}/contents/${path}` + (withRef ? `?ref=${encodeURIComponent(cfg.branch)}` : '');
}
async function request(cfg, url, opt = {}) {
  const headers = {Accept: opt.accept || 'application/vnd.github+json', Authorization: 'Bearer ' + cfg.token,
    'X-GitHub-Api-Version': '2022-11-28'};
  if (opt.body) headers['Content-Type'] = 'application/json';
  try {
    return await fetch(url, {method: opt.method || 'GET', body: opt.body, headers, cache: 'no-store',
      referrerPolicy: 'no-referrer', credentials: 'omit'});
  } catch (e) {
    throw new VaultError('offline', 'Could not reach GitHub. Your changes are kept on this device and will be saved when you are back online.');
  }
}
async function failure(res) {
  let msg = '';
  try { msg = (await res.json()).message || ''; } catch (e) { /* no body */ }
  if (res.status === 401) return new VaultError('auth', 'GitHub did not accept the token. It may have expired or been revoked. Make a new fine-grained token, then use Replace token under Store settings (or connect with your newest access key).');
  if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
    return new VaultError('rate', 'GitHub is limiting requests for a while. Try again in a few minutes.');
  }
  if (res.status === 403) return new VaultError('forbidden', 'The token is not allowed to do this. It needs Contents: Read and write on the data repository.');
  if (res.status === 404) return new VaultError('notfound', 'Repository or branch not found, or the token cannot see it.');
  return new VaultError('http', `GitHub answered ${res.status}${msg ? ': ' + msg.slice(0, 120) : ''}.`);
}
// The data repository must stay private: refuse to read or write a public one.
export async function checkRepo(cfg) {
  const res = await request(cfg, `${API}/repos/${cfg.repo}`);
  if (!res.ok) throw await failure(res);
  const info = await res.json();
  if (!info.private) throw new VaultError('public', `${cfg.repo} is public. Calibration data must live in a private repository, so the store stays off until it is private.`);
  return info;
}
export async function pullFile(cfg) {
  const res = await request(cfg, fileUrl(cfg, true));
  if (res.status === 404) {
    const repo = await request(cfg, `${API}/repos/${cfg.repo}`);
    if (repo.ok) return {env: null, sha: null};        // the repository is fine; the file (or the first commit) is new
    throw await failure(repo);
  }
  if (!res.ok) throw await failure(res);
  const meta = await res.json();
  if (Array.isArray(meta) || meta.type !== 'file') throw new VaultError('format', 'The calibration path is a folder, not a file.');
  let text;
  if (meta.encoding === 'base64' && meta.content) text = dec.decode(fromB64(meta.content));
  else {
    const raw = await request(cfg, fileUrl(cfg, true), {accept: 'application/vnd.github.raw+json'});
    if (!raw.ok) throw await failure(raw);
    text = await raw.text();
  }
  let env;
  try { env = JSON.parse(text); } catch (e) { throw new VaultError('format', 'The calibration file is not valid JSON.'); }
  return {env, sha: meta.sha};
}
// Returns the new sha, or null when the file changed on GitHub since `sha` (a conflict).
export async function pushFile(cfg, env, sha) {
  const message = 'Update encrypted calibration data';
  const content = toB64(enc.encode(JSON.stringify(env, null, 1) + '\n'));
  const send = withBranch => request(cfg, fileUrl(cfg, false), {method: 'PUT',
    body: JSON.stringify({message, content, ...(withBranch ? {branch: cfg.branch} : {}), ...(sha ? {sha} : {})})});
  const msgOf = async r => { try { return (await r.clone().json()).message || ''; } catch (e) { return ''; } };
  let res = await send(true);
  // An empty repository has no branch yet: the first file goes to the default branch.
  if (!sha && (res.status === 404 || (res.status === 422 && !/sha/i.test(await msgOf(res))))) res = await send(false);
  if (res.status === 409) return null;
  if (res.status === 422 && /sha/i.test(await msgOf(res))) return null;
  if (!res.ok) throw await failure(res);
  return (await res.json()).content.sha;
}
