// Store tests: encryption, record handling, merging and the GitHub calls (with a fake GitHub).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as V from '../js/vault.js';

const PASS = 'correct horse battery staple';
const cfg = {v: 1, token: 'github_pat_' + 'a'.repeat(40), repo: 'someone/run-data', path: V.DEFAULT_PATH, branch: 'main'};
const run = (id, extra = {}) => ({id, date: '2027-01-0' + (id.length % 9 + 1), distanceKm: 15, durationMin: 80, tempC: 18, dewPointC: 9,
  sun: 1, kit: 'light', lostKg: 1.1, fluidL: 0.4, t: 1000, ...extra});

test('access key: round trip, wrong passphrase, damaged key', async () => {
  const key = await V.makeAccessKey(cfg, PASS);
  assert.ok(key.startsWith(V.KEY_PREFIX));
  assert.deepEqual(await V.openAccessKey(key, PASS), cfg);
  await assert.rejects(V.openAccessKey(key, PASS + 'x'), e => e.code === 'passphrase');
  await assert.rejects(V.openAccessKey(key.slice(0, 40), PASS), e => e.code === 'badkey');
  await assert.rejects(V.openAccessKey('TPK1.abc', PASS), e => e.code === 'badkey');
  assert.ok(!key.includes(cfg.token.slice(11, 30)), 'token not visible in the key');
});

test('data file: round trip, wrong passphrase, tampering, no plaintext on disk', async () => {
  const salt = V.newSalt();
  const key = await V.deriveDataKey(PASS, salt);
  const doc = {...V.emptyDoc(), runs: [run('abc', {note: 'hot and humid'})]};
  const env = await V.sealDoc(doc, key, salt);
  const text = JSON.stringify(env);
  assert.ok(!text.includes('humid') && !text.includes('lostKg'), 'ciphertext only');
  const {salt: s2, iterations} = V.envelopeSalt(env);
  const back = await V.openDoc(env, await V.deriveDataKey(PASS, s2, iterations));
  assert.equal(back.runs[0].note, 'hot and humid');
  await assert.rejects(V.openDoc(env, await V.deriveDataKey('wrong passphrase!!', s2)), e => e.code === 'passphrase');
  const bad = {...env, data: env.data.slice(0, -6) + (env.data.slice(-6, -5) === 'A' ? 'B' : 'A') + env.data.slice(-5)};
  await assert.rejects(V.openDoc(bad, key), e => e.code === 'passphrase');
  await assert.rejects(V.openDoc({...env, format: 'other'}, key), e => e.code === 'format');
  await assert.rejects(V.openDoc({...env, kdf: {...env.kdf, iterations: 10}}, key), e => e.code === 'format');
});

test('records: values are sanitised and bounded', () => {
  const d = V.normaliseDoc({format: V.DOC_FORMAT, version: 1, runs: [
    run('ok', {note: '<img src=x onerror=alert(1)>'.repeat(20), sun: 7, kit: 'cape', tempC: 99}),
    run('ok'), {id: '../bad'}, null
  ]});
  assert.equal(d.runs.length, 1);
  assert.equal(d.runs[0].note.length, 200);
  assert.equal(d.runs[0].sun, 0);
  assert.equal(d.runs[0].kit, 'light');
  assert.equal(d.runs[0].tempC, 50);
  assert.throws(() => V.normaliseDoc({format: 'x'}), e => e.code === 'format');
  assert.throws(() => V.normaliseDoc({format: V.DOC_FORMAT, version: 2}), e => e.code === 'format');
});

test('merge: newer edit wins, deletions stick, new runs from both sides survive', () => {
  const base = V.normaliseDoc({format: V.DOC_FORMAT, version: 1, runs: [run('a'), run('b'), run('c')]});
  const mine = V.normaliseDoc({...base, runs: [run('a', {lostKg: 1.5, t: 2000}), run('b'), run('c'), run('d', {t: 2100})]});
  const theirs = V.normaliseDoc({...base, runs: [run('a'), run('c'), run('e', {t: 2200})], deleted: {b: 1500}});
  const m = V.mergeDocs(mine, theirs);
  const ids = m.runs.map(r => r.id).sort();
  assert.deepEqual(ids, ['a', 'c', 'd', 'e']);
  assert.equal(m.runs.find(r => r.id === 'a').lostKg, 1.5);
  assert.equal(m.deleted.b, 1500);
  const edited = V.mergeDocs(V.normaliseDoc({...base, runs: [run('b', {t: 1600})]}), theirs);
  assert.ok(edited.runs.some(r => r.id === 'b'), 'an edit made after the deletion keeps the run');
});

// ---------- fake GitHub ----------
function fakeGitHub({isPrivate = true, empty = true} = {}) {
  const state = {file: null, sha: null, n: 0, calls: [], branchExists: !empty};
  globalThis.fetch = async (url, opt = {}) => {
    const u = new URL(url), method = opt.method || 'GET';
    state.calls.push({method, path: u.pathname, auth: opt.headers && opt.headers.Authorization, body: opt.body});
    const json = (status, body) => new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}});
    if (u.pathname === '/repos/someone/run-data') return json(200, {private: isPrivate});
    if (u.pathname === '/repos/someone/run-data/contents/' + V.DEFAULT_PATH) {
      if (method === 'GET') {
        if (!state.file) return json(404, {message: empty ? 'This repository is empty.' : 'Not Found'});
        return json(200, {type: 'file', encoding: 'base64', content: V.toB64(new TextEncoder().encode(state.file)), sha: state.sha});
      }
      if (method === 'PUT') {
        const b = JSON.parse(opt.body);
        if (b.branch && !state.branchExists) return json(404, {message: 'Branch main not found'});
        if (state.file && b.sha !== state.sha) return json(409, {message: 'does not match'});
        if (!state.file && b.sha) return json(422, {message: 'sha does not match'});
        state.file = new TextDecoder().decode(V.fromB64(b.content));
        state.sha = 'sha' + (++state.n);
        state.branchExists = true;
        return json(state.n === 1 ? 201 : 200, {content: {sha: state.sha}});
      }
    }
    return json(404, {message: 'Not Found'});
  };
  return state;
}

test('GitHub: refuses a public repository', async () => {
  fakeGitHub({isPrivate: false});
  await assert.rejects(V.checkRepo(cfg), e => e.code === 'public');
});

test('GitHub: first save into an empty repository, then update, then a conflict', async () => {
  const gh = fakeGitHub();
  await V.checkRepo(cfg);
  const first = await V.pullFile(cfg);
  assert.deepEqual(first, {env: null, sha: null});
  const salt = V.newSalt(), key = await V.deriveDataKey(PASS, salt, 100000);
  const env = await V.sealDoc({...V.emptyDoc(), runs: [run('a')]}, key, salt, 100000);
  const sha1 = await V.pushFile(cfg, env, null);
  assert.equal(sha1, 'sha1');
  const got = await V.pullFile(cfg);
  assert.equal(got.sha, 'sha1');
  assert.equal((await V.openDoc(got.env, key)).runs[0].id, 'a');
  assert.equal(await V.pushFile(cfg, env, 'stale-sha'), null, 'conflict is reported as null');
  assert.ok(gh.calls.every(c => c.auth === 'Bearer ' + cfg.token), 'token sent only as a bearer header');
  assert.ok(gh.calls.every(c => !c.path.includes(cfg.token)), 'token never in a URL');
  const body = JSON.parse(gh.calls.filter(c => c.method === 'PUT').pop().body);
  assert.equal(body.message, 'Update encrypted calibration data', 'commit message carries no personal detail');
});
