import type { Position } from "./data";

const SVG = "http://www.w3.org/2000/svg";

export interface MapItem {
  key: string;
  kind: "sensor" | "cleaner";
  id: number;
  position: Position;
}

export interface MapView {
  selected?: string;
  flagged: Set<string>;
  neighbours: Set<string>;
  // One colour and one short text per sensor, in id order.
  colors: string[];
  values: string[];
  // Degrees, because that's what the original's distance formula boils down to on this grid.
  reach?: number;
  label: (key: string) => string;
}

interface Placed {
  item: MapItem;
  x: number;
  y: number;
  group: SVGGElement;
  shape: SVGPathElement;
  value: SVGTextElement;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

// Largest first: when space is short, the first ones get a label.
const TOWNS: { name: string; lat: number; lon: number }[] = [
  { name: "Lyon", lat: 45.76, lon: 4.84 },
  { name: "Bordeaux", lat: 44.84, lon: -0.58 },
  { name: "Clermont-Ferrand", lat: 45.78, lon: 3.08 },
  { name: "Limoges", lat: 45.83, lon: 1.26 },
  { name: "Tours", lat: 47.39, lon: 0.69 },
  { name: "Dijon", lat: 47.32, lon: 5.04 },
  { name: "Toulouse", lat: 43.6, lon: 1.44 },
  { name: "Nantes", lat: 47.22, lon: -1.55 },
  { name: "Orléans", lat: 47.9, lon: 1.91 },
  { name: "Poitiers", lat: 46.58, lon: 0.34 },
  { name: "Bourges", lat: 47.08, lon: 2.4 },
  { name: "La Rochelle", lat: 46.16, lon: -1.15 },
  { name: "Geneva", lat: 46.2, lon: 6.15 },
  { name: "Grenoble", lat: 45.19, lon: 5.72 },
  { name: "Le Mans", lat: 48.0, lon: 0.2 },
  { name: "Besançon", lat: 47.24, lon: 6.02 },
  { name: "Montpellier", lat: 43.61, lon: 3.88 },
  { name: "Saint-Étienne", lat: 45.44, lon: 4.39 },
  { name: "Valence", lat: 44.93, lon: 4.89 },
  { name: "Aurillac", lat: 44.93, lon: 2.44 },
  { name: "Rodez", lat: 44.35, lon: 2.57 },
  { name: "Nevers", lat: 46.99, lon: 3.16 },
  { name: "Auxerre", lat: 47.8, lon: 3.57 },
  { name: "Périgueux", lat: 45.18, lon: 0.72 },
  { name: "Agen", lat: 44.2, lon: 0.62 },
  { name: "Montluçon", lat: 46.34, lon: 2.6 },
  { name: "Mâcon", lat: 46.31, lon: 4.83 },
  { name: "Angers", lat: 47.47, lon: -0.55 },
  { name: "Avignon", lat: 43.95, lon: 4.81 },
];

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

const circle = (r: number) => `M${-r} 0a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const diamond = (r: number) => `M0 ${-r}L${r} 0L0 ${r}L${-r} 0Z`;
const square = (r: number) => `M${-r} ${-r}H${r}V${r}H${-r}Z`;
const overlap = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

// A plain equirectangular projection: longitude squeezed by cos(latitude) so the grid keeps
// roughly its real shape. It's only for drawing, the analysis uses the original distance.
export class SensorMap {
  private svg: SVGSVGElement;
  private overlay!: SVGGElement;
  private placed = new Map<string, Placed>();
  private view?: MapView;
  private sizeKey = "";
  private bounds: { south: number; north: number; west: number; east: number };
  private unit = 1;
  private squeeze = 1;
  private radius = 15;
  private roving = "";

  constructor(
    private container: HTMLElement,
    private items: MapItem[],
    private onSelect: (key: string) => void,
  ) {
    const lats = items.map((i) => i.position.latitude);
    const lons = items.map((i) => i.position.longitude);
    this.bounds = {
      south: Math.min(...lats),
      north: Math.max(...lats),
      west: Math.min(...lons),
      east: Math.max(...lons),
    };
    this.svg = el("svg", { role: "group", "aria-label": "Sensor map. Use the arrow keys to move between sensors." });
    container.append(this.svg);
    new ResizeObserver(() => this.layout()).observe(container);
    this.layout();
  }

  private layout() {
    const width = Math.round(this.container.clientWidth);
    const height = Math.round(this.container.clientHeight);
    const sizeKey = `${width}x${height}`;
    if (!width || !height || sizeKey === this.sizeKey) return;
    this.sizeKey = sizeKey;
    const hadFocus = this.svg.contains(document.activeElement);

    const { south, north, west, east } = this.bounds;
    const small = width < 640;
    const edge = small ? 24 : 40;
    this.squeeze = Math.cos((((south + north) / 2) * Math.PI) / 180);
    const spanX = (east - west) * this.squeeze;
    const spanY = north - south;
    this.unit = Math.min((width - 2 * edge) / spanX, (height - 2 * edge) / spanY);
    const x = (lon: number) => width / 2 + (lon - (west + east) / 2) * this.squeeze * this.unit;
    const y = (lat: number) => height / 2 - (lat - (south + north) / 2) * this.unit;
    this.radius = small ? 8 : 15;
    const r = this.radius;

    this.svg.replaceChildren();
    this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);

    const points = this.items.map((item) => ({ x: x(item.position.longitude), y: y(item.position.latitude) }));
    this.overlay = el("g", { "aria-hidden": "true" });
    this.svg.append(this.towns(x, y, points, width, height, small), this.overlay);

    // Two sensors are 0.4 degrees apart from north to south, the tightest gap on the grid.
    const hit = Math.max(24, Math.min(44, 0.4 * this.unit)) / 2;
    this.placed.clear();
    this.items.forEach((item, i) => {
      const group = el("g", {
        class: `item ${item.kind}`,
        role: "button",
        tabindex: -1,
        transform: `translate(${points[i].x.toFixed(1)} ${points[i].y.toFixed(1)})`,
      });
      const shape = el("path", { class: "shape", d: item.kind === "cleaner" ? square(small ? 9 : 14) : circle(r) });
      const value = el("text", { y: small && item.kind === "sensor" ? 0 : 4.5 });
      if (item.kind === "cleaner") value.textContent = `C${item.id}`;
      group.append(
        el("path", { class: "hit", d: square(item.kind === "cleaner" ? Math.min(hit, 16) : hit) }),
        el("path", { class: "ring", d: item.kind === "cleaner" ? square(small ? 13 : 19) : circle(r + 6) }),
        shape,
      );
      if (!small || item.kind === "cleaner") group.append(value);
      group.addEventListener("click", () => this.onSelect(item.key));
      group.addEventListener("keydown", (event) => this.onKey(event, item.key));
      this.svg.append(group);
      this.placed.set(item.key, { item, ...points[i], group, shape, value });
    });

    if (this.view) this.update(this.view);
    if (hadFocus) this.placed.get(this.roving)?.group.focus();
  }

  // Each town takes the first position around its point that touches no sensor and no other label.
  private towns(
    x: (lon: number) => number,
    y: (lat: number) => number,
    points: { x: number; y: number }[],
    width: number,
    height: number,
    small: boolean,
  ) {
    const g = el("g", { class: "towns", "aria-hidden": "true" });
    const r = this.radius + (small ? 1 : 5);
    const taken: Box[] = points.map((p) => ({ left: p.x - r, right: p.x + r, top: p.y - r, bottom: p.y + r }));
    const measure = document.createElement("canvas").getContext("2d")!;
    measure.font = '13px "Public Sans"';
    for (const town of small ? TOWNS.slice(0, 6) : TOWNS) {
      const tx = x(town.lon);
      const ty = y(town.lat);
      const w = measure.measureText(town.name).width;
      if (small) {
        // Not enough room around the point itself: the name goes between the two closest rows.
        const row = 0.4 * this.unit;
        const middle = y(this.bounds.south) - (Math.floor((town.lat - this.bounds.south) / 0.4) + 0.5) * row;
        const text = el("text", { x: tx.toFixed(1), y: (middle + 4.5).toFixed(1), "text-anchor": "middle" });
        text.textContent = town.name;
        g.append(text);
        continue;
      }
      const spots: [number, number][] = [
        [tx + 7, ty],
        [tx - 7 - w, ty],
        [tx - w / 2, ty + 13],
        [tx - w / 2, ty - 13],
        [tx + 5, ty + 10],
        [tx + 5, ty - 10],
        [tx - 5 - w, ty + 10],
        [tx - 5 - w, ty - 10],
      ];
      const dot: Box = { left: tx - 3, right: tx + 3, top: ty - 3, bottom: ty + 3 };
      if (dot.left < 0 || dot.right > width || dot.top < 0 || dot.bottom > height) continue;
      if (taken.some((b) => overlap(b, dot))) continue;
      for (const [left, middle] of spots) {
        const box: Box = { left, right: left + w, top: middle - 6, bottom: middle + 6 };
        if (box.left < 6 || box.right > width - 6 || box.top < 6 || box.bottom > height - 6) continue;
        if (taken.some((b) => overlap(b, box))) continue;
        taken.push(box, dot);
        const text = el("text", { x: left.toFixed(1), y: (middle + 4.5).toFixed(1) });
        text.textContent = town.name;
        g.append(el("circle", { cx: tx.toFixed(1), cy: ty.toFixed(1), r: 2.5 }), text);
        break;
      }
    }
    return g;
  }

  update(view: MapView) {
    this.view = view;
    this.roving = view.selected ?? (this.placed.has(this.roving) ? this.roving : ([...view.flagged][0] ?? "s:0"));
    const r = this.radius;
    for (const [key, p] of this.placed) {
      const selected = key === view.selected;
      const flagged = view.flagged.has(key);
      p.group.classList.toggle("selected", selected);
      p.group.classList.toggle("neighbour", view.neighbours.has(key));
      p.group.classList.toggle("flagged", flagged);
      p.group.setAttribute("tabindex", key === this.roving ? "0" : "-1");
      p.group.setAttribute("aria-pressed", String(selected));
      p.group.setAttribute("aria-label", view.label(key));
      if (p.item.kind === "sensor") {
        p.shape.setAttribute("d", flagged ? diamond(r < 10 ? r * 1.2 : r * 1.35) : circle(r));
        p.shape.setAttribute("fill", view.colors[p.item.id]);
        p.value.textContent = view.values[p.item.id];
      }
    }

    this.overlay.replaceChildren();
    const from = view.selected && this.placed.get(view.selected);
    if (!from) return;
    if (view.reach) {
      this.overlay.append(
        el("ellipse", {
          class: "reach",
          cx: from.x,
          cy: from.y,
          rx: view.reach * this.unit * this.squeeze,
          ry: view.reach * this.unit,
        }),
      );
    }
    for (const key of view.neighbours) {
      const to = this.placed.get(key)!;
      this.overlay.append(el("line", { class: "link", x1: from.x, y1: from.y, x2: to.x, y2: to.y }));
    }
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
      this.placed.get(next)!.group.focus();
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
