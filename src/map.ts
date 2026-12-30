import type { Position } from "./data";
import { contour, sample, type Grid } from "./field";

const SVG = "http://www.w3.org/2000/svg";

export interface MapItem {
  key: string;
  kind: "sensor" | "cleaner";
  id: number;
  position: Position;
}

export interface MapView {
  selected: string;
  flagged: Set<string>;
  inUse: Set<string>;
  // One number per sensor, in id order, and what it stands for.
  field: number[];
  mode: "reading" | "drop";
  removed: boolean;
  // Degrees, because that's what the original's distance formula boils down to on this grid.
  reach?: number;
  labels: (key: string) => string;
}

interface Placed {
  item: MapItem;
  x: number;
  y: number;
  group: SVGGElement;
  value?: SVGTextElement;
}

// Real places, only there to give the grid a country.
const TOWNS: { name: string; lat: number; lon: number }[] = [
  { name: "Bordeaux", lat: 44.84, lon: -0.58 },
  { name: "Poitiers", lat: 46.58, lon: 0.34 },
  { name: "Limoges", lat: 45.83, lon: 1.26 },
  { name: "Clermont-Ferrand", lat: 45.78, lon: 3.08 },
  { name: "Lyon", lat: 45.76, lon: 4.84 },
  { name: "Bourges", lat: 47.08, lon: 2.4 },
  { name: "Aurillac", lat: 44.93, lon: 2.44 },
  { name: "Valence", lat: 44.93, lon: 4.89 },
];

const INK = "#17335C";
const MAGENTA = "#AD1458";

type Stop = [number, [number, number, number]];
const READING_TINTS: Stop[] = [
  [20, [178, 211, 221]],
  [35, [205, 226, 217]],
  [50, [231, 238, 210]],
  [62, [246, 233, 176]],
  [74, [240, 205, 134]],
  [88, [222, 163, 104]],
  [100, [196, 122, 84]],
];
const DROP_TINTS: Stop[] = [
  [0, [241, 244, 236]],
  [24, [231, 238, 226]],
  [25, [203, 226, 224]],
  [60, [160, 206, 216]],
  [95, [122, 184, 203]],
];

function tint(stops: Stop[], v: number): [number, number, number] {
  if (v <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [to, b] = stops[i];
    if (v > to) continue;
    const [from, a] = stops[i - 1];
    const t = (v - from) / (to - from);
    return [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t) as [number, number, number];
  }
  return stops[stops.length - 1][1];
}

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

const range = (from: number, to: number, step: number) => {
  const out: number[] = [];
  for (let v = from; v <= to; v += step) out.push(v);
  return out;
};

// A plain equirectangular projection: longitude squeezed by cos(latitude) so the grid keeps
// roughly its real shape. It's only for drawing, the analysis uses the original distance.
export class SensorMap {
  private canvas = document.createElement("canvas");
  private svg: SVGSVGElement;
  private linkLayer!: SVGGElement;
  private placed = new Map<string, Placed>();
  private view?: MapView;
  private sizeKey = "";
  private lats: number[];
  private lons: number[];
  private step = 4;
  private plot = { left: 0, top: 0, width: 0, height: 0 };
  private unit = 1;
  private shown: number[] = [];
  private frame = 0;
  private still = window.matchMedia("(prefers-reduced-motion: reduce)");

  constructor(
    private container: HTMLElement,
    private items: MapItem[],
    private onSelect: (key: string) => void,
  ) {
    const sensors = items.filter((i) => i.kind === "sensor").map((i) => i.position);
    this.lats = [...new Set(sensors.map((p) => p.latitude))].sort((a, b) => a - b);
    this.lons = [...new Set(sensors.map((p) => p.longitude))].sort((a, b) => a - b);
    this.canvas.setAttribute("aria-hidden", "true");
    this.svg = el("svg", { role: "group", "aria-label": "Sensors. Arrow keys move between them." });
    container.append(this.canvas, this.svg);
    new ResizeObserver(() => this.layout()).observe(container);
    this.layout();
  }

  private layout() {
    const available = Math.round(this.container.clientWidth);
    const availableHeight = Math.round(this.container.clientHeight);
    const wide = window.matchMedia("(min-width: 1000px)").matches;
    const sizeKey = `${available}x${wide ? availableHeight : 0}`;
    if (available === 0 || sizeKey === this.sizeKey) return;
    this.sizeKey = sizeKey;
    const hadFocus = this.svg.contains(document.activeElement);

    const dLat = this.lats[1] - this.lats[0];
    const dLon = this.lons[1] - this.lons[0];
    const half = 0.5;
    const [latMin, latMax] = [this.lats[0] - half * dLat, this.lats[this.lats.length - 1] + half * dLat];
    const [lonMin, lonMax] = [this.lons[0] - half * dLon, this.lons[this.lons.length - 1] + half * dLon];
    const narrow = available < 560;
    const edge = narrow ? 18 : 30;
    const squeeze = Math.cos((((latMin + latMax) / 2) * Math.PI) / 180);
    const spanX = (lonMax - lonMin) * squeeze;
    const spanY = latMax - latMin;
    let scale = (available - 2 * edge) / spanX;
    if (wide) scale = Math.min(scale, (availableHeight - 2 * edge) / spanY);
    const plot = { left: edge, top: edge, width: spanX * scale, height: spanY * scale };
    this.plot = plot;
    this.unit = scale;
    const width = Math.round(plot.width + 2 * edge);
    const height = Math.round(plot.height + 2 * edge);
    const x = (lon: number) => plot.left + (lon - lonMin) * squeeze * scale;
    const y = (lat: number) => plot.top + (latMax - lat) * scale;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(plot.width * dpr);
    this.canvas.height = Math.round(plot.height * dpr);
    Object.assign(this.canvas.style, {
      left: `${plot.left}px`,
      top: `${plot.top}px`,
      width: `${plot.width}px`,
      height: `${plot.height}px`,
    });

    this.svg.replaceChildren();
    this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.svg.setAttribute("width", String(width));
    this.svg.setAttribute("height", String(height));
    this.svg.append(this.border(x, y, { latMin, latMax, lonMin, lonMax }, narrow, width, height));

    const spacing = x(this.lons[1]) - x(this.lons[0]);
    const towns = el("g", { class: "towns", "aria-hidden": "true" });
    if (!narrow) {
      for (const town of TOWNS) {
        const [tx, ty] = [x(town.lon), y(town.lat)];
        towns.append(el("rect", { x: tx - 2, y: ty - 2, width: 4, height: 4 }));
        const below = town.name === "Bordeaux";
        const text = el("text", below ? { x: tx, y: ty + 17, "text-anchor": "middle" } : { x: tx + 7, y: ty + 4 });
        text.textContent = town.name;
        towns.append(text);
      }
    }
    this.linkLayer = el("g", { "aria-hidden": "true" });
    const itemLayer = el("g");
    this.svg.append(towns, this.linkLayer, itemLayer);

    const r = narrow ? 4 : 5.5;
    const hitSize = Math.max(Math.min(spacing, 60), 24);
    this.placed.clear();
    for (const item of this.items) {
      const px = x(item.position.longitude);
      const py = y(item.position.latitude);
      const group = el("g", { class: `item ${item.kind}`, role: "button", tabindex: -1 });
      group.append(el("rect", { class: "hit", x: px - hitSize / 2, y: py - hitSize / 2, width: hitSize, height: hitSize }));
      let value: SVGTextElement | undefined;
      if (item.kind === "sensor") {
        const far = r + (narrow ? 5 : 8);
        group.append(el("circle", { class: "ring", cx: px, cy: py, r: far }));
        const near = far + (narrow ? 3 : 5);
        group.append(
          el("path", {
            class: "cross",
            d: `M${px - near} ${py}H${px - far + 3}M${px + far - 3} ${py}H${px + near}M${px} ${py - near}V${py - far + 3}M${px} ${py + far - 3}V${py + near}`,
          }),
        );
        group.append(el("circle", { class: "dot", cx: px, cy: py, r }));
        if (!narrow) {
          value = el("text", { class: "value", x: px + r + 4, y: py - r - 1 });
          group.append(value);
        }
      } else {
        const s = narrow ? 7 : 10;
        group.append(el("rect", { class: "ring", x: px - s - 4, y: py - s - 4, width: 2 * s + 8, height: 2 * s + 8 }));
        group.append(el("rect", { class: "case", x: px - s, y: py - s, width: 2 * s, height: 2 * s }));
        const b = s * 0.72;
        group.append(
          el("path", {
            class: "fan",
            d: [0, 90, 180, 270]
              .map((a) => {
                const at = (deg: number, k: number) =>
                  `${(px + Math.cos((deg * Math.PI) / 180) * b * k).toFixed(2)} ${(py + Math.sin((deg * Math.PI) / 180) * b * k).toFixed(2)}`;
                return `M${px} ${py}Q${at(a - 35, 0.9)} ${at(a, 1)}Q${at(a + 40, 0.9)} ${px} ${py}`;
              })
              .join(""),
          }),
        );
      }
      group.addEventListener("click", () => this.onSelect(item.key));
      group.addEventListener("keydown", (event) => this.onKey(event, item.key));
      itemLayer.append(group);
      this.placed.set(item.key, { item, x: px, y: py, group, value });
    }

    if (this.view) {
      this.dress(this.view);
      this.paint();
    }
    if (hadFocus) this.focusSelected();
  }

  // The striped frame of a printed chart, one stripe every half degree.
  private border(
    x: (lon: number) => number,
    y: (lat: number) => number,
    b: { latMin: number; latMax: number; lonMin: number; lonMax: number },
    narrow: boolean,
    width: number,
    height: number,
  ) {
    const g = el("g", { class: "border", "aria-hidden": "true" });
    const { left, top, width: w, height: h } = this.plot;
    const t = narrow ? 4 : 6;
    g.append(el("rect", { class: "neat", x: left - t, y: top - t, width: w + 2 * t, height: h + 2 * t }));
    g.append(el("rect", { class: "neat", x: left, y: top, width: w, height: h }));
    for (let i = Math.floor(b.lonMin); i < b.lonMax; i++) {
      const from = Math.max(i, b.lonMin);
      const to = Math.min(i + 0.5, b.lonMax);
      if (to <= from) continue;
      for (const at of [top - t, top + h]) {
        g.append(el("rect", { class: "stripe", x: x(from), y: at, width: x(to) - x(from), height: t }));
      }
    }
    for (let i = Math.floor(b.latMin); i < b.latMax; i++) {
      const from = Math.max(i, b.latMin);
      const to = Math.min(i + 0.5, b.latMax);
      if (to <= from) continue;
      for (const at of [left - t, left + w]) {
        g.append(el("rect", { class: "stripe", x: at, y: y(to), width: t, height: y(from) - y(to) }));
      }
    }
    for (let lon = Math.ceil(b.lonMin); lon <= b.lonMax; lon++) {
      g.append(el("line", { class: "graticule", x1: x(lon), x2: x(lon), y1: top, y2: top + h }));
      for (const at of [top - t - (narrow ? 4 : 7), height - (narrow ? 3 : 8)]) {
        const text = el("text", { x: x(lon), y: at, "text-anchor": "middle" });
        text.textContent = lon === 0 ? "0°" : `${Math.abs(lon)}°${lon < 0 ? "W" : "E"}`;
        g.append(text);
      }
    }
    for (let lat = Math.ceil(b.latMin); lat <= b.latMax; lat++) {
      g.append(el("line", { class: "graticule", x1: left, x2: left + w, y1: y(lat), y2: y(lat) }));
      for (const [at, turn] of [
        [left - t - (narrow ? 4 : 8), -90],
        [width - left + t + (narrow ? 4 : 8), 90],
      ]) {
        const text = el("text", { "text-anchor": "middle", transform: `translate(${at} ${y(lat)}) rotate(${turn})` });
        text.textContent = `${lat}°N`;
        g.append(text);
      }
    }
    return g;
  }

  update(view: MapView) {
    const changedScale = this.view && this.view.mode !== view.mode;
    this.view = view;
    this.dress(view);
    this.animateTo(view.field, this.shown.length === 0 || changedScale || this.still.matches ? 0 : 520);
  }

  private dress(view: MapView) {
    for (const [key, p] of this.placed) {
      const selected = key === view.selected;
      p.group.classList.toggle("selected", selected);
      p.group.classList.toggle("in-use", view.inUse.has(key));
      p.group.classList.toggle("flagged", view.flagged.has(key));
      p.group.classList.toggle("removed", selected && view.removed);
      p.group.setAttribute("tabindex", selected ? "0" : "-1");
      p.group.setAttribute("aria-pressed", String(selected));
      p.group.setAttribute("aria-label", view.labels(key));
      if (p.value) {
        const v = view.field[p.item.id];
        p.value.textContent = view.mode === "drop" ? `${Math.trunc(v)}%` : v.toFixed(0);
      }
    }

    this.linkLayer.replaceChildren();
    const from = this.placed.get(view.selected);
    if (!from) return;
    if (view.mode === "reading") {
      for (const key of view.inUse) {
        const to = this.placed.get(key)!;
        const d = Math.hypot(to.x - from.x, to.y - from.y);
        const gap = Math.min(20, d / 3);
        const [ux, uy] = [(to.x - from.x) / d, (to.y - from.y) / d];
        this.linkLayer.append(
          el("line", {
            class: "link",
            x1: from.x + ux * gap,
            y1: from.y + uy * gap,
            x2: to.x - ux * gap,
            y2: to.y - uy * gap,
          }),
        );
      }
    }
    if (view.reach) {
      const squeeze = Math.abs(this.columnSpacing() / ((this.lons[1] - this.lons[0]) * this.unit));
      this.linkLayer.append(
        el("ellipse", { class: "reach", cx: from.x, cy: from.y, rx: view.reach * this.unit * squeeze, ry: view.reach * this.unit }),
      );
    }
  }

  private columnSpacing(): number {
    return this.plot.width / this.lons.length;
  }

  private animateTo(target: number[], time: number) {
    cancelAnimationFrame(this.frame);
    if (time === 0) {
      this.shown = [...target];
      this.paint();
      return;
    }
    const from = [...this.shown];
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / time));
      const eased = 1 - (1 - t) ** 3;
      this.shown = from.map((v, i) => v + (target[i] - v) * eased);
      this.paint();
      if (t < 1) this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  private paint() {
    const { width, height } = this.plot;
    const ctx = this.canvas.getContext("2d")!;
    if (!width || !this.view || this.shown.length === 0) return;
    const dpr = this.canvas.width / width;
    const cols = this.lons.length;
    const rows = this.lats.length;
    const grid: Grid = { cols, rows, values: this.shown };
    const step = this.step;
    const nx = Math.ceil(width / step) + 1;
    const ny = Math.ceil(height / step) + 1;
    const toCol = (px: number) => (px / width) * cols - 0.5;
    const toRow = (py: number) => (1 - py / height) * rows - 0.5;
    const drop = this.view.mode === "drop";
    const stops = drop ? DROP_TINTS : READING_TINTS;
    const interval = drop ? 10 : 5;
    const levels = drop ? range(10, 90, interval) : range(0, 130, interval);

    // Tints: one flat colour per band, sampled finely enough for the edges to sit under the lines.
    const fine = 1;
    const fx = Math.ceil((width * dpr) / 2 / fine);
    const fy = Math.ceil((height * dpr) / 2 / fine);
    const field = sample(
      grid,
      Array.from({ length: fx }, (_, i) => toCol(((i + 0.5) / fx) * width)),
      Array.from({ length: fy }, (_, i) => toRow(((i + 0.5) / fy) * height)),
    );
    const image = new ImageData(fx, fy);
    const cache = new Map<number, [number, number, number]>();
    for (let i = 0; i < field.data.length; i++) {
      const band = drop && field.data[i] >= 20 && field.data[i] < 30 ? (field.data[i] < 25 ? 20 : 25) : Math.floor(field.data[i] / interval) * interval;
      let c = cache.get(band);
      if (!c) cache.set(band, (c = tint(stops, band + (drop ? 0 : interval / 2))));
      image.data[i * 4] = c[0];
      image.data[i * 4 + 1] = c[1];
      image.data[i * 4 + 2] = c[2];
      image.data[i * 4 + 3] = 255;
    }
    const off = new OffscreenCanvas(fx, fy);
    off.getContext("2d")!.putImageData(image, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(off, 0, 0, this.canvas.width, this.canvas.height);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const raster = sample(
      grid,
      Array.from({ length: nx }, (_, i) => toCol(i * step)),
      Array.from({ length: ny }, (_, i) => toRow(i * step)),
    );
    const small = width < 520;
    const tags: { x: number; y: number; angle: number; text: string }[] = [];
    const blocked = [...this.placed.values()].map((p) => ({ x: p.x - this.plot.left, y: p.y - this.plot.top }));
    ctx.lineCap = "round";
    ctx.strokeStyle = INK;
    for (const level of levels) {
      const lines = contour(raster, level);
      if (lines.length === 0) continue;
      const major = level % (interval * 2) === 0;
      ctx.lineWidth = (major ? 1.3 : 0.65) * (small ? 0.75 : 1);
      ctx.globalAlpha = major ? 0.85 : 0.6;
      ctx.beginPath();
      for (const [x1, y1, x2, y2] of lines) {
        ctx.moveTo(x1 * step, y1 * step);
        ctx.lineTo(x2 * step, y2 * step);
      }
      ctx.stroke();
      if (!major) continue;
      for (const [x1, y1, x2, y2] of lines) {
        const x = ((x1 + x2) / 2) * step;
        const y = ((y1 + y2) / 2) * step;
        if (x < 20 || y < 20 || x > width - 20 || y > height - 20) continue;
        if (blocked.some((b) => Math.hypot(b.x + (small ? 0 : 7) - x, b.y - y) < (small ? 12 : 27))) continue;
        if (tags.some((t) => Math.hypot(t.x - x, t.y - y) < (small ? 74 : t.text === String(level) ? 210 : 60))) continue;
        let angle = Math.atan2(y2 - y1, x2 - x1);
        if (angle > Math.PI / 2) angle -= Math.PI;
        if (angle < -Math.PI / 2) angle += Math.PI;
        tags.push({ x, y, angle, text: String(level) });
      }
    }
    if (drop) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = MAGENTA;
      ctx.lineWidth = small ? 1.4 : 2;
      ctx.beginPath();
      for (const [x1, y1, x2, y2] of contour(raster, 25)) {
        ctx.moveTo(x1 * step, y1 * step);
        ctx.lineTo(x2 * step, y2 * step);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.font = `${small ? 8 : 10}px "B612", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const tag of tags) {
      const v = raster.data[Math.round(tag.y / step) * nx + Math.round(tag.x / step)];
      const [r, g, b] = tint(stops, v);
      ctx.save();
      ctx.translate(tag.x, tag.y);
      ctx.rotate(tag.angle);
      ctx.fillStyle = `rgb(${r} ${g} ${b})`;
      const w = ctx.measureText(tag.text).width + 5;
      ctx.fillRect(-w / 2, -5, w, 10);
      ctx.fillStyle = INK;
      ctx.fillText(tag.text, 0, 0.5);
      ctx.restore();
    }
  }

  focusSelected() {
    if (this.view) this.placed.get(this.view.selected)?.group.focus();
  }

  private onKey(event: KeyboardEvent, key: string) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      this.onSelect(key);
      return;
    }
    const direction = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!direction) return;
    event.preventDefault();
    const next = this.nearestInDirection(key, direction[0], direction[1]);
    if (next) {
      this.onSelect(next);
      this.focusSelected();
    }
  }

  private nearestInDirection(key: string, dx: number, dy: number): string | undefined {
    const from = this.placed.get(key)!;
    let best: string | undefined;
    let bestScore = Infinity;
    for (const [other, p] of this.placed) {
      if (other === key) continue;
      const along = (p.x - from.x) * dx + (p.y - from.y) * dy;
      if (along <= 1) continue;
      const across = Math.abs((p.x - from.x) * dy) + Math.abs((p.y - from.y) * dx);
      const score = along + 3 * across;
      if (score < bestScore) {
        bestScore = score;
        best = other;
      }
    }
    return best;
  }
}
