import { Matrix4, Vector3 } from "three";
import type { CameraView } from "../shared/types";

const A = 6378137;
const E2 = 6.6943799901413165e-3;
const RAD = Math.PI / 180;
export const DUBLIN_ORIGIN = { lon: -6.26056, lat: 53.3495, height: 0 };

export function ecef(lon: number, lat: number, height = 0): Vector3 {
  const p = lat * RAD, l = lon * RAD;
  const n = A / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
  return new Vector3((n + height) * Math.cos(p) * Math.cos(l),
    (n + height) * Math.cos(p) * Math.sin(l), (n * (1 - E2) + height) * Math.sin(p));
}

/** Local metres: x east, y up, z south. No height datum conversion is applied. */
export function localFrame(lon = DUBLIN_ORIGIN.lon, lat = DUBLIN_ORIGIN.lat): Matrix4 {
  const l = lon * RAD, p = lat * RAD;
  return new Matrix4().makeBasis(
    new Vector3(-Math.sin(l), Math.cos(l), 0),
    new Vector3(Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)),
    new Vector3(Math.sin(p) * Math.cos(l), Math.sin(p) * Math.sin(l), -Math.cos(p)),
  ).setPosition(ecef(lon, lat));
}
export const WORLD_TO_LOCAL = localFrame().invert();
export const LOCAL_TO_WORLD = WORLD_TO_LOCAL.clone().invert();
export function localPoint(lon: number, lat: number, height = 0) {
  return ecef(lon, lat, height).applyMatrix4(WORLD_TO_LOCAL);
}
export function geographic(point: Vector3): { lon: number; lat: number; height: number } {
  const v = point.clone().applyMatrix4(LOCAL_TO_WORLD);
  const r = Math.hypot(v.x, v.y);
  let p = Math.atan2(v.z, r * (1 - E2));
  for (let i = 0; i < 8; i++) {
    const n = A / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
    p = Math.atan2(v.z + E2 * n * Math.sin(p), r);
  }
  const n = A / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
  return { lon: Math.atan2(v.y, v.x) / RAD, lat: p / RAD, height: r / Math.cos(p) - n };
}
export function cameraPose(view: CameraView) {
  const heading = view.heading * RAD, pitch = view.pitch * RAD;
  const basis = localFrame(view.lon, view.lat);
  const direction = new Vector3(Math.cos(pitch) * Math.sin(heading), Math.sin(pitch), -Math.cos(pitch) * Math.cos(heading))
    .transformDirection(basis).transformDirection(WORLD_TO_LOCAL);
  const up = new Vector3(0, Math.cos(pitch), Math.sin(pitch)).applyAxisAngle(new Vector3(0, 1, 0), -heading)
    .transformDirection(basis).transformDirection(WORLD_TO_LOCAL);
  return { position: localPoint(view.lon, view.lat, view.height), direction, up };
}
export function viewFromCamera(position: Vector3, direction: Vector3): CameraView {
  const loc = geographic(position);
  const d = direction.clone().transformDirection(LOCAL_TO_WORLD).transformDirection(localFrame(loc.lon, loc.lat).invert());
  return { ...loc, heading: ((Math.atan2(d.x, -d.z) / RAD) + 360) % 360, pitch: Math.asin(Math.max(-1, Math.min(1, d.y))) / RAD };
}
