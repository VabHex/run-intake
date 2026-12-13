/* Run intake: sweat, fluid and sodium model.
   Pure functions with no page code, so the same file runs in the browser and in the tests.
   Each constant names its source. The README ("How it works") explains the model in plain words. */

export const MODEL_VERSION = '1.0.0';

export const C = Object.freeze({
  LAMBDA_J_PER_G: 2426,            // latent heat of evaporation of sweat at skin temperature
  J_PER_KCAL: 4184,
  RUN_COST_KCAL_PER_KG_KM: 1.0,    // level running costs ~1 kcal per kg per km at any speed (Margaria 1963)
  // Running kit. Jay et al. 2024 measured a running kit on a thermal manikin in still air: total insulation
  // 0.147 m2.K/W and total evaporative resistance 0.020 m2.kPa/W, most of which is the still-air layer around
  // the body rather than the fabric (about 0.04 m2.K/W is the kit itself). Body movement and wind cut clothing
  // resistance to well under half while running (ISO 9920 correction). The values below are each kit's own
  // resistance while running, with evaporative resistance = insulation / (16.5 x 0.4), a typical permeability
  // index. Studies of sports clothing mostly find small or no differences between garments, and sometimes
  // more sweat with a shirt than bare skin (Di Domenico et al. 2022), so the gaps between kits are kept
  // modest: about +10% for a t-shirt and +30% for long sleeves and tights at 20 C. These are assumptions
  // inside the range those data allow; personal calibration absorbs the error (README: "Sensitivity").
  KITS: Object.freeze({
    light: {rcl: 0.015, recl: 0.0023, label: 'Singlet or crop top and shorts'},
    tee: {rcl: 0.019, recl: 0.0029, label: 'T-shirt and shorts'},
    long: {rcl: 0.026, recl: 0.0039, label: 'Long sleeves and tights'}
  }),
  FCL: 1.06,                       // clothing area factor for light kit (ISO 9920)
  EMISSIVITY: 0.95,
  AR_AD: 0.77,                     // fraction of the body surface that radiates (ISO 7933, upright)
  LEWIS: 16.5,                     // K/kPa, Lewis relation: he = 16.5 x hc
  W_MAX: 1.0,                      // highest skin wettedness, heat-acclimatised (ISO 7933)
  NEAR_LIMIT_W: 0.85,              // ISO 7933 limit for people who are not acclimatised
  SWEAT_CAP_L_M2_H: 1.6,           // ceiling, about 3 L/h for an average runner (SDA 2020: up to 3.5 L/h)
  SWEAT_FLOOR_L_M2_H: 0.1,         // floor, about 0.15 to 0.2 L/h, the bottom of the measured range (SDA 2020)
  WIND_HEIGHT_FACTOR: 0.6,         // forecast wind is measured 10 m up; ~60% of it reaches 1.2 m in open parkland
  SOLAR_GHI: [0, 300, 800],        // W/m2 of sunlight on flat ground for none, some, full sun
  SUBSTRATE_G_PER_KCAL: 0.207,     // dry fuel burned per kcal at RER 0.92 (74% carbohydrate, 26% fat)
  CO2_O2_G_PER_KCAL: 0.079,        // CO2 breathed out minus O2 breathed in per kcal at RER 0.92
  GUT_CEILING_L_H: 0.75,           // practical gastric emptying ceiling while running
  PLASMA_NA_START: 140,            // mmol/L, assumed starting plasma sodium
  SWEAT_K_MMOL_L: 5,               // sweat potassium, about 4 to 8 mmol/L (Baker 2017)
  NA_BANDS: [20, 40, 60, 80],      // whole-body sweat sodium, mmol/L (SDA 2020 range 11 to 87; McCubbin 2023 modelled 20 to 80)
  MG_PER_MMOL_NA: 22.99,
  DEFICIT_LO: 0.02,                // allowable water deficit, fraction of body mass (upper intake bound)
  DEFICIT_HI: 0.03                 // (lower intake bound)
});

// ---------- small helpers ----------
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isNum = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

// ---------- air and body ----------
// Saturation vapour pressure over water (kPa), Tetens/Murray form.
export function satVP(tC) {
  return 0.61078 * Math.exp((17.27 * tC) / (tC + 237.3));
}
export function dewPointFromRH(tC, rh) {
  const g = Math.log(clamp(rh, 1, 100) / 100) + (17.27 * tC) / (237.3 + tC);
  return (237.3 * g) / (17.27 - g);
}
export function rhFromDewPoint(tC, tdC) {
  return clamp((100 * satVP(Math.min(tdC, tC))) / satVP(tC), 0, 100);
}
// Ambient water vapour pressure (kPa). Dew point is preferred; relative humidity is the fallback.
export function vapourPressure({tempC, dewPointC = null, humidityPct = null}) {
  const sat = satVP(tempC);
  if (isNum(dewPointC)) return Math.min(satVP(Number(dewPointC)), sat);
  const rh = isNum(humidityPct) ? clamp(Number(humidityPct), 0, 100) : 55;
  return (rh / 100) * sat;
}
// DuBois & DuBois body surface area (m2).
export function bsaDuBois(massKg, heightCm = 175) {
  const h = isNum(heightCm) && heightCm > 0 ? Number(heightCm) : 175;
  return 0.007184 * Math.pow(massKg, 0.425) * Math.pow(h, 0.725);
}
// Metabolic heat (W): level running energy cost x speed. External work on the flat is close to zero.
export function metabolicW(massKg, speedKmh) {
  return (C.RUN_COST_KCAL_PER_KG_KM * massKg * speedKmh * C.J_PER_KCAL) / 3600;
}
export function windAtBody(windKmh) {
  return isNum(windKmh) && windKmh > 0 ? (Number(windKmh) / 3.6) * C.WIND_HEIGHT_FACTOR : 0;
}
// Convective coefficient (W/m2.K), hc = 8.3 v^0.6 (Mitchell 1974), v = air speed relative to the runner.
// With wind, the runner meets it from every direction on a loop or out-and-back course, so hc is
// averaged over all headings.
export function convectiveCoeff(runMs, windMs) {
  const h = v => 8.3 * Math.pow(Math.max(v, 0.2), 0.6);
  if (!(windMs > 0)) return h(runMs);
  const N = 72;
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const th = (2 * Math.PI * i) / N;
    sum += h(Math.hypot(runMs + windMs * Math.cos(th), windMs * Math.sin(th)));
  }
  return sum / N;
}
// Linear radiative coefficient (W/m2.K).
export function radiativeCoeff(tskC, taC) {
  const t = 273.15 + (tskC + taC) / 2;
  return 4 * C.EMISSIVITY * 5.67e-8 * C.AR_AD * t * t * t;
}
// Mean skin temperature while running (C). An assumption, not a published equation: a straight line chosen to
// match typical values measured during running (about 28 C at 10 C air, 31.5 C at 20 C, 34.5 C at 30 C), plus up
// to 1 C in sun (skin warms progressively with sunlight, Otani et al. 2016). An error of 1 C changes the predicted
// sweat rate by about 10% (9 to 13% from 10 to 30 C); personal calibration absorbs it.
export function skinTemp(taC, sun = 0) {
  return clamp(25.5 + 0.3 * taC + [0, 0.5, 1][sun | 0], 27, 36);
}
// Absorbed solar heat (W), Gonzalez et al. 2012: Rsol = -0.0003 G^2 + 0.681 G + 3.136 for a body of
// about 1.9 m2, scaled to this runner's surface area.
export function solarW(sun, bsa) {
  const g = C.SOLAR_GHI[sun | 0] || 0;
  if (g <= 0) return 0;
  return Math.max(0, -0.0003 * g * g + 0.681 * g + 3.136) * (bsa / 1.9);
}

// ---------- heat balance and sweat (partitional calorimetry) ----------
// inp: {massKg, heightCm, speedKmh, tempC, dewPointC | humidityPct, sun (0,1,2), windKmh, kit ('light'|'tee'|'long')}
export function heatBalance(inp) {
  const m = Number(inp.massKg), ta = Number(inp.tempC), sun = inp.sun | 0;
  const bsa = bsaDuBois(m, inp.heightCm);
  const pa = vapourPressure(inp);
  const runMs = Number(inp.speedKmh) / 3.6;
  const windMs = windAtBody(inp.windKmh);
  const hc = convectiveCoeff(runMs, windMs);
  const tsk = skinTemp(ta, sun);
  const hr = radiativeCoeff(tsk, ta);
  const kit = C.KITS[inp.kit] || C.KITS.light;
  const M = metabolicW(m, Number(inp.speedKmh));
  // Respiratory heat loss (Fanger 1970; ISO 7730)
  const cres = M * 0.0014 * (34 - ta);
  const eres = M * 0.0173 * (5.87 - pa);
  // Dry heat loss from the skin through the kit (convection and long-wave radiation)
  const dry = ((tsk - ta) / (kit.rcl + 1 / (C.FCL * (hc + hr)))) * bsa;
  const solar = solarW(sun, bsa);
  const ereq = M + solar - dry - cres - eres;
  // Highest possible evaporation from fully wet skin
  const reT = kit.recl + 1 / (C.FCL * C.LEWIS * hc);
  const emax = (Math.max(satVP(tsk) - pa, 0) / reT) * bsa;
  return {bsa, pa, tsk, hc, hr, metabolicW: M, solarW: solar, dryW: dry, cresW: cres, eresW: eres, ereqW: ereq, emaxW: emax,
    windMs, runMs};
}

// Sweat rate predicted by the model alone (L/h), before any personal factor.
// Sweating efficiency falls as more of the skin is wet, so more sweat drips (ISO 7933: r = 1 - w^2/2).
// When the required wettedness exceeds the maximum, evaporation cannot rise further: sweat is set at the
// maximum and the rest of the heat is stored, which is the uncompensable state.
export function modelSweat(b) {
  if (b.ereqW <= 0) return {lh: C.SWEAT_FLOOR_L_M2_H * b.bsa, wreq: 0, efficiency: 1, storageW: 0, regime: 'cool'};
  const wreq = b.emaxW > 0 ? b.ereqW / b.emaxW : Infinity;
  let evap, r, storage = 0;
  if (wreq <= C.W_MAX) {
    evap = b.ereqW;
    r = 1 - (wreq * wreq) / 2;
  } else {
    evap = C.W_MAX * b.emaxW;
    r = 1 - (C.W_MAX * C.W_MAX) / 2;
    storage = b.ereqW - evap;
  }
  const lh = (evap / (r * C.LAMBDA_J_PER_G)) * 3.6;
  const regime = wreq > C.W_MAX ? 'uncompensable' : wreq > C.NEAR_LIMIT_W ? 'near-limit' : 'compensable';
  return {lh: Math.max(lh, C.SWEAT_FLOOR_L_M2_H * b.bsa), wreq, efficiency: r, storageW: storage, regime};
}

export function sweatRate(inp, factor = 1) {
  const b = heatBalance(inp);
  const s = modelSweat(b);
  const k = isNum(factor) && factor > 0 ? Number(factor) : 1;
  const lh = clamp(s.lh * k, C.SWEAT_FLOOR_L_M2_H * b.bsa, C.SWEAT_CAP_L_M2_H * b.bsa);
  return {...s, modelLh: s.lh, lh, factor: k, capped: s.lh * k > C.SWEAT_CAP_L_M2_H * b.bsa, balance: b};
}

// ---------- mass and water that is not sweat ----------
// Scale loss = sweat + breathed-out water + (CO2 out - O2 in) + urine - drinks.
// Water deficit = scale loss - dry fuel burned, because burning fuel releases metabolic water and the fuel's
// mass leaves as CO2. Water released from glycogen stores is not credited (its role is disputed).
export function nonSweat(massKg, speedKmh, hours, eresW) {
  const kcal = (metabolicW(massKg, speedKmh) * 3600 * hours) / C.J_PER_KCAL;
  const respWaterL = (eresW * 3600 * hours) / C.LAMBDA_J_PER_G / 1000;
  const co2o2Kg = (C.CO2_O2_G_PER_KCAL * kcal) / 1000;
  const substrateKg = (C.SUBSTRATE_G_PER_KCAL * kcal) / 1000;
  return {kcal, respWaterL, co2o2Kg, substrateKg, metWaterL: substrateKg - co2o2Kg};
}

// ---------- weigh-in records and personal calibration ----------
// rec: {date 'YYYY-MM-DD', distanceKm, durationMin, tempC, dewPointC | humidityPct, sun, windKmh, kit,
//       preKg (optional), lostKg, fluidL, urineL (optional), exclude}
export function recordConditions(rec, profile = {}) {
  const hours = Number(rec.durationMin) / 60;
  const massKg = isNum(rec.preKg) && rec.preKg > 0 ? Number(rec.preKg) : Number(profile.massKg) || 70;
  return {
    hours, massKg,
    inp: {massKg, heightCm: profile.heightCm, speedKmh: Number(rec.distanceKm) / hours, tempC: Number(rec.tempC),
      dewPointC: isNum(rec.dewPointC) ? Number(rec.dewPointC) : null,
      humidityPct: isNum(rec.humidityPct) ? Number(rec.humidityPct) : null,
      sun: rec.sun | 0, windKmh: isNum(rec.windKmh) ? Number(rec.windKmh) : null, kit: rec.kit || 'light'}
  };
}
export function measuredSweat(rec, profile = {}) {
  const {hours, massKg, inp} = recordConditions(rec, profile);
  const b = heatBalance(inp);
  const ns = nonSweat(massKg, inp.speedKmh, hours, b.eresW);
  const sweatL = Number(rec.lostKg) + Number(rec.fluidL || 0) - Number(rec.urineL || 0) - ns.respWaterL - ns.co2o2Kg;
  const s = modelSweat(b);
  return {hours, sweatL, sweatLh: sweatL / hours, predictedLh: s.lh, ratio: sweatL / hours / s.lh, wreq: s.wreq, nonSweat: ns};
}

export const CAL = Object.freeze({
  MIN_MINUTES: 20, MIN_SWEAT_L: 0.2, RATIO_MIN: 0.33, RATIO_MAX: 3,
  HALF_LIFE_DAYS: 120,   // older runs count less: heat acclimatisation and fitness change over months
  SIMILARITY_W: 0.3,     // runs whose heat stress (required skin wettedness) is similar to today's count more
  SIMILARITY_FLOOR: 0.3,
  PRIOR_WEIGHT: 1,       // the population model counts as one run, so a single weigh-in moves the factor halfway
  FACTOR_MIN: 0.5, FACTOR_MAX: 2
});

function daysBetween(a, b) {
  const pa = Date.parse(a + 'T00:00:00Z'), pb = Date.parse(b + 'T00:00:00Z');
  return Number.isFinite(pa) && Number.isFinite(pb) ? Math.abs(pb - pa) / 864e5 : 0;
}

// Personal factor: the weighted geometric mean of measured / predicted sweat rate, pulled towards 1.
export function calibrate(records, {todayWreq = null, asOf = null, profile = {}} = {}) {
  const rows = [];
  let sw = 0, swl = 0;
  for (const rec of records || []) {
    if (!rec || rec.deleted) continue;
    const row = {id: rec.id, rec, used: false, reason: ''};
    rows.push(row);
    if (rec.exclude) { row.reason = 'excluded'; continue; }
    if (!(Number(rec.durationMin) >= CAL.MIN_MINUTES) || !(Number(rec.distanceKm) > 0) || !isNum(rec.tempC) || !isNum(rec.lostKg)) {
      row.reason = Number(rec.durationMin) < CAL.MIN_MINUTES ? 'too short' : 'incomplete';
      continue;
    }
    const m = measuredSweat(rec, profile);
    Object.assign(row, m);
    if (!(m.sweatL >= CAL.MIN_SWEAT_L)) { row.reason = 'too little sweat to measure'; continue; }
    if (!(m.ratio >= CAL.RATIO_MIN && m.ratio <= CAL.RATIO_MAX)) { row.reason = 'outlier, check the entry'; continue; }
    const age = asOf && rec.date ? daysBetween(rec.date, asOf) : 0;
    const wRecency = Math.pow(0.5, age / CAL.HALF_LIFE_DAYS);
    const wSim = todayWreq === null ? 1 :
      Math.max(CAL.SIMILARITY_FLOOR, Math.exp(-Math.pow((Math.min(m.wreq, 1.2) - Math.min(todayWreq, 1.2)) / CAL.SIMILARITY_W, 2)));
    const wDur = Math.min(1, m.hours);
    row.weight = wRecency * wSim * wDur;
    row.used = true;
    sw += row.weight;
    swl += row.weight * Math.log(m.ratio);
  }
  const used = rows.filter(r => r.used);
  const factor = clamp(Math.exp(swl / (sw + CAL.PRIOR_WEIGHT)), CAL.FACTOR_MIN, CAL.FACTOR_MAX);
  let spread = null;
  if (used.length >= 2) {
    const mean = swl / sw;
    const v = used.reduce((a, r) => a + r.weight * Math.pow(Math.log(r.ratio) - mean, 2), 0) / sw;
    spread = Math.exp(Math.sqrt(v)) - 1;
  }
  return {factor, n: used.length, weight: sw, spread, rows};
}

// ---------- sodium: Nguyen-Kurtz form of the Edelman equation ----------
// Plasma Na = 1.03 x (exchangeable Na + K) / total body water - 23.8 (Nguyen & Kurtz 2004; validated during
// running in the heat by Baker et al. 2008, and used by McCubbin 2023 to model athletes' sodium needs).
export function sodium({massKg, bodyWaterFrac = 0.6, sweatL, waterDeficitL, sodiumInMg = 0, hours}) {
  const tbw0 = bodyWaterFrac * massKg;
  const na0 = C.PLASMA_NA_START;
  const e0 = ((na0 + 23.8) * tbw0) / 1.03;
  const tbw1 = tbw0 - waterDeficitL;
  const inMmol = (sodiumInMg || 0) / C.MG_PER_MMOL_NA;
  return C.NA_BANDS.map(na => {
    const lossMmol = sweatL * na;
    const left = e0 - sweatL * (na + C.SWEAT_K_MMOL_L);
    const reqMmol = Math.max(0, ((na0 + 23.8) * tbw1) / 1.03 - left);
    return {
      sweatNa: na,
      lossMg: lossMmol * C.MG_PER_MMOL_NA,
      lossMgH: (lossMmol * C.MG_PER_MMOL_NA) / hours,
      projectedNa: (1.03 * (left + inMmol)) / tbw1 - 23.8,
      neededMg: reqMmol * C.MG_PER_MMOL_NA,
      neededMgH: (reqMmol * C.MG_PER_MMOL_NA) / hours,
      neededPctOfLoss: lossMmol > 0 ? (100 * reqMmol) / lossMmol : 0
    };
  });
}

// ---------- carbohydrate (unchanged from the original calculator) ----------
export function carbs(minutes, hours) {
  if (minutes < 45) return {lo: 0, hi: 0, rate: 'not required at this duration', mode: 'none'};
  if (minutes <= 75) return {lo: 15, hi: 30, rate: 'optional, or mouth rinse only', mode: 'optional'};
  if (minutes <= 150) return {lo: 30 * hours, hi: 60 * hours, rate: '30 to 60 g/hr', mode: 'mid'};
  return {lo: 60 * hours, hi: 90 * hours, rate: '60 to 90 g/hr', mode: 'high'};
}

// ---------- the whole plan ----------
// p: {massKg, heightCm, bodyWaterFrac, distanceKm, paceSecPerKm, tempC, dewPointC | humidityPct, sun, windKmh, kit,
//     factor, plannedIntakeLh (optional), sodiumInMg (optional), gutCeilingLh (optional)}
export function plan(p) {
  const massKg = Number(p.massKg);
  const hours = (Number(p.distanceKm) * Number(p.paceSecPerKm)) / 3600;
  const speedKmh = Number(p.distanceKm) / hours;
  const inp = {massKg, heightCm: p.heightCm, speedKmh, tempC: Number(p.tempC), dewPointC: p.dewPointC, humidityPct: p.humidityPct,
    sun: p.sun | 0, windKmh: p.windKmh, kit: p.kit || 'light'};
  const sw = sweatRate(inp, p.factor);
  const b = sw.balance;
  const sweatL = sw.lh * hours;
  const ns = nonSweat(massKg, speedKmh, hours, b.eresW);
  const deficitNoDrink = sweatL + ns.respWaterL - ns.metWaterL;
  const ceilingL = (isNum(p.gutCeilingLh) ? Number(p.gutCeilingLh) : C.GUT_CEILING_L_H) * hours;
  const needHi = Math.max(0, deficitNoDrink - C.DEFICIT_LO * massKg);
  const needLo = Math.max(0, deficitNoDrink - C.DEFICIT_HI * massKg);
  const recHi = Math.min(needHi, ceilingL), recLo = Math.min(needLo, ceilingL);
  const planned = isNum(p.plannedIntakeLh) && p.plannedIntakeLh >= 0 ? Number(p.plannedIntakeLh) * hours : null;
  const intakeL = planned === null ? recHi : planned;
  const deficitL = deficitNoDrink - intakeL;
  const scaleLossKg = sweatL + ns.respWaterL + ns.co2o2Kg - intakeL;
  return {
    hours, minutes: hours * 60, speedKmh, inp,
    sweat: sw, sweatL, nonSweat: ns,
    fluid: {
      recLoL: recLo, recHiL: recHi, needHiL: needHi, ceilingL, capped: needHi > ceilingL,
      noPlanNeeded: needHi === 0, intakeL, usingPlanned: planned !== null,
      deficitL, deficitPct: (100 * deficitL) / massKg,
      scaleLossKg, scaleLossPct: (100 * scaleLossKg) / massKg,
      overDrinking: intakeL > sweatL
    },
    sodium: sodium({massKg, bodyWaterFrac: p.bodyWaterFrac || 0.6, sweatL, waterDeficitL: deficitL, sodiumInMg: p.sodiumInMg || 0, hours}),
    carbs: carbs(hours * 60, hours)
  };
}
