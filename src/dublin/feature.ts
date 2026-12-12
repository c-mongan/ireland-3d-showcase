import { Mesh, Triangle, Vector3, type Intersection } from "three";

export interface CitySelection {
  title: string;
  lon: number;
  lat: number;
  properties: Record<string, unknown>;
}

export const MAX_CITY_LIVE_MARKERS = 200;

export function limitCityLiveMarkers(records: readonly CitySelection[]) {
  return records.slice(0, MAX_CITY_LIVE_MARKERS);
}

/** Read EXT_mesh_features and EXT_structural_metadata without changing source IDs. */
export function propertiesAt(hit: Intersection): Record<string, unknown> | null {
  if (!(hit.object instanceof Mesh) || hit.faceIndex == null || !hit.face) return null;
  const { meshFeatures, structuralMetadata } = hit.object.userData;
  if (!meshFeatures || !structuralMetadata) return null;
  const position = hit.object.geometry.getAttribute("position");
  const tri = new Triangle(...[hit.face.a, hit.face.b, hit.face.c].map(i => new Vector3().fromBufferAttribute(position, i)) as [Vector3, Vector3, Vector3]);
  const bary = tri.getBarycoord(hit.object.worldToLocal(hit.point.clone()), new Vector3());
  if (!bary) return null;
  const ids = meshFeatures.getFeatures(hit.faceIndex, bary) as Array<number | null>;
  const info = meshFeatures.getFeatureInfo() as Array<{ propertyTable: number | null }>;
  for (let i = 0; i < ids.length; i++) {
    if (ids[i] === null || info[i]?.propertyTable == null) continue;
    const [data] = structuralMetadata.getPropertyTableData([info[i].propertyTable], [ids[i]], []);
    if (data && typeof data === "object") return data;
  }
  return null;
}

export function heightDescription(properties: Record<string, unknown>): string {
  const value = properties.height_m;
  const height = typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  if (height === null) return "Height not recorded";
  const source = String(properties.height_source ?? "");
  return `${height} m · ${source.includes("levels") ? "estimated from levels" : source.includes("height-tag") ? "OSM height tag" : "modelled or inherited dimensions"}`;
}
