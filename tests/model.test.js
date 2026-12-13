// Model tests: physics sanity checks, evidence anchors and calibration maths.
// Run with: npm test (or node --test)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/model.js';

const runner = {massKg: 70, heightCm: 178};
const sr = (o, k = 1) => M.sweatRate({...runner, speedKmh: 12, tempC: 20, dewPointC: 12, sun: 0, ...o}, k);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} not within ${tol} of ${b}`);

test('air: vapour pressure, dew point and humidity agree', () => {
  near(M.satVP(20), 2.338, 0.01, 'saturation vapour pressure at 20 C');
  near(M.rhFromDewPoint(20, M.dewPointFromRH(20, 60)), 60, 0.01, 'RH round trip');
  near(M.vapourPressure({tempC: 25, dewPointC: 15}), M.satVP(15), 1e-9, 'dew point gives the vapour pressure');
  near(M.vapourPressure({tempC: 25, dewPointC: 30}), M.satVP(25), 1e-9, 'dew point above air temperature is capped');
  near(M.vapourPressure({tempC: 25, humidityPct: 50}), 0.5 * M.satVP(25), 1e-9, 'RH fallback');
});

test('body: surface area and metabolic heat', () => {
  near(M.bsaDuBois(70, 178), 1.87, 0.01, 'DuBois BSA');
  near(M.metabolicW(70, 12), 976, 1, '1 kcal/kg/km at 12 km/h for 70 kg');
});

test('wind: averaging over headings raises the convective coefficient, and calm changes nothing', () => {
  const calm = M.convectiveCoeff(3.33, 0), windy = M.convectiveCoeff(3.33, 3);
  near(calm, 8.3 * Math.pow(3.33, 0.6), 1e-9, 'calm');
  assert.ok(windy > calm, 'wind adds air movement on average');
  near(M.windAtBody(20), (20 / 3.6) * 0.6, 1e-9, '10 m forecast wind reduced to body height');
});

test('anchor: temperate run gives a typical sweat rate', () => {
  const r = sr({});
  assert.equal(r.regime, 'compensable');
  assert.ok(r.lh > 0.7 && r.lh < 1.3, `70 kg at 5:00/km, 20 C: ${r.lh.toFixed(2)} L/h`);
});

test('anchor: warm runs sit inside the endurance athlete range (Barnes 2019: 1.28 +/- 0.57 L/h)', () => {
  for (const o of [{tempC: 25, dewPointC: 15}, {tempC: 28, dewPointC: 14}, {tempC: 30, dewPointC: 10}]) {
    const r = sr(o);
    assert.ok(r.lh > 0.71 && r.lh < 1.85, `${JSON.stringify(o)}: ${r.lh.toFixed(2)} L/h`);
  }
});

test('anchor: everyday scenarios stay inside the measured range of 0.15 to 3.5 L/h (SDA 2020)', () => {
  const kitFor = t => (t <= 5 ? 'long' : t <= 12 ? 'tee' : 'light');
  for (const massKg of [50, 70, 95]) for (const speedKmh of [8, 12, 16]) for (const tempC of [0, 10, 20, 30, 38])
    for (const sun of [0, 2]) {
      const r = M.sweatRate({massKg, heightCm: 175, speedKmh, tempC, dewPointC: Math.min(tempC - 2, 22), sun, kit: kitFor(tempC)});
      assert.ok(r.lh >= 0.15 && r.lh <= 3.5, `${massKg} kg ${speedKmh} km/h ${tempC} C sun ${sun}: ${r.lh}`);
    }
});

test('kit: more clothing means more sweat for the same run', () => {
  assert.ok(sr({kit: 'long'}).lh > sr({kit: 'tee'}).lh && sr({kit: 'tee'}).lh > sr({kit: 'light'}).lh);
});

test('direction: sweat rises with heat, humidity, pace, body mass and sun', () => {
  assert.ok(sr({tempC: 25}).lh > sr({tempC: 15}).lh, 'temperature');
  assert.ok(sr({tempC: 26, dewPointC: 20}).lh > sr({tempC: 26, dewPointC: 8}).lh, 'humidity');
  assert.ok(sr({speedKmh: 14}).lh > sr({speedKmh: 10}).lh, 'pace');
  assert.ok(M.sweatRate({massKg: 85, heightCm: 185, speedKmh: 12, tempC: 20, dewPointC: 12}).lh >
    M.sweatRate({massKg: 55, heightCm: 165, speedKmh: 12, tempC: 20, dewPointC: 12}).lh, 'body mass');
  assert.ok(sr({sun: 2}).lh > sr({sun: 1}).lh && sr({sun: 1}).lh > sr({sun: 0}).lh, 'sun');
});

test('direction: humidity matters little in cool air and a lot in warm air', () => {
  const cool = sr({tempC: 10, dewPointC: 8}).lh / sr({tempC: 10, dewPointC: 0}).lh;
  const warm = sr({tempC: 28, dewPointC: 22}).lh / sr({tempC: 28, dewPointC: 10}).lh;
  assert.ok(warm > cool, `warm ratio ${warm.toFixed(2)} should exceed cool ratio ${cool.toFixed(2)}`);
});

test('direction: a breeze lowers sweat in mild conditions', () => {
  assert.ok(sr({windKmh: 25}).lh < sr({}).lh);
});

test('heat strain: very hot, humid, sunny running is flagged and sweat stops rising past the limit', () => {
  const hot = sr({tempC: 35, dewPointC: 26, sun: 2});
  assert.equal(hot.regime, 'uncompensable');
  assert.ok(hot.storageW > 0, 'heat is stored');
  const hotter = sr({tempC: 38, dewPointC: 28, sun: 2});
  assert.ok(hotter.modelLh <= hot.modelLh * 1.15, 'no runaway sweat beyond the evaporative limit');
});

test('personal factor scales sweat and respects the ceiling', () => {
  near(sr({}, 1.3).lh, sr({}).lh * 1.3, 1e-9, 'factor applied');
  const b = M.heatBalance({...runner, speedKmh: 12, tempC: 20, dewPointC: 12});
  assert.ok(sr({tempC: 34, dewPointC: 24, sun: 2}, 2).lh <= M.C.SWEAT_CAP_L_M2_H * b.bsa + 1e-9, 'cap');
});

test('non-sweat mass: about 0.2 g per kcal in temperate air, and the water deficit excludes burned fuel', () => {
  const b = M.heatBalance({...runner, speedKmh: 12, tempC: 20, dewPointC: 12});
  const ns = M.nonSweat(70, 12, 1, b.eresW);
  const perKcal = (ns.respWaterL + ns.co2o2Kg) * 1000 / ns.kcal;
  assert.ok(perKcal > 0.18 && perKcal < 0.24, `breath water + CO2-O2 = ${perKcal.toFixed(3)} g/kcal`);
  near(ns.metWaterL * 1000 / ns.kcal, 0.128, 0.002, 'metabolic water per kcal');
  const p = M.plan({...runner, bodyWaterFrac: 0.6, distanceKm: 21.1, paceSecPerKm: 300, tempC: 20, dewPointC: 12});
  near(p.fluid.scaleLossKg - p.fluid.deficitL, p.nonSweat.substrateKg, 1e-9, 'scale loss minus water deficit = fuel burned');
});

test('weigh-in: measured sweat removes breath water and CO2-O2 exchange', () => {
  const rec = {date: '2027-01-10', distanceKm: 12, durationMin: 60, tempC: 20, dewPointC: 12, sun: 0, lostKg: 1.0, fluidL: 0.5};
  const m = M.measuredSweat(rec, runner);
  near(m.sweatL, 1.5 - m.nonSweat.respWaterL - m.nonSweat.co2o2Kg, 1e-9, 'mass balance');
  assert.ok(m.sweatL > 1.25 && m.sweatL < 1.35, `sweat ${m.sweatL.toFixed(3)} L`);
});

function syntheticRuns(trueFactor, n, start = '2027-01-01') {
  const out = [];
  for (let i = 0; i < n; i++) {
    const tempC = 12 + i * 4, dewPointC = 6 + i * 2, durationMin = 75, distanceKm = 15;
    const rec = {id: 'r' + i, date: new Date(Date.parse(start) + i * 7 * 864e5).toISOString().slice(0, 10),
      distanceKm, durationMin, tempC, dewPointC, sun: 0, fluidL: 0.3, lostKg: 0};
    const m = M.measuredSweat({...rec, lostKg: 0}, runner);
    // m.sweatL is the sweat at lostKg 0; choose lostKg so measured sweat rate = trueFactor x predicted
    rec.lostKg = trueFactor * m.predictedLh * m.hours - m.sweatL;
    out.push(rec);
  }
  return out;
}

test('calibration: no runs gives 1, one run moves halfway (in log terms), more runs converge', () => {
  assert.equal(M.calibrate([]).factor, 1);
  const one = M.calibrate(syntheticRuns(1.44, 1), {profile: runner});
  near(one.factor, 1.2, 0.01, 'one run: sqrt(1.44)');
  const five = M.calibrate(syntheticRuns(1.44, 5), {profile: runner});
  assert.ok(five.factor > 1.3 && five.factor < 1.44, `five runs: ${five.factor.toFixed(3)}`);
  near(five.spread, 0, 1e-6, 'identical ratios have no spread');
});

test('calibration: exclusions, short runs and outliers are not used', () => {
  const runs = syntheticRuns(1.2, 3);
  runs[0].exclude = true;
  runs.push({id: 'short', date: '2027-02-01', distanceKm: 3, durationMin: 15, tempC: 20, dewPointC: 10, lostKg: 0.3, fluidL: 0});
  runs.push({id: 'typo', date: '2027-02-02', distanceKm: 10, durationMin: 50, tempC: 20, dewPointC: 10, lostKg: 9, fluidL: 0});
  const c = M.calibrate(runs, {profile: runner});
  assert.equal(c.n, 2);
  const reasons = Object.fromEntries(c.rows.map(r => [r.id, r.reason]));
  assert.equal(reasons.r0, 'excluded');
  assert.equal(reasons.short, 'too short');
  assert.match(reasons.typo, /outlier/);
});

test('calibration: recent runs and runs in similar conditions weigh more', () => {
  const runs = syntheticRuns(1.2, 2);
  const old = M.calibrate(runs, {profile: runner, asOf: '2028-06-01'});
  assert.ok(old.weight < M.calibrate(runs, {profile: runner, asOf: '2027-01-15'}).weight, 'recency');
  const cool = M.measuredSweat(runs[0], runner).wreq;
  const c = M.calibrate(runs, {profile: runner, todayWreq: cool});
  assert.ok(c.rows[0].weight > c.rows[1].weight, 'similar conditions');
});

test('sodium (Nguyen-Kurtz): sanity values', () => {
  const none = M.sodium({massKg: 70, bodyWaterFrac: 0.6, sweatL: 0, waterDeficitL: 0, hours: 1});
  near(none[0].projectedNa, 140, 1e-9, 'no change holds 140');
  const water = M.sodium({massKg: 70, bodyWaterFrac: 0.6, sweatL: 0, waterDeficitL: 1.75, hours: 1});
  near(water[0].projectedNa, 147.1, 0.1, 'losing 1.75 L of pure water concentrates plasma');
  const gain = M.sodium({massKg: 70, bodyWaterFrac: 0.6, sweatL: 2, waterDeficitL: -1.5, hours: 3});
  assert.ok(gain[1].projectedNa < 135, `over-drinking dilutes plasma: ${gain[1].projectedNa.toFixed(1)}`);
});

test('sodium: matches McCubbin 2023, unnecessary for a marathon but needed for a long ultra with high replacement', () => {
  const m = M.plan({...runner, bodyWaterFrac: 0.6, distanceKm: 42.2, paceSecPerKm: 300, tempC: 20, dewPointC: 12});
  assert.equal(Math.round(m.sodium[1].neededMg), 0, 'typical sweat sodium, marathon');
  const ultra = M.sodium({massKg: 70, bodyWaterFrac: 0.6, sweatL: 16, waterDeficitL: 1.6, hours: 20});
  assert.ok(ultra[1].neededPctOfLoss >= 47, `40 mmol/L with 90% replacement: ${ultra[1].neededPctOfLoss.toFixed(0)}%`);
});

test('fluid plan: never more than sweat loss, capped by the gut ceiling, nothing needed for short runs', () => {
  for (const tempC of [10, 20, 30]) for (const distanceKm of [10, 21.1, 42.2]) {
    const p = M.plan({...runner, bodyWaterFrac: 0.6, distanceKm, paceSecPerKm: 330, tempC, dewPointC: tempC - 8, sun: 1});
    assert.ok(p.fluid.recHiL <= p.sweatL, 'intake below sweat');
    assert.ok(p.fluid.recHiL <= p.fluid.ceilingL + 1e-9, 'gut ceiling');
    assert.ok(p.fluid.recLoL <= p.fluid.recHiL, 'range order');
  }
  const short = M.plan({...runner, bodyWaterFrac: 0.6, distanceKm: 8, paceSecPerKm: 330, tempC: 18, dewPointC: 10});
  assert.ok(short.fluid.noPlanNeeded);
  const over = M.plan({...runner, bodyWaterFrac: 0.6, distanceKm: 42.2, paceSecPerKm: 360, tempC: 15, dewPointC: 8, plannedIntakeLh: 1.0});
  assert.ok(over.fluid.overDrinking, 'drinking above sweat rate is flagged');
});

test('carbohydrate rules are unchanged from the original calculator', () => {
  assert.equal(M.carbs(40, 40 / 60).hi, 0);
  assert.equal(M.carbs(60, 1).hi, 30);
  assert.equal(M.carbs(120, 2).hi, 120);
  assert.equal(M.carbs(200, 200 / 60).lo, 200);
});
