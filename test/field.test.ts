import { describe, expect, it } from "vitest";
import { contour, sample } from "../src/field";

const slope = { cols: 4, rows: 3, values: [0, 10, 20, 30, 0, 10, 20, 30, 0, 10, 20, 30] };

describe("the field under the sensors", () => {
  it("passes through every reading", () => {
    const values = [3, 9, 1, 7, 12, 4, 8, 8, 2, 30, 5, 6];
    const raster = sample({ cols: 4, rows: 3, values }, [0, 1, 2, 3], [0, 1, 2]);
    values.forEach((v, i) => expect(raster.data[i]).toBeCloseTo(v, 4));
  });

  it("draws a contour where the surface crosses the level", () => {
    const raster = sample(slope, [1, 1.25, 1.5, 1.75, 2], [0, 1, 2]);
    const lines = contour(raster, 14);
    expect(lines).toHaveLength(2);
    for (const [x1, , x2] of lines) {
      expect(1 + x1 / 4).toBeCloseTo(1.4, 2);
      expect(1 + x2 / 4).toBeCloseTo(1.4, 2);
    }
  });

  it("draws nothing on a flat field", () => {
    expect(contour(sample({ cols: 2, rows: 2, values: [5, 5, 5, 5] }, [0, 0.5, 1], [0, 0.5, 1]), 10)).toEqual([]);
  });
});
