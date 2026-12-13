# Run intake

A sweat, fluid, sodium and carbohydrate planner for distance runners.

It estimates sweat loss from a heat balance: your size, pace and kit, and the weather, including humidity, sun and optional wind. It turns that into a drinking plan that keeps your water deficit within 2 to 3% of body mass, projects your blood sodium at the finish, and suggests carbohydrate. You can calibrate it to your own sweat rate with weigh-ins after training runs. Those records are encrypted in your browser and kept in a private GitHub repository that you control.

**Open the calculator:** https://vabhex.github.io/run-intake/

Everything runs in the browser. There is no server, no account, no analytics and no third-party code.

> Estimates only. This is general information for healthy adults, not medical advice. See [Disclaimer](#disclaimer).

## Contents

- [Using the calculator](#using-the-calculator)
- [How it works](#how-it-works)
- [Sanity checks](#sanity-checks)
- [Sensitivity and limits](#sensitivity-and-limits)
- [Personal calibration](#personal-calibration)
- [Setting up the encrypted store](#setting-up-the-encrypted-store)
- [Security design](#security-design)
- [Data format](#data-format)
- [Development](#development)
- [References](#references)
- [Disclaimer](#disclaimer)

## Using the calculator

1. **Your run.** Body mass, height, body water (about 60% for men, 52% for women), distance, pace and what you will wear.
2. **Conditions.** The average air temperature you expect over the run (not the start temperature), humidity as dew point or relative humidity, sun, and wind if you know it. Dew point is better than relative humidity because it barely changes through the morning while relative humidity falls as the air warms. Use the forecast wind speed: the calculator scales it down to running height.
3. **Your plan.** Sweat rate, total sweat, fluid to drink (a range, per hour, and as aid station cups), expected scale loss after the run, carbohydrate, and sodium. Banners warn when the heat is near or beyond what sweating can handle, when the plan hits the gut's absorption ceiling, or when planned drinking exceeds sweat loss.
4. **Planned drinking and sodium detail.** Enter what you actually plan to drink and any sodium you plan to take to see the resulting deficit and projected blood sodium. You can also raise the gut ceiling (if you have trained your gut) or set a manual sweat factor.

The page also includes a DIY sucrose gel recipe scaler, a salt-to-sodium converter and a race-day protocol.

## How it works

### Sweat rate from a heat balance

Running produces heat. The body loses some of it to the air by convection and radiation, and some through breathing. Sunlight adds heat. Whatever is left must be removed by evaporating sweat. This is partitional calorimetry (Cramer and Jay 2019). In laboratory exercise where all sweat could evaporate, this required evaporation explained about 89 to 93% of the differences in whole-body sweat rate (Gagnon et al. 2013).

| Term | Equation | Source |
|---|---|---|
| Metabolic heat (W) | M = 1.162 × mass (kg) × speed (km/h), from about 1 kcal per kg per km | Margaria et al. 1963 |
| Body surface area (m²) | A = 0.007184 × mass^0.425 × height^0.725 | DuBois and DuBois |
| Skin temperature (°C) | 25.5 + 0.3 × air temperature, + 0.5 (some sun) or + 1 (full sun), kept within 27 to 36 | Assumption (see limits) |
| Convection (W/m²·K) | hc = 8.3 × v^0.6, v = air speed past the runner (m/s), averaged over all wind directions | Mitchell 1974 |
| Radiation (W/m²·K) | hr = 4 × 0.95 × σ × 0.77 × T³, T = mean of skin and air temperature (K) | ISO 7933 |
| Dry heat loss (W) | (skin − air temperature) / (Rcl + 1 / (fcl × (hc + hr))) × A | ISO 7933, ISO 9920 |
| Breathing (W) | Cres = 0.0014 M (34 − air temperature); Eres = 0.0173 M (5.87 − Pa) | Fanger 1970 |
| Sunlight (W) | (−0.0003 G² + 0.681 G + 3.136) × A / 1.9, with G = 0, 300 or 800 W/m² | Gonzalez et al. 2012 |
| Required evaporation (W) | Ereq = M + sunlight − dry heat loss − breathing | |
| Maximum evaporation (W) | Emax = (Psk,sat − Pa) / (Recl + 1 / (fcl × 16.5 × hc)) × A | ISO 7933 |
| Skin wettedness | w = Ereq / Emax | ISO 7933 |
| Sweating efficiency | r = 1 − w² / 2 | ISO 7933 |
| Sweat rate (L/h) | 3.6 × Ereq / (r × 2426), within 0.1 to 1.6 L per m² per hour | |

Pa is the water vapour pressure of the air, from the dew point. Psk,sat is the saturated vapour pressure at skin temperature.

**Humidity and the evaporative limit.** Sweat evaporates in proportion to the vapour pressure gap between wet skin and the air. Humid air shrinks that gap, so a larger share of the skin has to be wet to shed the same heat. As wettedness rises, more sweat drips off without cooling, so you sweat more for the same cooling. When the required wettedness exceeds 1, evaporation cannot rise any further: the calculator caps evaporation at its maximum, sets sweat rate at the matching value, and warns that heat will build up in your body (uncompensable heat stress). Between w = 0.85 and 1 it warns that you are close to the limit, because 0.85 is the ISO 7933 limit for people who are not heat acclimatised.

**Sweat rate floor and ceiling.** The floor (about 0.15 to 0.2 L/h for an average runner) and the ceiling (about 3 L/h) sit inside the range measured in athletes, 0.15 to 3.5 L/h (McCubbin et al. 2020). ISO 7933's own sweat ceiling (400 W/m², or 500 W/m² when acclimatised) is not used, because it was set for industrial workers and would cap an average runner at roughly 1.1 to 1.4 L/h, below what runners routinely sweat.

**Wind.** Forecast wind is measured 10 m above open ground. About 60% of it reaches running height in open parkland. On a loop or out-and-back course you meet the wind from every direction, so the convective coefficient is averaged over all headings. A light wind barely changes the result; a strong one cools you noticeably.

**Kit.** Clothing slows the loss of heat and water vapour. A running kit measured on a thermal manikin in still air (Jay et al. 2024) had a total insulation of 0.147 m²·K/W and evaporative resistance of 0.020 m²·kPa/W, most of it the still air layer around the body rather than the fabric. Movement and wind cut clothing resistance to well under half while running (ISO 9920). Studies of sports clothing mostly find small or no differences between garments, and sometimes more sweat with a shirt than with bare skin (Di Domenico et al. 2022). The values used are:

| Kit | Rcl (m²·K/W) | Recl (m²·kPa/W) | Sweat rate vs singlet at 20 °C |
|---|---|---|---|
| Singlet or crop top, shorts | 0.015 | 0.0023 | reference |
| T-shirt, shorts | 0.019 | 0.0029 | about +10% |
| Long sleeves, tights | 0.026 | 0.0039 | about +30% |

These are assumptions within the range those data allow. Personal calibration absorbs the error, and each weigh-in records the kit worn.

### Fluid plan

Not all of the weight you lose is water. Burning fuel releases water and carbon dioxide, and you breathe out water vapour. At a respiratory exchange ratio of 0.92 (about 74% carbohydrate), each kcal burned removes about 0.207 g of fuel; the CO₂ breathed out weighs about 0.079 g more than the O₂ breathed in; the rest of the fuel's mass becomes about 0.128 g of metabolic water.

- **Water deficit** = sweat + water breathed out − metabolic water − fluid drunk
- **Scale loss** = sweat + water breathed out + (CO₂ out − O₂ in) − fluid drunk

So the scale overstates dehydration by about 0.2 kg per hour of running. The plan keeps the water deficit between 2% (upper intake bound) and 3% (lower intake bound) of body mass, since performance starts to suffer from about 2% (McCubbin et al. 2020). Intake is capped at 0.75 L/h, a practical gut ceiling while running, and recommended intake never exceeds sweat loss. When the deficit stays under 2% without drinking, the calculator says no plan is needed. In trials of about 1 to 2 hours in warm weather, drinking to thirst performed as well as a set plan even though thirst-led runners drank half as much (Goulet and Hoffman 2019).

### Sodium

Blood sodium is projected with the Nguyen-Kurtz form of the Edelman equation:

plasma Na (mmol/L) = 1.03 × (exchangeable Na + exchangeable K) / total body water − 23.8

The starting plasma sodium is taken as 140 mmol/L, total body water as 60% (or 52%) of body mass, and sweat potassium as 5 mmol/L. The calculator shows four sweat sodium bands, 20, 40, 60 and 80 mmol/L, because whole-body sweat sodium ranges from about 11 to 87 mmol/L between athletes (McCubbin et al. 2020) and only a sweat test gives your own value. For each band it shows the sodium needed to hold plasma sodium at 140 mmol/L and the projected finish value with the sodium you plan to take.

The equation's average error for post-run serum sodium was about 0.2 mmol/L when runners held or lost body mass, and larger when they gained mass by over-drinking (Baker et al. 2008). McCubbin (2023) used the same approach to show that sweat sodium replacement is unnecessary in realistic marathon scenarios and matters mainly in very long events with high sweat sodium and high fluid replacement. For efforts over about 2 hours with sweat over about 1.2 L/h, the calculator also shows the guideline suggestion to consider sodium (Thomas et al. 2016), noting that performance trials are few and at high risk of bias (McCubbin and Costa 2018). Over-drinking, not sodium loss, is the usual cause of exercise-associated hyponatraemia. Sodium in drinks and gels is still useful for taste, thirst and gut comfort.

### Carbohydrate

Nil under 45 minutes; 15 to 30 g or a mouth rinse for 45 to 75 minutes; 30 to 60 g per hour up to 150 minutes; 60 to 90 g per hour beyond that, which needs a glucose and fructose blend.

## Sanity checks

Model sweat rate in L/h for a 70 kg, 175 cm runner in a singlet, before any personal calibration:

| Conditions | 6:00/km | 5:00/km | 4:15/km | Heat strain at 5:00/km |
|---|---|---|---|---|
| 12 °C, dew point 6 °C, shade | 0.34 | 0.52 | 0.73 | w 0.33 |
| 16 °C, dew point 9 °C, shade | 0.48 | 0.69 | 0.94 | w 0.41 |
| 20 °C, dew point 12 °C, shade | 0.64 | 0.88 | 1.17 | w 0.49 |
| 20 °C, dew point 12 °C, some sun | 0.97 | 1.25 | 1.60 | w 0.62 |
| 20 °C, dew point 12 °C, full sun | 1.36 | 1.69 | 2.11 | w 0.73 |
| 20 °C, dew point 12 °C, wind 20 km/h | 0.56 | 0.82 | 1.12 | w 0.44 |
| 25 °C, dew point 15 °C, shade | 0.86 | 1.15 | 1.51 | w 0.59 |
| 28 °C, dew point 17 °C, shade | 1.01 | 1.35 | 1.77 | w 0.65 |
| 30 °C, dew point 10 °C, shade | 1.02 | 1.30 | 1.64 | w 0.54 |
| 30 °C, dew point 22 °C, shade | 1.27 | 1.77 | 2.49 | w 0.84 |
| 28 °C, dew point 20 °C, full sun | 2.24 | 2.92 | 2.96 (ceiling) | w 0.97, near the limit |

At 20 °C in shade at 5:00/km, a 55 kg, 165 cm runner gets 0.62 L/h and a 90 kg, 185 cm runner 1.28 L/h.

How these compare with published data:

- Endurance athletes averaged 1.28 ± 0.57 L/h across a wide range of training conditions (Barnes et al. 2019). The model gives 1.15 to 1.35 L/h for warm conditions at 5:00/km.
- The model stays inside the measured range of 0.15 to 3.5 L/h (McCubbin et al. 2020) across the scenarios tested, and reaches its ceiling only in hot, humid, sunny conditions at fast pace.
- The weigh-in correction comes out at 0.20 to 0.22 g per kcal, which matches the usual allowance of about 0.2 g per kcal for respiratory water and gas exchange.
- For a 3:30 marathon at 16 °C (70 kg), sodium needed is zero in every band. At 20 °C in some sun with 80 mmol/L sweat, drinking as recommended and taking no sodium, the projected finish sodium is 137.7 mmol/L. This matches McCubbin (2023): sodium replacement is rarely needed in a marathon.

The automated tests in `tests/` check these anchors, the direction of every effect (hotter, more humid, faster, heavier, sunnier and more clothing all raise sweat rate; wind lowers it), and the weigh-in arithmetic.

An independent check: the Jay et al. (2024) model, validated on outdoor runs in Australia (95% limits of agreement about ±0.4 L/h, 18 to 34 °C, up to 3 hours), has a free public calculator at sweatratecalculator.com. Its equations are not published, so this calculator does not reproduce it. If the two disagree by much more than 0.4 L/h, treat both with caution and trust your own weigh-ins.

## Sensitivity and limits

Effect of changing one assumption at 20 °C, dew point 12 °C, shade, 5:00/km, 70 kg (model 0.88 L/h):

| Assumption | Change | Sweat rate |
|---|---|---|
| Skin temperature | ±1 °C | −9% to +13% (similar from 10 to 30 °C) |
| Kit | T-shirt / long sleeves and tights | +9% / +30% |
| Sun | some / full | +42% / +92% |
| Sunlight term | halved, at full sun | 1.69 → 1.18 L/h |
| Wind (forecast) | 10 / 20 / 30 km/h | −1% / −7% / −18% |
| Humidity at 25 °C | dew point 10 → 20 °C | 1.08 → 1.33 L/h |

The main uncertainties, in order:

1. **Sun.** The sunlight term comes from soldiers walking outdoors (Gonzalez et al. 2012) and has not been tested in runners. In mild weather full sun almost doubles the predicted sweat rate. A direct measurement in cyclists wearing shorts found a solar heat gain of about 100 to 125 W, roughly a third of this equation's value at full sun (Nielsen et al. 1988), and a laboratory study found no change in sweat rate under simulated sun of up to 800 W/m², although trials in strong sun ended at exhaustion in half the time (Otani et al. 2016). Simple geometry for an upright body in 800 W/m² sunshine gives 250 to 300 W, close to the equation. Calibrate on sunny runs if you race in sun.
2. **Close to the evaporative limit.** The efficiency curve r = 1 − w²/2 is steep near w = 1, so small input errors move the prediction a lot in hot, humid weather. That is also where the warnings matter more than the number.
3. **Cold.** Below about 10 °C, skin cools and the fixed skin temperature line is least accurate. Sweat losses are small there, so the absolute error is small.
4. **Kit and skin temperature.** Both are assumptions inside a plausible range, covered by calibration.
5. **Not validated against measured runs.** The equations are published and standard, and the sanity checks pass, but this combination has not been tested against a set of measured runner sweat rates. Even the best validated model misses individuals by about ±0.4 L/h (Jay et al. 2024). That is the reason for personal calibration.

The model also assumes level running at a steady pace in steady weather.

## Personal calibration

### Doing a weigh-in

1. Empty your bladder, then weigh yourself nude (or in the same minimal clothing each time) on the same digital scale, just before the run.
2. Run at least 45 to 60 minutes. Runs under 20 minutes are ignored.
3. Note what you drank, in mL (weighing bottles before and after is most accurate), and the volume of any urine passed during the run, if you can estimate it.
4. Towel dry and weigh yourself again straight after the run, before eating or drinking.
5. Record the average temperature and dew point for the run (the Bureau of Meteorology's half-hourly observations from the nearest station are ideal), sun, wind and kit.

In the calculator, choose **Add a weigh-in** and enter the date, distance, time, conditions, weight lost and fluid drunk. The form shows the measured sweat rate and this run's ratio to the model as you type. A scale that reads to 0.1 kg gives an error of about ±0.1 L per run, which is why short runs and runs with under 0.2 L of sweat are left out.

### How the factor works

For each run: measured sweat = weight lost + fluid drunk − urine − water breathed out − (CO₂ out − O₂ in). The ratio is measured ÷ predicted sweat rate for that run's own pace, weather and kit.

The personal factor is the weighted geometric mean of those ratios, pulled towards 1:

factor = exp( Σ wᵢ ln(ratioᵢ) / (Σ wᵢ + 1) )

- The population model counts as one run, so a single weigh-in moves the factor halfway (in log terms) and five similar runs move it most of the way.
- Recency: a run's weight halves every 120 days, because fitness and heat acclimatisation change.
- Similarity: runs whose heat strain (skin wettedness) was close to today's count more, with a floor so that no run counts for nothing.
- Duration: runs under an hour count proportionally less.
- Runs with a ratio outside 0.33 to 3 are flagged as probable entry errors and left out. You can also exclude a run by hand.
- The factor is kept within 0.5 to 2. With two or more runs, the spread of the ratios is shown so you can see how consistent you are.

The factor multiplies the model's sweat rate before the fluid and sodium plan is worked out.

## Setting up the encrypted store

You need a GitHub account. The store is optional: the calculator works without it.

### 1. Create a private repository for the data

1. On GitHub, choose **New repository**.
2. Give it any name. Set it to **Private**. Leave it empty, or add a README; either works.
3. Do not add collaborators, do not turn on GitHub Pages for it, and never make it public. The app refuses to read or write a public repository.

### 2. Create a fine-grained token that can reach only that repository

1. GitHub → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. Name it, for example "run intake data".
3. **Expiration:** 90 days is a good balance. You will replace it before it expires (step 6).
4. **Resource owner:** your account.
5. **Repository access:** **Only select repositories**, then pick the private data repository and nothing else.
6. **Permissions:** under repository permissions set **Contents** to **Read and write**. Metadata read access is added automatically. Leave everything else, including all account permissions, at no access.
7. Generate the token and copy it. It starts with `github_pat_`. Classic tokens (starting `ghp_`) are refused because they reach every repository you own.

### 3. Set up the store in the calculator

1. Open the calculator, go to **Personal calibration** and choose **Set up a new store**.
2. Paste the token and type the repository as `owner/name`. Keep the file name `calibration.enc.json` unless you want several stores.
3. Choose a passphrase of at least 12 characters. Four or more random words is a good pattern. **There is no recovery:** without the passphrase the records cannot be decrypted by anyone, including you.
4. Tick **Stay unlocked on this device** only on a personal device that has a screen lock.

### 4. Save the access key

After set-up the app shows an **access key** starting `RIK1.`. It contains the token, repository and file name, encrypted with your passphrase. Save it, together with the passphrase, in a password manager. You can show it again later under **Store settings**. Then delete the raw token from wherever you pasted it: from now on it only exists inside the encrypted access key.

### 5. Use another device

Choose **I have an access key**, paste the access key and enter the passphrase.

### 6. Replace the token before it expires

1. Generate a new fine-grained token with the same settings (step 2).
2. In the calculator: **Store settings** → **Replace token**. Paste the new token and enter your passphrase.
3. Save the new access key in your password manager, replacing the old one.
4. On GitHub, delete the old token.
5. Connect your other devices with the new access key.

If a token has already expired, the app still opens the copy saved on that device so that you can replace the token.

### 7. If a device is lost or a secret is exposed

- **Token exposed or device lost:** delete the token on GitHub straight away (Settings → Developer settings → Fine-grained tokens), then replace it from a trusted device (step 6). A deleted token cannot be used, even by someone holding the access key and passphrase.
- **Passphrase exposed:** **Store settings** → **Change passphrase** re-encrypts the file and issues a new access key. Older versions of the file remain in the repository's git history, encrypted with the old passphrase (see below).

## Security design

| Asset | Protection |
|---|---|
| GitHub token | Fine-grained, one private repository, Contents read and write only, with an expiry. Never stored in plain text: it is sealed in the access key with AES-GCM (256-bit), using a key derived from your passphrase with PBKDF2-SHA-256 at 600,000 iterations and a random salt. |
| Records | Encrypted in the browser with AES-GCM (256-bit) before upload, using a separate key derived from the same passphrase with its own random salt. GitHub only ever receives ciphertext, a generic commit message and the file name. A fresh random IV is used for every save, and the format name and version are bound to the ciphertext as additional authenticated data. |
| Repository | The app checks that the repository is private before every set-up or unlock and refuses to use a public one. |
| The page | A static site with no third-party scripts, fonts, analytics or cookies. Its Content Security Policy allows scripts only from the site itself and network requests only to `api.github.com`, and it sends no referrer. The calibration features stay off if the page is loaded inside a frame. Everything you type is displayed as text, never as HTML. |
| This device | Without "stay unlocked", the decryption key exists only in memory while the page is open. With it, the access details are re-encrypted under a non-extractable browser key kept in IndexedDB, so they cannot be copied out of the browser as a file, but anyone who can use your browser profile can open your records. |
| Simultaneous edits | Saves use GitHub's file version check. If another device saved first, the two copies are merged run by run (the newer edit of each run wins and deletions are kept), then saved again. Edits made offline are kept on the device and saved when you are back online. |

What this design does not protect against:

- **A weak passphrase.** Anyone who obtains the access key or the encrypted file can try passphrases offline. 600,000 PBKDF2 iterations slow this down but do not stop it for short or common passphrases.
- **A compromised device or browser.** Malware or a malicious browser extension can read what you type.
- **A compromised GitHub account.** Whoever controls the account that hosts the page could change its code to capture your passphrase. Protect it with two-factor authentication, ideally a passkey or security key.
- **Shared site storage.** All GitHub Pages projects under one account share a single browser origin and therefore the same browser storage. This app namespaces its keys (`run-intake:` in localStorage and a `run-intake` IndexedDB database), but code on a sibling project page could read the encrypted access key and cached file. Neither can be opened without the passphrase.
- **Git history.** Every save is a commit, so earlier versions of the encrypted file stay in the repository's history. If an old passphrase was exposed, change the passphrase, then move to a fresh repository: download the current `calibration.enc.json` from GitHub, upload it to a new private repository, and make a token for the new repository. In the calculator choose **Forget this device**, then **Set up a new store** with the new repository and your current passphrase (it opens the existing file). Finally delete the old repository and its token.
- **Metadata.** GitHub can see when you save, the file size and your IP address, but not the content.

## Data format

The repository holds one JSON file:

```json
{
  "format": "run-intake-calibration-encrypted",
  "version": 1,
  "kdf": {"name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "<base64, 16 bytes>"},
  "cipher": {"name": "AES-GCM", "iv": "<base64, 12 bytes>"},
  "data": "<base64 ciphertext>"
}
```

Decrypted, it is:

```json
{
  "format": "run-intake-calibration",
  "version": 1,
  "updated": "2026-12-10T08:30:00.000Z",
  "runs": [
    {
      "id": "x8Kp2QfR4aBc",
      "date": "2026-12-10",
      "distanceKm": 16, "durationMin": 84,
      "tempC": 17, "dewPointC": 10, "humidityPct": null,
      "sun": 1, "windKmh": null, "kit": "light",
      "preKg": null, "lostKg": 1.3, "fluidL": 0.3, "urineL": 0,
      "note": "", "exclude": false, "t": 1796891400000
    }
  ],
  "deleted": {}
}
```

`sun` is 0 (none), 1 (some) or 2 (full). `kit` is `light`, `tee` or `long`. `preKg` is optional; when it is empty the body mass on the calculator is used. `t` is the time of the last edit, used when merging, and `deleted` holds the deletion time of removed runs so that a deletion on one device wins over older copies on another.

## Development

There is no build step. The site is plain HTML, CSS and JavaScript modules.

| Path | Contents |
|---|---|
| `index.html` | Page, Content Security Policy and dialogs |
| `js/model.js` | Sweat, fluid, sodium and carbohydrate model. Pure functions with no page code |
| `js/vault.js` | Encryption, access keys, record checking and merging, GitHub file access |
| `js/calibration.js` | Calibration screens and store logic |
| `js/app.js` | Calculator page logic |
| `sw.js` | Service worker for offline use. It never caches GitHub requests |
| `tests/` | Unit tests and a browser end-to-end test |

Run locally with any static file server, for example `python3 -m http.server 8000` (on Windows `py -m http.server 8000`), then open http://localhost:8000.

Tests:

```sh
npm test                                   # unit tests for the model and the vault (Node 20 or later)

npm install --no-save playwright           # browser end-to-end test against a fake GitHub
npx playwright install chromium
node tests/browser.e2e.mjs
```

The end-to-end test never contacts GitHub. Set `SHOTS_DIR` to save screenshots.

When you change the model, bump `MODEL_VERSION` in `js/model.js` and the cache name in `sw.js` together, re-run the tests, and update the tables in this README.

## References

1. Baker LB, Lang JA, Kenney WL. Quantitative analysis of serum sodium concentration after prolonged running in the heat. J Appl Physiol 2008;105:91–99.
2. Baker LB. Sweating rate and sweat sodium concentration in athletes: a review of methodology and intra/interindividual variability. Sports Med 2017;47(Suppl 1):111–128.
3. Barnes KA, Anderson ML, Stofan JR, et al. Normative data for sweating rate, sweat sodium concentration, and sweat sodium loss in athletes: an update and analysis by sport. J Sports Sci 2019;37:2356–2366.
4. Cramer MN, Jay O. Partitional calorimetry. J Appl Physiol 2019;126:267–277.
5. Di Domenico I, Hoffmann SM, Collins PK, et al. The role of sports clothing in thermoregulation, comfort, and performance during exercise in the heat: a narrative review. Sports Med Open 2022;8:58.
6. Edelman IS, Leibman J, O'Meara MP, Birkenfeld LW. Interrelations between serum sodium concentration, serum osmolarity and total exchangeable sodium, total exchangeable potassium and total body water. J Clin Invest 1958;37:1236–1256.
7. Fanger PO. Thermal comfort. Copenhagen: Danish Technical Press; 1970.
8. Gagnon D, Jay O, Kenny GP. The evaporative requirement for heat balance determines whole-body sweat rate during exercise under conditions permitting full evaporation. J Physiol 2013;591:2925–2935.
9. Gonzalez RR, Cheuvront SN, Ely BR, et al. Sweat rate prediction equations for outdoor exercise with transient solar radiation. J Appl Physiol 2012;112:1300–1310.
10. Goulet EDB, Hoffman MD. Impact of ad libitum versus programmed drinking on endurance performance: a systematic review with meta-analysis. Sports Med 2019;49:221–232.
11. ISO 7933:2004. Ergonomics of the thermal environment: analytical determination and interpretation of heat stress using calculation of the predicted heat strain.
12. ISO 9920:2007. Ergonomics of the thermal environment: estimation of thermal insulation and water vapour resistance of a clothing ensemble.
13. Jay O, Périard JD, Clark B, et al. Whole-body sweat rate prediction: outdoor running and cycling exercise. J Appl Physiol 2024;136:1478–1487.
14. Margaria R, Cerretelli P, Aghemo P, Sassi G. Energy cost of running. J Appl Physiol 1963;18:367–370.
15. McCubbin AJ, Allanson BA, Caldwell Odgers JN, et al. Sports Dietitians Australia position statement: nutrition for exercise in hot environments. Int J Sport Nutr Exerc Metab 2020;30:83–98.
16. McCubbin AJ, Costa RJS. Impact of sodium ingestion during exercise on endurance performance: a systematic review. Int J Sports Sci 2018;8:97–107.
17. McCubbin AJ. Modelling sodium requirements of athletes across a variety of exercise scenarios: identifying when to test and target, or season to taste. Eur J Sport Sci 2023;23:992–1000.
18. Mitchell D. Convective heat transfer from man and other animals. In: Monteith JL, Mount LE, eds. Heat loss from animals and man. London: Butterworths; 1974.
19. Nguyen MK, Kurtz I. Determinants of plasma water sodium concentration as reflected in the Edelman equation: role of osmotic and Gibbs-Donnan equilibrium. Am J Physiol Renal Physiol 2004;286:F828–F837.
20. Nielsen B, Kassow K, Aschengreen FE. Heat balance during exercise in the sun. Eur J Appl Physiol 1988;58:189–196.
21. Otani H, Kaya M, Tamaki A, Watson P, Maughan RJ. Effects of solar radiation on endurance exercise capacity in a hot environment. Eur J Appl Physiol 2016;116:769–779.
22. Thomas DT, Erdman KA, Burke LM. American College of Sports Medicine joint position statement: nutrition and athletic performance. Med Sci Sports Exerc 2016;48:543–568.

## Disclaimer

The numbers are estimates. Individual sweat rate and sweat sodium vary widely and are best established by direct measurement. This tool is general information for healthy adults, not medical advice. It is not suitable for anyone with heart, kidney or hormonal conditions, or anyone taking diuretics, SGLT2 inhibitors or other medicines that affect fluid and electrolyte balance. Stop and seek help if you feel unwell in the heat.
