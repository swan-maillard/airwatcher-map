import type { Pollutant } from "./data";

// HTML, for the subscripts.
export const POLLUTANT_NAMES: Record<Pollutant, string> = {
  O3: "Ozone",
  SO2: "SO<sub>2</sub>",
  NO2: "NO<sub>2</sub>",
  PM10: "PM10",
};

export const FULL_NAMES: Record<Pollutant, string> = {
  O3: "Ozone",
  SO2: "Sulphur dioxide",
  NO2: "Nitrogen dioxide",
  PM10: "Particles (PM10)",
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function longDate(date: string, withYear = true): string {
  const [year, month, day] = date.slice(0, 10).split("-").map(Number);
  return `${day} ${MONTHS[month - 1]}${withYear ? ` ${year}` : ""}`;
}

export const one = (x: number) => x.toFixed(1);

const WORDS = ["two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const inWords = (n: number) => WORDS[n - 2] ?? String(n);

export function list(items: (string | number)[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

// A drop of 93 is a change of −93.
export function change(drop: number): string {
  if (drop === 0) return "0";
  return drop > 0 ? `−${drop}` : `+${-drop}`;
}
