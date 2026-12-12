import * as T from "three";
import connectedWays from "./looplineSourceWays.json";
import { createLooplineTruss } from "./looplineTruss";
import { LIFFEY_DISPLAY_WATER_Y } from "./liffeyWaterSurface";

/** The six source ways that describe the Loopline viaduct at Butt Bridge. */
export const LOOPLINE_BRIDGE_SOURCE_IDS = [
  "w340514375", "w340514377", "w340514380", "w370200878", "w1278547066", "w1278547067",
] as const;

/** Matches the inspected OSM2World BridgeModule underside dimension. */
export const LOOPLINE_BRIDGE_UNDERSIDE_HEIGHT = 0.2;
const SUPPORT_SUBMERGED_ALLOWANCE = 0.25;

const SOURCE_IDS = new Set<string>(connectedWays.wayIds);
const RAIL_BED_MATERIALS = new Set(["RAILWAY", "RAIL_BALLAST"]);
type RailPoint = { x: number; y: number; z: number };
type RailTriangle = { a: RailPoint; b: RailPoint; c: RailPoint; sourceId: string };

function sourceIdFor(mesh: T.Mesh, row: number, propertyTable: number): string | null {
  const metadata = mesh.userData.structuralMetadata;
  if (!metadata || typeof metadata.getPropertyTableData !== "function") return null;
  try {
    const result = metadata.getPropertyTableData([propertyTable], [row], []);
    const data = Array.isArray(result) ? result[0] : result;
    const id = typeof data?.osm_id === "string" ? data.osm_id : null;
    return id && SOURCE_IDS.has(id) ? id : null;
  } catch {
    return null;
  }
}

function featureLookup(mesh: T.Mesh): { lookup: (row: number) => string | null; attribute: number } | null {
  const features = mesh.userData.meshFeatures;
  if (!features || typeof features.getFeatureInfo !== "function") return null;
  try {
    const set = (features.getFeatureInfo() as Array<{ attribute?: number; propertyTable?: number | null }>).find(item => Number.isInteger(item.attribute) && item.propertyTable != null);
    if (!set) return null;
    const ids = mesh.geometry.getAttribute(`_feature_id_${set.attribute}`);
    if (!ids) return null;
    const cache = new Map<number, string | null>();
    return {
      attribute: set.attribute!,
      lookup: row => {
        if (!cache.has(row)) cache.set(row, sourceIdFor(mesh, row, set.propertyTable!));
        return cache.get(row) ?? null;
      },
    };
  } catch {
    return null;
  }
}

function materialAllows(mesh: T.Mesh): boolean {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  // Overview tiles may have no material name. Feature IDs and upward triangles
  // remain the authority in that case.
  return materials.every(material => !material.name || RAIL_BED_MATERIALS.has(material.name));
}

function addTriangle(positions: number[], a: T.Vector3, b: T.Vector3, c: T.Vector3) {
  positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
}

function pointVector(point: RailPoint, yOffset = 0) {
  return new T.Vector3(point.x, point.y + yOffset, point.z);
}

function edgeKey(sourceId: string, a: RailPoint, b: RailPoint) {
  const first = `${a.x.toFixed(5)},${a.y.toFixed(5)},${a.z.toFixed(5)}`;
  const second = `${b.x.toFixed(5)},${b.y.toFixed(5)},${b.z.toFixed(5)}`;
  return `${sourceId}|${first < second ? `${first}|${second}` : `${second}|${first}`}`;
}

function edgeLength(a: RailPoint, b: RailPoint) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function createSourceStructure(triangles: RailTriangle[], sourceId: string, waterContains?: (x: number, z: number) => boolean): T.Object3D[] {
  const positions: number[] = [];
  const edges = new Map<string, [RailPoint, RailPoint]>();
  const candidates: RailPoint[] = [];
  const addBoundaryEdge = (a: RailPoint, b: RailPoint) => {
    const key = edgeKey(sourceId, a, b);
    if (edges.has(key)) edges.delete(key);
    else edges.set(key, [a, b]);
  };
  for (const triangle of triangles) {
    const bottomA = pointVector(triangle.a, -LOOPLINE_BRIDGE_UNDERSIDE_HEIGHT);
    const bottomB = pointVector(triangle.b, -LOOPLINE_BRIDGE_UNDERSIDE_HEIGHT);
    const bottomC = pointVector(triangle.c, -LOOPLINE_BRIDGE_UNDERSIDE_HEIGHT);
    // Reverse the bottom face so its normal points down.
    addTriangle(positions, bottomA, bottomC, bottomB);
    addBoundaryEdge(triangle.a, triangle.b);
    addBoundaryEdge(triangle.b, triangle.c);
    addBoundaryEdge(triangle.c, triangle.a);
    candidates.push({
      x: (triangle.a.x + triangle.b.x + triangle.c.x) / 3,
      y: (triangle.a.y + triangle.b.y + triangle.c.y) / 3,
      z: (triangle.a.z + triangle.b.z + triangle.c.z) / 3,
    });
  }
  for (const [a, b] of edges.values()) {
    const topA = pointVector(a), topB = pointVector(b);
    const bottomA = pointVector(a, -LOOPLINE_BRIDGE_UNDERSIDE_HEIGHT);
    const bottomB = pointVector(b, -LOOPLINE_BRIDGE_UNDERSIDE_HEIGHT);
    addTriangle(positions, topA, bottomB, topB);
    addTriangle(positions, topA, bottomA, bottomB);
  }
  if (!positions.length) return [];
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const deck = new T.Mesh(geometry, new T.MeshStandardMaterial({ color: 0x858a8b, roughness: 0.86, metalness: 0 }));
  deck.name = `Loopline viaduct underside and edge (${sourceId})`;
  deck.userData.sourceId = sourceId;
  deck.userData.derivedFrom = "OSM bridge=viaduct source way; OSM2World underside thickness 0.2m";
  deck.userData.nonPickable = true;
  const result: T.Object3D[] = [deck];

  const minEdge = Math.min(...triangles.flatMap(triangle => [edgeLength(triangle.a, triangle.b), edgeLength(triangle.b, triangle.c), edgeLength(triangle.c, triangle.a)]));
  const supportWidth = Math.max(0.6, Math.min(3, minEdge * 0.7));
  const supports: RailPoint[] = [];
  for (const candidate of candidates) {
    if (supports.some(previous => Math.hypot(previous.x - candidate.x, previous.z - candidate.z) < 8)) continue;
    let verified = false;
    try {
      verified = Boolean(waterContains) && [[0, 0], [-0.5, -0.25], [-0.5, 0.25], [0.5, -0.25], [0.5, 0.25]]
        .every(([x, z]) => waterContains!(candidate.x + x * supportWidth, candidate.z + z * supportWidth));
    } catch { verified = false; }
    if (verified) supports.push(candidate);
    if (supports.length >= 2) break;
  }
  for (const support of supports) {
    const bottomY = LIFFEY_DISPLAY_WATER_Y - SUPPORT_SUBMERGED_ALLOWANCE;
    const height = support.y - LOOPLINE_BRIDGE_UNDERSIDE_HEIGHT - bottomY;
    if (!(height > 0)) continue;
    const pillar = new T.Mesh(new T.BoxGeometry(supportWidth, height, supportWidth * 0.5), new T.MeshStandardMaterial({ color: 0x737879, roughness: 0.9 }));
    pillar.position.set(support.x, bottomY + height / 2, support.z);
    pillar.name = `Loopline viaduct schematic river support (${sourceId})`;
    pillar.userData.sourceId = sourceId;
    pillar.userData.derivedFrom = `OSM2World support envelope; bottom ${SUPPORT_SUBMERGED_ALLOWANCE}m below display water plane`;
    pillar.userData.nonPickable = true;
    result.push(pillar);
  }
  return result;
}

function createStructure(trianglesBySource: Map<string, RailTriangle[]>, waterContains?: (x: number, z: number) => boolean): T.Group {
  const group = new T.Group();
  group.name = "Loopline viaduct structure";
  group.userData.sourceIds = [...trianglesBySource.keys()];
  group.userData.undersideThicknessMeters = LOOPLINE_BRIDGE_UNDERSIDE_HEIGHT;
  group.userData.supportsWaterVerified = false;
  group.userData.nonPickable = true;
  const mappedTruss = waterContains && LOOPLINE_BRIDGE_SOURCE_IDS.every(id => trianglesBySource.has(id))
    ? createLooplineTruss(LOOPLINE_BRIDGE_SOURCE_IDS.flatMap(id => trianglesBySource.get(id)!), waterContains)
    : null;
  for (const [sourceId, triangles] of trianglesBySource) {
    if (mappedTruss && (LOOPLINE_BRIDGE_SOURCE_IDS as readonly string[]).includes(sourceId)) continue;
    for (const child of createSourceStructure(triangles, sourceId, mappedTruss ? undefined : waterContains)) {
    group.add(child);
    if (child.name.includes("river support")) group.userData.supportsWaterVerified = true;
    }
  }
  if (mappedTruss) {
    group.add(mappedTruss);
    group.userData.supportsWaterVerified = mappedTruss.children.some(child => child.name.includes("piers"));
  }
  return group;
}

/** Build a bounded bridge underside from native upward rail-bed triangles. */
export function addLooplineBridgeStructure(mesh: T.Mesh, meshToDublin: T.Matrix4, waterContains?: (x: number, z: number) => boolean): T.Group | null {
  if (!(mesh instanceof T.Mesh) || !mesh.geometry.getAttribute("position") || !materialAllows(mesh)) return null;
  const feature = featureLookup(mesh);
  const positions = mesh.geometry.getAttribute("position");
  const ids = feature ? mesh.geometry.getAttribute(`_feature_id_${feature.attribute}`) : null;
  if (!feature || !ids || ids.count !== positions.count) return null;
  const index = mesh.geometry.index;
  const trianglesBySource = new Map<string, RailTriangle[]>();
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
  const triangleCount = index ? index.count / 3 : positions.count / 3;
  for (let triangleIndex = 0; triangleIndex < triangleCount; triangleIndex++) {
    const ia = index ? index.getX(triangleIndex * 3) : triangleIndex * 3;
    const ib = index ? index.getX(triangleIndex * 3 + 1) : triangleIndex * 3 + 1;
    const ic = index ? index.getX(triangleIndex * 3 + 2) : triangleIndex * 3 + 2;
    const sourceId = feature.lookup(ids.getX(ia));
    if (!sourceId || sourceId !== feature.lookup(ids.getX(ib)) || sourceId !== feature.lookup(ids.getX(ic))) continue;
    a.fromBufferAttribute(positions, ia).applyMatrix4(meshToDublin);
    b.fromBufferAttribute(positions, ib).applyMatrix4(meshToDublin);
    c.fromBufferAttribute(positions, ic).applyMatrix4(meshToDublin);
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    if (normal.lengthSq() < 1e-8 || normal.y / Math.sqrt(normal.lengthSq()) <= 0.5) continue;
    const railTriangle = { a: { x: a.x, y: a.y, z: a.z }, b: { x: b.x, y: b.y, z: b.z }, c: { x: c.x, y: c.y, z: c.z }, sourceId };
    const sourceTriangles = trianglesBySource.get(sourceId) ?? [];
    sourceTriangles.push(railTriangle);
    trianglesBySource.set(sourceId, sourceTriangles);
  }
  if (!trianglesBySource.size) return null;
  return createStructure(trianglesBySource, waterContains);
}
