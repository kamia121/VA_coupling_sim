# Hemodynamic Simulators

Hemodynamic Simulators is a teaching website built on one model of the circulation. It began with left ventricular–arterial (LV–Ea) and right ventricular–pulmonary arterial (RV–PA) coupling, and now also covers diastolic dysfunction, shock, the pericardium and pressure measurement. The site was first named Ventricular–Arterial Coupling, and the repository keeps the name `VA_coupling_sim`. It is written for clinicians learning the topic from first principles, with optional detail for readers who already use pressure–volume analysis. Each simulated pressure–volume loop is drawn over the normal ventricle so the reader can see what changed. The site also covers how echocardiography and the pulmonary artery catheter estimate coupling at the bedside.

The site is static HTML and JavaScript, so there is no server to maintain. It works on any device with a browser and is deployed with GitHub Pages.

## Pages

| Page | Content |
|---|---|
| `index.html` | Overview and a suggested learning path |
| `learn.html` | First-principles explanation of the PV loop, Ees, Ea, their ratio, RV physiology, and model assumptions |
| `guide.html` | Guided predictions and simulator exercises, followed by bedside questions about pressure, flow, congestion, and perfusion |
| `advanced.html` | Advanced: pericardium, septal interdependence, c wave and base descent, relaxation τ, force–frequency, baroreflex, coronary perfusion, and valve lesions, each drawn on and off; seven advanced scenarios |
| `interfaces.html` | Shock as four interfaces (LV–arterial, arteriole–capillary, capillary–venular, RV–PA; Rola et al. 2025): critical closing pressure and tissue perfusion pressure, capillary refill, PCO₂ gap and the DO₂–VO₂ relation, Pmsf and venous return (Guyton figure from the model), congestion, and bedside calculators |
| `simulator.html` | LV, RV and side-by-side LV + RV simulator: valve-event marks (MVC/AVO/AVC/MVO, TVC/PVO/PVC/TVO) on loops and pressure strips, isovolumic phases slowed ×5, LA pressure strip (v wave, y descent), drag handles on the loop (Ees, afterload, preload), treatment sliders (fluid or volume removal, norepinephrine, arterial vasodilator, inotrope, pulmonary vasodilator; one standard dose each is the change the scenario texts describe, and the effect saturates), animated transitions, beat cursor with valve/phase strip, step-by-step "why did it move?" replay, normal-reference overlay, in-range-disease overlay, snapshot comparison, shareable URLs |
| `shock.html` | Shock lab: an accelerated clock (1 simulated minute per second, ×2, ×5) on which vasopressors, inotropes, vasodilators, pulmonary vasodilators and esmolol are infused with first-order kinetics, and crystalloid, red cells, bleeding and fluid removal change blood volume; bedside monitor, four-interface panel, live LV and RV loops, oxygen transport, trends and a flow–congestion (VTI–CVP) diagram, for nine patients including hemorrhagic, cardiogenic and obstructive shock and dynamic LVOT obstruction |
| `diastolic.html` | Diastolic dysfunction, the text: a plain-language opening and glossary, the ward round (four patients treated against a goal and limits, `diastgame.js` and `diastward.js`), relaxation and chamber stiffness, pseudonormalization and the echocardiographic indices that resolve it, grades 0 to IV (grade IV being fixed restrictive filling), clinical thresholds, predict-then-test questions, and tolerance to volume, afterload and AF in a virtual cohort of 40 patients per grade. The questions load their case into the simulator window. |
| `diastolic-sim.html` | Diastolic simulator, to be opened beside the text. It has live model-generated mitral inflow, tissue Doppler and pulmonary venous Doppler, a PV loop, values and bedside consequences pinned while scrolling, controls for volume, afterload, sympathetic surge, breathing (ventilator or breathing trial), myocardial ischemia and AF, and the cohort charts and tables with the fluid-then-diuresis course. |
| `icu.html` | ICU diastology: color M-mode flow propagation velocity (Vp) and E/Vp against lateral E/e′ as estimates of mean LA pressure in five patients (normal, septic cardiomyopathy, dilated cardiomyopathy, septic vasoplegia with slow relaxation, restrictive filling with preserved EF), with volume steps, a standard inotrope dose, AF and annular velocities that cannot be recorded; a constructed color M-mode with a Nyquist control and a slope measured by dragging. Vp is scaled from τ and EF (`vpcore.js`; design in `docs/vp-design.md`). Lateral e′ is the Diastolic lab's value, reduced below an EF of 50%, or set by hand for combined systolic and diastolic disease |
| `scenarios.html` | HFpEF (hypertensive and normotensive), HFrEF, septic vasoplegia, septic cardiomyopathy, acute afterload rise, compensated and decompensated PAH, acute PE and CpcPH |
| `echo.html` | Echo lab: model-generated PW Doppler (trace LVOT VTI), CW Doppler (TR peak velocity → PASP), M-mode (TAPSE) and RV volume frames (SV/ESV), with acquisition steps and pitfall toggles (Doppler angle, LVOT diameter, weak signal, IVC-based RAP); pressure overlays on each echo screen and an overview of what each station contributes |
| `pac.html` | Float-the-catheter tracing (RA → RV → PA → wedge, every scenario) or all four positions at once, on a sweep display with a catheter diagram; dotted guides for where each pressure is read and where that falls on the ECG; a question mode (drag a horizontal line to where you would read it); fluid (500 mL) and inhaled NO challenges with before/after tables; 6, 12 or 24 s on screen, slowed playback, and a vertical scale fitted to the site; artifacts: over/underdamping, transducer height, spontaneous, tachypneic and positive-pressure breathing; PA catheter indices (TPG, DPG, PVR, PAC, RC time, PAPi, single-beat Ees/Ea), with a hemodynamic calculator; a cardiac output panel (`pacco.js`) with thermodilution washout curves and direct and assumed-VO₂ Fick calculations, switchable error sources (short or room-temperature injectate, low output, respiratory phase, shunt, tricuspid regurgitation) and the PVR each output yields |
| `pressure.html` | Pressure lab: reference level and zero (posture, vessel, transducer mounting, hydrostatic column), PEEP and pleural pressure, and the second-order response of a fluid-filled catheter with a fast-flush test; endpoint tests against Perry 1986, Kovacs 2013, Jardin 1985, Venus 1988, Promonet 2000 and Hersh 2014 |
| `pericard.html` | Pericardial lab: normal pericardium, effusion, constriction and restriction under a quiet, labored or positive-pressure breath, as tracings and a comparison table; findings the model misses are stated on the page |
| `references.html` | Full bibliography with PubMed and DOI links |

## Exporting animations for slides

Every animation has an **Export for slides** menu: the simulator (current view, patient and speed), the annotated PV loop on the Concepts page, each echo screen, and the PA catheter tracing. Frames are rendered from the model one at a time, not screen-recorded, so each export is exactly one cycle and loops without a seam.

- **PowerPoint slide (.pptx):** a 16:9 slide with the animation, a caption, a link back to the exact model state, and speaker notes with the key values. The animation is an embedded GIF, which plays in PowerPoint on Windows, Mac, the web and mobile, in edit and slide-show view, with no click.
- **Animated GIF:** the same animation on its own (Insert → Pictures in PowerPoint, Keynote or Google Slides).
- **MP4 (H.264):** shown only in browsers that can encode H.264 through WebCodecs (current Chrome, Edge and Safari). Sharper than the GIF; in PowerPoint set Playback → Loop until stopped.

The GIF encoder (`site/js/gif.js`) has no dependencies. PptxGenJS and mp4-muxer are vendored in `site/vendor/` and load only when you export.

## Model

The model is a closed-loop lumped circulation with eight compartments, including two contracting atria. Each ventricle is a time-varying elastance with an exponential EDPVR:

```
P(V,t) = e(t)·Ees·(V − V0) + [1 − e(t)]·A·(exp(β(V − V0)) − 1)
```

Activation e(t) rises as a normalized double-Hill function, with time to peak 0.2 + 0.15·T s, and falls as a monoexponential with the relaxation time constant τ. The systemic and pulmonary arterial beds are three-element Windkessels (Zc, C, R). Valve flow is quasi-static by default. With `mvInert` above 0 (the Diastolic lab, 5 × 10⁻⁴ mmHg·s²/mL), mitral flow Q is a state of its own with Bernoulli and inertance terms, `mvInert·dQ/dt = Pla − Plv − R·Q − Q²/(2500·A²)`, where R is the mitral resistance (including the internal resistance of the contracting atrium), A is `mvArea` in cm², and the valve admits no backward flow. Each atrium is a time-varying elastance whose contraction starts at the P wave, 160 ms before ventricular activation, and lasts 140 ms. The venous compartments are passive compliances. The equations are integrated with fixed-step RK4 until the state changes by less than 0.05 mL per beat, and the recorded beat uses 0.5 ms steps. Ea is measured from the simulated beat as Pes/SV, with Pes taken at peak elastance. It is not an input.

The ESPVR, EDPVR and Ea line drawn on the loops are the chamber's relations, not the free-wall equation above: `pvRelations()` in `engine.js` sweeps the ventricle's volume through the model's own pressure equations (septum and pericardium included), fully activated with the other chambers held at their end-systolic volumes for the ESPVR, and fully relaxed with them held at their end-diastolic volumes for the EDPVR. The end-systolic point therefore lies on the ESPVR and the end-diastolic point on the EDPVR, except when relaxation is still incomplete at the QRS, which the simulator labels. Pericardial pressure continues linearly above 50 mmHg, and the baroreflex does not raise the heart rate above 160/min (or the intrinsic rate if higher), so large slider changes stay stable. A fully activated wall is never more compliant than a relaxed one: the end-systolic pressure is at least the passive pressure at the same volume, so however low Ees is set on a stiff or overfilled ventricle the ESPVR meets the EDPVR rather than falling below it. If a beat still goes non-finite (an extreme resistance), the engine restarts from a relaxed state with half the time step, and a parameter set with no finite circulation is flagged `failed`; the simulator then keeps the last good state.

Seven mechanisms are on by default and each can be switched off (`site/advanced.html` explains each):

| Mechanism | Representation |
|---|---|
| Pericardium | Exponential pressure–volume relation of the whole heart, added to all four chambers; pericardial fluid for tamponade |
| Septal interdependence | Time-varying septal elastance between the ventricles, solved by Newton iteration at every step (after Smith et al. 2004) |
| c wave and base descent | Effective atrial volume changes with leaflet bulging and with AV-plane descent during ventricular activation |
| Relaxation time constant | Monoexponential fall of activation with τ; the reported τ is fitted to the isovolumic pressure decline |
| Force–frequency relation | Ees × (1 + kFFR·(HR − 70)/70), flat in the HFrEF scenario |
| Baroreflex | Sigmoid on MAP acting on HR, Ees, SVR and venous tone (after Ursino 1998); set point is the normal MAP, reset in chronic hypertension |
| Coronary perfusion | Supply (perfusion-pressure integral × flow reserve) against demand (Suga's PVA); a deficit depresses Ees |

Valve lesions (aortic stenosis, and mitral, aortic and tricuspid regurgitation) are orifice flows from ΔP = 4v². Dynamic LVOT obstruction (`lvoto`) narrows the outflow orifice as the contracting LV empties below a critical volume. The engine also reports the mean systemic filling pressure (the pressure of the systemic stressed volume with flow stopped), the venous return gradient Pmsf − RAP and the resistance to venous return, and the whole-circulation stop-flow pressure (Pmcf).

The Shock lab adds three modules on top of the engine. `pharm.js` gives each drug a half-life and Emax effects on SVR, Ees, heart rate, venous tone, PVR, τ and critical closing pressure; the sizes are illustrative. `oxygen.js` holds the Fick relations (DO₂, supply-dependent VO₂ with a critical extraction of 0.6, ScvO₂, PCO₂ gap) and illustrative lactate, capillary refill and critical closing pressure functions. `shockcore.js` holds the patients, fluid kinetics (crystalloid: 18% retained, the rest leaving with τ 10 min, faster with a capillary leak), bleeding with transcapillary refill, and re-solves the circulation from a warm start at every tick.

Breathing enters the circulation through three opt-in terms. The mean pleural pressure `ppl` and a breath `pplFn(t)` raise or lower the pressure around the four chambers, the pericardium and the pulmonary vessels but not the systemic vessels. The alveolar pressure `palv` and a breath `palvFn(t)` compress the pulmonary capillaries: above the pulmonary venous pressure the flow follows Ppa − Palv (a vascular waterfall, West zone 2), and it stops when Ppa is below Palv (zone 1). `beats.js` chains beats under a breath, and `respmech.js` is a single-compartment lung with a chest wall that produces the airway, alveolar and pleural pressures of a ventilator or muscle breath (the chest wall's share of the elastance sets the share of the airway pressure that reaches the pleural space). `pericard.js` holds the pericardial cases (effusion, constriction, restriction) and the measures that separate them. Each clinical endpoint is a test (`tests/pericard.test.mjs`, `tests/pressure.test.mjs`, `tests/respmech.test.mjs`); `tests/interdep.test.mjs` checks the ejection times of constriction against Jain 2022 (within 2 SD of each published mean) and the direction of the systolic area index (Talreja 2008). Published findings that the model misses are printed as `GAP` lines by `tests/pericard.test.mjs` and `tests/interdep.test.mjs`: the size of the ejection-time difference of constriction (Jain 2022), an inspiratory rise in right atrial pressure (Kussmaul physiology), and the dissociation of wedge and LV end-diastolic pressure.

### Normal calibration (tests/engine.test.mjs checks each; tests/quoted_numbers.test.mjs checks every number quoted in the text)

| Quantity | Model | Target / source |
|---|---|---|
| LV EF | 57% | 50–65% |
| BP | 117/71 mmHg | resting adult |
| CO | 5.6 L/min | resting adult |
| LAP | 7 mmHg | resting adult |
| LV Ea/Ees | 0.62 | Ees/Ea 1.62 in normal human hearts (Starling 1993) |
| mPAP | 13 mmHg | 14.0 ± 3.3 mmHg (Kovacs 2009) |
| PVR | 1.2 WU | < 2 WU (ESC/ERS 2022) |
| RV Ees/Ea | 2.0 | 1.5–2 (Tello 2019) |
| τ | 36 ms | 35 ± 10 ms in controls (Zile 2004) |
| Baroreflex | neutral at MAP 96 mmHg | set point |
| Coronary supply / demand | 5 | flow reserve |

Scenario parameter sets are synthetic. They were chosen to reproduce the direction and approximate size of the changes reported in the cited studies. They are not patient data or treatment targets.

### Diastolic lab and its virtual cohort

`diastcore.js` defines grades 0–IV as parameter sets on the same engine: grade by grade, a longer relaxation time constant, a steeper EDPVR, a larger and stiffer LA (whose contraction first strengthens and then fails), more stressed volume, stiffer arteries and, in the late grades, a higher PVR. The engine gains six opt-in parameters, all 0 by default so every other page is unchanged. `mvArea` is a Bernoulli orifice on mitral inflow and `mvInert` the inertance of the inflow column (the mitral equation above); the lab sets them to 4 cm² and 5 × 10⁻⁴ mmHg·s²/mL, which gives a normal E of 87 cm/s and a deceleration time of 221 ms. `laPiso` and `laKej` limit LA contraction: a length–tension plateau on the pressure the atrium develops, and a force–velocity limit, an internal resistance proportional to developed pressure while the atrium empties (the ejection effect described for the LV by Shroff 1983). Without them the atrial kick grows in proportion to atrial stretch: in the grade I patient during the breathing trial, A reaches 211 cm/s with a linear atrium and 133 cm/s with the limits. `ppl` is a mean pleural pressure around the heart and the pulmonary vessels (no respiratory cycle); the lab reports intrathoracic pressures transmural and fits τ to transmural LV pressure. `baseTrack` makes the AV plane follow ventricular volume alone. In the engine's default the atrial capacity gained from AV-plane descent is scaled by ventricular activation, so it is withdrawn during isovolumic relaxation while ventricular volume is constant; LA pressure then exceeds pulmonary venous pressure and venous inflow reverses between the S and D waves, by 22 cm/s in the normal patient. With `baseTrack` the plane stays down until the ventricle fills, and inflow falls to a minimum at mitral valve opening without reversing (the velocity minimum before the diastolic wave in Appleton 1997). The lab sets the capacity gained per mL ejected (`baseAlpha`) to 0.15, 0.10 in grade III and 0.07 in grade IV. A late-diastolic mitral wave with no deceleration between E and A is reported as merged and is not graded by E/A. The Breathing control sets positive-pressure ventilation (pleural pressure +7 mmHg) or a breathing trial (−4 mmHg, sinus rate 85/min, 200 mL of venoconstriction, SVR × 0.85, baroreflex open), and the ischemia option multiplies τ by 1.6 and Ees by 0.85. Mitral and pulmonary venous velocities are model flows divided by an orifice area. The engine joins the pulmonary veins to the LA through a resistance, without the inertance of venous blood, so `solveCond()` passes the venoatrial flow of every solved beat through a first-order lag of 30 ms (`PV_LAG`) before it is displayed or measured; chamber volumes and pressures come from the flow without the lag. Without it the fall in LA pressure at atrial relaxation gives a spike of inflow 28 ms after the QRS that is 1.3 times the systolic wave after it in the normal patient. Pulmonary venous S is the peak inflow from the QRS to mitral valve opening and D the peak after it. A liter of fluid raises the simulated S/D (a ratio of peak velocities) and the systolic fraction (the systolic share of forward venous flow) in every grade, and D falls while mitral E rises. In patients D follows E (Nishimura 1990) and the systolic fraction falls as mean LA pressure rises (Kuecherer 1990). The cause is the engine's single pericardial pressure, which is applied equally to the four chambers, falls with ejection and rises with filling, and swings more over the beat after a volume load (1.5 to 5.3 mmHg in the normal patient). The page states this as a fault of the model. When the QRS interrupts filling, as in AF, inflow still falling from the D wave of the beat before is not counted as S, and the AF average of D uses the beats whose D wave reaches its peak before the next QRS. LA volume index is the largest LA volume of the beat × 0.7 / 1.9 m², which gives the normal patient 24 mL/m². The lateral e′ is not simulated. `annulusEp()` calculates it as 12 × (36/τ) × [1 + 0.42 × (36/τ)⁶ × (P − Pn)/10] cm/s, with τ in milliseconds, P the LV transmural pressure at mitral valve opening, Pn its value in the normal patient and the bracket held at 0.4 or more. The first factor is the rate of relaxation and the second the lengthening load (Opdahl 2009); restoring forces are omitted, and septal e′ is 0.8 × lateral. The Valsalva control represents the late strain phase by removing 350 mL of stressed volume with the reflex arms held. The echo is graded twice: with the ASE/EACVI 2016 algorithm, applied to lateral e′ and lateral E/e′, and with the 2025 ASE update (`lap2025()`, Figure 3 of the guideline), which weighs reduced e′, raised E/e′ (septal, lateral or average) and raised TR velocity or PASP and turns to LA reservoir strain, pulmonary venous S/D, LA volume index and IVRT when these disagree. In AF the update's separate algorithm applies (`lapAf2025()`, Figure 8); the model has no BMI, one of its three secondary variables, and in the model it reads LA pressure as normal in some patients of grades II and III whose mean LA pressure is raised. The cohort tables use the 2016 algorithm.

The ward round (`diastgame.js`) runs four cases on the same grades: a normal ventricle 1 L down, a congested grade II, a grade IV with little output to spare, and a grade I in AF at 130/min. The learner chooses a treatment, predicts where it leaves the patient (at the goal, not at the goal, or past a limit) and reads the result; each case allows three treatments, and the learner can stop after any of them. A case counts as solved when the goal is met and no treatment crossed a limit; a patient who returns to the goal after a crossed limit is reported as at the goal, with the earlier limit named. Goals and limits are judged on the values at the precision the card displays (`shown()`), so a verdict cannot disagree with the number beside it. The limits are a systolic pressure below 90 mmHg, a cardiac index below 1.5 L/min/m² and a mean LA pressure above 25 mmHg; the grade IV patient presents above 25 mmHg, so that patient's pressure limit is any value above the one at presentation. The AF patient's goal includes a ventricular rate below 110/min, so volume and vasodilators alone cannot reach it. Fluid and diuresis change intravascular volume by a liter, of which 40% (`FS`) is stressed volume. `diastcore.js` simulates no stressed volume below 250 mL (`V_MIN`), so a liter of diuresis is offered only while the whole liter can be removed (the normal ventricle 1 L down is offered none), and the condition carried forward is always one the model simulated. Nitroglycerin lowers SVR by a fifth and moves 300 mL out of the stressed volume, or as much as lies above that minimum, with the baroreflex intact (engine `keepBaro`); the 300 mL was chosen so that mean LA pressure in the congested grade II patient falls by 4.2 mmHg. In VMAC (2002), PAWP at 3 hours had fallen by 3.8 ± 5.3 mmHg with nitroglycerin and by 2 ± 4.2 mmHg with placebo (P = .09), so the trial does not establish the size of the drug's own effect. Rate control and cardioversion are offered only while the patient is in AF; rate control sets a mean rate of 80/min, which the simulated irregular beats average as 79/min. The feedback (`why()`) reports the result from the displayed values and then a mechanism chosen by the direction stroke volume and mean LA pressure moved and by the present rhythm and rate. A mechanism is printed in full once for a patient; when it applies again it takes a shorter wording, and it is omitted only on a step that changes little (stroke volume by less than 8%, mean LA pressure by less than 3 mmHg) and neither loses the goal nor crosses a limit. Each step also carries a bedside sentence (`bedside()`) assigned from the displayed values through the same thresholds as the goals and limits, and a patient who is not at the goal is told which value keeps them from it (`miss()`). In AF, `readout()` reports systolic and diastolic pressure as the means of the beats' peaks and troughs, so they belong to the same irregular beats as the mean pressure. `tests/diastolic.test.mjs` plays every sequence of up to three treatments and checks that each explanation reports the numbers as they moved, names only the rhythm and rate the patient has, and does not contradict the direction of stroke volume, blood pressure or filling pressure; that every treatment changes at least one displayed value; and that every step with a large change, a lost goal or a crossed limit carries a mechanism.

The cohort is generated offline, because each patient takes about 2 s to run through its 25 conditions:

```sh
node tools/diastolic_cohort.mjs 40 2026   # N per grade, seed; about 100 s on 4 cores
Rscript R/diastolic_microsim.R            # figures and tables from the CSVs, in R/outputs/
```

The generator writes `site/js/diastdata.js` (read by the page) and `R/diastolic_cohort_long.csv`, `R/diastolic_cohort_summary.csv` and `R/diastolic_course.csv`. `tests/diastolic.test.mjs` fails if the shipped data no longer match the code, so rerun the generator after changing `diastcore.js` or the engine.

## Writing rules

`CLAUDE.md` holds the rules for all prose on the site, with model paragraphs. Every number that the text quotes from the model is recomputed in a test.

## Verifying the numbers

```sh
node tests/engine.test.mjs          # calibration, conservation, ESPVR recovery, mechanisms and scenarios
node tests/quoted_numbers.test.mjs # compare published model examples with current output
node tests/shock.test.mjs           # drug directions and kinetics, Fick identities, venous return, LVOT obstruction, course of each shock case
node tests/diastolic.test.mjs       # echo pattern of each grade, reversibility, tolerance directions, quoted numbers, cohort data current
node tests/vp.test.mjs              # Vp surrogate directions against published findings, e′ scaled from τ and EF with its manual override, the color M-mode measurement, and every number quoted on icu.html
node tests/pacco.test.mjs           # thermodilution (Stewart–Hamilton) and Fick cardiac output, the error sources of each, and PVR
node tests/pericard.test.mjs        # pericardial cases against published findings
node tests/pressure.test.mjs        # zeroing, pleural pressure and catheter response
node tests/respmech.test.mjs        # ventilator and muscle breaths
node tests/interdep.test.mjs        # ventricular interdependence in constriction
```

## Evidence

The [bibliography](site/references.html) links each cited study or guideline to PubMed and its DOI. The model examples have separate automated checks; a passing model test does not validate a clinical claim. Read cohort thresholds in the population where they were derived, and distinguish physiological experiments, observational associations, and treatment guidelines. The 2022 ESC/ERS pulmonary hypertension guideline and the 2026 Surviving Sepsis Campaign guideline are available in full and were used for the clinical wording in this edition.

References added outside the guided-practice revision were checked against its PubMed record: PMID, title, authors, journal, year, pages and DOI. Those added for the 2025 diastolic algorithm, e′ and cardiac output measurement (Nagueh 2025, Taraldsen 2024, Pathan 2017, Rivas-Gotz 2003, Cigarroa 1989, Hoeper 1999 and Melin 2026) were checked against their PubMed records on 2026-12-24, as were those added for the pulmonary venous pattern (Appleton 1997, Klein 1994, Ren 1993, Chao 2000, Kuecherer 1990 and Nishimura 1990), whose quoted numbers come from their abstracts. Every number quoted from a source was checked against its abstract or PMC full text. A few statements could only be checked against the bibliographic record, because the source has no open abstract or text. These are the ESC/ERS 2022 hemodynamic definitions and TAPSE/sPAP risk thresholds, the ASE recommendations, the ASE/EACVI 2016 diastolic cutoffs, the four-grade scheme with a fixed restrictive grade IV (Nishimura 1997, whose abstract does not list the grades), Guyton and Lindsey 1959 (no abstract; cited only for the dependence of the edema threshold on plasma protein, which its title states) and the ESC 2019 PE guideline. They are flagged on `references.html`. The probe marker position in the Echo lab drawings (4 to 5 o'clock for the apical window) was read in the full text of the 2019 ASE examination guideline (Mitchell 2019), and the LVOT sample volume, drawn about 1 cm from the aortic valve, in the full text of Blanco 2020.

## Running locally

```sh
cd site && python3 -m http.server 8000   # then open http://localhost:8000
```

## Deployment

`.github/workflows/pages.yml` runs the engine tests on every push and pull request, and deploys `site/` to GitHub Pages on pushes to `main`. Two one-time settings are needed:

1. The repository must be public, unless the account has a plan that allows Pages on private repositories.
2. In Settings → Pages → Build and deployment, set Source to **GitHub Actions**.

## Design

All colors are defined in `site/css/tokens.css`. MCW green (`#2F6E66`) and navy (`#0E2B73`) were sampled from the mcw.edu header. Replace them there if MCW Marketing supplies official values. Light and dark themes follow the system setting, and the header has a manual toggle.

This project is not an official Medical College of Wisconsin publication.
