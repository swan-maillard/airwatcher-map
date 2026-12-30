import { CLEANER_ORDER, EFFECT_THRESHOLD, percent, type Check, type CleanerResult, type SensorScan } from "./analysis";
import { POLLUTANTS, type Pollutant } from "./data";
import { POLLUTANT_NAMES, dateAndTime, km, list, printed } from "./format";

const name = (p: Pollutant) => POLLUTANT_NAMES[p];
const one = (x: number) => x.toFixed(1);

export interface PanelView {
  pollutant: Pollutant;
  removed: boolean;
}

export class Panel {
  private title: HTMLHeadingElement;
  private line: HTMLParagraphElement;
  private rows: HTMLDivElement;
  private foot: HTMLDivElement;

  constructor(
    root: HTMLElement,
    private onPollutant: (p: Pollutant) => void,
    private onRemove: () => void,
  ) {
    this.title = document.createElement("h2");
    this.title.id = "panel-title";
    this.line = document.createElement("p");
    this.line.className = "line";
    this.line.setAttribute("aria-live", "polite");
    this.rows = document.createElement("div");
    this.rows.className = "gauges";
    this.foot = document.createElement("div");
    this.foot.className = "panel-foot";
    root.append(this.title, this.line, this.rows, this.foot);
    this.title.textContent = "Reading the year";
    this.line.textContent = "146,000 measurements on their way.";
  }

  showError(message: string) {
    this.title.textContent = "The data didn't load";
    this.line.textContent = message;
  }

  showSensor(scan: SensorScan, view: PanelView) {
    const id = scan.sensor.id;
    const outside = POLLUTANTS.filter((p) => scan.checks[p].outside);
    this.title.textContent = scan.flagged ? `Sensor ${id} looks faulty` : `Sensor ${id} looks fine`;
    this.title.classList.toggle("bad", scan.flagged);
    this.line.textContent = scan.flagged
      ? `Its ${list(outside.map(name))} ${outside.length > 1 ? "readings are" : "reading is"} too far from its ${scan.neighbours.length} closest neighbours.`
      : `It agrees with its ${scan.neighbours.length} closest neighbours.`;
    this.setRows(POLLUTANTS.map((p) => this.row(p, view.pollutant, readingRow(scan.checks[p]))));

    const button = document.createElement("button");
    button.type = "button";
    button.className = "remove";
    button.textContent = view.removed ? `Put sensor ${id} back` : `Take sensor ${id} out`;
    button.addEventListener("click", this.onRemove);
    const hadFocus = this.foot.contains(document.activeElement);
    this.foot.replaceChildren(button);
    if (hadFocus) button.focus();
  }

  showCleaner(result: CleanerResult, view: PanelView) {
    const { cleaner, steps } = result;
    const [first] = steps;
    this.title.classList.remove("bad");
    this.title.textContent = result.hadEffect
      ? `Cleaner ${cleaner.id} worked for ${printed(result.radius!)} km`
      : `Cleaner ${cleaner.id} did nothing`;
    this.line.textContent = result.hadEffect
      ? `Every sensor inside the circle dropped by ${EFFECT_THRESHOLD * 100}% or more while it ran.`
      : `Its closest sensor, ${km(first.distance)} away, never dropped by ${EFFECT_THRESHOLD * 100}%.`;
    this.setRows(
      CLEANER_ORDER.map((p) => this.row(p, view.pollutant, dropRow(percent(first.reduction[p]), first.sensor.id))),
    );
    const dates = document.createElement("p");
    dates.className = "dates";
    dates.textContent = `Ran from ${dateAndTime(cleaner.start)} to ${dateAndTime(cleaner.end)}. The scales show sensor ${first.sensor.id}, the closest one.`;
    this.foot.replaceChildren(dates);
  }

  private setRows(rows: HTMLElement[]) {
    const focused = this.rows.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.pollutant
      : undefined;
    this.rows.replaceChildren(...rows);
    if (focused) this.rows.querySelector<HTMLElement>(`[data-pollutant="${focused}"]`)?.focus();
  }

  private row(p: Pollutant, current: Pollutant, content: { html: string; text: string; bad: boolean }) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `gauge${content.bad ? " bad" : ""}`;
    button.dataset.pollutant = p;
    button.setAttribute("aria-pressed", String(p === current));
    button.setAttribute("aria-label", `Show ${name(p)} on the map. ${content.text}`);
    button.innerHTML = `<span class="gauge-name">${name(p)}</span>${content.html}`;
    button.addEventListener("click", () => this.onPollutant(p));
    return button;
  }
}

function scale(inner: string) {
  return `<span class="scale" aria-hidden="true"><span class="ticks"></span>${inner}</span>`;
}

const at = (x: number) => Math.min(100, Math.max(0, x)).toFixed(2);

function readingRow(c: Check) {
  const lo = at(c.reference - c.tolerance);
  const hi = at(c.reference + c.tolerance);
  return {
    bad: c.outside,
    text: `Reading ${one(c.reading)}, allowed between ${one(c.reference - c.tolerance)} and ${one(c.reference + c.tolerance)}.`,
    html: `${scale(
      `<span class="band" style="left:${lo}%;width:${(Number(hi) - Number(lo)).toFixed(2)}%"></span><span class="needle" style="left:${at(c.reading)}%"></span>`,
    )}<span class="gauge-value">${one(c.reading)}</span>`,
  };
}

function dropRow(drop: number, id: number) {
  return {
    bad: false,
    text: `Sensor ${id} dropped by ${drop}%.`,
    html: `${scale(
      `<span class="band" style="left:${EFFECT_THRESHOLD * 100}%;width:${100 - EFFECT_THRESHOLD * 100}%"></span><span class="needle" style="left:${at(drop)}%"></span>`,
    )}<span class="gauge-value">${drop}%</span>`,
  };
}
