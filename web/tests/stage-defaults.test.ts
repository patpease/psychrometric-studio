/**
 * New stages start in the unit system on screen.
 *
 * Reported from the field: in SI, a new cooling coil asked for 55 °C off the
 * coil and a wheel's other stream arrived at 75 °C — IP numbers written
 * straight onto the stage. Each system now has its own table; these tests keep
 * the two describing the same equipment.
 */
import { describe, it, expect } from 'vitest';
import { STAGE_DEFAULTS, newStage } from '../src/ui/stageDefaults.js';
import { convertStages } from '../src/ui/convertProject.js';
import { withParams } from '../src/ui/stageFields.js';
import { STAGE_FIELDS } from '../src/ui/stageFields.js';
import { solveSystem } from '../src/processes/index.js';
import { STARTER_COOLING } from '../src/ui/starters.js';
import { DEFAULTS, type UnitSystem } from '../src/psych/units.js';
import type { Stage, StageType } from '../src/types/project.js';

const TYPES = Object.keys(STAGE_DEFAULTS.IP) as StageType[];

describe('new stage defaults', () => {
  it('cover the same stages and the same fields in both systems', () => {
    expect(Object.keys(STAGE_DEFAULTS.SI).sort()).toEqual([...TYPES].sort());
    for (const type of TYPES) {
      expect(Object.keys(STAGE_DEFAULTS.SI[type]!.params).sort(), type).toEqual(
        Object.keys(STAGE_DEFAULTS.IP[type]!.params).sort(),
      );
    }
  });

  it('describe the same equipment: SI is within a design tolerance of converted IP', () => {
    for (const type of TYPES) {
      const ip = newStage(type, 0, 'IP');
      const si = newStage(type, 0, 'SI');
      const converted = convertStages([ip], 'IP', 'SI')[0]!;
      const units = Object.fromEntries(
        (STAGE_FIELDS[type]?.fields ?? []).map((field) => [field.key, field.unit]),
      );

      for (const [key, value] of Object.entries(converted.params ?? {})) {
        if (typeof value !== 'number') continue;
        const actual = si.params![key] as number;
        // Temperatures within 1.5 K; everything with a unit within 50%.
        if (units[key] === 'temperature') {
          expect(Math.abs(actual - value), `${type}.${key}`).toBeLessThan(1.5);
        } else {
          expect(Math.abs(actual - value) / Math.max(Math.abs(value), 1e-9), `${type}.${key}`).toBeLessThan(0.5);
        }
      }
      if (converted.airflow !== undefined) {
        expect(Math.abs(si.airflow! - converted.airflow) / converted.airflow, `${type}.airflow`).toBeLessThan(0.5);
      }
    }
  });

  it('give SI temperatures a person could design to', () => {
    for (const type of TYPES) {
      const temps = (STAGE_FIELDS[type]?.fields ?? []).filter(
        (field) => field.unit === 'temperature' && field.convert !== 'temperatureDelta',
      );
      for (const field of temps) {
        const value = STAGE_DEFAULTS.SI[type]!.params[field.key];
        if (typeof value === 'number') {
          expect(value, `${type}.${field.key}`).toBeGreaterThan(-10);
          expect(value, `${type}.${field.key}`).toBeLessThan(50);
        }
      }
    }
  });

  it('solve when added to the starter chain, in either system', () => {
    for (const units of ['IP', 'SI'] as UnitSystem[]) {
      const base = convertStages(STARTER_COOLING, 'IP', units);
      for (const type of ['cooling', 'heating', 'mixing', 'recovery-wheel-enthalpy', 'fan'] as StageType[]) {
        const stages: Stage[] = [...base, newStage(type, base.length, units)];
        const solved = solveSystem(
          { airstreams: [{ id: 'supply', name: 'Supply', role: 'supply', stages }] },
          DEFAULTS[units].standardPressure,
          units,
        );
        const last = solved.airstreams[0]!.stages.at(-1)!;
        expect(last.error, `${units} ${type}`).toBeUndefined();
      }
    }
  });
});

describe('cooling coil inputs', () => {
  const coil: Stage = { id: 'cc', type: 'cooling', params: { tdbOut: 14, rhOut: 0.93 } };

  it('a capacity replaces the leaving dry bulb and keeps the RH', () => {
    expect(withParams(coil, { power: 50 }).params).toEqual({ rhOut: 0.93, power: 50 });
  });

  it('an SHR replaces the leaving RH and keeps the dry bulb', () => {
    expect(withParams(coil, { shr: 0.7 }).params).toEqual({ tdbOut: 14, shr: 0.7 });
  });
});
