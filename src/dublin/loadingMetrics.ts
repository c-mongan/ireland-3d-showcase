/**
 * Timings for the Dublin companion viewer.
 *
 * All values use the page's Performance timeline (milliseconds from the
 * navigation start). A null value means that the phase has not happened.
 * These values describe the browser load path. They do not describe a full
 * page navigation or a guaranteed frame rate.
 */
export interface CityLoadTimings {
  navigation: CityNavigationTiming;
  navigationStartMs: number;
  moduleStartMs: number;
  catalogueStartMs: number | null;
  catalogueEndMs: number | null;
  rendererStartMs: number | null;
  firstModelReadyMs: number | null;
  firstFrameSubmittedMs: number | null;
  firstVisibleMs: number | null;
  firstInteractiveFrameMs: number | null;
  readyMs: number | null;
}

/** Numeric navigation data only. URLs, referrers and headers are intentionally excluded. */
export interface CityNavigationTiming {
  type: string | null;
  startTimeMs: number | null;
  fetchStartMs: number | null;
  responseStartMs: number | null;
  responseEndMs: number | null;
  domInteractiveMs: number | null;
  domContentLoadedMs: number | null;
  loadEventEndMs: number | null;
  transferBytes: number | null;
  encodedBytes: number | null;
  decodedBytes: number | null;
}

export interface CityResourceSummary {
  sameOriginRequests: number;
  sameOriginDurationMs: number;
  scriptRequests: number;
  scriptDurationMs: number;
  scriptTransferBytes: number;
  scriptEncodedBytes: number;
}

export type CityLoadPhase = "navigation" | "module" | "catalogue" | "renderer" | "visible" | "first-interactive-frame" | "ready";
export type CityLoadMark = "catalogueStart" | "catalogueEnd" | "rendererStart" | "firstModelReady" | "firstFrameSubmitted" | "firstVisible" | "firstInteractiveFrame" | "ready";

export function nowMs(): number {
  return typeof performance === "undefined" ? 0 : performance.now();
}

export function createCityLoadTimings(moduleStartMs = nowMs()): CityLoadTimings {
  return {
    navigation: readNavigationTiming(),
    navigationStartMs: 0,
    moduleStartMs,
    catalogueStartMs: null,
    catalogueEndMs: null,
    rendererStartMs: null,
    firstModelReadyMs: null,
    firstFrameSubmittedMs: null,
    firstVisibleMs: null,
    firstInteractiveFrameMs: null,
    readyMs: null,
  };
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function readNavigationTiming(): CityNavigationTiming {
  const entry = typeof performance === "undefined"
    ? undefined
    : performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  return {
    type: entry?.type ?? null,
    startTimeMs: finiteOrNull(entry?.startTime),
    fetchStartMs: finiteOrNull(entry?.fetchStart),
    responseStartMs: finiteOrNull(entry?.responseStart),
    responseEndMs: finiteOrNull(entry?.responseEnd),
    domInteractiveMs: finiteOrNull(entry?.domInteractive),
    domContentLoadedMs: finiteOrNull(entry?.domContentLoadedEventEnd),
    loadEventEndMs: finiteOrNull(entry?.loadEventEnd),
    transferBytes: finiteOrNull(entry?.transferSize),
    encodedBytes: finiteOrNull(entry?.encodedBodySize),
    decodedBytes: finiteOrNull(entry?.decodedBodySize),
  };
}

/** Summarise browser resource timing without exposing resource URLs. */
export function summariseResourceTimings(resources: readonly PerformanceResourceTiming[]): CityResourceSummary {
  let sameOriginRequests = 0;
  let sameOriginDurationMs = 0;
  let scriptRequests = 0;
  let scriptDurationMs = 0;
  let scriptTransferBytes = 0;
  let scriptEncodedBytes = 0;
  const origin = typeof location === "undefined" ? "" : location.origin;
  for (const resource of resources) {
    if (origin && !resource.name.startsWith(`${origin}/`)) continue;
    sameOriginRequests++;
    const duration = finiteOrNull(resource.duration) ?? 0;
    sameOriginDurationMs += duration;
    let pathname = "";
    try { pathname = new URL(resource.name, origin || "http://localhost").pathname; } catch { /* Ignore malformed timing entries. */ }
    const isScript = resource.initiatorType === "script" || /\.(?:m?js)(?:$|[?#])/i.test(pathname);
    if (!isScript) continue;
    scriptRequests++;
    scriptDurationMs += duration;
    scriptTransferBytes += finiteOrNull(resource.transferSize) ?? 0;
    scriptEncodedBytes += finiteOrNull(resource.encodedBodySize) ?? 0;
  }
  return { sameOriginRequests, sameOriginDurationMs, scriptRequests, scriptDurationMs, scriptTransferBytes, scriptEncodedBytes };
}

/** Set a phase once, so retries or React development re-renders do not erase the first observation. */
export function markCityLoadPhase(timings: CityLoadTimings, phase: CityLoadMark, atMs = nowMs()): number {
  const key = `${phase}Ms` as keyof CityLoadTimings;
  if (timings[key] === null) (timings as unknown as Record<string, number | null>)[key] = atMs;
  return timings[key] as number;
}

export function cityLoadPhase(timings: CityLoadTimings): CityLoadPhase {
  if (timings.readyMs !== null) return "ready";
  if (timings.firstInteractiveFrameMs !== null) return "first-interactive-frame";
  if (timings.firstVisibleMs !== null) return "visible";
  if (timings.rendererStartMs !== null) return "renderer";
  if (timings.catalogueStartMs !== null) return "catalogue";
  return "module";
}
