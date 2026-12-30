import "@fontsource/b612/latin-400.css";
import "@fontsource/sofia-sans-extra-condensed/latin-500.css";
import "@fontsource/sofia-sans-extra-condensed/latin-700.css";
import "./style.css";

import {
  ORIGINAL_SETTINGS,
  checkEfficiency,
  cleanerStep,
  scanSensors,
  type ScanSettings,
  type SensorScan,
} from "./analysis";
import { POLLUTANTS, parseCleaners, parseSensors, type AirCleaner, type Pollutant, type Sensor } from "./data";
import { list, shortDate } from "./format";
import { SensorMap, type MapItem } from "./map";
import { Panel } from "./panel";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const KM_PER_DEGREE = (6371 * Math.PI) / 180;

async function fetchText(file: string): Promise<string> {
  const response = await fetch(`${import.meta.env.BASE_URL}data/${file}`);
  if (!response.ok) throw new Error(`${file}: ${response.status}`);
  return response.text();
}

async function start() {
  const panel = new Panel(
    $("panel"),
    (p) => {
      pollutant = p;
      render();
    },
    () => {
      removed = !removed;
      render();
    },
  );
  let sensors: Sensor[];
  let cleaners: AirCleaner[];
  let pollutant: Pollutant = "O3";
  let removed = false;
  try {
    const [sensorsCsv, measurementsCsv, cleanersCsv] = await Promise.all([
      ...["sensors.csv", "measurements.csv", "cleaners.csv"].map(fetchText),
      document.fonts.load('10px "B612"'),
    ] as Promise<string>[]);
    sensors = parseSensors(sensorsCsv, measurementsCsv);
    cleaners = parseCleaners(cleanersCsv);
  } catch (error) {
    panel.showError(`Try reloading the page. (${String(error)})`);
    return;
  }

  const dates = sensors[0].readings.O3.map((r) => r.date.slice(0, 10));
  const original = scanSensors(sensors);
  const originalFlags = original.filter((s) => s.flagged).map((s) => s.sensor.id);
  const cleanerResults = new Map(
    cleaners.map((c) => [c.id, checkEfficiency(c, sensors, new Set(originalFlags))] as const),
  );
  // The drop at every sensor while a cleaner ran, for the map. The check itself stops at the first sensor without one.
  const drops = new Map(
    cleaners.map((c) => [c.id, sensors.map((sensor) => cleanerStep(c, { sensor, distance: 0 }).reduction)] as const),
  );

  let settings: ScanSettings = { ...ORIGINAL_SETTINGS };
  let scan: SensorScan[] = original;
  // A hash like #s:12 or #c:1 opens that sensor or cleaner, so a selection can be linked.
  const fromHash = decodeURIComponent(location.hash.slice(1));
  const known = (key: string) =>
    key.startsWith("s:") ? Number(key.slice(2)) < sensors.length : cleaners.some((c) => `c:${c.id}` === key);
  let selected = /^[sc]:\d+$/.test(fromHash) && known(fromHash) ? fromHash : "s:1";
  if (selected.startsWith("s:")) pollutant = worst(Number(selected.slice(2)));

  const items: MapItem[] = [
    ...sensors.map((s) => ({ key: `s:${s.id}`, kind: "sensor" as const, id: s.id, position: s.position })),
    ...cleaners.map((c) => ({ key: `c:${c.id}`, kind: "cleaner" as const, id: c.id, position: c.position })),
  ];
  const map = new SensorMap($("map"), items, select);

  // The pollutant a flagged sensor is flagged on, or the one already shown.
  function worst(id: number): Pollutant {
    const { checks } = scan[id];
    if (checks[pollutant].outside) return pollutant;
    return POLLUTANTS.find((p) => checks[p].outside) ?? pollutant;
  }

  function select(key: string) {
    selected = key;
    removed = false;
    if (key.startsWith("s:")) pollutant = worst(Number(key.slice(2)));
    history.replaceState(null, "", `#${key}`);
    render();
  }

  function render() {
    const flagged = scan.filter((s) => s.flagged).map((s) => s.sensor.id);
    const flaggedKeys = new Set(flagged.map((id) => `s:${id}`));
    const [kind, idText] = selected.split(":");
    const id = Number(idText);
    const field = scan.map((s) => s.reading[pollutant]);
    let inUse: string[];
    let summary: string;

    if (kind === "s") {
      const result = scan[id];
      inUse = result.neighbours.map((n) => `s:${n.sensor.id}`);
      if (removed) field[id] = result.mean[pollutant];
      panel.showSensor(result, { pollutant, removed });
      summary = `Selected: sensor ${id}, ${result.flagged ? "flagged" : "not flagged"}, with neighbours ${list(result.neighbours.map((n) => n.sensor.id))}.`;
    } else {
      const result = cleanerResults.get(id)!;
      inUse = result.steps.filter((s) => s.hasEffect).map((s) => `s:${s.sensor.id}`);
      drops.get(id)!.forEach((drop, i) => (field[i] = drop[pollutant] * 100));
      panel.showCleaner(result, { pollutant, removed });
      summary = `Selected: air cleaner ${id}. ${result.hadEffect ? `Sensors showing its effect: ${list(inUse.map((k) => k.slice(2)))}.` : "No effect found."}`;
    }

    // The cleaner check doesn't use these settings.
    for (const control of document.querySelectorAll<HTMLElement>(".year, .slider")) control.inert = kind === "c";
    map.update({
      selected,
      flagged: flaggedKeys,
      inUse: new Set(inUse),
      field,
      mode: kind === "c" ? "drop" : "reading",
      removed,
      reach: kind === "c" && cleanerResults.get(id)!.hadEffect ? cleanerResults.get(id)!.radius! / KM_PER_DEGREE : undefined,
      labels: (key) => {
        const [k, i] = key.split(":");
        if (k === "c") return `Air cleaner ${i}`;
        return `Sensor ${i}${flaggedKeys.has(key) ? ", flagged" : ""}${inUse.includes(key) ? ", used by the selected check" : ""}`;
      },
    });
    $("map-summary").textContent = `Map of ${sensors.length} sensors and ${cleaners.length} air cleaners. ${flagged.length} sensors are flagged${flagged.length ? `: ${list(flagged)}` : ""}. ${summary}`;
    renderFound(flagged);
  }

  function renderFound(flagged: number[]) {
    const label = `${flagged.length} faulty ${flagged.length === 1 ? "sensor" : "sensors"}`;
    if ($("found-label").textContent !== label) $("found-label").textContent = label;
    const found = $("found");
    const focused = found.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : "";
    const button = (key: string, text: string, name: string) => {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.key = key;
      b.textContent = text;
      b.setAttribute("aria-label", name);
      b.setAttribute("aria-pressed", String(key === selected));
      b.addEventListener("click", () => select(key));
      return b;
    };
    const most = 18;
    found.replaceChildren(
      ...flagged.slice(0, most).map((id) => button(`s:${id}`, String(id), `Sensor ${id}`)),
      ...(flagged.length > most ? [`and ${flagged.length - most} more`] : []),
      ...cleaners.map((c) => {
        const b = button(`c:${c.id}`, `Cleaner ${c.id}`, `Air cleaner ${c.id}`);
        b.className = "to-cleaner";
        return b;
      }),
    );
    if (focused) found.querySelector<HTMLElement>(`[data-key="${focused}"]`)?.focus();
    $("reset").hidden = isOriginal();
  }

  const neighbours = $<HTMLInputElement>("neighbours");
  const factor = $<HTMLInputElement>("factor");
  const day = $<HTMLInputElement>("day");
  day.max = String(dates.length - 1);
  day.value = day.max;
  for (const [i, date] of dates.entries()) {
    if (!date.endsWith("-01")) continue;
    const month = document.createElement("span");
    month.style.left = `${(i / (dates.length - 1)) * 100}%`;
    month.textContent = shortDate(date).split(" ")[1];
    $("months").append(month);
  }

  function readSettings() {
    const dayIndex = Number(day.value);
    settings = {
      neighbours: Number(neighbours.value),
      toleranceFactor: Number(factor.value),
      date: dayIndex === dates.length - 1 ? undefined : dates[dayIndex],
    };
    $("neighbours-out").textContent = neighbours.value;
    $("factor-out").textContent = `×${factor.value}`;
    $("day-out").textContent = shortDate(dates[dayIndex]);
    day.setAttribute("aria-valuetext", shortDate(dates[dayIndex]));
    scan = isOriginal() ? original : scanSensors(sensors, settings);
    render();
  }

  function isOriginal() {
    return (
      settings.neighbours === ORIGINAL_SETTINGS.neighbours &&
      settings.toleranceFactor === ORIGINAL_SETTINGS.toleranceFactor &&
      settings.date === undefined
    );
  }

  for (const input of [neighbours, factor, day]) input.addEventListener("input", readSettings);
  $("reset").addEventListener("click", () => {
    neighbours.value = String(ORIGINAL_SETTINGS.neighbours);
    factor.value = String(ORIGINAL_SETTINGS.toleranceFactor);
    day.value = day.max;
    readSettings();
    neighbours.focus();
  });

  render();
}

start();
