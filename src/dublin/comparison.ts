import type { CameraView } from "../shared/types";

export const COMPARISON_SECONDS = 60;
/** Identical WGS84 camera samples in both renderers, one slow circle over the centre. */
export function comparisonView(seconds: number): CameraView {
  const angle = Math.max(0, Math.min(seconds, COMPARISON_SECONDS)) / COMPARISON_SECONDS * Math.PI * 2;
  const radius = 1600;
  return { lon: -6.26056 - Math.sin(angle) * radius / (111320 * Math.cos(53.3495 * Math.PI / 180)),
    lat: 53.3495 - Math.cos(angle) * radius / 111320,
    height: 1600, heading: angle * 180 / Math.PI % 360, pitch: -45 };
}
export function summariseFrames(intervals: number[]) {
  const valid = intervals.filter(n => Number.isFinite(n) && n > 0);
  const sorted = [...valid].sort((a, b) => a - b);
  const elapsedMs = valid.reduce((sum, n) => sum + n, 0);
  return { frames: valid.length, elapsedMs, fps: elapsedMs > 0 ? valid.length * 1000 / elapsedMs : 0,
    p95Ms: sorted.length ? sorted[Math.ceil(sorted.length * 0.95) - 1] : 0 };
}
