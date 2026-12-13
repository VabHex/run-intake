// End-to-end browser test with a fake GitHub. Needs Playwright and Chrome or Chromium:
//   npm i -D playwright && npx playwright install chromium && node tests/browser.e2e.mjs
// PLAYWRIGHT_MODULE and CHROME_PATH can point at an existing install.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.SHOTS_DIR || '';
const TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json'};

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const file = path.join(root, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, {'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream'});
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

// ---------- fake GitHub ----------
const gh = {private: true, file: null, sha: null, n: 0, puts: [], auth: new Set(), revoked: new Set(), lastPutAuth: '', offline: false};
async function github(route) {
  const req = route.request(), u = new URL(req.url()), method = req.method();
  if (gh.offline) return route.abort('internetdisconnected');
  gh.auth.add(req.headers()['authorization']);
  const json = (status, body) => route.fulfill({status, contentType: 'application/json', headers: {'access-control-allow-origin': '*'}, body: JSON.stringify(body)});
  if (method === 'OPTIONS') return route.fulfill({status: 204, headers: {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,PUT'}});
  if (gh.revoked.has(req.headers()['authorization'])) return json(401, {message: 'Bad credentials'});
  if (u.pathname === '/repos/someone/run-data') return json(200, {private: gh.private, default_branch: 'main'});
  if (u.pathname === '/repos/someone/run-data/contents/calibration.enc.json') {
    if (method === 'GET') return gh.file ? json(200, {type: 'file', encoding: 'base64', content: Buffer.from(gh.file).toString('base64'), sha: gh.sha}) : json(404, {message: 'This repository is empty.'});
    if (method === 'PUT') {
      const b = JSON.parse(req.postData());
      if (gh.file && b.sha !== gh.sha) return json(409, {message: 'sha does not match'});
      gh.file = Buffer.from(b.content, 'base64').toString('utf8');
      gh.sha = 'sha' + (++gh.n);
      gh.puts.push(b);
      gh.lastPutAuth = req.headers()['authorization'];
      return json(200, {content: {sha: gh.sha}});
    }
  }
  return json(404, {message: 'Not Found'});
}

const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox']});
const ctx = await browser.newContext({viewport: {width: 1100, height: 1400}});
await ctx.route('https://api.github.com/**', github);
const page = await ctx.newPage();
const problems = [];
// Expected GitHub answers (404 for an empty repository, 409 for a conflict, offline) are logged by the browser
// as failed loads; those are fine. Anything else, and any failed load from the app's own site, is a problem.
page.on('console', m => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) problems.push('console: ' + m.text()); });
page.on('response', r => { if (r.url().startsWith(base) && r.status() >= 400) problems.push('own file ' + r.status() + ': ' + r.url()); });
page.on('pageerror', e => problems.push('pageerror: ' + e.message));
await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error('CSP violation: ' + e.violatedDirective + ' ' + e.blockedURI)));
const shot = async name => { if (SHOTS) await page.screenshot({path: path.join(SHOTS, name + '.png'), fullPage: true}); };
const text = sel => page.locator(sel).innerText();
const num = async sel => parseFloat((await text(sel)).replace(/[^\d.\-]/g, ''));
const step = (name) => console.log('ok - ' + name);
const pad = n => String(n).padStart(2, '0');
const daysAgo = n => { const d = new Date(Date.now() - n * 864e5); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };

await page.goto(base);
await page.waitForFunction(() => document.getElementById('oSweatRate').textContent.includes('L/hr'));
assert.match(await text('#durLine'), /1:56:03/);
const sweat0 = await num('#oSweatRate');
assert.ok(sweat0 > 0.4 && sweat0 < 1.2, 'default sweat ' + sweat0);
assert.match(await text('#calStatus'), /Not set up/);
await shot('01-default');
step('page loads with a plan and no errors');

// conditions: heat, humidity, sun and wind all move the answer
await page.locator('#temp').fill('30');
await page.locator('#hum').fill('22');
await page.locator('#hum').dispatchEvent('input');
await page.locator('#sunPills [data-sun="2"]').click();
const hot = await num('#oSweatRate');
assert.ok(hot > sweat0 * 1.5, `hot ${hot} vs ${sweat0}`);
assert.match(await text('#banners'), /limit|cool/i);
await page.locator('#wind').fill('25');
await page.locator('#wind').dispatchEvent('input');
assert.ok(await num('#oSweatRate') !== hot, 'wind changes the result');
await page.locator('#humMode [data-mode="rh"]').click();
const rh = parseFloat(await page.locator('#hum').inputValue());
assert.ok(rh > 55 && rh < 70, 'dew point 22 at 30 C converts to ~62% RH: ' + rh);
await shot('02-hot');
step('heat, humidity, sun, wind and RH conversion behave');

// back to a mild day for calibration
await page.locator('#tempPills [data-temp="16"]').click();
await page.locator('#sunPills [data-sun="0"]').click();
await page.locator('#wind').fill('');
await page.locator('#wind').dispatchEvent('input');
await page.locator('#humMode [data-mode="dp"]').click();
await page.locator('#hum').fill('9');
await page.locator('#hum').dispatchEvent('input');

// refuses a public repository and a classic token
await page.locator('#btnCreate').click();
await page.locator('#cToken').fill('ghp_' + 'x'.repeat(36));
await page.locator('#cRepo').fill('someone/run-data');
await page.locator('#cPass').fill('blue river candle orbit');
await page.locator('#cPass2').fill('blue river candle orbit');
await page.locator('#createForm button[type=submit]').click();
assert.match(await text('#createErr'), /fine-grained/);
gh.private = false;
await page.locator('#cToken').fill('github_pat_' + 'x'.repeat(40));
await page.locator('#createForm button[type=submit]').click();
await page.waitForFunction(() => /public/.test(document.getElementById('createErr').textContent));
gh.private = true;
step('refuses classic tokens and public repositories');

// creates the store
await page.locator('#createForm button[type=submit]').click();
await page.locator('#dlgKey').waitFor({state: 'visible', timeout: 20000});
const key1 = await page.locator('#keyOut').inputValue();
assert.ok(key1.startsWith('RIK1.'));
assert.ok(!key1.includes('xxxxxxxx'), 'token not visible inside the access key');
await page.locator('#dlgKey [data-close]').click();
assert.equal(gh.puts.length, 1);
const env = JSON.parse(gh.file);
assert.equal(env.format, 'run-intake-calibration-encrypted');
assert.ok(!gh.file.includes('runs'), 'GitHub holds ciphertext only');
assert.equal(gh.puts[0].message, 'Update encrypted calibration data');
assert.match(await text('#calStatus'), /Unlocked. 0 weigh-ins/);
step('creates an encrypted store and shows the access key');

// adds a weigh-in
await page.locator('#btnAddRun').click();
await page.locator('#rDate').fill(daysAgo(-2));
assert.ok(await page.locator('#rDate').evaluate(el => el.validity.rangeOverflow), 'future dates are refused');
await page.locator('#rDate').fill(daysAgo(30));
await page.locator('#rDist').fill('16');
await page.locator('#rTime').fill('1:24:00');
await page.locator('#rTemp').fill('17');
await page.locator('#rHum').fill('10');
await page.locator('#rSun').selectOption('1');
await page.locator('#rLost').fill('2.0');
await page.locator('#rFluid').fill('300');
await page.locator('#rNote').fill('<b>bold?</b>');
assert.match(await text('#rPreview'), /ratio is/);
await shot('03-run-form');
await page.locator('#runForm button[type=submit]').click();
await page.waitForFunction(() => /Saved to GitHub/.test(document.getElementById('calMsg').textContent));
assert.equal(await page.locator('#runsBody tr').count(), 1);
assert.match(await text('#runsBody'), /<b>bold\?<\/b>/, 'notes are shown as text, never as HTML');
assert.match(await text('#oSweatNote'), /personal factor/);
const f1 = await num('#cFactor');
assert.ok(f1 > 1, 'a run sweating more than predicted raises the factor: ' + f1);
assert.ok(!gh.file.includes('bold'), 'still ciphertext');
step('adds a weigh-in; the factor feeds the plan');

// edits it
await page.locator('#runsBody button:has-text("Edit")').click();
await page.locator('#rLost').fill('0.6');
await page.locator('#runForm button[type=submit]').click();
await page.waitForFunction(f => parseFloat(document.getElementById('cFactor').textContent.replace(/[^\d.]/g, '')) < f, f1);
step('edits a weigh-in');

// reload: locked (not remembered) then unlock
await page.reload();
await page.waitForFunction(() => /Locked/.test(document.getElementById('calStatus').textContent));
await page.locator('#unlockPass').fill('not the passphrase at all');
await page.locator('#unlockForm button[type=submit]').click();
await page.waitForFunction(() => /Wrong passphrase/.test(document.getElementById('calMsg').textContent), null, {timeout: 20000});
await page.locator('#unlockPass').fill('blue river candle orbit');
await page.locator('#unlockForm button[type=submit]').click();
await page.waitForFunction(() => /Unlocked. 1 weigh-in/.test(document.getElementById('calStatus').textContent), null, {timeout: 20000});
step('locks on reload and unlocks with the passphrase');

// a second device edits at the same time: conflict is merged
const otherSha = gh.sha;
await page.locator('#btnAddRun').click();
await page.locator('#rDate').fill(daysAgo(23));
await page.locator('#rDist').fill('10');
await page.locator('#rTime').fill('50:00');
await page.locator('#rTemp').fill('24');
await page.locator('#rHum').fill('14');
await page.locator('#rLost').fill('0.9');
gh.sha = otherSha + '-changed';                         // pretend another device saved in between (same content)
await page.locator('#runForm button[type=submit]').click();
await page.waitForFunction(() => /Saved to GitHub/.test(document.getElementById('calMsg').textContent));
assert.equal(await page.locator('#runsBody tr').count(), 2);
step('merges after a save conflict');

// offline edit is kept and sent later
gh.offline = true;
await page.locator('#runsBody tr').nth(0).locator('button:has-text("Delete")').click();
await page.locator('#dlgConfirm button[value=yes]').click();
await page.waitForFunction(() => /back online/.test(document.getElementById('calMsg').textContent));
gh.offline = false;
await page.evaluate(() => window.dispatchEvent(new Event('online')));
await page.waitForFunction(() => /changes waiting/.test(document.getElementById('calStatus').textContent) === false);
await page.waitForTimeout(500);
step('keeps an offline change and saves it when back online');

// change passphrase: new key; old key no longer opens the records
await page.locator('#calOn details summary').click();
await page.locator('#btnChangePass').click();
await page.locator('#pNew').fill('green kettle maple drift');
await page.locator('#pNew2').fill('green kettle maple drift');
await page.locator('#passForm button[type=submit]').click();
await page.locator('#dlgKey').waitFor({state: 'visible', timeout: 20000});
const key2 = await page.locator('#keyOut').inputValue();
assert.notEqual(key1, key2);
await page.locator('#dlgKey [data-close]').click();
await page.locator('#btnForget').click();
await page.locator('#dlgConfirm button[value=yes]').click();
await page.waitForFunction(() => /Not set up/.test(document.getElementById('calStatus').textContent));
await page.locator('#btnConnect').click();
await page.locator('#kKey').fill(key1);
await page.locator('#kPass').fill('blue river candle orbit');
await page.locator('#connectForm button[type=submit]').click();
await page.waitForFunction(() => /newest access key/.test(document.getElementById('connectErr').textContent), null, {timeout: 20000});
await page.locator('#kKey').fill(key2);
await page.locator('#kPass').fill('green kettle maple drift');
await page.locator('#kStay').check();
await page.locator('#connectForm button[type=submit]').click();
await page.waitForFunction(() => /Unlocked/.test(document.getElementById('calStatus').textContent), null, {timeout: 20000});
step('changes the passphrase; the old key stops opening the records');

// stay unlocked survives a reload
await page.reload();
await page.waitForFunction(() => /Unlocked/.test(document.getElementById('calStatus').textContent), null, {timeout: 20000});
assert.match(await text('#calChip'), /Calibrat/);
await shot('04-calibrated');
step('stays unlocked on a remembered device');

// tokens only ever went to GitHub as a bearer header
const oldTok = 'github_pat_' + 'x'.repeat(40), newTok = 'github_pat_' + 'y'.repeat(40);
assert.deepEqual([...gh.auth], ['Bearer ' + oldTok]);

// token rotation: the old token is revoked; the saved copy still opens and the token can be replaced
gh.revoked.add('Bearer ' + oldTok);
await page.setViewportSize({width: 1100, height: 1400});
await page.reload();
await page.waitForFunction(() => /did not accept the token/.test(document.getElementById('calMsg').textContent), null, {timeout: 20000});
assert.match(await text('#calStatus'), /Unlocked/);
await page.locator('#calOn details summary').click();
await page.locator('#btnToken').click();
await page.locator('#tNew').fill(oldTok);
await page.locator('#tPass').fill('green kettle maple drift');
await page.locator('#tokenForm button[type=submit]').click();
assert.match(await text('#tokenErr'), /already in use/);
await page.locator('#tNew').fill(newTok);
await page.locator('#tPass').fill('blue river candle orbit');
await page.locator('#tokenForm button[type=submit]').click();
await page.waitForFunction(() => /passphrase/.test(document.getElementById('tokenErr').textContent), null, {timeout: 20000});
await page.locator('#tPass').fill('green kettle maple drift');
await page.locator('#tokenForm button[type=submit]').click();
await page.locator('#dlgKey').waitFor({state: 'visible', timeout: 20000});
const key3 = await page.locator('#keyOut').inputValue();
assert.notEqual(key3, key2);
await page.locator('#dlgKey [data-close]').click();
await page.locator('#btnAddRun').click();
await page.locator('#rDate').fill(daysAgo(3));
await page.locator('#rDist').fill('12');
await page.locator('#rTime').fill('1:00:00');
await page.locator('#rTemp').fill('19');
await page.locator('#rHum').fill('11');
await page.locator('#rLost').fill('1.1');
await page.locator('#runForm button[type=submit]').click();
await page.waitForFunction(() => /Saved to GitHub/.test(document.getElementById('calMsg').textContent), null, {timeout: 20000});
assert.equal(gh.lastPutAuth, 'Bearer ' + newTok, 'saves use the new token');
await page.reload();
await page.waitForFunction(() => /Unlocked/.test(document.getElementById('calStatus').textContent), null, {timeout: 20000});
await page.waitForTimeout(500);
assert.doesNotMatch(await text('#calMsg'), /did not accept/, 'the remembered device now holds the new token');
assert.deepEqual([...gh.auth].sort(), ['Bearer ' + oldTok, 'Bearer ' + newTok]);
step('replaces a revoked token without re-creating the store');

// a locked device whose token was revoked still opens its saved copy, so the token can be replaced
await page.locator('#calOn details summary').click();
await page.locator('#btnLock').click();
await page.waitForFunction(() => /Locked/.test(document.getElementById('calStatus').textContent));
gh.revoked.add('Bearer ' + newTok);
await page.locator('#unlockPass').fill('green kettle maple drift');
await page.locator('#unlockForm button[type=submit]').click();
await page.waitForFunction(() => /did not accept the token/.test(document.getElementById('calMsg').textContent), null, {timeout: 20000});
assert.match(await text('#calStatus'), /Unlocked/);
assert.equal(await page.locator('#runsBody tr').count(), 2);
gh.revoked.delete('Bearer ' + newTok);
step('unlocks the saved copy when the token has been revoked');

// mobile layout
await page.setViewportSize({width: 390, height: 900});
await shot('05-mobile');
assert.deepEqual(problems, [], 'no console errors or CSP violations');
step('no console errors or CSP violations');

await browser.close();
server.close();
console.log('all browser checks passed');
