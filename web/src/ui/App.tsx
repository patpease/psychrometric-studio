/**
 * Application shell for Phase 1: the chart, its controls, and a live readout.
 *
 * Process chains, comfort overlays, and weather data all arrive later; the
 * layout reserves the right-hand column for them so that adding a panel does
 * not become a re-layout.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chart } from '../chart/render.js';
import { useChartInteraction } from '../chart/interact.js';
import {
  createScales,
  defaultDomain,
  domainLimits,
  type ChartDomain,
} from '../chart/scales.js';
import { FAMILY_STYLES, DRAW_ORDER } from '../chart/theme.js';
import type { FamilyKey } from '../chart/families.js';
import {
  atmosphereFromAltitude,
  atmosphereFromPressure,
  standardAtmosphere,
  describeBasis,
  type Atmosphere,
} from '../psych/atmosphere.js';
import { LABELS, type UnitSystem } from '../psych/units.js';
import { fromTdbW, saturationHumidityRatio } from '../psych/state.js';
import { SiteFooter } from './SiteFooter.js';
import { APP_VERSION, BRAND } from '../config/branding.js';
import { ChainEditor } from './ChainEditor.js';
import { withParams } from './stageFields.js';
import { Collapsible } from './Collapsible.js';
import { EducationPanel } from './EducationPanel.js';
import { WalkthroughPanel } from './WalkthroughPanel.js';
import { EducationContext } from './Tooltip.js';
import { Icon } from '../icons/Icon.js';
import { useTheme, type ThemeChoice } from './theme.js';
import { runCheck, WALKTHROUGH } from '../education/index.js';
import { ExportPanel } from './ExportPanel.js';
import { AboutPanel } from './AboutPanel.js';
import { FeedbackButton } from './FeedbackForm.js';
import { FeedbackPanel } from './FeedbackPanel.js';
import { setRescue } from '../io/rescue.js';
import {
  blankSystem,
  fromProject,
  readProject,
  toProject,
  writeProject,
  type SessionState,
  type SessionSystem,
} from '../io/project.js';
import { readFragment } from '../io/url.js';
import { systemLabel, type ProjectMeta } from '../types/project.js';
import { WeatherPanel, type WeatherState } from './WeatherPanel.js';
import { WeatherLayer } from '../chart/WeatherLayer.js';
import { convertHoursTo, describeLocation } from '../weather/epw.js';
import { convertAltitude, convertComfort, convertStages } from './convertProject.js';
import {
  ComfortPanel,
  buildZones,
  defaultComfortSettings,
  type ComfortSettingsState,
} from './ComfortPanel.js';
import { ResultsPanel } from './ResultsPanel.js';
import { solveSystem } from '../processes/chain.js';
import type { Stage } from '../types/project.js';
import { formatPressure } from './format.js';

import type { PressureMode } from '../io/project.js';
import type { EpwFile, WeatherHour } from '../weather/epw.js';
import { STARTER_COOLING, STARTER_HEATING } from './starters.js';
import { SystemFlip } from './SystemFlip.js';
import { TabBar, type MobileTab } from './TabBar.js';
import { ConditionReadout } from './ConditionReadout.js';
import { COARSE_POINTER, COMPACT_LAYOUT, useMediaQuery } from './useMediaQuery.js';
import type { DesignDay, DesignDayKind } from '../weather/ddy.js';

/** Selection and highlighting, per system. Session-only; never saved. */
interface SystemUiState {
  selectedStage: number | null;
  selectedDesignDay: DesignDayKind | null;
}

const EMPTY_UI: SystemUiState = { selectedStage: null, selectedDesignDay: null };

/**
 * Stand-ins for "nothing loaded", shared rather than written inline.
 *
 * `?? []` reads as free and is not: it builds a new array on every render, and
 * a memoised child comparing props shallowly would see a changed prop every
 * time and re-render anyway. One frozen empty array is the same value forever.
 */
const NO_HOURS: readonly WeatherHour[] = Object.freeze([]);
const NO_DESIGN_DAYS: readonly DesignDay[] = Object.freeze([]);

/**
 * The two cases a new project opens with.
 *
 * Both are built rather than left empty: a heating case that starts blank
 * teaches nothing on the first flip, and the point of the second page is to
 * show that the same equipment reads differently in winter.
 */
function starterSystems(units: UnitSystem): SessionSystem[] {
  const cooling = blankSystem('cooling', units, [...STARTER_COOLING]);
  const heating = blankSystem('heating', units, [...STARTER_HEATING]);
  return [cooling, heating];
}

/**
 * The size of a chart exported from a phone.
 *
 * A phone's live chart is its own layout — larger type, fewer labels, the
 * phone's own proportions — and an export must never be that: a drawing sent
 * to someone outlives the screen it was made on. So a phone exports a copy
 * drawn at this size, about what a laptop's chart pane gives, with the desk's
 * type and labelling. A desk still exports its live chart at whatever size the
 * window gives it.
 */
const EXPORT_SIZE = { width: 960, height: 680 } as const;

/** Track the element's size so the chart fills the space it is given. */
function useElementSize(): [React.RefObject<HTMLDivElement | null>, { width: number; height: number }] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 900, height: 620 });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return [ref, size];
}

export function App(): React.JSX.Element {
  const [units, setUnits] = useState<UnitSystem>('IP');
  const [pressureMode, setPressureMode] = useState<PressureMode>('sea-level');
  const [altitude, setAltitude] = useState(0);
  const [explicitPressure, setExplicitPressure] = useState('');
  const [comfort, setComfort] = useState<ComfortSettingsState>(() => defaultComfortSettings('IP'));

  /**
   * The operating cases, and which one is on screen.
   *
   * A project holds a cooling case and a heating case. They are separate
   * definitions of the same physical system, not two views of one — each has
   * its own equipment chain, its own chart view, and its own weather filter.
   * Everything below that is shared sits outside this array: one site, one set
   * of occupants, one weather file.
   */
  const [systems, setSystems] = useState<SessionSystem[]>(() => starterSystems('IP'));
  const [activeSystem, setActiveSystem] = useState(0);
  const current = systems[activeSystem] ?? systems[0]!;
  const { stages, domain, visibility, showProtractor } = current;

  /** The loaded weather file. Shared: both cases read the same year. */
  const [weatherFile, setWeatherFile] = useState<EpwFile | null>(null);
  /** Selection and highlight, per system, kept out of the saved project. */
  const [systemUi, setSystemUi] = useState<Record<string, SystemUiState>>({});
  const ui = systemUi[current.id] ?? EMPTY_UI;
  const selectedStage = ui.selectedStage;

  /**
   * Which case a write lands on, in a ref rather than a closure.
   *
   * This is deliberate and load-bearing. The setters below used to be plain
   * `useState` setters, whose identity never changes, so callers could hold on
   * to one forever — several do, with an empty dependency array. Rebuilding
   * them on every flip would leave those callers holding a setter bound to
   * whichever case was open when they were created, and writes would land on
   * the wrong page: a click that never registers, or worse, a drag on the
   * heating chart that silently edits the cooling chain.
   *
   * Reading the target through a ref keeps the setters' identity stable, so
   * that whole class of bug cannot come back the next time someone writes a
   * callback here. The tradeoff is the usual one for refs — these must not be
   * read during render, only inside an event or an updater.
   */
  const activeRef = useRef(activeSystem);
  activeRef.current = activeSystem;
  const activeIdRef = useRef(current.id);
  activeIdRef.current = current.id;

  /**
   * Setters that write through to the active system.
   *
   * These keep the signatures the rest of the component already uses, including
   * functional updates, so that moving four pieces of state into the systems
   * array did not become forty edits at the call sites — each of which would
   * have been a chance to write to the wrong case.
   */
  const patchActive = useCallback((patch: (system: SessionSystem) => SessionSystem): void => {
    setSystems((previous) =>
      previous.map((system, index) => (index === activeRef.current ? patch(system) : system)),
    );
  }, []);

  const setStages = useCallback(
    (value: React.SetStateAction<Stage[]>): void => {
      patchActive((system) => ({
        ...system,
        stages: typeof value === 'function' ? value(system.stages) : value,
      }));
    },
    [patchActive],
  );

  const setDomain = useCallback(
    (value: React.SetStateAction<ChartDomain>): void => {
      patchActive((system) => ({
        ...system,
        domain: typeof value === 'function' ? value(system.domain) : value,
      }));
    },
    [patchActive],
  );

  const setVisibility = useCallback(
    (value: React.SetStateAction<Record<FamilyKey, boolean>>): void => {
      patchActive((system) => ({
        ...system,
        visibility: typeof value === 'function' ? value(system.visibility) : value,
      }));
    },
    [patchActive],
  );

  const setShowProtractor = useCallback(
    (value: React.SetStateAction<boolean>): void => {
      patchActive((system) => ({
        ...system,
        showProtractor: typeof value === 'function' ? value(system.showProtractor) : value,
      }));
    },
    [patchActive],
  );

  const setSelectedStage = useCallback((value: React.SetStateAction<number | null>): void => {
    const id = activeIdRef.current;
    setSystemUi((previous) => {
      const entry = previous[id] ?? EMPTY_UI;
      return {
        ...previous,
        [id]: {
          ...entry,
          selectedStage: typeof value === 'function' ? value(entry.selectedStage) : value,
        },
      };
    });
  }, []);

  /**
   * The weather panel still sees one object, assembled from the shared file and
   * this system's filter. Splitting it here rather than in the panel keeps the
   * panel unaware that there is more than one system to filter for.
   */
  const weather: WeatherState = useMemo(
    () => ({
      file: weatherFile,
      mode: current.weather.mode ?? 'off',
      filter: {
        months: current.weather.months ?? [],
        hours: current.weather.hours ?? [],
      },
      presetIndex: current.weather.presetIndex ?? 0,
      selectedDesignDay: ui.selectedDesignDay,
    }),
    [weatherFile, current.weather, ui.selectedDesignDay],
  );

  /**
   * Put an updated weather state back where its parts belong.
   *
   * The file goes to the shared slot, the hour filter to this system, and the
   * highlighted design day to the session-only record. The functional form
   * reads from this render's assembled state rather than from an updater
   * queue: every caller passes a whole object built from what it can see, and
   * none of them queue two updates in one tick.
   */
  const setWeather = useCallback(
    (value: React.SetStateAction<WeatherState>): void => {
      const next = typeof value === 'function' ? value(weather) : value;
      if (next.file !== weatherFile) setWeatherFile(next.file);
      patchActive((system) => ({
        ...system,
        weather: {
          mode: next.mode,
          months: [...next.filter.months],
          hours: [...next.filter.hours],
          presetIndex: next.presetIndex,
        },
      }));
      setSystemUi((previous) => {
        const entry = previous[current.id] ?? EMPTY_UI;
        return {
          ...previous,
          [current.id]: { ...entry, selectedDesignDay: next.selectedDesignDay },
        };
      });
    },
    [weather, weatherFile, patchActive, current.id],
  );
  /**
   * A topic the user navigated to by clicking a term, which overrides the
   * selected component until they go back. Without it, opening "bypass factor"
   * from the cooling-coil entry would immediately be overwritten by the
   * selection that is still active.
   */
  const [topicOverride, setTopicOverride] = useState<string | null>(null);
  const [walkthroughStep, setWalkthroughStep] = useState<number | null>(null);

  /**
   * The tab layout, below 860px: one screen at a time and a tab bar.
   *
   * Opens on the chart, because on a phone the question is nearly always "what
   * does this come to", asked of a system someone has already set up.
   */
  const compact = useMediaQuery(COMPACT_LAYOUT);
  const coarse = useMediaQuery(COARSE_POINTER);
  const [tab, setTab] = useState<MobileTab>('chart');
  /** The docked walkthrough card, open or folded down to its step line. */
  const [dockOpen, setDockOpen] = useState(true);
  /**
   * The chain the walkthrough covered over, kept so it can be put back.
   *
   * The walkthrough builds a worked cooling example on top of whatever is
   * there. That was survivable when a project held one chain and the tool
   * opened with a demo in it; it is not now, when the other page may hold a
   * real design and the button is labelled "guided walkthrough" rather than
   * "discard my system".
   */
  const [walkthroughReturn, setWalkthroughReturn] = useState<Stage[] | null>(null);
  const [meta, setMeta] = useState<ProjectMeta>({});
  /** Problems from opening a project or a share link, shown until dismissed. */
  const [loadProblems, setLoadProblems] = useState<readonly string[]>([]);
  /**
   * One export ref per face, rather than one shared between them.
   *
   * A combined drawing needs both charts at once, and both are mounted — the
   * page turn already keeps the far case rendered. Giving each face its own ref
   * also retires the hand-off that used to happen on every turn, where the face
   * losing a shared ref detached with the old closure still holding it.
   */
  const faceRefs = useRef<React.RefObject<SVGSVGElement | null>[]>([]);
  const faceRef = (index: number): React.RefObject<SVGSVGElement | null> => {
    faceRefs.current[index] ??= { current: null };
    return faceRefs.current[index]!;
  };
  const chartRef = faceRef(activeSystem);

  /*
   * The desk-layout copies a phone exports from — see EXPORT_SIZE. Mounted only
   * for the length of an export: `beforeExport` mounts them and resolves once
   * they have committed, and the function it resolves to takes them down.
   */
  const [exportCopies, setExportCopies] = useState(false);
  const copiesCommitted = useRef<(() => void) | null>(null);
  const exportRefs = useRef<React.RefObject<SVGSVGElement | null>[]>([]);
  const exportRef = (index: number): React.RefObject<SVGSVGElement | null> => {
    exportRefs.current[index] ??= { current: null };
    return exportRefs.current[index]!;
  };
  useEffect(() => {
    if (!exportCopies) return;
    copiesCommitted.current?.();
    copiesCommitted.current = null;
  }, [exportCopies]);
  const beforeExport = useCallback(
    (): Promise<() => void> =>
      new Promise((resolve) => {
        const done = (): void => resolve(() => setExportCopies(false));
        // Already mounted for an export still running: nothing to wait for.
        if (exportRefs.current.some((ref) => ref.current)) {
          resolve(() => undefined);
          return;
        }
        copiesCommitted.current = done;
        setExportCopies(true);
      }),
    [],
  );

  /**
   * Light or dark, and who chose it.
   *
   * `resolved` is what the interface is actually painting. The canvas layer
   * needs it as a boolean because a canvas cannot read `var(--…)` — it has to
   * be told which palette applies, and kept in step both when the user presses
   * the toggle and when the system preference changes underneath an unset one.
   */
  const theme = useTheme();
  const dark = theme.resolved === 'dark';

  const [sizeRef, size] = useElementSize();
  const limits = useMemo(() => domainLimits(units), [units]);

  const atmosphere: Atmosphere = useMemo(() => {
    switch (pressureMode) {
      case 'altitude':
        return atmosphereFromAltitude(altitude, units);
      case 'explicit': {
        const parsed = Number.parseFloat(explicitPressure);
        // An unparseable or non-positive entry falls back to standard rather
        // than throwing mid-render; the field shows what was typed either way.
        if (!Number.isFinite(parsed) || parsed <= 0) return standardAtmosphere(units);
        return atmosphereFromPressure(units === 'IP' ? parsed : parsed * 1000, units);
      }
      default:
        return standardAtmosphere(units);
    }
  }, [pressureMode, altitude, explicitPressure, units]);

  /** Switching units re-frames the chart; the two domains are not comparable. */
  /**
   * Switch unit systems, converting the project rather than only its labels.
   *
   * Every stored number is in one system's units. Changing the labels without
   * changing the values reads 95 °F as 95 °C — off the chart entirely, and
   * solving to nonsense. Everything the project holds converts together: stage
   * parameters, airflows, site altitude, and the comfort inputs.
   */
  const switchUnits = (next: UnitSystem): void => {
    const from = units;
    if (from === next) return;

    // Every system converts, not just the one on screen. Converting only the
    // active case would leave the other one holding °F values under an SI
    // label — numbers that still solve, and are wrong by a factor nobody would
    // notice until the chart was read.
    setSystems((current) =>
      current.map((system) => ({
        ...system,
        stages: convertStages(system.stages, from, next),
        domain: defaultDomain(next),
      })),
    );
    setWalkthroughReturn((current) =>
      current ? convertStages(current, from, next) : current,
    );
    setComfort((current) => convertComfort(current, from, next));
    // Weather hours are stored in the display system too, so they convert with
    // everything else rather than being silently reinterpreted.
    setWeatherFile((current) => (current ? convertHoursTo(current, next) : current));
    setAltitude((current) => convertAltitude(current, from, next));
    setExplicitPressure((current) => {
      const parsed = Number.parseFloat(current);
      if (!Number.isFinite(parsed)) return current;
      // psia ↔ kPa. The field is in display units, not canonical.
      return String(Number((next === 'SI' ? parsed * 6.89476 : parsed / 6.89476).toFixed(3)));
    });

    setUnits(next);
  };

  /**
   * Apply a walkthrough step to the application.
   *
   * Steps are authored in IP and carry the *complete* chain rather than a diff,
   * so stepping backwards restores a step exactly and there is no accumulated
   * state to get wrong. Converting through `convertStages` — the same function
   * the unit toggle uses — means there is one answer to "what is 95 °F in SI",
   * not two that can drift.
   */
  useEffect(() => {
    if (walkthroughStep === null) return;
    const step = WALKTHROUGH.steps[walkthroughStep];
    if (!step) return;

    const declared = [...step.stages];
    setStages(units === 'IP' ? declared : convertStages(declared, 'IP', units));
    setSelectedStage(step.focus ?? null);
    setTopicOverride(null);
    if (step.showProtractor !== undefined) setShowProtractor(step.showProtractor);
    if (step.show) {
      setVisibility((current) => {
        const next = { ...current };
        for (const family of step.show!) next[family] = true;
        return next;
      });
    }
  }, [walkthroughStep, units, setSelectedStage, setShowProtractor, setStages, setVisibility]);

  /**
   * The whole chain re-solves on every edit. It is a handful of closed-form
   * evaluations per stage, so this is cheaper than tracking which stages went
   * stale — and it means a change can never leave a downstream state showing a
   * value from before the edit.
   */
  /**
   * Every case is solved, not only the one on screen.
   *
   * Both are drawn during a page turn, so both need their chains. Solving the
   * pair costs a handful of closed-form evaluations more than solving one, and
   * it removes the alternative — solving the far side lazily, which would make
   * the first frame of every turn the one frame that has no chart on it.
   */
  const solvedSystems = useMemo(
    () =>
      systems.map((system) =>
        solveSystem(
          { airstreams: [{ id: 'supply', name: 'Supply air', role: 'supply', stages: system.stages }] },
          atmosphere.pressure,
          units,
        ),
      ),
    [systems, units, atmosphere.pressure],
  );

  const solved = solvedSystems[activeSystem] ?? solvedSystems[0]!;
  const supply = solved.airstreams[0]!;

  /**
   * The live design check for every stage.
   *
   * Evaluated here because a rule needs the *entering* condition and mass flow,
   * which are the previous stage's outputs. Recomputing the lot on every edit
   * costs a handful of comparisons and removes any chance of a note surviving
   * the change that made it wrong.
   */
  const advisories = useMemo(
    () =>
      supply.stages.map((solvedStage, index) => {
        const previous = index > 0 ? supply.stages[index - 1]?.result : undefined;
        return runCheck(
          solvedStage.stage.type,
          solvedStage.stage,
          solvedStage.result,
          previous?.state ?? null,
          previous?.massFlow ?? null,
          units,
        );
      }),
    [supply, units],
  );

  const selectedSolved = selectedStage !== null ? supply.stages[selectedStage] : undefined;
  const enteringSolved =
    selectedStage !== null && selectedStage > 0 ? supply.stages[selectedStage - 1]?.result : undefined;

  /** What the education panel is showing: a clicked term wins over the selection. */
  const topicId = topicOverride ?? selectedSolved?.stage.type ?? null;

  /**
   * Comfort zones rebuild whenever any input changes. Each zone is about a
   * hundred bisections of a closed-form model, which is comfortably inside a
   * frame — and recomputing wholesale removes any possibility of a zone drawn
   * for last frame's clothing level.
   */
  const zones = useMemo(
    () => buildZones(comfort, atmosphere.pressure, units),
    [comfort, atmosphere.pressure, units],
  );

  /**
   * Drag an entering-air point to a new condition.
   *
   * The dragged position is written back as dry bulb and relative humidity,
   * which is how the state is stored — so the chain re-solves from the user's
   * declared intent rather than from a pair of pixel coordinates. Dragging above
   * the saturation curve is refused outright: there is no such air.
   */
  const dragSource = useCallback(
    (index: number, tdb: number, w: number) => {
      setStages((current) => {
        const stage = current[index];
        if (!stage || stage.type !== 'source') return current;

        const wSat = saturationHumidityRatio(tdb, atmosphere.pressure, units);
        if (w > wSat || w < 0) return current;

        const state = fromTdbW(tdb, w, atmosphere.pressure, units);
        const copy = [...current];
        // Through `withParams`: the drag says where the point *is*, so a wet
        // bulb or dew point typed earlier has to give way, or the point would
        // refuse to move.
        copy[index] = withParams(stage, { tdb: Number(tdb.toFixed(2)), rh: state.rh });
        return copy;
      });
    },
    [atmosphere.pressure, units, setStages],
  );

  /**
   * Turn to another operating case.
   *
   * The hover readout is cleared because it describes a point on the page being
   * turned away from; carrying it across would label the new chart with the old
   * chart's numbers. Selection is *not* cleared — it is kept per system, so
   * turning back finds the component you were reading.
   */
  const flipTo = useCallback((index: number): void => {
    setActiveSystem(index);
    setTopicOverride(null);
  }, []);

  /**
   * The case the walkthrough runs in.
   *
   * It teaches a cooling coil selection, so it belongs on the cooling case
   * rather than on whichever page happens to be open — starting it from the
   * heating page would otherwise build a cooling chain over the heating one.
   * By role rather than by position, so reordering the cases cannot send it to
   * the wrong page.
   */
  const walkthroughSystem = Math.max(
    0,
    systems.findIndex((system) => system.role === 'cooling'),
  );

  const startWalkthrough = useCallback((): void => {
    setWalkthroughReturn([...(systems[walkthroughSystem]?.stages ?? [])]);
    setActiveSystem(walkthroughSystem);
    setTopicOverride(null);
    setWalkthroughStep(0);
    // In the tab layout the walkthrough is read on the chart, as a card over
    // it, because every step is about something the chart is showing.
    setTab('chart');
    setDockOpen(true);
  }, [systems, walkthroughSystem]);

  /** A step change brings the chart back, from whichever tab it was made on. */
  const goToStep = useCallback((step: number): void => {
    setWalkthroughStep(step);
    setTab('chart');
  }, []);

  const exitWalkthrough = useCallback((): void => {
    setWalkthroughStep(null);
    setWalkthroughReturn(null);
    if (!walkthroughReturn) return;
    setSystems((previous) =>
      previous.map((system, index) =>
        index === walkthroughSystem ? { ...system, stages: walkthroughReturn } : system,
      ),
    );
  }, [walkthroughReturn, walkthroughSystem]);

  const interaction = useChartInteraction({
    domain,
    limits,
    pressure: atmosphere.pressure,
    units,
    width: size.width,
    height: size.height,
    onDomainChange: setDomain,
  });

  // Guard against ever formatting a state through the wrong unit system's
  // formatters, independently of the clearing logic in the interaction hook.
  const hover = interaction.hover?.units === units ? interaction.hover : null;

  /**
   * Everything that survives being saved, in one object.
   *
   * Assembled rather than stored, so there is no second copy of the session to
   * fall out of step with the first. The type lives in `io/project.ts`, which
   * is what couples the App and the file format through one declaration.
   */
  const session: SessionState = useMemo(
    () => ({
      units,
      pressureMode,
      altitude,
      explicitPressure,
      systems,
      activeSystem,
      comfort,
      station: weatherFile
        ? {
            city: weatherFile.location.city,
            state: weatherFile.location.state,
            country: weatherFile.location.country,
            wmo: weatherFile.location.wmo,
            elevation: weatherFile.location.elevation,
          }
        : null,
      meta,
    }),
    [
      units,
      pressureMode,
      altitude,
      explicitPressure,
      systems,
      activeSystem,
      comfort,
      weatherFile,
      meta,
    ],
  );

  /**
   * Adopt a project, from a file or from a link.
   *
   * Everything the file names is replaced wholesale; anything it does not name
   * falls back to a default rather than keeping whatever happened to be on
   * screen. Merging would produce a session that is neither the file the user
   * opened nor the one they had.
   */
  const applyProject = useCallback((text: string): void => {
    const result = readProject(text);
    if (!result.project) {
      setLoadProblems(result.problems);
      return;
    }

    const next = fromProject(result.project);
    setUnits(next.units);
    setPressureMode(next.pressureMode);
    setAltitude(next.altitude);
    setExplicitPressure(next.explicitPressure);
    setSystems(next.systems);
    setActiveSystem(next.activeSystem);
    setComfort(next.comfort);
    setMeta(next.meta);
    // Session state, deliberately reset: a reopened project starts with nothing
    // selected, no design day lit, and no walkthrough running.
    setSystemUi({});
    setTopicOverride(null);
    setWalkthroughStep(null);

    const notes: string[] = [];
    if (result.migrated.length > 0) {
      notes.push(
        `This project was written by an older version and has been upgraded ` +
          `(from schema ${result.migrated.join(', then ')}). Save it to keep the upgrade.`,
      );
    }
    // The weather file is named but never carried — see the schema. Saying so
    // is the difference between "the overlay is missing" and "the overlay needs
    // its file back".
    if (next.station?.city) {
      const station = [next.station.city, next.station.country].filter(Boolean).join(', ');
      notes.push(
        `This project used weather data for ${station}. Weather files are not ` +
          'stored in a project — load the EPW again to restore the overlay.',
      );
    }
    setLoadProblems(notes);
  }, []);

  /**
   * Open a project carried in the URL fragment, once, on first load.
   *
   * The fragment is cleared afterwards so that a later reload does not undo
   * whatever the user has done since — a share link should open a project, not
   * become a permanent reset button.
   */
  useEffect(() => {
    const result = readFragment(window.location.hash);
    if (!result) return;

    if (result.project) {
      applyProject(JSON.stringify(result.project));
    } else {
      setLoadProblems(result.problems);
    }
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, [applyProject]);

  /**
   * Keep the crash screen supplied with a project it can hand back.
   *
   * Written from an effect rather than during render, so the stored session is
   * always one that has successfully drawn — see `io/rescue.ts`.
   *
   * **Deliberately no cleanup.** Clearing the holder on unmount is the reflex,
   * and it defeats the entire feature: React unmounts this tree the moment the
   * error boundary catches, so the rescue would be wiped exactly when the crash
   * screen needs it. Found by crashing the app on purpose and pressing the
   * button, which returned nothing.
   */
  useEffect(() => {
    setRescue(() => writeProject(toProject(session)));
  }, [session]);

  /** Selecting a component means "tell me about this", so it wins. */
  const selectStage = useCallback(
    (index: number | null) => {
      setSelectedStage(index);
      setTopicOverride(null);
    },
    [setSelectedStage],
  );

  /**
   * Which cases are drawn, and whether they can turn between each other.
   *
   * The page turn is a two-sided sheet, so it only describes two cases. The
   * format permits more, and if a project ever holds them the extra cases still
   * work — they just arrive without the animation rather than arriving wrong.
   */
  const canTurn = systems.length === 2;
  const faces = canTurn ? [0, 1] : [activeSystem];

  /**
   * One face of the sheet.
   *
   * The far side is drawn in full — same chart, same overlays — because the
   * whole point of a turn is that there is something already there behind the
   * page. What it does not get is anything interactive: no hover readout, no
   * click targets, and not the export ref, so that a chart hidden behind
   * another cannot answer for the one on screen.
   */
  function renderFace(index: number): React.JSX.Element {
    const system = systems[index]!;
    const live = index === activeSystem;
    const ui = systemUi[system.id] ?? EMPTY_UI;

    return (
      <div
        key={system.id}
        className={`chart-face${live ? ' live' : ''}`}
        aria-hidden={!live}
        inert={!live}
      >
        <WeatherLayer
          hours={weatherFile?.hours ?? NO_HOURS}
          mode={system.weather.mode ?? 'off'}
          domain={system.domain}
          width={size.width}
          height={size.height}
          dark={dark}
        />
        <Chart
          domain={system.domain}
          pressure={atmosphere.pressure}
          units={units}
          width={size.width}
          height={size.height}
          visibility={system.visibility}
          showProtractor={system.showProtractor}
          hover={live ? hover : null}
          solved={solvedSystems[index]?.airstreams[0]}
          selectedStage={ui.selectedStage}
          onSelectStage={live ? selectStage : undefined}
          onDragState={live ? dragSource : undefined}
          compact={live && compact}
          coarse={coarse}
          comfortZones={zones}
          designDays={weatherFile?.design?.days ?? NO_DESIGN_DAYS}
          selectedDesignDay={ui.selectedDesignDay}
          onSelectDesignDay={
            live
              ? (kind) => setWeather((current) => ({ ...current, selectedDesignDay: kind }))
              : undefined
          }
          exportRef={faceRef(index)}
        />
      </div>
    );
  }

  return (
    <EducationContext.Provider value={{ openTopic: setTopicOverride }}>
    <div className="app">
      <header className="app-header">
        <div className="brand">
          {/* Two sources so the tile follows the theme; the browser picks one
              and never downloads the other. */}
          <picture>
            <source srcSet={BRAND.icon.dark} media="(prefers-color-scheme: dark)" />
            <img className="brand-icon" src={BRAND.icon.light} alt="" width={38} height={38} />
          </picture>
          <div className="brand-text">
            <a className="brand-org" href={BRAND.organisationUrl}>
              {BRAND.organisation}
            </a>
            <h1>{BRAND.appName}</h1>
            <span className="brand-tagline">{BRAND.tagline}</span>
          </div>
        </div>
        <div className="header-toggles">
          {/* On a phone the header has no room; the More tab has the same button. */}
          {!compact && <FeedbackButton context={`v${APP_VERSION}, ${units} units`} />}
          <div className="unit-toggle" role="group" aria-label="Unit system">
            {(['IP', 'SI'] as UnitSystem[]).map((system) => (
              <button
                key={system}
                type="button"
                className={units === system ? 'active' : ''}
                onClick={() => switchUnits(system)}
                aria-pressed={units === system}
              >
                {system}
              </button>
            ))}
          </div>

          {/* Two buttons for three states: no stored preference follows the
              operating system, and pressing either pins it. See ui/theme.ts. */}
          <div className="unit-toggle theme-toggle" role="group" aria-label="Appearance">
            {([
              { choice: 'light' as ThemeChoice, icon: 'sun', label: 'Light' },
              { choice: 'dark' as ThemeChoice, icon: 'moon', label: 'Dark' },
            ]).map(({ choice, icon, label }) => (
              <button
                key={choice}
                type="button"
                className={theme.resolved === choice ? 'active' : ''}
                onClick={() => theme.setPreference(choice)}
                aria-pressed={theme.resolved === choice}
                title={`${label} appearance`}
              >
                <Icon name={icon} size={17} title={`${label} appearance`} />
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="app-body" data-tab={compact ? tab : undefined}>
        <aside className="panel panel-left">
          {walkthroughStep !== null && compact ? (
            // The card itself is on the chart; this is the way back to it.
            <button type="button" className="wt-running" onClick={() => setTab('chart')}>
              Walkthrough · step {walkthroughStep + 1} of {WALKTHROUGH.steps.length} — continue on the
              chart ›
            </button>
          ) : walkthroughStep !== null ? (
            <WalkthroughPanel
              step={walkthroughStep}
              onStep={setWalkthroughStep}
              onExit={exitWalkthrough}
            />
          ) : (
            <button
              type="button"
              className="wt-start"
              onClick={startWalkthrough}
            >
              <Icon name={WALKTHROUGH.icon} size={26} />
              <span>
                <strong>{WALKTHROUGH.title}</strong>
                <em>Guided walkthrough · {WALKTHROUGH.steps.length} steps</em>
              </span>
            </button>
          )}

          <ChainEditor
            airstreamId="supply"
            stages={stages}
            solved={supply.stages}
            units={units}
            selected={selectedStage}
            onSelect={selectStage}
            onChange={setStages}
            advisories={advisories}
            designDays={weather.file?.design?.days ?? []}
          />

          {/* The education section sits below the system, and its header
              follows the selection — see EducationPanel. */}
          <EducationPanel
            topicId={topicId}
            result={selectedSolved?.result}
            entering={enteringSolved?.state ?? null}
            advisory={selectedStage !== null ? (advisories[selectedStage] ?? null) : null}
            units={units}
            onBack={
              topicOverride && selectedStage !== null ? () => setTopicOverride(null) : undefined
            }
          />
        </aside>

        <div
          className={`chart-pane${interaction.panning ? ' panning' : ''}`}
          ref={(node) => {
            interaction.containerRef.current = node;
            sizeRef.current = node;
          }}
          onPointerMove={interaction.onPointerMove}
          onPointerDown={interaction.onPointerDown}
          onPointerUp={interaction.onPointerUp}
          onPointerCancel={interaction.onPointerCancel}
          onPointerLeave={interaction.onPointerLeave}
        >
          {/* Outside the turning sheet: a control that flipped with the page
              would face away from the reader exactly when it was needed. */}
          {walkthroughStep === null && (
            <SystemFlip systems={systems} activeSystem={activeSystem} onFlip={flipTo} />
          )}

          <div
            className={`chart-sheet${canTurn ? ' can-turn' : ''}${activeSystem === 1 ? ' turned' : ''}`}
          >
            {faces.map((index) => renderFace(index))}
          </div>

          <p className="chart-hint">
            <span className="chart-hint-mouse">Scroll to zoom · drag to pan</span>
            <span className="chart-hint-touch">Pinch to zoom · drag to pan · tap to read</span>
          </p>

          {/*
            The tab layout's furniture on the chart. Each stops its own pointer
            events, or a tap on a button in it would also land on the chart
            underneath and start a pan or pin a reading.
          */}
          {compact && walkthroughStep === null && selectedSolved && selectedStage !== null && (
            <div className="stage-chip" onPointerDown={(event) => event.stopPropagation()}>
              <span>
                {selectedStage + 1} · {selectedSolved.displayName}
              </span>
              <button type="button" onClick={() => setTab('system')}>
                Edit ›
              </button>
            </div>
          )}

          {compact && walkthroughStep === null && hover && (
            <div
              // Over the half of the chart the tap did not land in, so the
              // card never covers the point it is describing.
              className={
                createScales(domain, size.width, size.height).project(hover.tdb, hover.w).y >
                size.height / 2
                  ? 'chart-readout at-top'
                  : 'chart-readout'
              }
              role="region"
              aria-label="Condition at the point tapped"
              onPointerDown={(event) => event.stopPropagation()}
            >
              <div className="chart-readout-head">
                <span>Condition here</span>
                <button type="button" onClick={interaction.clearHover} aria-label="Close the reading">
                  ✕
                </button>
              </div>
              <ConditionReadout state={hover} units={units} />
            </div>
          )}

          {compact && walkthroughStep !== null && (
            <div
              className={`wt-dock${dockOpen ? '' : ' collapsed'}`}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                className="wt-dock-toggle"
                onClick={() => setDockOpen((open) => !open)}
                aria-expanded={dockOpen}
              >
                {/* Open, the card's own header names the step; folded, this
                    line is all there is of it. */}
                <span>
                  {dockOpen
                    ? ''
                    : `Step ${walkthroughStep + 1} of ${WALKTHROUGH.steps.length} · ${WALKTHROUGH.steps[walkthroughStep]?.title ?? ''}`}
                </span>
                <span>{dockOpen ? 'Hide ▾' : 'Show ▴'}</span>
              </button>
              {dockOpen && (
                <WalkthroughPanel step={walkthroughStep} onStep={goToStep} onExit={exitWalkthrough} />
              )}
            </div>
          )}
        </div>

        <aside className="panel panel-right">
          {loadProblems.length > 0 && (
            <div className="load-notice">
              {loadProblems.map((problem) => (
                <p key={problem}>{problem}</p>
              ))}
              <button type="button" className="reset" onClick={() => setLoadProblems([])}>
                Dismiss
              </button>
            </div>
          )}

          <Collapsible title="Save, share, export" defaultOpen={false}>
            <ExportPanel
              session={session}
              solved={supply}
              units={units}
              atmosphere={atmosphere}
              domain={domain}
              chartRef={compact ? exportRef(activeSystem) : chartRef}
              beforeExport={compact ? beforeExport : undefined}
              cases={systems.map((system, index) => ({
                label: systemLabel(system, index),
                chartRef: compact ? exportRef(index) : faceRef(index),
                domain: system.domain,
                weather: {
                  hours: weatherFile?.hours ?? NO_HOURS,
                  mode: system.weather.mode ?? 'off',
                },
                solved: solvedSystems[index]!.airstreams[0]!,
              }))}
              weather={{ hours: weather.file?.hours ?? [], mode: weather.mode }}
              onMetaChange={setMeta}
              onOpen={applyProject}
            />
          </Collapsible>

          <Collapsible
            title="Weather data"
            defaultOpen={false}
            badge={weather.file ? `${weather.file.hours.length.toLocaleString()} h` : undefined}
          >
            <WeatherPanel
              state={weather}
              onChange={(next) => {
                /*
                 * Adopt the station's elevation the moment a file arrives.
                 *
                 * Every hour's humidity ratio is computed at that hour's own
                 * station pressure, so a chart still drawn for sea level puts
                 * every plotted point off the relative-humidity lines it
                 * belongs to. That was previously a button someone had to
                 * find and press, which made the correct reading the optional
                 * one. Site pressure remains editable — the panel says where
                 * the number came from.
                 */
                if (next.file && next.file !== weather.file) {
                  setPressureMode('altitude');
                  setAltitude(Math.round(next.file.location.elevation));
                }
                setWeather(next);
              }}
              units={units}
              zones={zones}
              dark={dark}
            />
          </Collapsible>

          <Collapsible title="Thermal comfort" defaultOpen>
            <ComfortPanel
            settings={comfort}
            onChange={setComfort}
            units={units}
            pressure={atmosphere.pressure}
              zones={zones}
              sample={hover ? { tdb: hover.tdb, rh: hover.rh } : null}
              weather={
                weather.file && weather.file.hours.length > 0
                  ? {
                      hours: weather.file.hours,
                      station: describeLocation(weather.file.location) || 'the loaded file',
                    }
                  : null
              }
            />
          </Collapsible>

          <Collapsible title="Results" defaultOpen className="section-results">
            <ResultsPanel
              solved={supply}
              units={units}
              selected={selectedStage}
              onSelect={selectStage}
            />
          </Collapsible>

          <Collapsible title="Condition at cursor" defaultOpen className="section-cursor">
            <section>
            {hover ? (
              <ConditionReadout state={hover} units={units} />
            ) : (
              <p className="muted">
                Move the pointer over the chart. Readings stop at the saturation curve — there is
                no air above it to describe.
              </p>
            )}
            </section>
          </Collapsible>

          <Collapsible title="Site pressure" defaultOpen={false}>
            <section>
            <div className="field">
              <label htmlFor="pressure-mode">Basis</label>
              <select
                id="pressure-mode"
                value={pressureMode}
                onChange={(e) => setPressureMode(e.target.value as PressureMode)}
              >
                <option value="sea-level">Sea level (standard)</option>
                <option value="altitude">From site elevation</option>
                <option value="explicit">Entered directly</option>
              </select>
            </div>

            {pressureMode === 'altitude' && (
              <div className="field">
                <label htmlFor="altitude">Elevation ({LABELS[units].altitude})</label>
                <input
                  id="altitude"
                  type="number"
                  value={altitude}
                  step={units === 'IP' ? 100 : 50}
                  onChange={(e) => setAltitude(Number.parseFloat(e.target.value) || 0)}
                />
              </div>
            )}

            {pressureMode === 'explicit' && (
              <div className="field">
                <label htmlFor="pressure">
                  Pressure ({units === 'IP' ? 'psia' : 'kPa'})
                </label>
                <input
                  id="pressure"
                  type="number"
                  value={explicitPressure}
                  placeholder={units === 'IP' ? '14.696' : '101.325'}
                  step={units === 'IP' ? 0.1 : 0.5}
                  onChange={(e) => setExplicitPressure(e.target.value)}
                />
              </div>
            )}

            <p className="basis">
              {describeBasis(atmosphere, (p) => formatPressure(p, units, true))}
            </p>

            {weather.file && pressureMode === 'altitude' && (
              <p className="comfort-note">
                Set from {describeLocation(weather.file.location) || 'the loaded weather file'}.
                Each hour’s humidity ratio is computed at that hour’s own station
                pressure, so matching the chart to the site keeps the plotted
                points on the relative-humidity lines they belong to. Change it
                above if you are designing for somewhere else.
              </p>
            )}
            </section>
          </Collapsible>

          <Collapsible title="Chart lines" defaultOpen={false}>
            <section>
            <ul className="family-toggles">
              {DRAW_ORDER.slice()
                .reverse()
                .map((family) => (
                  <li key={family}>
                    <label>
                      <input
                        type="checkbox"
                        checked={visibility[family]}
                        onChange={(e) =>
                          setVisibility((current) => ({ ...current, [family]: e.target.checked }))
                        }
                      />
                      <span
                        className="swatch"
                        style={{
                          background: FAMILY_STYLES[family].colour,
                          height: Math.max(2, FAMILY_STYLES[family].width),
                        }}
                      />
                      {FAMILY_STYLES[family].displayName}
                    </label>
                  </li>
                ))}
              <li>
                <label>
                  <input
                    type="checkbox"
                    checked={showProtractor}
                    onChange={(e) => setShowProtractor(e.target.checked)}
                  />
                  <span className="swatch swatch-plain" />
                  SHR protractor
                </label>
              </li>
            </ul>
            <button type="button" className="reset" onClick={() => setDomain(defaultDomain(units))}>
              Reset view
            </button>
            </section>
          </Collapsible>

          <Collapsible title="About this tool" defaultOpen={false}>
            <AboutPanel />
          </Collapsible>

          <FeedbackPanel units={units} />

          {/* In the tab layout the footer belongs to More: the page no longer
              scrolls, so a footer after .app would sit under the tab bar. */}
          {compact && <SiteFooter />}
        </aside>
      </main>

      {compact && <TabBar tab={tab} onTab={setTab} />}

      {/* The desk-layout copies a phone exports from. See EXPORT_SIZE. */}
      {compact && exportCopies && (
        <div className="export-copies" aria-hidden="true" inert>
          {systems.map((system, index) => {
            const ui = systemUi[system.id] ?? EMPTY_UI;
            return (
              <Chart
                key={system.id}
                domain={system.domain}
                pressure={atmosphere.pressure}
                units={units}
                width={EXPORT_SIZE.width}
                height={EXPORT_SIZE.height}
                visibility={system.visibility}
                showProtractor={system.showProtractor}
                hover={null}
                solved={solvedSystems[index]?.airstreams[0]}
                selectedStage={ui.selectedStage}
                comfortZones={zones}
                designDays={weatherFile?.design?.days ?? NO_DESIGN_DAYS}
                selectedDesignDay={ui.selectedDesignDay}
                exportRef={exportRef(index)}
              />
            );
          })}
        </div>
      )}
    </div>
    {/* Outside .app deliberately. That element is height-locked to the viewport
        and the chart pane sizes itself against it through a ResizeObserver, so
        the footer sits after it as a sibling and the page scrolls by exactly
        the footer's height. Nothing about the chart's bounds changes. */}
    {!compact && <SiteFooter />}
    </EducationContext.Provider>
  );
}
