/**
 * Starting values for a newly added stage, in the unit system on screen.
 *
 * Sensible starting values let a new stage solve rather than immediately
 * erroring. They are visible and editable, not hidden defaults.
 *
 * They used to be IP numbers written straight onto the stage whatever the
 * units, so in SI a new cooling coil asked for 55 °C off the coil and a wheel's
 * other stream arrived at 75 °C. Each system therefore has its own round
 * numbers: converting 55 °F gives 12.778 °C, which reads as though the tool
 * picked it on purpose. `tests/stage-defaults.test.ts` holds the SI values to
 * within a design tolerance of the converted IP ones, so a field added to one
 * table and forgotten in the other fails there rather than on a user's screen.
 */
import type { Stage, StageType } from '../types/project.js';
import type { UnitSystem } from '../psych/units.js';

type Defaults = { readonly airflow?: number; readonly params: Readonly<Record<string, unknown>> };

/** Values that do not carry units, shared by both systems. */
const RH_OFF_COIL = 0.92;

const IP: Partial<Record<StageType, Defaults>> = {
  source: { airflow: 2000, params: { tdb: 95, rh: 0.4 } },
  mixing: { params: { airflow2: 1000, tdb2: 75, rh2: 0.5 } },
  cooling: { params: { tdbOut: 55, rhOut: RH_OFF_COIL } },
  heating: { params: { tdbOut: 75 } },
  // Shaft power: HP. A typical 2000 CFM fan is 1-2 HP.
  fan: { params: { power: 1.5, motorInAirstream: true } },
  room: { params: { sensible: 40, latent: 10 } },
  'recovery-wheel-sensible': { params: { sensible: 0.7, tdb3: 75, rh3: 0.5, airflow3: 2000 } },
  'recovery-plate': { params: { sensible: 0.7, tdb3: 75, rh3: 0.5, airflow3: 2000 } },
  'recovery-wheel-enthalpy': {
    params: { sensible: 0.75, latent: 0.65, tdb3: 75, rh3: 0.5, airflow3: 2000 },
  },
  'recovery-runaround': { params: { sensible: 0.55, tdb3: 75, rh3: 0.5, airflow3: 2000 } },
  'recovery-wraparound-precool': { params: { deltaT: 8 } },
};

const SI: Partial<Record<StageType, Defaults>> = {
  source: { airflow: 1000, params: { tdb: 35, rh: 0.4 } },
  mixing: { params: { airflow2: 500, tdb2: 24, rh2: 0.5 } },
  cooling: { params: { tdbOut: 13, rhOut: RH_OFF_COIL } },
  heating: { params: { tdbOut: 24 } },
  // Shaft power: kW. A typical 1000 L/s fan is around 1 kW.
  fan: { params: { power: 1.1, motorInAirstream: true } },
  room: { params: { sensible: 12, latent: 3 } },
  'recovery-wheel-sensible': { params: { sensible: 0.7, tdb3: 24, rh3: 0.5, airflow3: 1000 } },
  'recovery-plate': { params: { sensible: 0.7, tdb3: 24, rh3: 0.5, airflow3: 1000 } },
  'recovery-wheel-enthalpy': {
    params: { sensible: 0.75, latent: 0.65, tdb3: 24, rh3: 0.5, airflow3: 1000 },
  },
  'recovery-runaround': { params: { sensible: 0.55, tdb3: 24, rh3: 0.5, airflow3: 1000 } },
  'recovery-wraparound-precool': { params: { deltaT: 4.5 } },
};

/** Values with no units at all, the same in either system. */
const UNITLESS: Partial<Record<StageType, Defaults>> = {
  'humidifier-steam': { params: { rhOut: 0.4 } },
  'humidifier-adiabatic': { params: { effectiveness: 0.85 } },
  'evaporative-direct': { params: { effectiveness: 0.85 } },
  'evaporative-indirect': { params: { effectiveness: 0.7, secondaryEffectiveness: 0.85 } },
  desiccant: { params: { removal: 0.5 } },
  // Pairs with the nearest pre-cool leg above it; the editor wires the
  // coupling when the stage is added.
  'recovery-wraparound-reheat': { params: {} },
};

/** The default tables, exported for the test that keeps the two in step. */
export const STAGE_DEFAULTS: Readonly<Record<UnitSystem, Partial<Record<StageType, Defaults>>>> = {
  IP: { ...UNITLESS, ...IP },
  SI: { ...UNITLESS, ...SI },
};

export function newStage(type: StageType, index: number, units: UnitSystem): Stage {
  const base: Stage = { id: `${type}-${Date.now().toString(36)}-${index}`, type, params: {} };
  const defaults = STAGE_DEFAULTS[units][type];
  if (!defaults) return base;

  const stage: Stage = { ...base, params: { ...defaults.params } };
  if (defaults.airflow !== undefined) stage.airflow = defaults.airflow;
  return stage;
}
