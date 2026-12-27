import { METRIC_BY_ID, type MetricId } from "../../../shared/players.ts";

// How a player metric is written, everywhere it appears. What each one means is in the
// catalog (shared/players.ts).

/** Metrics where the sign carries the meaning: above or below what was expected. */
const SIGNED = new Set<MetricId>(["ryoe", "ryoePerCarry", "yacOverExpected", "airYardsToSticks"]);

export function formatMetric(id: MetricId, v: number): string {
  const m = METRIC_BY_ID[id];
  const withSign = (digits: number) => {
    const text = Math.abs(v).toFixed(digits);
    return `${Number(text) === 0 ? "" : v < 0 ? "−" : "+"}${text}`;
  };
  if (m.unit === "fraction") return `${(v * 100).toFixed(1)}%`;
  if (m.unit === "points") return withSign(m.decimals);
  if (m.unit === "epa") return withSign(Math.min(2, m.decimals)); // a third decimal of EPA is noise
  if (SIGNED.has(id)) return withSign(m.decimals);
  if (m.unit === "seconds") return `${v.toFixed(m.decimals)} s`;
  if (m.decimals === 0) return v < 0 ? `−${Math.abs(v).toLocaleString("en-US")}` : v.toLocaleString("en-US");
  return v < 0 ? `−${Math.abs(v).toFixed(m.decimals)}` : v.toFixed(m.decimals);
}
