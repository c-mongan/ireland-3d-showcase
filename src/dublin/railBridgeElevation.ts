import { Matrix3, Matrix4, Mesh, Vector3 } from "three";
import { localPoint } from "./geo";
import source from "./looplineSourceWays.json";

const IDS = new Set(source.wayIds);
export const LOOPLINE_DISPLAY_LIFT = 5;
const northEnd = localPoint(-6.2546, 53.35125).z;
const northQuay = localPoint(-6.2546, 53.34845).z;
const southQuay = localPoint(-6.2546, 53.34735).z;
const southEnd = localPoint(-6.2546, 53.3445).z;

/** Modelled clearance: zero at the outer approaches, flat across both quays. */
export function looplineLift(z: number): { height: number; slope: number } {
  if (z <= northEnd || z >= southEnd) return { height: 0, slope: 0 };
  if (z >= northQuay && z <= southQuay) return { height: LOOPLINE_DISPLAY_LIFT, slope: 0 };
  const north = z < northQuay;
  const length = north ? northQuay - northEnd : southEnd - southQuay;
  const t = north ? (z - northEnd) / length : (southEnd - z) / length;
  return { height: LOOPLINE_DISPLAY_LIFT * t * t * (3 - 2 * t), slope: LOOPLINE_DISPLAY_LIFT * 6 * t * (1 - t) / length * (north ? 1 : -1) };
}

/** Repair the pinned native profile's 0.1 m bridge offset, including sleepers and rails. */
export function alignLooplineElevation(mesh: Mesh, meshToDublin: Matrix4): number {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  if (!materials.every(material => ["", "RAILWAY", "RAIL_BALLAST", "WOOD", "STEEL"].includes(material.name))) return 0;
  const { meshFeatures, structuralMetadata } = mesh.userData;
  if (!meshFeatures || !structuralMetadata) return 0;
  const info = meshFeatures.getFeatureInfo() as Array<{ attribute?: number; propertyTable?: number | null; nullFeatureId?: number | null; featureCount?: number }>;
  const set = info.find(item => Number.isInteger(item.attribute) && item.propertyTable != null);
  if (!set) return 0;
  const ids = mesh.geometry.getAttribute(`_feature_id_${set.attribute}`), position = mesh.geometry.getAttribute("position");
  if (!ids || !position || ids.count !== position.count) return 0;
  const rows = new Map<number, boolean>();
  const vertices: Array<{ index: number; height: number; slope: number }> = [];
  const point = new Vector3();
  for (let index = 0; index < ids.count; index++) {
    const row = ids.getX(index);
    if (!Number.isInteger(row) || row < 0 || row === set.nullFeatureId || (set.featureCount !== undefined && row >= set.featureCount)) continue;
    if (!rows.has(row)) {
      const [data] = structuralMetadata.getPropertyTableData([set.propertyTable], [row], []);
      rows.set(row, IDS.has(data?.osm_id));
    }
    if (!rows.get(row)) continue;
    point.fromBufferAttribute(position, index).applyMatrix4(meshToDublin);
    const lift = looplineLift(point.z);
    if (lift.height > 0) vertices.push({ index, ...lift });
  }
  if (!vertices.length) return 0;
  const geometry = mesh.geometry.clone(), adjusted = geometry.getAttribute("position"), normals = geometry.getAttribute("normal");
  const inverse = meshToDublin.clone().invert();
  const toWorldNormal = new Matrix3().getNormalMatrix(meshToDublin), toLocalNormal = new Matrix3().setFromMatrix4(meshToDublin).transpose();
  const normal = new Vector3();
  for (const { index, height, slope } of vertices) {
    point.fromBufferAttribute(adjusted, index).applyMatrix4(meshToDublin);
    point.y += height; point.applyMatrix4(inverse);
    adjusted.setXYZ(index, point.x, point.y, point.z);
    if (normals) {
      normal.fromBufferAttribute(normals, index).applyMatrix3(toWorldNormal);
      normal.z -= slope * normal.y;
      normal.applyMatrix3(toLocalNormal).normalize();
      normals.setXYZ(index, normal.x, normal.y, normal.z);
    }
  }
  adjusted.needsUpdate = true; if (normals) normals.needsUpdate = true;
  geometry.computeBoundingBox(); geometry.computeBoundingSphere(); mesh.geometry = geometry;
  mesh.userData.looplineDisplayClearance = "Modelled 5 m lift with smooth approach transitions; not surveyed";
  return vertices.length;
}
