import {
  CLEANER_ORDER,
  EFFECT_THRESHOLD,
  percent,
  type Check,
  type CleanerResult,
  type SensorScan,
  type Values,
} from "./analysis";
import { POLLUTANTS, type Pollutant } from "./data";
import { FULL_NAMES, POLLUTANT_NAMES, change, inWords, list, longDate, one } from "./format";

const SHORT_LIST = 8;
const CHEVRON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>';
const BACK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" /></svg>';

const name = (p: Pollutant) => POLLUTANT_NAMES[p];
const inSentence = (p: Pollutant) => (p === "O3" ? "ozone" : name(p));
const outside = (scan: SensorScan) => POLLUTANTS.filter((p) => scan.checks[p].outside);
const low = (c: Check) => Math.max(0, c.reference - c.tolerance);
const high = (c: Check) => c.reference + c.tolerance;
const verdict = (c: Check) => (!c.outside ? "In range" : c.reading > c.reference ? "Too high" : "Too low");
const range = (c: Check) => (low(c) === 0 ? `up to ${one(high(c))}` : `${one(low(c))} to ${one(high(c))}`);

export interface Overview {
  flagged: SensorScan[];
  cleaners: CleanerResult[];
  sensorCount: number;
  neighbours: number;
}

export class Panel {
  private showAll = false;

  constructor(
    private root: HTMLElement,
    private onSelect: (key: string | undefined) => void,
  ) {
    root.innerHTML = `<h2>Loading readings</h2><p>One year of data from 100 sensors.</p><div class="loading" aria-hidden="true"><span></span><span></span><span></span></div>`;
  }

  showError() {
    this.root.innerHTML = `<h2>The readings could not be loaded</h2><p>Check your connection, then try again.</p><button type="button" class="secondary">Try again</button>`;
    this.root.querySelector("button")!.addEventListener("click", () => location.reload());
  }

  showOverview({ flagged, cleaners, sensorCount, neighbours }: Overview) {
    const count = flagged.length;
    const shown = this.showAll ? flagged : flagged.slice(0, SHORT_LIST);
    const title = count === 0 ? "No sensors to check" : `${count} ${count === 1 ? "sensor" : "sensors"} to check`;
    const text =
      count === 0
        ? `Every reading is in line with the ${inWords(neighbours)} nearest sensors.`
        : `${count === 1 ? "This sensor may be faulty. Its reading is" : "These may be faulty. Their readings are"} too far from those of the ${inWords(neighbours)} nearest sensors.`;
    this.root.innerHTML = `
      <h2 tabindex="-1">${title}</h2>
      <p>${text}</p>
      ${count ? `<ul class="rows">${shown.map((s) => row(`s:${s.sensor.id}`, `Sensor ${s.sensor.id}`, reason(s))).join("")}</ul>` : ""}
      ${count > shown.length ? `<button type="button" class="secondary more">Show all ${count}</button>` : ""}
      <div class="lookup">
        <label for="lookup">See another sensor</label>
        <select id="lookup"><option value="">Choose a sensor</option>${Array.from({ length: sensorCount }, (_, i) => `<option value="s:${i}">Sensor ${i}</option>`).join("")}</select>
      </div>
      <h3>Air cleaners</h3>
      <ul class="rows">${cleaners.map((c) => row(`c:${c.cleaner.id}`, `Cleaner ${c.cleaner.id}`, c.hadEffect ? `Effect measured up to ${Math.round(c.radius!)} km away` : "No effect measured")).join("")}</ul>`;
    for (const button of this.root.querySelectorAll<HTMLButtonElement>("[data-key]")) {
      button.addEventListener("click", () => this.onSelect(button.dataset.key));
    }
    this.root.querySelector(".more")?.addEventListener("click", () => {
      this.showAll = true;
      this.showOverview({ flagged, cleaners, sensorCount, neighbours });
      this.root.querySelectorAll<HTMLElement>("[data-key]")[SHORT_LIST].focus();
    });
    const lookup = this.root.querySelector("select")!;
    lookup.addEventListener("change", () => lookup.value && this.onSelect(lookup.value));
  }

  showSensor(scan: SensorScan, readings: Values[]) {
    const bad = outside(scan);
    const near = scan.neighbours;
    const nearest = `its ${inWords(near.length)} nearest sensors`;
    const sentence = !scan.flagged
      ? `All four readings are in line with ${nearest}, so there is nothing to check.`
      : bad.length === 1
        ? `It reads ${one(scan.checks[bad[0]].reading)} µg/m³ for ${inSentence(bad[0])}, outside the expected range of ${range(scan.checks[bad[0]])}. It may be faulty.`
        : `Its ${list(bad.map(inSentence))} readings are too far from those of ${nearest}, so it may be faulty.`;
    this.detail(
      `Sensor ${scan.sensor.id}`,
      `<p>${sentence}</p>
      <ul class="checks">${POLLUTANTS.map((p) => checkRow(p, scan.checks[p], readings)).join("")}</ul>
      <div class="key" aria-hidden="true">
        <span><i class="marker"></i>This sensor</span>
        <span><i class="tick"></i>Neighbours</span>
        <span><i class="band"></i>Expected range</span>
      </div>
      <p class="note">Compared with sensors ${list(near.map((n) => n.sensor.id))}. The bars go from 0 to 100 µg/m³.</p>`,
    );
  }

  showCleaner(result: CleanerResult) {
    const { cleaner, steps } = result;
    const first = steps[0];
    const limit = `${EFFECT_THRESHOLD * 100}%`;
    const sentence = result.hadEffect
      ? `Sensors up to ${Math.round(result.radius!)} km away recorded a drop of ${limit} or more while it was running.`
      : `The closest sensor did not record a drop of ${limit} while it was running, so no effect was measured.`;
    this.detail(
      `Cleaner ${cleaner.id}`,
      `<p>${sentence}</p>
      <table>
        <caption>Readings at sensor ${first.sensor.id}, the closest one (${Math.round(first.distance)}&nbsp;km), in µg/m³</caption>
        <thead><tr><th scope="col">Pollutant</th><th scope="col">Before</th><th scope="col">After</th><th scope="col">Change</th></tr></thead>
        <tbody>${CLEANER_ORDER.map(
          (p) =>
            `<tr><th scope="row">${name(p)}</th><td>${one(first.before[p])}</td><td>${one(first.after[p])}</td><td><strong>${change(percent(first.reduction[p]))}%</strong></td></tr>`,
        ).join("")}</tbody>
      </table>
      <p class="note">It ran from ${longDate(cleaner.start, false)} to ${longDate(cleaner.end)}.</p>`,
    );
  }

  private detail(title: string, body: string) {
    const focused = this.root.contains(document.activeElement) && document.activeElement!.className === "back";
    this.root.innerHTML = `<button type="button" class="back">${BACK}All sensors to check</button><h2 tabindex="-1">${title}</h2>${body}`;
    const back = this.root.querySelector<HTMLElement>(".back")!;
    back.addEventListener("click", () => this.onSelect(undefined));
    if (focused) back.focus();
  }

  // After a change of view made from the panel itself, so the keyboard and the reader follow it.
  focus(key?: string) {
    const target = (key && this.root.querySelector<HTMLElement>(`[data-key="${key}"]`)) || this.root.querySelector("h2")!;
    target.focus({ preventScroll: true });
    const top = this.root.getBoundingClientRect().top;
    if (!key && (top < 0 || top > window.innerHeight * 0.6)) this.root.scrollIntoView();
    else target.scrollIntoView({ block: "nearest" });
  }
}

function reason(scan: SensorScan): string {
  const bad = outside(scan);
  if (bad.length > 1) return `${list(bad.map((p) => name(p)))} out of range`;
  const c = scan.checks[bad[0]];
  return `${name(bad[0])} ${one(c.reading)}, expected ${range(c)}`;
}

function row(key: string, title: string, text: string): string {
  return `<li><button type="button" data-key="${key}"><span><strong>${title}</strong><span>${text}</span></span>${CHEVRON}</button></li>`;
}

const at = (x: number) => Math.min(100, Math.max(0, x)).toFixed(2);

function checkRow(p: Pollutant, c: Check, neighbours: Values[]): string {
  const [lo, hi] = [Number(at(low(c))), Number(at(high(c)))];
  return `<li class="${c.outside ? "bad" : ""}">
    <div class="check-head"><strong>${FULL_NAMES[p]}</strong><span class="verdict">${verdict(c)}</span></div>
    <div class="track" aria-hidden="true">
      <i class="band" style="left:${lo}%;width:${(hi - lo).toFixed(2)}%"></i>
      ${neighbours.map((n) => `<i class="tick" style="left:${at(n[p])}%"></i>`).join("")}
      <i class="marker" style="left:${at(c.reading)}%"></i>
    </div>
    <div class="check-foot"><span>Reading <b>${one(c.reading)}</b></span><span>Expected ${range(c)}</span></div>
  </li>`;
}
