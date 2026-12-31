import "@fontsource/public-sans/latin-400.css";
import "@fontsource/public-sans/latin-600.css";
import "./style.css";

import {
  ORIGINAL_SETTINGS,
  checkEfficiency,
  cleanerStep,
  percent,
  scanSensors,
  type ScanSettings,
  type SensorScan,
} from "./analysis";
import { POLLUTANTS, parseCleaners, parseSensors, type AirCleaner, type Pollutant, type Sensor } from "./data";
import { POLLUTANT_NAMES, change, longDate } from "./format";
import { SensorMap, type MapItem } from "./map";
import { Panel } from "./panel";
import { CHANGE_STEPS, READING_STEPS, colorOf } from "./scale";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const KM_PER_DEGREE = (6371 * Math.PI) / 180;

async function fetchText(file: string): Promise<string> {
  const response = await fetch(`${import.meta.env.BASE_URL}data/${file}`);
  if (!response.ok) throw new Error(`${file}: ${response.status}`);
  return response.text();
}

const shapes = {
  sensor: '<svg viewBox="-9 -9 18 18" aria-hidden="true"><circle r="7" /></svg>',
  flagged: '<svg viewBox="-9 -9 18 18" aria-hidden="true"><path class="flagged" d="M0-7.5 7.5 0 0 7.5-7.5 0Z" /></svg>',
  cleaner: '<svg viewBox="-9 -9 18 18" aria-hidden="true"><path class="cleaner" d="M-7-7H7V7H-7Z" /></svg>',
};

function showLegend(mode: "reading" | "change") {
  const steps = mode === "reading" ? READING_STEPS : CHANGE_STEPS;
  const swatches = steps
    .map((s) => `<span class="swatch"><i style="background:${s.color}"></i>${s.label}</span>`)
    .join("");
  $("legend").innerHTML =
    mode === "reading"
      ? `<div class="scale"><span>Good</span><div class="steps">${swatches}</div><span>Poor</span><span class="unit"><span class="phone-only">Concentration in </span>µg/m³</span></div>
         <div class="shapes"><span>${shapes.sensor}Sensor</span><span>${shapes.flagged}To check</span><span>${shapes.cleaner}Air cleaner</span></div>`
      : `<div class="shapes changes"><span class="unit">Change in %</span>${swatches}</div><div class="shapes"><span>${shapes.cleaner}Air cleaner</span></div>`;
}

for (const p of POLLUTANTS) {
  const label = document.createElement("label");
  label.innerHTML = `<input type="radio" name="pollutant" value="${p}"${p === "O3" ? " checked" : ""} /><span><b>${POLLUTANT_NAMES[p]}</b></span>`;
  $("pollutants").append(label);
}

async function start() {
  let selected: string | undefined;
  const panel = new Panel($("content"), (key) => {
    const previous = selected;
    select(key);
    panel.focus(key ? undefined : previous);
  });
  showLegend("reading");

  let sensors: Sensor[];
  let cleaners: AirCleaner[];
  let pollutant: Pollutant = "O3";
  try {
    const [sensorsCsv, measurementsCsv, cleanersCsv] = await Promise.all([
      ...["sensors.csv", "measurements.csv", "cleaners.csv"].map(fetchText),
      document.fonts.load('13px "Public Sans"'),
    ] as Promise<string>[]);
    sensors = parseSensors(sensorsCsv, measurementsCsv);
    cleaners = parseCleaners(cleanersCsv);
  } catch (error) {
    console.error(error);
    panel.showError();
    return;
  }

  const dates = sensors[0].readings.O3.map((r) => r.date.slice(0, 10));
  const last = dates.length - 1;
  const original = scanSensors(sensors);
  const originalFlags = new Set(original.filter((s) => s.flagged).map((s) => s.sensor.id));
  const cleanerResults = new Map(cleaners.map((c) => [c.id, checkEfficiency(c, sensors, originalFlags)] as const));
  // The drop at every sensor while a cleaner ran, for the map. The check itself stops at the first sensor without one.
  const drops = new Map(
    cleaners.map((c) => [c.id, sensors.map((sensor) => cleanerStep(c, { sensor, distance: 0 }).reduction)] as const),
  );

  let scan: SensorScan[] = original;
  let dayIndex = last;
  let settings: ScanSettings = { ...ORIGINAL_SETTINGS };

  // A hash like #s:12 or #c:1 opens that sensor or cleaner, so a selection can be linked.
  const known = (key: string) =>
    key.startsWith("s:") ? Number(key.slice(2)) < sensors.length : cleaners.some((c) => `c:${c.id}` === key);
  const readHash = () => {
    const hash = decodeURIComponent(location.hash.slice(1));
    return /^[sc]:\d+$/.test(hash) && known(hash) ? hash : undefined;
  };

  const items: MapItem[] = [
    ...sensors.map((s) => ({ key: `s:${s.id}`, kind: "sensor" as const, id: s.id, position: s.position })),
    ...cleaners.map((c) => ({ key: `c:${c.id}`, kind: "cleaner" as const, id: c.id, position: c.position })),
  ];
  const map = new SensorMap($("map"), items, (key) => {
    select(key);
    const [kind, id] = key.split(":");
    announce(kind === "c" ? `Cleaner ${id} selected` : `Sensor ${id} selected, ${scan[Number(id)].flagged ? "to check" : "in range"}`);
  });

  // The pollutant a flagged sensor is flagged on, or the one already shown.
  function worst(id: number): Pollutant {
    const { checks } = scan[id];
    if (checks[pollutant].outside) return pollutant;
    return POLLUTANTS.find((p) => checks[p].outside) ?? pollutant;
  }

  function select(key: string | undefined) {
    selected = key;
    if (key?.startsWith("s:")) pollutant = worst(Number(key.slice(2)));
    history.replaceState(null, "", key ? `#${key}` : location.pathname + location.search);
    render();
  }

  function announce(text: string) {
    $("status").textContent = text;
  }

  function render() {
    const flagged = scan.filter((s) => s.flagged);
    const [kind, idText] = selected?.split(":") ?? [];
    const id = Number(idText);
    const cleaner = kind === "c" ? cleanerResults.get(id)! : undefined;

    if (cleaner) panel.showCleaner(cleaner);
    else if (kind === "s") panel.showSensor(scan[id], scan[id].neighbours.map((n) => scan[n.sensor.id].reading));
    else
      panel.showOverview({
        flagged,
        cleaners: [...cleanerResults.values()],
        sensorCount: sensors.length,
        neighbours: settings.neighbours,
      });

    // The cleaner check compares two fixed dates, so the date and the scan settings don't apply to it.
    $("date-control").hidden = $("settings").hidden = !!cleaner;
    $("period").hidden = !cleaner;
    if (cleaner) $("period").textContent = `${longDate(cleaner.cleaner.start, false)} to ${longDate(cleaner.cleaner.end)}`;
    showLegend(cleaner ? "change" : "reading");
    document.querySelector<HTMLInputElement>(`[name="pollutant"][value="${pollutant}"]`)!.checked = true;

    const flaggedKeys = new Set(cleaner ? [] : flagged.map((s) => `s:${s.sensor.id}`));
    const field = cleaner ? drops.get(id)!.map((drop) => percent(drop[pollutant])) : scan.map((s) => s.reading[pollutant]);
    const values = field.map((v) => (cleaner ? change(v) : v.toFixed(0)));
    map.update({
      selected,
      flagged: flaggedKeys,
      neighbours: new Set(kind === "s" ? scan[id].neighbours.map((n) => `s:${n.sensor.id}`) : []),
      colors: field.map((v) => colorOf(cleaner ? CHANGE_STEPS : READING_STEPS, v)),
      values,
      reach: cleaner?.hadEffect ? cleaner.radius! / KM_PER_DEGREE : undefined,
      label: (key) => {
        const [k, i] = key.split(":");
        if (k === "c") return `Air cleaner ${i}`;
        return `Sensor ${i}, ${values[Number(i)]}${cleaner ? "%" : " µg/m³"}${flaggedKeys.has(key) ? ", to check" : ""}`;
      },
    });
  }

  const neighbours = $<HTMLInputElement>("neighbours");
  const factor = $<HTMLInputElement>("factor");
  const day = $<HTMLInputElement>("day");
  const previous = $<HTMLButtonElement>("previous");
  const next = $<HTMLButtonElement>("next");
  const reset = $<HTMLButtonElement>("reset");
  day.min = dates[0];
  day.max = dates[last];

  function rescan() {
    settings = {
      neighbours: Number(neighbours.value),
      toleranceFactor: Number(factor.value),
      date: dayIndex === last ? undefined : dates[dayIndex],
    };
    const defaults =
      settings.neighbours === ORIGINAL_SETTINGS.neighbours &&
      settings.toleranceFactor === ORIGINAL_SETTINGS.toleranceFactor;
    $("neighbours-out").textContent = neighbours.value;
    $("factor-out").textContent = `×${factor.value}`;
    reset.disabled = defaults;
    scan = defaults && settings.date === undefined ? original : scanSensors(sensors, settings);
    render();
    const count = scan.filter((s) => s.flagged).length;
    announce(`${longDate(dates[dayIndex])}: ${count} ${count === 1 ? "sensor" : "sensors"} to check`);
  }

  function goTo(index: number, fromField = false) {
    dayIndex = Math.min(last, Math.max(0, index));
    if (!fromField) day.value = dates[dayIndex];
    // aria-disabled, so a held-down arrow button keeps the focus at the end of the year.
    previous.setAttribute("aria-disabled", String(dayIndex === 0));
    next.setAttribute("aria-disabled", String(dayIndex === last));
    rescan();
  }

  previous.addEventListener("click", () => dayIndex > 0 && goTo(dayIndex - 1));
  next.addEventListener("click", () => dayIndex < last && goTo(dayIndex + 1));
  day.addEventListener("input", () => {
    const index = dates.indexOf(day.value);
    if (index !== -1) goTo(index, true);
  });
  // A half-typed date or one outside the year goes back to the date on the map.
  day.addEventListener("blur", () => (day.value = dates[dayIndex]));
  for (const input of [neighbours, factor]) input.addEventListener("input", rescan);
  reset.addEventListener("click", () => {
    neighbours.value = String(ORIGINAL_SETTINGS.neighbours);
    factor.value = String(ORIGINAL_SETTINGS.toleranceFactor);
    neighbours.focus();
    rescan();
  });
  $("pollutants").addEventListener("change", (event) => {
    pollutant = (event.target as HTMLInputElement).value as Pollutant;
    render();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !selected) return;
    const wasInPanel = $("content").contains(document.activeElement);
    const key = selected;
    select(undefined);
    if (wasInPanel) panel.focus(key);
  });
  window.addEventListener("hashchange", () => select(readHash()));

  $<HTMLFieldSetElement>("pollutants").disabled = false;
  day.disabled = previous.disabled = next.disabled = false;
  next.setAttribute("aria-disabled", "true");
  day.value = dates[last];
  neighbours.value = String(ORIGINAL_SETTINGS.neighbours);
  factor.value = String(ORIGINAL_SETTINGS.toleranceFactor);
  select(readHash());
}

start();
