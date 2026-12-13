/* Run intake: page logic. The model lives in model.js and the encrypted store in vault.js / calibration.js. */
import * as M from './model.js';
import {initCalibration} from './calibration.js';

const APP_VERSION = '1.0.0';
const $ = id => document.getElementById(id);
const LS_INPUTS = 'run-intake:inputs', LS_THEME = 'run-intake:theme';

function showError(msg) {
  const box = $('errBox');
  if (!box) return;
  box.textContent = '';
  const d = document.createElement('div');
  d.className = 'banner alert';
  const s = document.createElement('strong');
  s.textContent = 'Something went wrong';
  d.append(s, document.createTextNode(msg));
  box.append(d);
}
window.addEventListener('error', e => showError(String(e.message)));
window.addEventListener('unhandledrejection', e => showError(String(e.reason && e.reason.message || e.reason)));

// ---------- constants carried over from the original calculator ----------
const CUP_ML = 90;
const FLASK_G = 70, FLASK_ML = 95, THIRD_G = Math.round(FLASK_G / 3);
const LEMON = ['1/4', '1/2', '3/4', '1 whole'];
const NA_MW = 22.99, NACL_MW = 58.44, NA_FRAC = NA_MW / NACL_MW;
const NA_DEFAULT_PER_FLASK = 290;
const SALT_TYPES = {fine: {d: 1.2, name: 'fine table salt'}, coarse: {d: 1.0, name: 'coarse salt'}, flaky: {d: 0.6, name: 'flaky sea salt'}};
const EIGHTHS = ['', '1/8', '1/4', '3/8', '1/2', '5/8', '3/4', '7/8'];
const SUN_TXT = ['no sun', 'some sun', 'full sun'];

let batch = 1;
let plan = null;

// ---------- helpers ----------
const clamp = M.clamp;
function num(el, fallback) { const v = parseFloat(el.value); return Number.isFinite(v) ? v : fallback; }
function numOrNull(el) { const v = parseFloat(el.value); return Number.isFinite(v) ? v : null; }
const pad = x => (x < 10 ? '0' : '') + x;
export function fmtTime(hrs) {
  const t = Math.round(hrs * 3600), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h > 0 ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
}
const paceLabel = sec => Math.floor(sec / 60) + ':' + pad(sec % 60);
const round50 = ml => Math.round(ml / 50) * 50;
const round10 = x => Math.round(x / 10) * 10;
const rng = (lo, hi) => (lo === hi ? String(hi) : lo + '-' + hi);
const each = (list, fn) => Array.prototype.forEach.call(list, fn);
const pressed = (group, attr) => { const b = $(group).querySelector('.pill[aria-pressed="true"]'); return b ? b.getAttribute(attr) : null; };
function setPressed(group, attr, value) {
  each($(group).querySelectorAll('.pill'), b => b.setAttribute('aria-pressed', b.getAttribute(attr) === String(value) ? 'true' : 'false'));
}
function setHTML(id, value, unit) {
  const el = $(id);
  el.textContent = String(value);
  if (unit) { const u = document.createElement('span'); u.className = 'u'; u.textContent = ' ' + unit; el.append(u); }
}
function banner(kind, title, text, extra) {
  const d = document.createElement('div');
  d.className = 'banner ' + kind;
  if (kind === 'alert') d.setAttribute('role', 'alert');
  const s = document.createElement('strong');
  s.textContent = title;
  d.append(s, document.createTextNode(text));
  if (extra) { const p = document.createElement('p'); p.textContent = extra; d.append(p); }
  return d;
}
function eighthsLabel(n8) {
  const whole = Math.floor(n8 / 8), rem = n8 % 8;
  if (whole === 0) return EIGHTHS[rem] + ' tsp';
  return whole + (rem ? ' ' + EIGHTHS[rem] : '') + ' tsp';
}
const saltGrams = naMg => naMg / NA_FRAC / 1000;
const naFromGrams = g => g * 1000 * NA_FRAC;
const todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };

// ---------- pace presets: 3:30 to 7:30 in 15 s steps ----------
(function buildPaces() {
  const sel = $('paceSel'), frag = document.createDocumentFragment();
  for (let s = 210; s <= 450; s += 15) {
    const o = document.createElement('option');
    o.value = String(s);
    o.textContent = paceLabel(s) + ' /km';
    frag.append(o);
  }
  sel.append(frag);
})();

// ---------- theme ----------
const themes = ['auto', 'light', 'dark'];
function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  $('themeBtn').textContent = t.charAt(0).toUpperCase() + t.slice(1);
}
$('themeBtn').addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'auto';
  const next = themes[(themes.indexOf(cur) + 1) % themes.length];
  applyTheme(next);
  try { localStorage.setItem(LS_THEME, next); } catch (e) { /* storage off */ }
});
try { const t = localStorage.getItem(LS_THEME); if (themes.includes(t)) applyTheme(t); } catch (e) { /* storage off */ }

// ---------- inputs ----------
function paceSeconds() {
  const m = clamp(Math.round(num($('paceMin'), 5)), 2, 12), s = clamp(Math.round(num($('paceSec'), 0)), 0, 59);
  return m * 60 + s;
}
function syncSelects() {
  const d = num($('dist'), 0), ds = $('distSel');
  ds.value = '';
  for (const o of ds.options) if (o.value && Math.abs(parseFloat(o.value) - d) < 0.001) { ds.value = o.value; break; }
  const ps = $('paceSel'), sec = String(paceSeconds());
  ps.value = '';
  for (const o of ps.options) if (o.value === sec) { ps.value = sec; break; }
}
function humidity(tempC) {
  const mode = pressed('humMode', 'data-mode') || 'dp';
  const v = numOrNull($('hum'));
  if (v === null) return {mode, dewPointC: null, humidityPct: 55};
  return mode === 'dp' ? {mode, dewPointC: Math.min(v, tempC), humidityPct: null, raw: v} : {mode, dewPointC: null, humidityPct: clamp(v, 1, 100), raw: v};
}
function updateHumHint(tempC, h) {
  const el = $('humHint');
  if (h.mode === 'dp') {
    if (h.dewPointC === null) { el.textContent = 'Enter a dew point. 55% relative humidity is assumed until then.'; return; }
    const rh = M.rhFromDewPoint(tempC, h.dewPointC);
    el.textContent = (h.raw > tempC ? 'A dew point above the air temperature means saturated air, so it is capped. ' : '') +
      'That is about ' + Math.round(rh) + '% relative humidity at ' + tempC + '°C.';
  } else {
    el.textContent = 'That is a dew point of about ' + M.dewPointFromRH(tempC, h.humidityPct).toFixed(0) + '°C. Dew point describes humidity better, because relative humidity changes as the day warms.';
  }
}

function readInputs() {
  const tempC = clamp(num($('temp'), 18), 0, 40);
  return {
    massKg: clamp(num($('mass'), 70), 35, 200),
    heightCm: clamp(num($('height'), 175), 120, 230),
    bodyWaterFrac: parseFloat($('bodyWater').value) || 0.6,
    distanceKm: clamp(num($('dist'), 0), 0, 100),
    paceSecPerKm: paceSeconds(),
    kit: pressed('kitPills', 'data-kit') || 'light',
    tempC,
    hum: humidity(tempC),
    sun: parseInt(pressed('sunPills', 'data-sun') || '0', 10),
    windKmh: numOrNull($('wind')),
    plannedMlH: numOrNull($('planned')),
    gutLh: parseFloat($('gut').value) || 0.75,
    manualFactor: clamp(num($('manualFactor'), 1), 0.5, 2),
    extraNaMgH: clamp(num($('extraNa'), 0), 0, 2000)
  };
}
const SAVED = ['mass', 'height', 'bodyWater', 'dist', 'paceMin', 'paceSec', 'temp', 'hum', 'wind', 'planned', 'gut', 'manualFactor', 'extraNa', 'naIn', 'saltType'];
function saveInputs() {
  const o = {};
  for (const id of SAVED) o[id] = $(id).value;
  o.kit = pressed('kitPills', 'data-kit');
  o.sun = pressed('sunPills', 'data-sun');
  o.humMode = pressed('humMode', 'data-mode');
  o.batch = batch;
  try { localStorage.setItem(LS_INPUTS, JSON.stringify(o)); } catch (e) { /* storage off */ }
}
function loadInputs() {
  let o = null;
  try { o = JSON.parse(localStorage.getItem(LS_INPUTS) || 'null'); } catch (e) { o = null; }
  if (!o || typeof o !== 'object') return;
  for (const id of SAVED) if (typeof o[id] === 'string' && o[id].length < 20) $(id).value = o[id];
  if (o.kit) setPressed('kitPills', 'data-kit', o.kit);
  if (o.sun) setPressed('sunPills', 'data-sun', o.sun);
  if (o.humMode) setPressed('humMode', 'data-mode', o.humMode);
  if ([1, 2, 3, 4].includes(o.batch)) { batch = o.batch; setPressed('batchPills', 'data-n', batch); }
}

// ---------- recipe and sodium converter ----------
function renderRecipe() {
  $('rSugar').textContent = (70 * batch) + ' g';
  $('rWater').textContent = (45 * batch) + ' mL';
  $('rLemon').textContent = (10 * batch) + ' mL (~' + LEMON[batch - 1] + ' lemon)';
  $('batchCarb').textContent = '~' + (70 * batch) + ' g carbohydrate, ' + batch + ' x 150 mL flask' + (batch > 1 ? 's' : '');
  $('naDefaultHint').textContent = 'Default for ' + batch + ' flask' + (batch > 1 ? 's' : '') + ': ' + (NA_DEFAULT_PER_FLASK * batch) + ' mg. Resets when you change batch size.';
}
function renderRefTable(type) {
  const d = SALT_TYPES[type].d, body = $('naRefBody');
  body.textContent = '';
  for (const [n8, label] of [[1, '1/8 tsp'], [2, '1/4 tsp'], [4, '1/2 tsp'], [8, '1 tsp']]) {
    const ml = n8 * 5 / 8, g = ml * d;
    const tr = document.createElement('tr');
    for (const [txt, cls] of [[label + ' (' + String(+ml.toFixed(3)) + ' mL)', ''], ['~' + g.toFixed(2) + ' g', 'num'],
      ['~' + round10(naFromGrams(g)) + ' mg (' + (naFromGrams(g) / NA_MW).toFixed(1) + ' mmol)', 'num']]) {
      const td = document.createElement('td'); td.textContent = txt; if (cls) td.className = cls; tr.append(td);
    }
    body.append(tr);
  }
}
function gelSodiumPerDose() {
  const raw = parseFloat($('naIn').value);
  return Number.isFinite(raw) && raw >= 0 ? clamp(raw, 0, 5000) / batch / 3 : (NA_DEFAULT_PER_FLASK / 3);
}
function renderSodium() {
  let type = $('saltType').value;
  if (!SALT_TYPES[type]) type = 'fine';
  const d = SALT_TYPES[type].d;
  renderRefTable(type);
  const raw = parseFloat($('naIn').value);
  const ids = ['naGrams', 'naSpoon', 'naSpoonNote', 'naMmol', 'naMg', 'naPerFlask', 'naConc'];
  if (!Number.isFinite(raw) || raw < 0) {
    ids.forEach(id => { $(id).textContent = '–'; });
    $('rSalt').textContent = '–';
    $('naBanners').textContent = '';
    $('naPlanLine').textContent = 'Enter a sodium amount in mg.';
    return;
  }
  const mg = clamp(raw, 0, 5000), g = saltGrams(mg), ml = g / d, n8 = Math.round(ml / 5 * 8);
  let spoonTxt, spoonNote;
  if (mg === 0) { spoonTxt = 'None'; spoonNote = 'no salt added'; }
  else if (n8 === 0) { spoonTxt = 'Under 1/16 tsp'; spoonNote = 'too small to measure by spoon, weigh it'; }
  else {
    spoonTxt = eighthsLabel(n8);
    spoonNote = 'level ' + SALT_TYPES[type].name + ' gives ~' + round10(naFromGrams(n8 * 5 / 8 * d)) + ' mg';
    if (n8 === 1) spoonNote += '. No 1/8 spoon? Use half a level 1/4 tsp';
  }
  setHTML('naGrams', g < 10 ? g.toFixed(2) : g.toFixed(1), 'g');
  $('naSpoon').textContent = spoonTxt;
  $('naSpoonNote').textContent = spoonNote;
  setHTML('naMmol', (mg / NA_MW).toFixed(1), 'mmol');
  $('naMg').textContent = Math.round(mg) + ' mg sodium';
  const perFlask = mg / batch, perDose = perFlask / 3, conc = (perFlask / NA_MW) / (FLASK_ML / 1000);
  $('naPerFlask').textContent = Math.round(perFlask) + ' / ' + Math.round(perDose) + ' mg';
  $('naConc').textContent = '~' + Math.round(conc) + ' mmol/L in ~' + FLASK_ML + ' mL gel';
  $('rSalt').textContent = (g < 10 ? g.toFixed(2) : g.toFixed(1)) + ' g, ' + Math.round(mg) + ' mg sodium' + (n8 > 0 ? ', ~' + eighthsLabel(n8) : '');

  const nb = $('naBanners');
  nb.textContent = '';
  if (perFlask > 1200) nb.append(banner('alert', 'Likely unpalatable', 'More than 1200 mg sodium per flask is several times the concentration of typical commercial gels. Expect a strongly salty taste and a real risk of nausea or vomiting. Move any extra sodium into capsules or a salted drink and keep the gel near the default.'));
  else if (perFlask > 600) nb.append(banner('warn', 'Saltier than most commercial gels', 'Above roughly 600 mg per flask the gel becomes noticeably salty. Trial it on a training run before racing with it.'));
  nb.append(banner('warn', 'Do not use low-sodium salt blends', 'Potassium chloride blends contain far less sodium, vary by brand, and are hazardous for anyone taking ACE inhibitors, angiotensin receptor blockers, spironolactone or other potassium-sparing medicines.'));

  if (plan && plan.doses > 0 && plan.hours > 0) {
    const delivered = perDose * plan.doses, perHr = delivered / plan.hours;
    let line = 'With the current plan (' + plan.doses + ' x 1/3 flask over ' + fmtTime(plan.hours) + '), the gel delivers about ' +
      Math.round(delivered) + ' mg sodium, roughly ' + round10(perHr) + ' mg/hr. ';
    const need = plan.p.sodium[1].neededMgH;
    line += need > 0
      ? 'For typical sweat sodium, about ' + round50(need) + ' mg/hr is needed to hold blood sodium at your planned drinking. Top up with capsules or a salted drink rather than loading the gel.'
      : 'Sodium is not needed to hold blood sodium at this fluid intake, so the gel amount is a matter of taste.';
    $('naPlanLine').textContent = line;
  } else {
    $('naPlanLine').textContent = 'The current run plan does not include gel doses, so no in-run sodium comes from the flask.';
  }
}

// ---------- calibration ----------
const cal = initCalibration({
  onChange: () => calc(),
  context: () => {
    const i = readInputs();
    return {profile: {massKg: i.massKg, heightCm: i.heightCm}};
  }
});

// ---------- core calculation ----------
function clearOutputs(msg) {
  for (const id of ['oSweatRate', 'oSweat', 'oFluid', 'oCups', 'oScale', 'oCarb', 'oSodium']) $(id).textContent = '–';
  for (const id of ['oSweatNote', 'oSweatSub', 'oFluidRate', 'oDeficit', 'oCarbRate', 'oSodiumRate', 'naIntro']) $(id).textContent = '';
  $('durLine').textContent = msg;
  $('banners').textContent = '';
  $('gelPlan').textContent = '';
  $('naTable').textContent = '';
  plan = null;
}

function calc() {
  const i = readInputs();
  $('tempOut').textContent = i.tempC + '°C';
  $('caffOut').textContent = Math.round(i.massKg * 3) + ' mg';
  each($('tempPills').querySelectorAll('.pill'), b => b.setAttribute('aria-pressed', parseInt(b.getAttribute('data-temp'), 10) === i.tempC ? 'true' : 'false'));
  syncSelects();
  updateHumHint(i.tempC, i.hum);
  saveInputs();

  if (i.distanceKm <= 0) { clearOutputs('Enter a distance greater than zero.'); renderSodium(); return; }
  const hours = i.distanceKm * i.paceSecPerKm / 3600, mins = hours * 60;
  $('durLine').textContent = 'Estimated duration: ' + fmtTime(hours) + ' at ' + paceLabel(i.paceSecPerKm) + ' /km';

  // carbohydrate first, so the gel sodium can feed the sodium model
  const c = M.carbs(mins, hours);
  const cLoR = Math.round(c.lo / 5) * 5, cHiR = Math.round(c.hi / 5) * 5;
  const doses = cHiR === 0 ? 0 : Math.max(1, Math.round(((cLoR + cHiR) / 2) / THIRD_G));
  const sodiumInMg = doses * gelSodiumPerDose() + i.extraNaMgH * hours;

  // personal factor: stored calibration (weighted for today's conditions), otherwise the manual factor
  const base = {massKg: i.massKg, heightCm: i.heightCm, speedKmh: i.distanceKm / hours, tempC: i.tempC,
    dewPointC: i.hum.dewPointC, humidityPct: i.hum.humidityPct, sun: i.sun, windKmh: i.windKmh, kit: i.kit};
  const todayWreq = M.sweatRate(base, 1).wreq;
  const k = cal.factorFor({todayWreq, asOf: todayISO(), profile: {massKg: i.massKg, heightCm: i.heightCm}});
  const factor = k.active ? k.factor : i.manualFactor;
  $('factorHint').textContent = k.active
    ? 'Your stored calibration is in use (×' + k.factor.toFixed(2) + '), so this box is ignored.'
    : 'Used when no stored calibration is loaded. 1.00 means the population model.';

  const p = M.plan({...base, bodyWaterFrac: i.bodyWaterFrac, distanceKm: i.distanceKm, paceSecPerKm: i.paceSecPerKm, factor,
    plannedIntakeLh: i.plannedMlH === null ? null : i.plannedMlH / 1000, sodiumInMg, gutCeilingLh: i.gutLh});
  const f = p.fluid, sw = p.sweat;

  // sweat
  setHTML('oSweatRate', sw.lh.toFixed(2), 'L/hr');
  $('oSweatNote').textContent = k.active
    ? 'personal factor ×' + factor.toFixed(2) + ' from ' + k.n + ' weigh-in' + (k.n > 1 ? 's' : '')
    : Math.abs(factor - 1) > 0.001 ? 'manual factor ×' + factor.toFixed(2)
      : 'population model, typical error ±0.4 L/hr';
  setHTML('oSweat', p.sweatL.toFixed(2), 'L');
  $('oSweatSub').textContent = 'over ' + fmtTime(hours) + (sw.capped ? ', at the physiological ceiling' : '');

  // fluid
  const recHi = f.recHiL * 1000, recLo = f.recLoL * 1000;
  setHTML('oFluid', rng(round50(recLo), round50(recHi)), 'mL');
  $('oFluidRate').textContent = recHi > 0
    ? 'approx ' + rng(round50(recLo / hours), round50(recHi / hours)) + ' mL/hr' + (f.capped ? ' (gut ceiling)' : '')
    : 'drink to thirst';
  setHTML('oCups', recHi > 0 ? rng(Math.round(recLo / CUP_ML * 10) / 10, Math.round(recHi / CUP_ML * 10) / 10) : 0, 'cups');
  setHTML('oScale', f.scaleLossKg.toFixed(1), 'kg');
  $('oDeficit').textContent = f.scaleLossPct.toFixed(1) + '% on the scale, ' + f.deficitPct.toFixed(1) + '% water deficit, ' +
    (f.usingPlanned ? 'with your planned drinking' : recHi > 0 ? 'if you drink the upper amount' : 'with no drinking');

  // carbohydrate
  setHTML('oCarb', cHiR === 0 ? '0' : cLoR + '-' + cHiR, 'g');
  $('oCarbRate').textContent = c.rate;

  // sodium
  const na = p.sodium, typical = na[1], salty = na[3];
  if (mins < 60) {
    setHTML('oSodium', '0', 'mg');
    $('oSodiumRate').textContent = 'not needed at this duration';
  } else if (typical.neededMgH > 0) {
    setHTML('oSodium', rng(round50(typical.neededMgH), round50(salty.neededMgH)), 'mg/hr');
    $('oSodiumRate').textContent = 'needed to hold blood sodium (typical to very salty sweat)';
  } else if (salty.neededMgH > 0) {
    setHTML('oSodium', '0-' + round50(salty.neededMgH), 'mg/hr');
    $('oSodiumRate').textContent = 'only needed if your sweat is very salty; otherwise to taste';
  } else {
    $('oSodium').textContent = 'To taste';
    $('oSodiumRate').textContent = 'not needed to protect blood sodium at this fluid intake';
  }
  $('naIntro').textContent = 'Over ' + fmtTime(hours) + ', drinking ' + Math.round(f.intakeL * 1000 / hours) + ' mL/hr and taking about ' +
    Math.round(sodiumInMg / hours) + ' mg/hr of sodium (gels plus extras). Blood sodium is assumed to start at 140 mmol/L.';
  const tb = $('naTable');
  tb.textContent = '';
  for (const b of na) {
    const tr = document.createElement('tr');
    if (b.projectedNa < 135) tr.className = 'na-row-hi';
    const cells = [
      b.sweatNa + ' mmol/L (' + Math.round(b.sweatNa * NA_MW / 10) * 10 + ' mg/L)',
      round10(b.lossMgH) + ' mg/hr',
      b.neededMgH > 0 ? round10(b.neededMgH) + ' mg/hr (' + Math.round(b.neededPctOfLoss) + '% of loss)' : 'none',
      b.projectedNa.toFixed(0) + ' mmol/L' + (b.projectedNa < 135 ? ', low' : '')
    ];
    for (const t of cells) { const td = document.createElement('td'); td.textContent = t; tr.append(td); }
    tb.append(tr);
  }

  // banners
  const bx = $('banners');
  bx.textContent = '';
  if (sw.regime === 'uncompensable') {
    bx.append(banner('alert', 'Beyond what sweating can cool',
      'At this pace and in these conditions your body cannot evaporate enough sweat to stay in heat balance, so core temperature will keep rising. Slow down substantially, find shade, or move the run to a cooler time. Drinking more does not fix this.'));
  } else if (sw.regime === 'near-limit') {
    bx.append(banner('warn', 'Close to the limit of evaporative cooling',
      'Most of your skin will be wet and much of the sweat will drip off without cooling you. Sweat estimates are least certain here. Expect to slow down, start conservatively and pre-cool if you can.'));
  }
  if (f.capped) {
    bx.append(banner('alert', 'Absorption ceiling reached',
      'Estimated sweat loss (' + p.sweatL.toFixed(2) + ' L) is more than the gut can realistically absorb over ' + fmtTime(hours) +
      ', so intake is capped at ' + Math.round(i.gutLh * 1000) + ' mL/hr. Drinking beyond this pools in the stomach and causes nausea and cramping.',
      'Expect a water deficit of about ' + f.deficitPct.toFixed(1) + '% of body mass. Start well hydrated, take some sodium with your fluid, and ease the pace in the heat.'));
  }
  if (f.overDrinking) {
    bx.append(banner('alert', 'Planned drinking is more than your sweat loss',
      'Drinking more than you sweat dilutes blood sodium and is the main cause of exercise-associated hyponatraemia. Sodium in drinks or gels does not prevent it.',
      'Projected blood sodium at the finish: ' + typical.projectedNa.toFixed(0) + ' mmol/L for typical sweat sodium.'));
  } else if (typical.projectedNa < 135) {
    bx.append(banner('alert', 'Blood sodium may fall', 'At this drinking rate, blood sodium is projected to fall to about ' + typical.projectedNa.toFixed(0) + ' mmol/L for typical sweat sodium. Drink less or add sodium.'));
  }
  if (mins > 120 && sw.lh > 1.2) {   // ACSM/AND/DC 2016 trigger: over ~2 h and sweat over ~1.2 L/h
    bx.append(banner('info', 'Guidelines: consider sodium',
      'Sports nutrition guidelines suggest sodium for efforts over about 2 hours with sweat over about 1.2 L/hr, especially if your sweat is salty, even when blood sodium is projected to hold. No amount is specified, and the few trials (all at high risk of bias) show little or no performance benefit. Reasonable if you tolerate it, not essential.'));
  }
  if (f.noPlanNeeded && mins >= 45) {
    bx.append(banner('info', 'No fixed drinking plan needed',
      'Projected water loss stays within 2% of body mass, the stricter end of the 2 to 3% range. Drink to thirst. Sustained intake above your sweat rate, particularly of plain water, is the mechanism behind exercise-associated hyponatraemia.'));
  }
  if (mins > 150) {
    bx.append(banner('warn', 'Multiple transportable carbohydrates required',
      'Above roughly 60 g/hr, glucose alone saturates intestinal SGLT1 transport. Use a glucose and fructose source (sucrose works, as does a 2:1 maltodextrin to fructose blend) and build up to this intake in training over 4 to 6 weeks.'));
  }
  if (i.tempC >= 26 && sw.regime === 'compensable') {
    bx.append(banner('warn', 'Heat', 'At ' + i.tempC + '°C, expect a slower pace for the same effort regardless of fluid strategy. Pre-cooling, shade and a conservative start matter more than the last 200 mL of fluid.'));
  }
  if (mins > 0 && mins < 45) {
    bx.append(banner('warn', 'Short session', 'Under 45 minutes there is no meaningful performance benefit to in-run carbohydrate or fluid. Rehydrate afterwards.'));
  }

  // gel timing
  const gp = $('gelPlan');
  gp.textContent = '';
  if (cHiR === 0) {
    const pEl = document.createElement('p'); pEl.className = 'hint'; pEl.textContent = 'No in-run fuel needed for this session.'; gp.append(pEl);
  } else {
    const table = document.createElement('table');
    table.innerHTML = '<thead><tr><th>Distance</th><th>Approx time</th><th>Action</th></tr></thead><tbody></tbody>';
    const tbody = table.querySelector('tbody');
    for (let n = 1; n <= doses; n++) {
      const km = Math.round((i.distanceKm * n / (doses + 1)) * 2) / 2;
      const tr = document.createElement('tr');
      for (const [t, cls] of [['km ' + km.toFixed(1), 'num'], [fmtTime(hours * (km / i.distanceKm)), 'num'],
        [THIRD_G + ' g, one third of a flask, about 200 m before the next water point, then chase with plain water', '']]) {
        const td = document.createElement('td'); td.textContent = t; if (cls) td.className = cls; tr.append(td);
      }
      tbody.append(tr);
    }
    const flasks = Math.ceil(doses / 3);
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = doses + ' dose' + (doses > 1 ? 's' : '') + ' x ' + THIRD_G + ' g = ' + (doses * THIRD_G) + ' g total, from ' + flasks + ' flask' +
      (flasks > 1 ? 's' : '') + '. Even spacing is shown, adjust to the actual aid station positions on your course.';
    gp.append(table, note);
  }

  plan = {i, p, hours, doses, cLoR, cHiR, cRate: c.rate, factor, k, sodiumInMg};
  renderSodium();
}

// ---------- race card ----------
function buildCard() {
  if (!plan) return 'Enter a valid distance and pace first.';
  const {i, p, hours} = plan, f = p.fluid;
  const lines = [];
  lines.push('RUN INTAKE PLAN');
  lines.push(i.distanceKm + ' km at ' + paceLabel(i.paceSecPerKm) + '/km, about ' + fmtTime(hours));
  lines.push('Conditions: ' + i.tempC + '°C, ' + (i.hum.dewPointC !== null ? 'dew point ' + i.hum.dewPointC + '°C' : i.hum.humidityPct + '% RH') +
    ', ' + SUN_TXT[i.sun] + (i.windKmh ? ', wind ' + i.windKmh + ' km/h' : ''));
  lines.push('Sweat: ' + p.sweat.lh.toFixed(2) + ' L/hr, ' + p.sweatL.toFixed(2) + ' L total' + (plan.k.active ? ' (calibrated, x' + plan.factor.toFixed(2) + ')' : ''));
  lines.push('Drink: ' + (f.recHiL > 0 ? rng(round50(f.recLoL * 1000), round50(f.recHiL * 1000)) + ' mL, ' +
    rng(round50(f.recLoL * 1000 / hours), round50(f.recHiL * 1000 / hours)) + ' mL/hr' : 'to thirst'));
  lines.push('Expected scale loss: ' + f.scaleLossKg.toFixed(1) + ' kg (' + f.scaleLossPct.toFixed(1) + '%)');
  lines.push('Carbohydrate: ' + (plan.cHiR === 0 ? 'none' : plan.cLoR + '-' + plan.cHiR + ' g (' + plan.cRate + ')'));
  lines.push('Sodium: ' + $('oSodium').textContent + ', ' + $('oSodiumRate').textContent);
  if (plan.doses > 0) {
    const per = [];
    for (let n = 1; n <= plan.doses; n++) per.push('km ' + (Math.round((i.distanceKm * n / (plan.doses + 1)) * 2) / 2).toFixed(1));
    lines.push('Gel thirds at: ' + per.join(', '));
  }
  if (p.sweat.regime !== 'compensable') lines.push('HEAT: ' + (p.sweat.regime === 'uncompensable' ? 'beyond what sweating can cool, slow down' : 'close to the cooling limit, start conservatively'));
  return lines.join('\n');
}
$('copyBtn').addEventListener('click', async () => {
  const text = buildCard();
  try { await navigator.clipboard.writeText(text); $('copyMsg').textContent = 'Copied.'; }
  catch (e) { $('copyMsg').textContent = 'Copy failed. Your browser blocked clipboard access.'; }
});

// ---------- events ----------
for (const id of ['mass', 'height', 'bodyWater', 'dist', 'paceMin', 'paceSec', 'temp', 'hum', 'wind', 'planned', 'gut', 'manualFactor', 'extraNa']) {
  $(id).addEventListener('input', calc);
  $(id).addEventListener('change', calc);
}
$('distSel').addEventListener('change', e => { if (e.target.value) { $('dist').value = e.target.value; calc(); } });
$('paceSel').addEventListener('change', e => {
  if (!e.target.value) return;
  const s = parseInt(e.target.value, 10);
  $('paceMin').value = Math.floor(s / 60); $('paceSec').value = s % 60; calc();
});
$('tempPills').addEventListener('click', e => {
  const b = e.target.closest('.pill'); if (!b) return;
  $('temp').value = b.getAttribute('data-temp');
  const dp = parseFloat(b.getAttribute('data-dp'));
  if (pressed('humMode', 'data-mode') === 'rh') $('hum').value = Math.round(M.rhFromDewPoint(parseFloat($('temp').value), dp));
  else $('hum').value = dp;
  calc();
});
function pillGroup(id, attr, after) {
  $(id).addEventListener('click', e => {
    const b = e.target.closest('.pill'); if (!b) return;
    const before = pressed(id, attr);
    setPressed(id, attr, b.getAttribute(attr));
    if (after) after(before, b.getAttribute(attr));
    calc();
  });
}
pillGroup('kitPills', 'data-kit');
pillGroup('sunPills', 'data-sun');
pillGroup('humMode', 'data-mode', (before, now) => {
  if (before === now) return;
  const t = clamp(num($('temp'), 18), 0, 40), v = numOrNull($('hum'));
  if (now === 'rh') { $('hum').min = 1; $('hum').max = 100; if (v !== null) $('hum').value = Math.round(M.rhFromDewPoint(t, v)); }
  else { $('hum').min = -20; $('hum').max = 40; if (v !== null) $('hum').value = Math.round(M.dewPointFromRH(t, v)); }
});
$('batchPills').addEventListener('click', e => {
  const b = e.target.closest('.pill'); if (!b) return;
  batch = parseInt(b.getAttribute('data-n'), 10);
  setPressed('batchPills', 'data-n', batch);
  $('naIn').value = NA_DEFAULT_PER_FLASK * batch;
  renderRecipe(); calc();
});
$('naIn').addEventListener('input', calc);
$('saltType').addEventListener('change', calc);

// ---------- start ----------
loadInputs();
if (pressed('humMode', 'data-mode') === 'rh') { $('hum').min = 1; $('hum').max = 100; }
$('verLine').textContent = 'Run intake ' + APP_VERSION + ', model ' + M.MODEL_VERSION + '.';
renderRecipe();
calc();
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ });
}
