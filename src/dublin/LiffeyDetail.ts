import * as T from "three";
import { localPoint } from "./geo";
import { createLiffeyBridge } from "./LiffeyBridge";

export interface LiffeyFeature {
  type: "Feature";
  id?: string;
  geometry: { type: "Point"; coordinates: [number, number] } | { type: "LineString"; coordinates: [number, number][] };
  properties: { kind: "tree" | "bench" | "street_lamp" | "path" | "bridge"; tags?: Record<string, string>; osmId?: number; osmType?: string };
}
export interface LiffeyCorridorData { type: "FeatureCollection"; features: LiffeyFeature[] }
export interface LiffeyDetailDiagnostics {
  enabled: boolean;
  sourceFeatures: number;
  renderedTrees: number;
  renderedBenches: number;
  renderedLamps: number;
  renderedPaths: number;
  pathSamples: number;
  skippedUnknownSurface: number;
  skippedBridgeElevation: number;
  bridge: { sourceId: string | null; renderedSegments: number; assumedRailingHeightMeters: number };
}

const MAX_PLACEMENTS = 3000;
const MAX_PATH_SAMPLES = 10000;
const DETAIL_DISTANCE = 900;
const bounds = { west: -6.283, south: 53.344, east: -6.239, north: 53.349 };

function isInBounds(lon: number, lat: number) {
  return lon >= bounds.west && lon <= bounds.east && lat >= bounds.south && lat <= bounds.north;
}
function box(w: number, h: number, d: number, y: number) {
  return new T.BoxGeometry(w, h, d).translate(0, y, 0);
}

/** Source-positioned, schematic street detail. All vertical positions come from the loaded tile surface. */
export class LiffeyDetail {
  readonly group = new T.Group();
  private readonly meshes: T.InstancedMesh[] = [];
  private readonly diagnosticsState: LiffeyDetailDiagnostics;
  private readonly area = new T.Box3();
  private pathSamples = 0;
  private enabled = true;
  private disposed = false;

  constructor(data: LiffeyCorridorData, private readonly surfaceHeight: (x: number, z: number) => number | null) {
    this.group.name = "Liffey corridor detail";
    const points = data?.type === "FeatureCollection" && Array.isArray(data.features) ? data.features.slice(0, MAX_PLACEMENTS) : [];
    const placements = { tree: [] as T.Vector3[], bench: [] as T.Vector3[], street_lamp: [] as T.Vector3[] };
    let skippedUnknownSurface = 0;
    for (const feature of points) {
      if (feature.geometry.type !== "Point" || !["tree", "bench", "street_lamp"].includes(feature.properties.kind)) continue;
      const [lon, lat] = feature.geometry.coordinates;
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || !isInBounds(lon, lat)) continue;
      const local = localPoint(lon, lat);
      this.area.expandByPoint(new T.Vector3(local.x, 0, local.z));
      const y = surfaceHeight(local.x, local.z);
      if (!Number.isFinite(y)) { skippedUnknownSurface++; continue; }
      local.y = y!;
      placements[feature.properties.kind as keyof typeof placements].push(local);
    }
    this.addTreeInstances(placements.tree);
    this.addBenchInstances(placements.bench);
    this.addLampInstances(placements.street_lamp);
    const paths = points.filter(feature => feature.geometry.type === "LineString" && feature.properties.kind === "path");
    const renderedPaths = this.addPaths(paths);
    const skippedBridgeElevation = points.filter(feature => feature.geometry.type === "LineString" && feature.properties.kind === "bridge").length;
    const bridge = createLiffeyBridge(data, surfaceHeight);
    this.group.add(bridge);
    this.diagnosticsState = {
      bridge: bridge.userData.diagnostics,
      enabled: this.enabled, sourceFeatures: points.length,
      renderedTrees: placements.tree.length, renderedBenches: placements.bench.length,
      renderedLamps: placements.street_lamp.length, renderedPaths, pathSamples: this.pathSamples, skippedUnknownSurface, skippedBridgeElevation,
    };
    this.group.visible = this.enabled;
  }

  private addInstances(geometry: T.BufferGeometry, material: T.Material, positions: T.Vector3[], scale: number, name: string) {
    if (!positions.length) { geometry.dispose(); material.dispose(); return; }
    const mesh = new T.InstancedMesh(geometry, material, positions.length);
    mesh.name = name;
    const dummy = new T.Object3D();
    positions.forEach((position, index) => {
      dummy.position.copy(position);
      dummy.position.y += 0.015;
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.meshes.push(mesh);
    this.group.add(mesh);
  }

  private addTreeInstances(positions: T.Vector3[]) {
    this.addInstances(new T.CylinderGeometry(0.12, 0.18, 1.5, 6).translate(0, 0.75, 0), new T.MeshStandardMaterial({ color: 0x70513b }), positions, 1, "OSM tree trunks");
    this.addInstances(new T.ConeGeometry(1.05, 2.5, 7).translate(0, 2.25, 0), new T.MeshStandardMaterial({ color: 0x557a51, roughness: 1 }), positions, 1, "OSM schematic tree crowns");
  }

  private addBenchInstances(positions: T.Vector3[]) {
    this.addInstances(box(1.35, 0.12, 0.38, 0.48), new T.MeshStandardMaterial({ color: 0x8a6848 }), positions, 1, "OSM schematic bench seats");
    this.addInstances(box(0.12, 0.46, 0.3, 0.23), new T.MeshStandardMaterial({ color: 0x474b4c }), positions, 1, "OSM schematic bench legs");
  }

  private addLampInstances(positions: T.Vector3[]) {
    this.addInstances(new T.CylinderGeometry(0.045, 0.07, 4.8, 6).translate(0, 2.4, 0), new T.MeshStandardMaterial({ color: 0x41484b, metalness: 0.35, roughness: 0.65 }), positions, 1, "OSM schematic street lamps");
    this.addInstances(box(0.38, 0.08, 0.18, 4.78), new T.MeshStandardMaterial({ color: 0xd5c69a }), positions, 1, "OSM schematic lamp heads");
  }

  private addPaths(features: LiffeyFeature[]) {
    let count = 0;
    const vertices: number[] = [];
    const sampled = new Map<string, T.Vector3 | null>();
    const pointAt = (lon: number, lat: number) => {
      const key = `${lon},${lat}`;
      if (sampled.has(key)) return sampled.get(key)!;
      if (!isInBounds(lon, lat)) { sampled.set(key, null); return null; }
      const p = localPoint(lon, lat);
      const height = this.surfaceHeight(p.x, p.z);
      const result = Number.isFinite(height) ? new T.Vector3(p.x, height! + 0.035, p.z) : null;
      sampled.set(key, result);
      if (result) this.area.expandByPoint(new T.Vector3(p.x, 0, p.z));
      return result;
    };
    for (const feature of features) {
      if (this.pathSamples >= MAX_PATH_SAMPLES) break;
      if (feature.geometry.type !== "LineString") continue;
      const coordinates = feature.geometry.coordinates;
      let hasSegment = false;
      for (let i = 1; i < coordinates.length; i++) {
        const [lonA, latA] = coordinates[i - 1], [lonB, latB] = coordinates[i];
        const a = pointAt(lonA, latA), b = pointAt(lonB, latB);
        if (!a || !b) continue;
        const span = Math.hypot(b.x - a.x, b.z - a.z);
        const samples = Math.max(1, Math.ceil(span / 5));
        let previous: T.Vector3 | null = a;
        for (let sample = 1; sample <= samples; sample++) {
          if (this.pathSamples >= MAX_PATH_SAMPLES) break;
          this.pathSamples++;
          const t = sample / samples;
          const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
          const y = sample === samples ? b.y : this.surfaceHeight(x, z);
          if (!Number.isFinite(y)) { previous = null; continue; }
          const next = sample === samples ? b : new T.Vector3(x, y! + 0.035, z);
          if (previous) { vertices.push(previous.x, previous.y, previous.z, next.x, next.y, next.z); hasSegment = true; }
          previous = next;
        }
      }
      if (hasSegment) count++;
    }
    if (vertices.length) {
      const geometry = new T.BufferGeometry();
      geometry.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
      const line = new T.LineSegments(geometry, new T.LineBasicMaterial({ color: 0xb8c6b3, transparent: true, opacity: 0.78, depthWrite: false }));
      line.name = "OSM mapped path alignment";
      line.frustumCulled = false;
      this.group.add(line);
    }
    return count;
  }

  update(cameraPosition: T.Vector3) {
    if (this.disposed || !this.enabled) return;
    const visible = cameraPosition.y < DETAIL_DISTANCE && !this.area.isEmpty() && this.area.distanceToPoint(cameraPosition) < DETAIL_DISTANCE;
    this.group.visible = visible;
    this.diagnosticsState.enabled = this.enabled;
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    this.group.visible = enabled;
    this.diagnosticsState.enabled = enabled;
  }

  diagnostics(): Readonly<LiffeyDetailDiagnostics> { return { ...this.diagnosticsState }; }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.group.traverse(object => {
      if (object instanceof T.Mesh || object instanceof T.Line) {
        object.geometry.dispose();
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
      }
    });
    this.group.clear();
    this.meshes.length = 0;
  }
}
