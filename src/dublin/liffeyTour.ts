import type { CameraView } from "../shared/types";
import { localPoint, viewFromCamera } from "./geo";

/**
 * Curated from the 24 October 2026 Dublin NIAH snapshot. `sourceId` is the
 * NIAH registration number; `lon`/`lat` are the matching snapshot point in
 * WGS84. Record dates are inventory date ranges, not precise construction dates.
 * Camera targets use an assumed ellipsoidal display height of 60 m, not a survey.
 * Snapshot provenance: public/data/dublin-evidence/manifest.json (architecture,
 * CC BY 4.0; sha256 042095d3defd02f294a681fe454e2c46e012e04e1b9465bca3c36afdcbd60ded).
 */
export interface LiffeyStop {
  id: string;
  title: string;
  summary: string;
  lon: number;
  lat: number;
  camera: CameraView;
  sourceUrl: string;
  sourceId: string;
  dateLabel: string;
  licence: string;
}

const NIAH = "https://www.buildingsofireland.ie/buildings-search/building";
const licence = "CC BY 4.0 · National Inventory of Architectural Heritage";
const stop = (
  id: string,
  title: string,
  summary: string,
  sourceId: string,
  lon: number,
  lat: number,
  dateLabel: string,
  slug: string,
): LiffeyStop => ({
  id,
  title,
  summary,
  lon,
  lat,
  camera: cameraLookingAt(lon, lat),
  sourceUrl: `${NIAH}/${sourceId}/${slug}`,
  sourceId,
  dateLabel,
  licence,
});

/** A short, source-linked walk downstream through the prepared city. */
export const liffeyStops: LiffeyStop[] = [
  stop(
    "ellis-quay",
    "Ellis Quay",
    "This early nineteenth-century granite quay wall stands on the Liffey’s north bank. It records the river’s long role in Dublin’s maritime and economic life.",
    "50060354",
    -6.28213479390579,
    53.3467764646614,
    "1810–1830",
    "ellis-quay-dublin-city",
  ),
  stop(
    "four-courts",
    "Four Courts",
    "James Gandon’s courthouse began as a Public Records Office. It was damaged in 1922 and rebuilt, leaving the riverfront skyline to record both its classical design and later history.",
    "50070269",
    -6.27343716321238,
    53.3460577027129,
    "1775–1935",
    "four-courts-inns-quay-dublin-7-dublin",
  ),
  stop(
    "hapenny-bridge",
    "Ha’penny Bridge",
    "Erected in 1816, this cast-iron footbridge replaced a ferry crossing. Its original toll gave the bridge its familiar name.",
    "50060550",
    -6.26309278990508,
    53.3463210108313,
    "1815–1820",
    "hapenny-bridge-liffey-bridge-dublin-co-dublin",
  ),
  stop(
    "oconnell-bridge",
    "O’Connell Bridge",
    "The present bridge replaced the earlier Carlisle Bridge. Its unusual width links the principal commercial streets on both sides of the river.",
    "50060552",
    -6.25910351966905,
    53.3472785253836,
    "1875–1880",
    "oconnell-bridge-dublin-1-dublin",
  ),
  stop(
    "custom-house",
    "The Custom House",
    "James Gandon designed this monumental riverfront custom house. Fire destroyed much of it in 1921; the Office of Public Works rebuilt it between 1926 and 1929.",
    "50010133",
    -6.25314308714327,
    53.348683434191,
    "1780–1930",
    "custom-house-custom-house-quay-beresford-place-dublin-1-co-dublin",
  ),
];

function cameraLookingAt(lon: number, lat: number): CameraView {
  const position = localPoint(lon, lat - 0.0024, 230);
  const target = localPoint(lon, lat, 60);
  return viewFromCamera(position, target.sub(position).normalize());
}

/**
 * Smoothly sample between tour camera poses. The heading follows the shortest
 * turn across 0°/360°; `t` is clamped so callers can safely pass elapsed time.
 */
export function sampleTourCamera(from: CameraView, to: CameraView, t: number): CameraView {
  const amount = Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : 0;
  const smooth = amount * amount * (3 - 2 * amount);
  const headingDelta = ((to.heading - from.heading + 540) % 360) - 180;
  return {
    lon: mix(from.lon, to.lon, smooth),
    lat: mix(from.lat, to.lat, smooth),
    height: mix(from.height, to.height, smooth),
    heading: normalizeHeading(from.heading + headingDelta * smooth),
    pitch: mix(from.pitch, to.pitch, smooth),
  };
}

function mix(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

function normalizeHeading(heading: number): number {
  return ((heading % 360) + 360) % 360;
}
