import * as T from "three";
import boundary from "./liffeyWaterBoundary.json";
import { localPoint } from "./geo";
import { LIFFEY_DISPLAY_WATER_Y } from "./liffeyWaterSurface";

type BankSegment = [T.Vector2, T.Vector2];
const mappedBanks: BankSegment[] = boundary.geometry.coordinates.flatMap(polygon => polygon.flatMap(ring =>
  ring.slice(1).map((coordinate, i) => {
    const a = localPoint(ring[i][0], ring[i][1]), b = localPoint(coordinate[0], coordinate[1]);
    return [new T.Vector2(a.x, a.z), new T.Vector2(b.x, b.z)] as BankSegment;
  })));

function onBank(point: T.Vector2, segments: BankSegment[]) {
  return segments.some(([a, b]) => {
    const dx = b.x - a.x, dz = b.y - a.y, length = dx * dx + dz * dz;
    if (length === 0) return false;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dz) / length));
    return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dz) < 0.25;
  });
}

/** Close the exposed bank edge down to water, never extrude a tile seam. */
export function createLiffeyQuaySkirt(mesh: T.Mesh, transform: T.Matrix4, banks = mappedBanks): T.Mesh | null {
  const original = mesh.userData.liffeyWaterOriginalGeometry as T.BufferGeometry | undefined;
  const vertices = mesh.userData.liffeyWaterVertexIndices as number[] | undefined;
  if (!original || !vertices) return null;
  const selected = new Set(vertices), position = original.getAttribute("position"), index = original.index;
  const edges = new Map<string, { a: T.Vector3; b: T.Vector3; count: number }>();
  const point = (i: number) => new T.Vector3().fromBufferAttribute(position, i).applyMatrix4(transform);
  const key = (p: T.Vector3) => `${p.x.toFixed(2)},${p.z.toFixed(2)}`;
  for (let offset = 0; offset < (index?.count ?? position.count); offset += 3) {
    const ids = [0, 1, 2].map(i => index ? index.getX(offset + i) : offset + i);
    if (!ids.every(i => selected.has(i))) continue;
    const points = ids.map(point);
    for (let i = 0; i < 3; i++) {
      const a = points[i], b = points[(i + 1) % 3], edgeKey = [key(a), key(b)].sort().join("|");
      const previous = edges.get(edgeKey);
      if (previous) previous.count++; else edges.set(edgeKey, { a, b, count: 1 });
    }
  }
  const positions: number[] = [];
  for (const { a, b, count } of edges.values()) {
    if (count !== 1 || Math.min(a.y, b.y) <= LIFFEY_DISPLAY_WATER_Y + 0.05) continue;
    // Original OSM shoreline is the authority. Interior tile cuts are excluded.
    if (![new T.Vector2(a.x, a.z), new T.Vector2(b.x, b.z), new T.Vector2((a.x + b.x) / 2, (a.z + b.z) / 2)].every(p => onBank(p, banks))) continue;
    const lowA = a.clone().setY(LIFFEY_DISPLAY_WATER_Y - 0.05), lowB = b.clone().setY(LIFFEY_DISPLAY_WATER_Y - 0.05);
    positions.push(...a.toArray(), ...b.toArray(), ...lowB.toArray(), ...a.toArray(), ...lowB.toArray(), ...lowA.toArray());
  }
  if (!positions.length) return null;
  const geometry = new T.BufferGeometry(); geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3)); geometry.computeVertexNormals();
  const skirt = new T.Mesh(geometry, new T.MeshStandardMaterial({ color: 0x8e9086, roughness: 1, side: T.DoubleSide }));
  skirt.name = "Mapped Liffey bank skirt"; skirt.userData.nonPickable = true;
  skirt.userData.sourceId = boundary.sourceId;
  skirt.userData.derivedFrom = "Mapped shoreline and original native bank heights; modelled vertical closure";
  return skirt;
}
