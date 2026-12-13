/* Run intake: personal calibration screens and the encrypted GitHub store. */
import * as V from './vault.js';
import * as M from './model.js';

const LS_KEY = 'run-intake:accessKey', LS_CACHE = 'run-intake:cache', LS_USE = 'run-intake:useCal';
const $ = id => document.getElementById(id);
const pad = x => (x < 10 ? '0' : '') + x;
const SUN = ['no sun', 'some sun', 'full sun'];
const KIT = {light: 'singlet', tee: 't-shirt', long: 'long kit'};

function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage off */ } }
function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* storage off */ } }
const dmy = iso => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '');
const hms = min => { const t = Math.round(min * 60), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60; return (h ? h + ':' + pad(m) : m) + ':' + pad(s); };
function parseTime(str) {
  const s = String(str || '').trim();
  if (/^\d{1,3}$/.test(s)) return +s;                              // plain minutes
  const m = s.match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/);
  if (!m) return NaN;
  return m[3] !== undefined ? (+m[1]) * 60 + (+m[2]) + (+m[3]) / 60 : (+m[1]) + (+m[2]) / 60;
}
const todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };

export function initCalibration({onChange, context}) {
  const st = {mode: 'off', cfg: null, dataKey: null, salt: null, iter: V.KDF_ITERATIONS, doc: null, sha: null, dirty: false,
    busy: false, last: null, editing: null};
  const framed = window.top !== window.self;
  const noCrypto = !(window.crypto && crypto.subtle && window.indexedDB);

  // ---------- messages and state ----------
  const say = (t, id = 'calMsg') => { $(id).textContent = t || ''; };
  function setBusy(b, label) {
    st.busy = b;
    document.querySelectorAll('#calibration button, dialog button[type=submit]').forEach(x => { x.disabled = b; });
    if (b && label) say(label);
  }
  function render() {
    $('calOff').classList.toggle('hidden', st.mode !== 'off');
    $('calLocked').classList.toggle('hidden', st.mode !== 'locked');
    $('calOn').classList.toggle('hidden', st.mode !== 'unlocked');
    const chip = $('calChip');
    chip.classList.remove('on', 'locked');
    if (framed || noCrypto) {
      $('calStatus').textContent = framed ? 'Calibration is turned off when this page is shown inside another site.' :
        'Calibration needs a secure (https) page in a modern browser.';
      ['calOff', 'calLocked', 'calOn'].forEach(id => $(id).classList.add('hidden'));
      chip.textContent = 'No calibration';
      return;
    }
    if (st.mode === 'off') { $('calStatus').textContent = 'Not set up on this device.'; chip.textContent = 'No calibration'; }
    if (st.mode === 'locked') { $('calStatus').textContent = 'Locked. Enter your passphrase to load your weigh-ins.'; chip.textContent = 'Calibration locked'; chip.classList.add('locked'); }
    if (st.mode === 'unlocked') {
      const n = st.doc ? st.doc.runs.length : 0;
      $('calStatus').textContent = 'Unlocked. ' + n + ' weigh-in' + (n === 1 ? '' : 's') + ' stored' + (st.dirty ? ', changes waiting to be saved' : '') + '.';
      $('cWhere').textContent = 'Stored in ' + st.cfg.repo + ', file ' + st.cfg.path + ' (branch ' + st.cfg.branch + '). The file holds only ciphertext.';
      chip.classList.add('on');
      const k = st.last;
      chip.textContent = k && k.active ? 'Calibrated ×' + k.factor.toFixed(2) : 'Calibration on';
    }
  }

  // ---------- local cache of the encrypted file (for offline use) ----------
  const where = (cfg = st.cfg) => cfg ? cfg.repo + '/' + cfg.path : '';
  function saveCache(env, sha, dirty) { lsSet(LS_CACHE, JSON.stringify({where: where(), env, sha, dirty: !!dirty})); }
  function readCache(cfg = st.cfg) {
    try { const c = JSON.parse(lsGet(LS_CACHE) || 'null'); return c && c.where === where(cfg) ? c : null; } catch (e) { return null; }
  }

  // ---------- opening the store ----------
  async function openStore(cfg, pass, stay, {allowCreate}) {
    let info;
    try { info = await V.checkRepo(cfg); }
    catch (e) {
      if (e.code === 'offline') return openOffline(cfg, pass, stay);
      if (e.code === 'auth' && !allowCreate && readCache(cfg)) {   // expired or revoked token: open the saved copy so it can be replaced
        await openOffline(cfg, pass, stay);
        say('GitHub did not accept the token (expired or revoked). Showing the copy saved on this device. Use Replace token under Store settings to keep saving.');
        return;
      }
      throw e;
    }
    cfg.branch = info.default_branch && /^[A-Za-z0-9._\/-]{1,100}$/.test(info.default_branch) ? info.default_branch : cfg.branch;
    const {env, sha} = await V.pullFile(cfg);
    let salt, iter = V.KDF_ITERATIONS, key, doc, curEnv = env, curSha = sha;
    if (env) {
      ({salt, iterations: iter} = V.envelopeSalt(env));
      key = await V.deriveDataKey(pass, salt, iter);
      try { doc = await V.openDoc(env, key); }
      catch (e) {
        if (e.code !== 'passphrase') throw e;
        throw new V.VaultError('passphrase', allowCreate
          ? 'A calibration file already exists at that location and this passphrase does not open it. Use the passphrase you set before, or choose another file name.'
          : 'This passphrase opens the access key but not the records. The passphrase was probably changed on another device: use your newest access key and passphrase.');
      }
    } else {
      salt = V.newSalt();
      key = await V.deriveDataKey(pass, salt, iter);
      doc = V.emptyDoc();
      curEnv = await V.sealDoc(doc, key, salt, iter);
      curSha = await V.pushFile(cfg, curEnv, null);
      if (curSha === null) throw new V.VaultError('conflict', 'The file was created on another device at the same moment. Try again.');
    }
    Object.assign(st, {mode: 'unlocked', cfg, dataKey: key, salt, iter, doc, sha: curSha, dirty: false});
    const cached = readCache();
    saveCache(curEnv, curSha, false);
    if (cached && cached.dirty && cached.env) {     // edits made offline on this device: merge them in
      try { st.doc = V.mergeDocs(st.doc, await V.openDoc(cached.env, key)); st.dirty = true; await save(); } catch (e) { /* stale cache */ }
    }
    if (stay) await V.rememberDevice(cfg, key, salt, iter); else await V.forgetDevice();
  }
  async function openOffline(cfg, pass, stay) {
    st.cfg = cfg;
    const c = readCache();
    if (!c || !c.env) throw new V.VaultError('offline', 'Could not reach GitHub, and there is no saved copy on this device yet.');
    const {salt, iterations} = V.envelopeSalt(c.env);
    const key = await V.deriveDataKey(pass, salt, iterations);
    const doc = await V.openDoc(c.env, key);
    Object.assign(st, {mode: 'unlocked', cfg, dataKey: key, salt, iter: iterations, doc, sha: c.sha, dirty: !!c.dirty});
    if (stay) await V.rememberDevice(cfg, key, salt, iterations);
    say('Offline: showing the copy saved on this device. Changes will be saved to GitHub when you are back online.');
  }

  // ---------- saving ----------
  async function save() {
    let env = await V.sealDoc(st.doc, st.dataKey, st.salt, st.iter);
    st.dirty = true;
    saveCache(env, st.sha, true);
    try {
      let sha = await V.pushFile(st.cfg, env, st.sha);
      if (sha === null) {                          // changed elsewhere: merge and try once more
        const remote = await V.pullFile(st.cfg);
        if (remote.env) st.doc = V.mergeDocs(st.doc, await V.openDoc(remote.env, st.dataKey));
        env = await V.sealDoc(st.doc, st.dataKey, st.salt, st.iter);
        sha = await V.pushFile(st.cfg, env, remote.sha);
        if (sha === null) throw new V.VaultError('conflict', 'Your records changed on another device at the same moment. Reload from GitHub and try again.');
      }
      st.sha = sha; st.dirty = false;
      saveCache(env, sha, false);
      say('Saved to GitHub.');
    } catch (e) {
      say(e.code === 'offline' ? 'Saved on this device. It will be sent to GitHub when you are back online.' : e.message);
      if (e.code === 'auth') say(e.message);
    }
    render();
  }
  async function refresh(quiet) {
    if (st.mode !== 'unlocked') return;
    try {
      const {env, sha} = await V.pullFile(st.cfg);
      if (!env) { if (st.doc.runs.length) { st.sha = null; await save(); } return; }
      let remote;
      try { remote = await V.openDoc(env, st.dataKey); }
      catch (e) {
        if (e.code === 'passphrase') {           // passphrase changed on another device
          await V.forgetDevice();
          Object.assign(st, {mode: 'locked', dataKey: null, doc: null, cfg: null});
          say('The passphrase was changed on another device. Unlock with your new access key and passphrase.');
          render(); onChange();
          return;
        }
        throw e;
      }
      if (st.dirty) { st.doc = V.mergeDocs(st.doc, remote); st.sha = sha; await save(); }
      else if (!V.sameDoc(st.doc, remote) || st.sha !== sha) { st.doc = remote; st.sha = sha; saveCache(env, sha, false); }
      if (!quiet) say('Up to date with GitHub.');
    } catch (e) { if (!quiet || e.code !== 'offline') say(e.message); }
    render(); onChange();
  }

  // ---------- dialogs ----------
  document.querySelectorAll('dialog [data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
  function confirmBox(text) {
    return new Promise(resolve => {
      const d = $('dlgConfirm');
      $('confirmText').textContent = text;
      d.returnValue = '';
      d.addEventListener('close', () => resolve(d.returnValue === 'yes'), {once: true});
      d.showModal();
    });
  }
  function showKey(key) {
    $('keyOut').value = key;
    $('keyMsg').textContent = '';
    $('dlgKey').showModal();
  }
  $('btnCopyKey').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('keyOut').value); $('keyMsg').textContent = 'Copied. Paste it into your password manager.'; }
    catch (e) { $('keyOut').select(); $('keyMsg').textContent = 'Select the text and copy it.'; }
  });

  $('btnCreate').addEventListener('click', () => { $('createErr').textContent = ''; $('dlgCreate').showModal(); });
  const openConnect = () => { $('connectErr').textContent = ''; $('dlgConnect').showModal(); };
  $('btnConnect').addEventListener('click', openConnect);
  $('btnConnect2').addEventListener('click', openConnect);

  $('createForm').addEventListener('submit', async e => {
    e.preventDefault();
    const err = t => { $('createErr').textContent = t; };
    const token = $('cToken').value.trim();
    const repo = $('cRepo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
    const path = $('cPath').value.trim();
    const pass = $('cPass').value, pass2 = $('cPass2').value;
    if (!V.TOKEN_RE.test(token)) return err('Use a fine-grained token (it starts with github_pat_). Classic tokens can reach all your repositories, so they are not accepted.');
    if (!V.REPO_RE.test(repo)) return err('Type the repository as owner/name.');
    if (!V.PATH_RE.test(path)) return err('The file name must end in .json and use letters, numbers, dots, dashes or slashes.');
    if (pass.length < V.MIN_PASSPHRASE) return err('The passphrase needs at least 12 characters.');
    if (pass !== pass2) return err('The two passphrases do not match.');
    setBusy(true, 'Checking the repository and encrypting...');
    try {
      const cfg = {v: 1, token, repo, path, branch: 'main'};
      await openStore(cfg, pass, $('cStay').checked, {allowCreate: true});
      const key = await V.makeAccessKey(st.cfg, pass);
      lsSet(LS_KEY, key);
      $('createForm').reset();
      $('cPath').value = V.DEFAULT_PATH;
      $('dlgCreate').close();
      say('Store ready.');
      render(); onChange();
      showKey(key);
    } catch (ex) { err(ex.message); say(''); }
    finally { setBusy(false); }
  });

  async function connectWith(key, pass, stay, errEl) {
    setBusy(true, 'Unlocking...');
    try {
      const cfg = await V.openAccessKey(key, pass);
      await openStore(cfg, pass, stay, {allowCreate: false});
      lsSet(LS_KEY, String(key).replace(/\s+/g, ''));
      if (!/Offline|did not accept/.test($('calMsg').textContent)) say('Unlocked.');   // keep openStore's notice
      render(); onChange();
      return true;
    } catch (ex) { say(''); errEl.textContent = ex.message; return false; }   // errEl may be the status line itself
    finally { setBusy(false); }
  }
  $('connectForm').addEventListener('submit', async e => {
    e.preventDefault();
    $('connectErr').textContent = '';
    if (await connectWith($('kKey').value, $('kPass').value, $('kStay').checked, $('connectErr'))) {
      $('connectForm').reset();
      $('dlgConnect').close();
    }
  });
  $('unlockForm').addEventListener('submit', async e => {
    e.preventDefault();
    const key = lsGet(LS_KEY);
    if (!key) { st.mode = 'off'; render(); return; }
    if (await connectWith(key, $('unlockPass').value, $('unlockStay').checked, $('calMsg'))) $('unlockForm').reset();
  });

  async function forget() {
    if (!await confirmBox('This removes the access key and the saved copy from this device. Your records stay in your GitHub repository, and you can connect again with your access key and passphrase.')) return;
    await V.forgetDevice();
    lsDel(LS_KEY); lsDel(LS_CACHE);
    Object.assign(st, {mode: 'off', cfg: null, dataKey: null, salt: null, doc: null, sha: null, dirty: false, last: null});
    say('This device has forgotten the store.');
    render(); onChange();
  }
  $('btnForget').addEventListener('click', forget);
  $('btnForgetLocked').addEventListener('click', forget);
  $('btnLock').addEventListener('click', async () => {
    await V.forgetDevice();
    Object.assign(st, {mode: 'locked', cfg: null, dataKey: null, salt: null, doc: null, sha: null, last: null});
    say('Locked.');
    render(); onChange();
  });
  $('btnRefresh').addEventListener('click', async () => { setBusy(true, 'Loading...'); await refresh(false); setBusy(false); });
  $('btnShowKey').addEventListener('click', () => { const k = lsGet(LS_KEY); if (k) showKey(k); else say('No access key is stored on this device.'); });
  $('useCal').checked = lsGet(LS_USE) !== '0';
  $('useCal').addEventListener('change', () => { lsSet(LS_USE, $('useCal').checked ? '1' : '0'); onChange(); });

  $('btnChangePass').addEventListener('click', () => { $('passErr').textContent = ''; $('dlgPass').showModal(); });

  // ---------- replace token (rotation without re-creating the store) ----------
  $('btnToken').addEventListener('click', () => { $('tokenForm').reset(); $('tokenErr').textContent = ''; $('dlgToken').showModal(); });
  $('tokenForm').addEventListener('submit', async e => {
    e.preventDefault();
    const err = t => { $('tokenErr').textContent = t; };
    const token = $('tNew').value.trim(), pass = $('tPass').value;
    if (!V.TOKEN_RE.test(token)) return err('Use a fine-grained token (it starts with github_pat_). Classic tokens are not accepted.');
    if (st.cfg && token === st.cfg.token) return err('This is the token already in use.');
    setBusy(true, 'Checking the new token...');
    try {
      const cfg = {...st.cfg, token};
      await V.checkRepo(cfg);                                   // reaches the repository, which must be private
      const {env} = await V.pullFile(cfg);
      if (!env) throw new V.VaultError('missing', 'The new token cannot see your calibration file. Check that it was given access to the right repository.');
      const {salt, iterations} = V.envelopeSalt(env);
      await V.openDoc(env, await V.deriveDataKey(pass, salt, iterations));   // proves this is the current passphrase
      const accessKey = await V.makeAccessKey(cfg, pass);
      st.cfg = cfg;
      lsSet(LS_KEY, accessKey);
      if (await V.recallDevice()) await V.rememberDevice(cfg, st.dataKey, st.salt, st.iter);
      $('tokenForm').reset();
      $('dlgToken').close();
      say('Token replaced. Save the new access key, then delete the old token on GitHub. Other devices need the new access key.');
      showKey(accessKey);
      if (st.dirty) await save();
    } catch (ex) { err(ex.message); say(''); }
    finally { setBusy(false); render(); }
  });
  $('passForm').addEventListener('submit', async e => {
    e.preventDefault();
    const p1 = $('pNew').value, p2 = $('pNew2').value, err = t => { $('passErr').textContent = t; };
    if (p1.length < V.MIN_PASSPHRASE) return err('The passphrase needs at least 12 characters.');
    if (p1 !== p2) return err('The two passphrases do not match.');
    setBusy(true, 'Re-encrypting...');
    try {
      await refresh(true);                         // start from the newest copy
      const salt = V.newSalt(), key = await V.deriveDataKey(p1, salt);
      const env = await V.sealDoc(st.doc, key, salt);
      const sha = await V.pushFile(st.cfg, env, st.sha);
      if (sha === null) throw new V.VaultError('conflict', 'Your records changed on another device. Reload from GitHub and try again.');
      Object.assign(st, {dataKey: key, salt, iter: V.KDF_ITERATIONS, sha, dirty: false});
      saveCache(env, sha, false);
      const accessKey = await V.makeAccessKey(st.cfg, p1);
      lsSet(LS_KEY, accessKey);
      if (await V.recallDevice()) await V.rememberDevice(st.cfg, key, salt);
      $('passForm').reset();
      $('dlgPass').close();
      say('Passphrase changed. Save the new access key; the old one no longer opens your records.');
      showKey(accessKey);
    } catch (ex) { err(ex.message); say(''); }
    finally { setBusy(false); render(); }
  });

  // ---------- weigh-in form ----------
  const F = id => $(id);
  function profile() { return (context && context().profile) || {}; }
  function readRunForm() {
    const mode = F('rHumMode').value, hum = parseFloat(F('rHum').value);
    const fl = parseFloat(F('rFluid').value), ur = parseFloat(F('rUrine').value);
    return V.normaliseRun({
      id: st.editing || V.newId(),
      date: F('rDate').value,
      distanceKm: parseFloat(F('rDist').value),
      durationMin: parseTime(F('rTime').value),
      tempC: parseFloat(F('rTemp').value),
      dewPointC: mode === 'dp' && Number.isFinite(hum) ? hum : null,
      humidityPct: mode === 'rh' && Number.isFinite(hum) ? hum : null,
      sun: parseInt(F('rSun').value, 10),
      windKmh: F('rWind').value === '' ? null : parseFloat(F('rWind').value),
      kit: F('rKit').value,
      preKg: F('rPre').value === '' ? null : parseFloat(F('rPre').value),
      lostKg: parseFloat(F('rLost').value),
      fluidL: Number.isFinite(fl) ? fl / 1000 : 0,
      urineL: Number.isFinite(ur) ? ur / 1000 : 0,
      note: F('rNote').value,
      exclude: F('rExclude').checked,
      t: Date.now()
    });
  }
  function preview() {
    const r = readRunForm();
    if (!r || !(r.durationMin > 0) || !(r.distanceKm > 0) || r.tempC === null || r.lostKg === null) { F('rPreview').textContent = 'Fill in distance, time, temperature, humidity and weight lost to see the result.'; return; }
    const m = M.measuredSweat(r, profile());
    F('rPreview').textContent = 'Sweat about ' + m.sweatL.toFixed(2) + ' L (' + m.sweatLh.toFixed(2) + ' L/hr), after removing ' +
      (m.nonSweat.respWaterL + m.nonSweat.co2o2Kg).toFixed(2) + ' kg of breath water and CO2. The model predicted ' +
      m.predictedLh.toFixed(2) + ' L/hr for these conditions, so this run’s ratio is ×' + m.ratio.toFixed(2) + '.';
  }
  F('runForm').addEventListener('input', preview);
  function openRun(rec) {
    st.editing = rec ? rec.id : null;
    F('dlgRunTitle').textContent = rec ? 'Edit weigh-in' : 'Add a weigh-in';
    F('runErr').textContent = '';
    F('runForm').reset();
    const r = rec || {date: todayISO(), sun: 0, kit: 'light', fluidL: 0};
    F('rDate').max = todayISO();
    F('rDate').value = r.date || todayISO();
    F('rDist').value = r.distanceKm || '';
    F('rTime').value = r.durationMin ? hms(r.durationMin) : '';
    F('rTemp').value = r.tempC === null || r.tempC === undefined ? '' : r.tempC;
    F('rHumMode').value = r.humidityPct !== null && r.humidityPct !== undefined && (r.dewPointC === null || r.dewPointC === undefined) ? 'rh' : 'dp';
    F('rHum').value = F('rHumMode').value === 'rh' ? r.humidityPct : (r.dewPointC === null || r.dewPointC === undefined ? '' : r.dewPointC);
    F('rSun').value = String(r.sun || 0);
    F('rWind').value = r.windKmh === null || r.windKmh === undefined ? '' : r.windKmh;
    F('rKit').value = r.kit || 'light';
    F('rPre').value = r.preKg === null || r.preKg === undefined ? '' : r.preKg;
    F('rLost').value = r.lostKg === null || r.lostKg === undefined ? '' : r.lostKg;
    F('rFluid').value = Math.round((r.fluidL || 0) * 1000);
    F('rUrine').value = r.urineL ? Math.round(r.urineL * 1000) : '';
    F('rNote').value = r.note || '';
    F('rExclude').checked = !!r.exclude;
    preview();
    F('dlgRun').showModal();
  }
  $('btnAddRun').addEventListener('click', () => openRun(null));
  F('runForm').addEventListener('submit', async e => {
    e.preventDefault();
    const r = readRunForm();
    const err = t => { F('runErr').textContent = t; };
    if (!r || !r.date) return err('Enter the date.');
    if (r.date > todayISO()) return err('The date cannot be in the future.');
    if (!(r.durationMin >= 1)) return err('Enter the time as h:mm:ss, mm:ss or minutes.');
    if (!(r.distanceKm > 0)) return err('Enter the distance.');
    if (r.tempC === null) return err('Enter the temperature.');
    if (r.dewPointC === null && r.humidityPct === null) return err('Enter the humidity.');
    if (r.lostKg === null) return err('Enter the weight lost (0 if none).');
    const runs = st.doc.runs.filter(x => x.id !== r.id);
    runs.push(r);
    st.doc = V.normaliseDoc({...st.doc, runs});
    F('dlgRun').close();
    setBusy(true, 'Saving...');
    await save();
    setBusy(false);
    onChange();
  });

  // ---------- runs table ----------
  function renderTable(result) {
    const body = $('runsBody');
    body.textContent = '';
    const rows = result ? result.rows : [];
    if (!rows.length) {
      const tr = document.createElement('tr'), td = document.createElement('td');
      td.colSpan = 7; td.className = 'hint'; td.textContent = 'No weigh-ins yet. Add your first one after a training run.';
      tr.append(td); body.append(tr);
    }
    for (const row of rows) {
      const r = row.rec, tr = document.createElement('tr');
      if (!row.used) tr.className = 'off';
      const humTxt = r.dewPointC !== null ? 'dp ' + r.dewPointC + '°C' : r.humidityPct !== null ? r.humidityPct + '% RH' : '';
      const cells = [
        dmy(r.date),
        r.distanceKm.toFixed(1) + ' km, ' + hms(r.durationMin) + (r.note ? '. ' + r.note : ''),
        r.tempC + '°C, ' + humTxt + ', ' + SUN[r.sun] + (r.windKmh ? ', wind ' + r.windKmh : '') + ', ' + KIT[r.kit],
        (r.lostKg === null ? '?' : r.lostKg.toFixed(2)) + ' kg + ' + (r.fluidL || 0).toFixed(2) + ' L',
        row.sweatLh !== undefined ? row.sweatLh.toFixed(2) + ' vs ' + row.predictedLh.toFixed(2) + ' L/hr (×' + row.ratio.toFixed(2) + ')' : '–',
        row.used ? row.weight.toFixed(2) : 'not used: ' + row.reason
      ];
      for (const t of cells) { const td = document.createElement('td'); td.textContent = t; tr.append(td); }
      const act = document.createElement('td');
      act.className = 'act';
      const edit = document.createElement('button');
      edit.type = 'button'; edit.className = 'linkbtn'; edit.textContent = 'Edit';
      edit.setAttribute('aria-label', 'Edit weigh-in from ' + dmy(r.date));
      edit.addEventListener('click', () => openRun(r));
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'linkbtn danger'; del.textContent = 'Delete';
      del.setAttribute('aria-label', 'Delete weigh-in from ' + dmy(r.date));
      del.addEventListener('click', async () => {
        if (!await confirmBox('Delete the weigh-in from ' + dmy(r.date) + '?')) return;
        st.doc = V.normaliseDoc({...st.doc, runs: st.doc.runs.filter(x => x.id !== r.id), deleted: {...st.doc.deleted, [r.id]: Date.now()}});
        setBusy(true, 'Saving...');
        await save();
        setBusy(false);
        onChange();
      });
      act.append(edit, del);
      tr.append(act);
      body.append(tr);
    }
  }

  // ---------- what the calculator asks for ----------
  function factorFor({todayWreq, asOf, profile: prof}) {
    if (st.mode !== 'unlocked' || !st.doc) { st.last = null; render(); return {active: false}; }
    const c = M.calibrate(st.doc.runs, {todayWreq, asOf, profile: prof});
    const active = $('useCal').checked && c.n > 0;
    st.last = {...c, active};
    $('cFactor').textContent = c.n > 0 ? '×' + c.factor.toFixed(2) : '×1.00';
    $('cFactorSub').textContent = c.n === 0 ? 'no usable weigh-ins yet' :
      (c.spread !== null ? 'runs scatter by about ±' + Math.round(c.spread * 100) + '%' : 'from one weigh-in, so pulled halfway towards 1') +
      ($('useCal').checked ? '' : '. Not applied (switched off below)');
    $('cRuns').textContent = String(c.n);
    $('cRunsSub').textContent = 'effective weight ' + c.weight.toFixed(1) + ' (the model counts as 1)';
    renderTable(c);
    render();
    return st.last;
  }

  // ---------- start ----------
  window.addEventListener('online', () => { if (st.mode === 'unlocked' && st.dirty) refresh(true); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && st.mode === 'unlocked') refresh(true); });
  (async () => {
    if (framed || noCrypto) { render(); return; }
    const remembered = await V.recallDevice();
    if (remembered) {
      Object.assign(st, {mode: 'unlocked', cfg: remembered.payload, dataKey: remembered.dataKey, salt: remembered.salt,
        iter: remembered.iterations || V.KDF_ITERATIONS, doc: V.emptyDoc()});
      const c = readCache();
      if (c && c.env) { try { st.doc = await V.openDoc(c.env, st.dataKey); st.sha = c.sha; st.dirty = !!c.dirty; } catch (e) { /* refetch below */ } }
      render(); onChange();
      await refresh(true);
    } else {
      st.mode = lsGet(LS_KEY) ? 'locked' : 'off';
      render();
    }
  })();

  return {factorFor};
}
