// The field drawn under the sensors: a smooth surface through the readings of a regular grid.

export interface Grid {
  cols: number;
  rows: number;
  // Row by row, starting from the south-west corner.
  values: number[];
}

// Catmull-Rom weights for the four nodes around t. The curve passes through every node, so each
// sensor sits exactly on its own reading.
function weights(t: number): [number, number, number, number] {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    (-t3 + 2 * t2 - t) / 2,
    (3 * t3 - 5 * t2 + 2) / 2,
    (-3 * t3 + 4 * t2 + t) / 2,
    (t3 - t2) / 2,
  ];
}

interface Stencil {
  index: number[];
  weight: number[];
}

// Past the last node the surface carries on along the slope it had there.
function stencil(position: number, count: number): Stencil {
  const base = Math.floor(position);
  const w = weights(position - base);
  const index: number[] = [];
  const weight: number[] = [];
  const last = count - 1;
  [-1, 0, 1, 2].forEach((d, k) => {
    const node = base + d;
    if (node < 0) {
      index.push(0, 1);
      weight.push(w[k] * (1 - node), w[k] * node);
    } else if (node > last) {
      index.push(last, last - 1);
      weight.push(w[k] * (1 + node - last), w[k] * (last - node));
    } else {
      index.push(node);
      weight.push(w[k]);
    }
  });
  return { index, weight };
}

export interface Raster {
  width: number;
  height: number;
  data: Float32Array;
}

// Samples the surface at every (col, row) position given, in grid units. The two axes are
// independent, so columns are blended first and rows after.
export function sample(grid: Grid, colPositions: number[], rowPositions: number[]): Raster {
  const xs = colPositions.map((p) => stencil(p, grid.cols));
  const ys = rowPositions.map((p) => stencil(p, grid.rows));
  const width = xs.length;
  const height = ys.length;
  const blended = new Float32Array(grid.rows * width);
  for (let r = 0; r < grid.rows; r++) {
    for (let x = 0; x < width; x++) {
      const { index, weight } = xs[x];
      let v = 0;
      for (let k = 0; k < index.length; k++) v += grid.values[r * grid.cols + index[k]] * weight[k];
      blended[r * width + x] = v;
    }
  }
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const { index, weight } = ys[y];
    for (let x = 0; x < width; x++) {
      let v = 0;
      for (let k = 0; k < index.length; k++) v += blended[index[k] * width + x] * weight[k];
      data[y * width + x] = v;
    }
  }
  return { width, height, data };
}

export type Segment = [number, number, number, number];

// Marching squares: the pieces of the line where the raster crosses `level`, in raster units.
export function contour({ width, height, data }: Raster, level: number): Segment[] {
  const out: Segment[] = [];
  const cross = (a: number, b: number) => (level - a) / (b - a);
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const a = data[y * width + x];
      const b = data[y * width + x + 1];
      const c = data[(y + 1) * width + x + 1];
      const d = data[(y + 1) * width + x];
      const kind = (a >= level ? 1 : 0) | (b >= level ? 2 : 0) | (c >= level ? 4 : 0) | (d >= level ? 8 : 0);
      if (kind === 0 || kind === 15) continue;
      const points: [number, number][] = [];
      if (a >= level !== b >= level) points.push([x + cross(a, b), y]);
      if (b >= level !== c >= level) points.push([x + 1, y + cross(b, c)]);
      if (c >= level !== d >= level) points.push([x + 1 - cross(c, d), y + 1]);
      if (d >= level !== a >= level) points.push([x, y + 1 - cross(d, a)]);
      if (points.length === 2) {
        out.push([...points[0], ...points[1]]);
      } else {
        // Saddle: the middle of the cell says which corners belong together.
        const high = (a + b + c + d) / 4 >= level;
        const together = high === a >= level;
        const [top, right, bottom, left] = points;
        if (together) out.push([...top, ...right], [...bottom, ...left]);
        else out.push([...top, ...left], [...bottom, ...right]);
      }
    }
  }
  return out;
}
