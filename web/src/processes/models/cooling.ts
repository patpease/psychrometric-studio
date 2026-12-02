/**
 * Cooling coil — sensible and latent cooling.
 *
 * Air passes over a coil whose surface sits below the entering dew point, so
 * moisture condenses while the air cools. It is defined by one value from each
 * of two pairs, and any combination works:
 *
 *  - **How much cooling** — a leaving dry bulb, *or* a total capacity.
 *  - **How much drying** — a leaving relative humidity, *or* a sensible heat
 *    ratio.
 *
 * Capacity with a leaving RH is how a coil is usually specified ("50 kW, air
 * off at about 93%"), and is what a capacity alone falls back to. There used to
 * be no such mode: a capacity silently took a sensible heat ratio of 0.85 that
 * appeared nowhere on screen, while the leaving RH field still showed a value
 * the solver ignored — and 0.85 at a large duty drove the air past saturation.
 * The editor now clears the sibling in each pair (`EXCLUSIVE_GROUPS` in
 * `ui/stageFields.ts`), so a stored value is always a used one.
 *
 * Apparatus dew point and bypass factor are Phase 4; this stage is the process
 * line, not the coil construction.
 */
import { lib } from '../../psych/psychrolib.js';
import { humidityRatioFromEnthalpy } from '../../psych/inverse.js';
import { fromTdbRh, fromTdbW, solveState, type MoistAirState } from '../../psych/state.js';
import { deltaEnthalpyFromDuty, type UnitSystem } from '../../psych/units.js';
import {
  ProcessError,
  optionalNumber,
  type ProcessModel,
  type StageResult,
} from '../types.js';
import { applyDuty, applySensibleDuty, moistureRate, resolveFlow, splitDuty } from '../duty.js';
import { solveCoil } from '../coil.js';

export interface CoolingParams {
  readonly tdbOut?: number | undefined;
  readonly rhOut?: number | undefined;
  /** Total capacity, MBH | kW. Magnitude only; cooling is applied as negative. */
  readonly power?: number | undefined;
  /** Sensible heat ratio of the coil, 0–1. */
  readonly shr?: number | undefined;
}

/**
 * Off-coil RH assumed when only the cooling side is given. Matches the value a
 * new coil starts with, and the 90–95% real wet coils deliver.
 */
export const DEFAULT_LEAVING_RH = 0.92;

/** Lowest leaving dry bulb the capacity search considers, °F or °C alike. */
const SEARCH_FLOOR = -40;

/** Off-coil air below this leaves the coil unusually dry for its duty. */
const TYPICAL_LEAVING_RH_MIN = 0.85;

export const coolingModel: ProcessModel<CoolingParams> = {
  type: 'cooling',
  displayName: 'Cooling coil',

  parseParams: (raw) => {
    const tdbOut = optionalNumber(raw, 'tdbOut');
    const rhOut = optionalNumber(raw, 'rhOut');
    const power = optionalNumber(raw, 'power');
    const shr = optionalNumber(raw, 'shr');

    if (tdbOut === undefined && power === undefined) {
      throw new ProcessError(
        'Cooling coil: give a leaving dry bulb or a total capacity, plus a leaving ' +
          'relative humidity or a sensible heat ratio.',
        'cooling',
        'power',
      );
    }
    if (shr !== undefined && (shr < 0 || shr > 1)) {
      throw new ProcessError('Cooling coil: sensible heat ratio must be between 0 and 1.', 'cooling', 'shr');
    }
    return { tdbOut, rhOut, power, shr };
  },

  apply: (context, params): StageResult => {
    const { entering, pressure, units } = context;
    if (!entering) throw new ProcessError('Cooling coil: needs an entering airstream.', 'cooling');

    const { massFlow, airflow } = resolveFlow(
      entering,
      context.airflow,
      context.upstreamMassFlow,
      units,
      'Cooling coil',
    );

    const modeWarnings: string[] = [];
    const leaving = solveLeaving(entering, massFlow, params, pressure, units, modeWarnings);

    const duty = splitDuty(entering, leaving, massFlow, units);
    const warnings: string[] = [...leaving.warnings.map((warning) => warning.message), ...modeWarnings];

    // When a requested capacity would drive the air past saturation, the state
    // is clamped to the saturation curve — and the duty the coil actually
    // delivers is then not the duty that was asked for. Reporting the clamped
    // result without saying so would show a coil quietly doing more work than
    // it was specified to do.
    if (usesCapacity(params) && modeWarnings.length === 0) {
      const requested = -Math.abs(params.power!);
      const shortfall = Math.abs(duty.total - requested);
      if (shortfall > Math.abs(requested) * 1e-6) {
        const asked =
          params.shr !== undefined ? `a sensible heat ratio of ${params.shr.toFixed(2)}` : 'this leaving humidity';
        warnings.push(
          `Delivers ${Math.abs(duty.total).toFixed(1)} against the ${Math.abs(requested).toFixed(1)} ` +
            `requested: ${asked} at this capacity would drive the air past saturation, so the ` +
            'leaving state has been clamped to the saturation curve. Lower the sensible heat ' +
            'ratio, or reduce the capacity.',
        );
      }
    }

    if (leaving.tdb > entering.tdb) {
      warnings.push(
        `Leaving temperature (${leaving.tdb.toFixed(1)}°) is above entering ` +
          `(${entering.tdb.toFixed(1)}°). A cooling coil cannot heat the air.`,
      );
    }

    // The check a senior engineer makes, carried over from bh-psych's teaching
    // content and evaluated here rather than left as advice: real coils leave
    // air close to saturation, so a dry leaving condition means the selection,
    // the SHR, or the bypass factor deserves another look.
    if (duty.latent < 0 && leaving.rh < TYPICAL_LEAVING_RH_MIN) {
      warnings.push(
        `Off-coil relative humidity is ${(leaving.rh * 100).toFixed(0)}%. Coils that ` +
          'dehumidify typically leave air at 90–95% RH — check the selection, the ' +
          'sensible heat ratio, or the bypass factor.',
      );
    }

    if (entering.tdp <= leaving.tdb && duty.latent < -1e-9) {
      warnings.push(
        'This coil is removing moisture, but its leaving temperature is at or ' +
          'above the entering dew point — no condensation could occur. Check the ' +
          'sensible heat ratio.',
      );
    }

    // The coil construction: where the process line, extended, meets the
    // saturation curve, and how much air behaves as though it bypassed the
    // coil. Null when no such point exists, which is a real condition rather
    // than a failure — see coil.ts.
    const coil = solveCoil(entering, leaving, pressure, units);

    const dryingNote =
      duty.latent < -1e-9 ? 'Sensible and latent cooling.' : 'Sensible cooling only — no condensation.';
    const coilNote =
      coil.adp !== null
        ? ` ADP ${coil.adp.toFixed(1)}°, bypass factor ${coil.bypassFactor!.toFixed(2)}.`
        : '';

    return {
      state: leaving,
      massFlow,
      airflow,
      duty,
      moistureRate: moistureRate(massFlow, leaving.w - entering.w, units),
      note: dryingNote + coilNote,
      warnings,
      coil,
    };
  },
};

/**
 * Which value sets the cooling side. A leaving pair (dry bulb and RH together)
 * wins, as it always has; otherwise a capacity, if there is one. Files written
 * before the pairs were exclusive can hold both, and must solve as they did.
 */
function usesCapacity(params: CoolingParams): boolean {
  if (params.tdbOut !== undefined && params.rhOut !== undefined) return false;
  return params.power !== undefined;
}

function solveLeaving(
  entering: MoistAirState,
  massFlow: number,
  params: CoolingParams,
  pressure: number,
  units: UnitSystem,
  warnings: string[],
): MoistAirState {
  if (!usesCapacity(params)) {
    const tdbOut = params.tdbOut!;
    if (params.rhOut !== undefined) return fromTdbRh(tdbOut, params.rhOut, pressure, units);
    if (params.shr !== undefined) return leavingFromTdbShr(entering, tdbOut, params.shr, pressure, units);
    return fromTdbRh(tdbOut, DEFAULT_LEAVING_RH, pressure, units);
  }

  // Cooling removes energy, so the duty is applied negative.
  const duty = -Math.abs(params.power!);
  if (params.shr !== undefined) return applyDuty(entering, massFlow, duty, params.shr, pressure, units);
  return leavingFromCapacityRh(
    entering,
    massFlow,
    duty,
    params.rhOut ?? DEFAULT_LEAVING_RH,
    pressure,
    units,
    warnings,
  );
}

/**
 * Leaving dry bulb plus SHR. The sensible part is fixed by the temperature at
 * the entering humidity ratio; the SHR then scales it up to the total.
 */
function leavingFromTdbShr(
  entering: MoistAirState,
  tdbOut: number,
  shr: number,
  pressure: number,
  units: UnitSystem,
): MoistAirState {
  const psy = lib(units);
  const deltaSensible = psy.GetMoistAirEnthalpy(tdbOut, entering.w) - entering.h;

  // No cooling, or a coil asked to heat: there is no latent part to scale.
  if (deltaSensible >= 0) return fromTdbW(tdbOut, entering.w, pressure, units);
  if (shr <= 0) {
    throw new ProcessError(
      'Cooling coil: a sensible heat ratio of zero means no temperature change, which ' +
        'contradicts the leaving dry bulb. Give a leaving RH instead.',
      'cooling',
      'shr',
    );
  }

  const leavingW = humidityRatioFromEnthalpy(entering.h + deltaSensible / shr, tdbOut, units);
  if (leavingW < 0) return fromTdbW(tdbOut, 0, pressure, units);
  return solveState(tdbOut, leavingW, pressure, units);
}

/**
 * Capacity plus leaving RH: find the dry bulb on that RH curve whose enthalpy
 * is the entering enthalpy less the duty. Enthalpy rises monotonically with dry
 * bulb along a line of constant RH, so a bisection is certain to converge.
 *
 * A small duty on dry air can land on the RH curve *above* the entering
 * humidity ratio — a coil that adds moisture, which no coil does. What really
 * happens is that the coil surface never reaches the dew point, so the coil is
 * dry and the whole duty is sensible. That is what is returned, with a note.
 */
function leavingFromCapacityRh(
  entering: MoistAirState,
  massFlow: number,
  duty: number,
  rhOut: number,
  pressure: number,
  units: UnitSystem,
  warnings: string[],
): MoistAirState {
  const target = entering.h + deltaEnthalpyFromDuty(duty, massFlow, units);
  const enthalpyAt = (tdb: number): number => fromTdbRh(tdb, rhOut, pressure, units).h;

  let low = SEARCH_FLOOR;
  let high = entering.tdb;
  if (target < enthalpyAt(low)) {
    throw new ProcessError(
      'Cooling coil: this capacity removes more energy than the air holds at any ' +
        'sensible leaving temperature. Check the capacity and the airflow.',
      'cooling',
      'power',
    );
  }

  const dryCoil = (): MoistAirState => {
    const state = applySensibleDuty(entering, massFlow, duty, pressure, units);
    warnings.push(
      `At this capacity the coil stays above the entering dew point, so it cools ` +
        `without removing moisture and the air leaves at ${(state.rh * 100).toFixed(0)}% RH ` +
        `rather than ${(rhOut * 100).toFixed(0)}%. Raise the capacity, or give a sensible ` +
        'heat ratio of 1.',
    );
    return state;
  };

  if (target > enthalpyAt(high)) {
    // Air already wetter than the requested RH cannot be brought to it by a
    // small duty; the answer depends on the coil, which only an SHR describes.
    if (entering.rh >= rhOut) {
      throw new ProcessError(
        `Cooling coil: the entering air is already above ${(rhOut * 100).toFixed(0)}% RH, so ` +
          'this capacity cannot bring it to that leaving humidity. Give a sensible heat ratio instead.',
        'cooling',
        'rhOut',
      );
    }
    return dryCoil();
  }

  for (let i = 0; i < 80 && high - low > 1e-7; i += 1) {
    const mid = (low + high) / 2;
    if (enthalpyAt(mid) < target) low = mid;
    else high = mid;
  }

  const leaving = fromTdbRh((low + high) / 2, rhOut, pressure, units);
  return leaving.w > entering.w ? dryCoil() : leaving;
}
