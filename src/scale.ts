export interface Step {
  from: number;
  color: string;
  label: string;
}

// Shared by the four pollutants, in µg/m³.
export const READING_STEPS: Step[] = [
  { from: -Infinity, color: "#A6D6BE", label: "under 35" },
  { from: 35, color: "#F0E08C", label: "35 to 50" },
  { from: 50, color: "#F3B670", label: "50 to 65" },
  { from: 65, color: "#E48A70", label: "over 65" },
];

export const CHANGE_STEPS: Step[] = [
  { from: -Infinity, color: "#FFFFFF", label: "Smaller change" },
  { from: 25, color: "#A9CBE8", label: "Fell by 25% or more" },
];

export function colorOf(steps: Step[], value: number): string {
  let color = steps[0].color;
  for (const step of steps) if (value >= step.from) color = step.color;
  return color;
}
