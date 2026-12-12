import { Matrix3, Matrix4, Mesh, Vector3 } from "three";

// OSM river area in the pinned 2026-10-20 extract. Do not flatten ponds/fountains
// merely because they share the same batched WATER material.
export const LIFFEY_WATER_ID = "r5736599";
// EGM2008 geoid sample at the Dublin local-frame origin (-6.26056, 53.3495).
// Zero orthometric metres is a display datum, not an observed tide level.
export const LIFFEY_DISPLAY_WATER_Y = 56.37242126464844;

/** Apply one tidal display plane in Dublin coordinates across tile/LOD boundaries. */
export function alignLiffeyWater(mesh: Mesh, meshToDublin: Matrix4): number {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  // Overview batching drops material names. Feature identity remains authoritative.
  if (!materials.every(material => material.name === "WATER" || material.name === "")) return 0;
  const { meshFeatures, structuralMetadata } = mesh.userData;
  if (!meshFeatures || !structuralMetadata) return 0;
  const info = meshFeatures.getFeatureInfo() as Array<{ attribute?: number; propertyTable?: number | null; nullFeatureId?: number | null; featureCount?: number }>;
  const set = info.find(item => Number.isInteger(item.attribute) && item.propertyTable != null);
  if (!set) return 0;
  const ids = mesh.geometry.getAttribute(`_feature_id_${set.attribute}`);
  const original = mesh.geometry.getAttribute("position");
  if (!ids || !original || ids.count !== original.count) return 0;
  const matches = new Map<number, boolean>();
  const vertices: number[] = [];
  for (let index = 0; index < ids.count; index++) {
    const row = ids.getX(index);
    if (!Number.isInteger(row) || row < 0 || row === set.nullFeatureId || (set.featureCount !== undefined && row >= set.featureCount)) continue;
    if (!matches.has(row)) {
      const [data] = structuralMetadata.getPropertyTableData([set.propertyTable], [row], []);
      matches.set(row, data?.osm_id === LIFFEY_WATER_ID);
    }
    if (matches.get(row)) vertices.push(index);
  }
  if (!vertices.length) return 0;
  mesh.userData.liffeyWaterOriginalGeometry = mesh.geometry;
  const geometry = mesh.geometry.clone();
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const inverse = meshToDublin.clone().invert();
  const localNormal = new Vector3(0, 1, 0).applyMatrix3(new Matrix3().setFromMatrix4(meshToDublin).transpose()).normalize();
  const point = new Vector3();
  for (const index of vertices) {
    point.fromBufferAttribute(position, index).applyMatrix4(meshToDublin);
    point.y = LIFFEY_DISPLAY_WATER_Y;
    point.applyMatrix4(inverse);
    position.setXYZ(index, point.x, point.y, point.z);
    normal?.setXYZ(index, localNormal.x, localNormal.y, localNormal.z);
  }
  position.needsUpdate = true;
  if (normal) normal.needsUpdate = true;
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  mesh.geometry = geometry;
  mesh.userData.liffeyWaterSurface = { sourceId: LIFFEY_WATER_ID, displayLevel: "EGM2008 zero-height display plane; not a live tide" };
  mesh.userData.liffeyWaterVertexIndices = vertices;
  return vertices.length;
}

/** Build a short-lived horizontal footprint check for supports in this loaded tile. */
export function liffeyWaterFootprint(items: Array<{ mesh: Mesh; meshToDublin: Matrix4 }>): (x: number, z: number) => boolean {
  const triangles: number[][] = [];
  const point = new Vector3();
  for (const { mesh, meshToDublin } of items) {
    const selected = mesh.userData.liffeyWaterVertexIndices as number[] | undefined;
    if (!selected) continue;
    const keep = new Set(selected), position = mesh.geometry.getAttribute("position"), index = mesh.geometry.index;
    for (let offset = 0; offset < (index?.count ?? position.count); offset += 3) {
      const indices = [0, 1, 2].map(i => index ? index.getX(offset + i) : offset + i);
      if (!indices.every(i => keep.has(i))) continue;
      const triangle = indices.flatMap(i => {
        point.fromBufferAttribute(position, i).applyMatrix4(meshToDublin);
        return [point.x, point.z];
      });
      triangles.push(triangle);
    }
  }
  return (x, z) => triangles.some(([ax, az, bx, bz, cx, cz]) => {
    const denominator = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(denominator) < 1e-8) return false;
    const a = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / denominator;
    const b = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / denominator;
    return a >= -1e-7 && b >= -1e-7 && a + b <= 1 + 1e-7;
  });
}
