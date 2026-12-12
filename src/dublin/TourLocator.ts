import { Vector3, type PerspectiveCamera } from "three";
import { localPoint } from "./geo";
import type { LiffeyStop } from "./liffeyTour";

/** A small display offset above model geometry; never an inventory measurement. */
export function locatorPoint(lon: number, lat: number, modelHeight: (x: number, z: number) => number | null) {
  const point = localPoint(lon, lat);
  const height = modelHeight(point.x, point.z);
  if (height === null || !Number.isFinite(height)) return null;
  point.y = height + 2;
  return point;
}

export function projectLocator(point: Vector3, camera: PerspectiveCamera, width: number, height: number) {
  if (width <= 0 || height <= 0 || point.clone().applyMatrix4(camera.matrixWorldInverse).z >= -camera.near) return null;
  const projected = point.clone().project(camera);
  if (![projected.x, projected.y, projected.z].every(Number.isFinite) || projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) return null;
  return { x: (projected.x + 1) * width / 2, y: (1 - projected.y) * height / 2 };
}

/** A keyboard-accessible inventory locator. It does not alter source geometry. */
type InventoryLocation = { title: string; lon: number; lat: number; sourceId?: string };

export class TourLocator<T extends InventoryLocation = LiffeyStop> {
  private readonly button = document.createElement("button");
  private readonly name = document.createElement("strong");
  private readonly caption = document.createElement("small");
  private point: Vector3 | null = null;
  private stop: T | null = null;
  private transform = "";
  private lastSurfaceCheck = -Infinity;

  constructor(host: HTMLElement, onSelect: (stop: T) => void, private modelHeight: (x: number, z: number) => number | null, private captionText = "NIAH inventory point") {
    this.button.className = "dublin-tour-locator";
    this.button.type = "button";
    this.caption.textContent = this.captionText;
    this.button.append(this.name, this.caption);
    this.button.hidden = true;
    this.button.addEventListener("click", () => { if (this.stop) onSelect(this.stop); });
    host.append(this.button);
  }

  setStop(stop: T | null) {
    this.stop = stop;
    this.point = null; this.lastSurfaceCheck = -Infinity;
    this.button.hidden = true;
    if (!stop) return;
    this.name.textContent = stop.title;
    this.button.setAttribute("aria-label", `Inspect ${stop.title}, ${this.captionText}`);
    this.button.title = "Inventory location on the model surface. Display height is not an inventory measurement.";
    this.button.dataset.sourceId = stop.sourceId ?? "";
  }

  update(camera: PerspectiveCamera, width: number, height: number, now: number) {
    if (this.stop && now - this.lastSurfaceCheck >= 500) {
      this.lastSurfaceCheck = now;
      this.point = locatorPoint(this.stop.lon, this.stop.lat, this.modelHeight);
    }
    const position = this.point && projectLocator(this.point, camera, width, height);
    this.button.hidden = !position;
    if (!position) return;
    const transform = `translate(${position.x.toFixed(1)}px, ${(position.y - 18).toFixed(1)}px) translate(-50%, -100%)`;
    if (transform !== this.transform) { this.button.style.transform = transform; this.transform = transform; }
  }

  dispose() { this.button.remove(); this.stop = null; this.point = null; }
}
