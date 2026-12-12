import * as T from "three";
import outline from "./looplineBridgeOutline.json";
import { LIFFEY_DISPLAY_WATER_Y } from "./liffeyWaterSurface";
import { localPoint } from "./geo";

export const LOOPLINE_TRUSS_SOURCE_ID = "w381486237";
export const LOOPLINE_TRUSS_HEIGHT = 3;
export const LOOPLINE_TRUSS_BEAM_WIDTH = 0.18;
export const LOOPLINE_TRUSS_PANEL_LENGTH = 5;
export const LOOPLINE_TRUSS_DECK_OFFSET = 0.2;
const MAX_BEAMS = 600;
const MAX_PIERS = 2;
const MAX_TRIANGLE_DISTANCE = 15;
const SUPPORT_SUBMERGED_ALLOWANCE = 0.25;

export type RailTriangle = { a: { x: number; y: number; z: number }; b: { x: number; y: number; z: number }; c: { x: number; y: number; z: number } };
type Point = { x: number; y: number; z: number };
type SupportCandidate = Point & { crossX: number; crossZ: number; longX: number; longZ: number };
type Beam = { a: T.Vector3; b: T.Vector3 };

const sourceCoordinates = outline.coordinates as [number, number][];

function horizontalDistance(a: Point, b: Point) { return Math.hypot(a.x - b.x, a.z - b.z); }

function closestOnSegment(point: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const denominator = dx * dx + dz * dz;
  const t = denominator > 0 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / denominator)) : 0;
  return { distance: horizontalDistance(point, { x: a.x + dx * t, y: 0, z: a.z + dz * t }), y: a.y + (b.y - a.y) * t };
}

function closestTriangleHeight(point: Point, triangle: RailTriangle) {
  const { a, b, c } = triangle;
  const v0x = b.x - a.x, v0z = b.z - a.z;
  const v1x = c.x - a.x, v1z = c.z - a.z;
  const v2x = point.x - a.x, v2z = point.z - a.z;
  const denominator = v0x * v1z - v1x * v0z;
  if (Math.abs(denominator) > 1e-8) {
    const u = (v2x * v1z - v1x * v2z) / denominator;
    const v = (v0x * v2z - v2x * v0z) / denominator;
    if (u >= 0 && v >= 0 && u + v <= 1) return { distance: 0, y: a.y + u * (b.y - a.y) + v * (c.y - a.y) };
  }
  return [closestOnSegment(point, a, b), closestOnSegment(point, b, c), closestOnSegment(point, c, a)]
    .sort((left, right) => left.distance - right.distance)[0]!;
}

function sampleChain(chain: Point[], fraction: number) {
  const lengths = chain.slice(1).map((point, index) => horizontalDistance(chain[index]!, point));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  if (!(total > 0)) return chain[0]!;
  let target = Math.max(0, Math.min(1, fraction)) * total;
  for (let index = 0; index < lengths.length; index++) {
    const length = lengths[index]!;
    if (target <= length || index === lengths.length - 1) {
      const t = length > 0 ? target / length : 0;
      const a = chain[index]!, b = chain[index + 1]!;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
    }
    target -= length;
  }
  return chain.at(-1)!;
}

function addBeam(beams: Beam[], a: T.Vector3, b: T.Vector3) {
  if (beams.length >= MAX_BEAMS || a.distanceTo(b) < 0.05) return;
  beams.push({ a, b });
}

function addTriangle(positions: number[], a: T.Vector3, b: T.Vector3, c: T.Vector3) {
  positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
}

function createBeamMesh(beams: Beam[], sourceId: string) {
  if (!beams.length) return null;
  const mesh = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshStandardMaterial({ color: 0x394148, roughness: 0.75, metalness: 0.35 }), beams.length);
  mesh.name = "Loopline mapped truss beams";
  mesh.userData.sourceId = sourceId;
  mesh.userData.nonPickable = true;
  const helper = new T.Object3D();
  const xAxis = new T.Vector3(1, 0, 0);
  beams.forEach((beam, index) => {
    const direction = beam.b.clone().sub(beam.a);
    const length = direction.length();
    helper.position.copy(beam.a).add(beam.b).multiplyScalar(0.5);
    helper.quaternion.setFromUnitVectors(xAxis, direction.normalize());
    helper.scale.set(length, LOOPLINE_TRUSS_BEAM_WIDTH, LOOPLINE_TRUSS_BEAM_WIDTH);
    helper.updateMatrix();
    mesh.setMatrixAt(index, helper.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

function createPiers(candidates: SupportCandidate[], width: number, waterContains: (x: number, z: number) => boolean, sourceId: string) {
  const pierWidth = Math.max(0.4, width * 0.7);
  const pierDepth = Math.min(2.5, width * 0.5);
  const verified = candidates.filter(candidate => {
    const halfWidth = pierWidth / 2, halfDepth = pierDepth / 2;
    try {
      return [[-halfWidth, -halfDepth], [-halfWidth, halfDepth], [halfWidth, -halfDepth], [halfWidth, halfDepth]]
        .every(([cross, along]) => waterContains(
          candidate.x + candidate.crossX * cross + candidate.longX * along,
          candidate.z + candidate.crossZ * cross + candidate.longZ * along,
        ));
    } catch { return false; }
  }).slice(0, MAX_PIERS);
  const bottom = LIFFEY_DISPLAY_WATER_Y - SUPPORT_SUBMERGED_ALLOWANCE;
  const valid = verified.filter(candidate => candidate.y - bottom > 0);
  if (!valid.length) return null;
  const mesh = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshStandardMaterial({ color: 0x626b6c, roughness: 0.9 }), valid.length);
  mesh.name = "Loopline mapped masonry piers";
  mesh.userData.sourceId = sourceId;
  mesh.userData.nonPickable = true;
  mesh.userData.derivedFrom = "Mapped truss outline; display-water support envelope";
  const helper = new T.Object3D();
  valid.forEach((candidate, index) => {
    const top = candidate.y - LOOPLINE_TRUSS_DECK_OFFSET;
    const height = top - bottom;
    if (!(height > 0)) return;
    helper.position.set(candidate.x, bottom + height / 2, candidate.z);
    helper.scale.set(pierWidth, height, pierDepth);
    helper.updateMatrix();
    mesh.setMatrixAt(index, helper.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

function createDeckMesh(points: Point[], sourceId: string) {
  const positions: number[] = [];
  const top = points.map(point => new T.Vector3(point.x, point.y - LOOPLINE_TRUSS_DECK_OFFSET, point.z));
  const bottom = top.map(point => point.clone().add(new T.Vector3(0, -LOOPLINE_TRUSS_DECK_OFFSET, 0)));
  const outline2d = points.map(point => new T.Vector2(point.x, point.z));
  for (const face of T.ShapeUtils.triangulateShape(outline2d, [])) {
    let [a, b, c] = face;
    // ShapeUtils triangulates in XY; our footprint uses XZ, which reverses up.
    if (top[b]!.clone().sub(top[a]!).cross(top[c]!.clone().sub(top[a]!)).y < 0) [b, c] = [c, b];
    addTriangle(positions, top[a]!, top[b]!, top[c]!);
    addTriangle(positions, bottom[a]!, bottom[c]!, bottom[b]!);
  }
  for (let index = 0; index < points.length; index++) {
    const next = (index + 1) % points.length;
    if (T.ShapeUtils.isClockWise(outline2d)) {
      addTriangle(positions, top[index]!, bottom[next]!, top[next]!);
      addTriangle(positions, top[index]!, bottom[index]!, bottom[next]!);
    } else {
      addTriangle(positions, top[index]!, top[next]!, bottom[next]!);
      addTriangle(positions, top[index]!, bottom[next]!, bottom[index]!);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const deck = new T.Mesh(geometry, new T.MeshStandardMaterial({ color: 0x777f81, roughness: 0.88, metalness: 0.08 }));
  deck.name = "Loopline mapped full deck";
  deck.userData.sourceId = sourceId;
  deck.userData.nonPickable = true;
  deck.userData.derivedFrom = "Mapped OSM outline; native sampled rail heights; 0.2m top and 0.2m underside";
  return deck;
}

/** Build the mapped Loopline truss from native rail heights. */
export function createLooplineTruss(triangles: readonly RailTriangle[], waterContains: (x: number, z: number) => boolean): T.Group | null {
  if (!Array.isArray(triangles) || triangles.length === 0 || typeof waterContains !== "function") return null;
  const outlinePoints: Point[] = sourceCoordinates.slice(0, -1).map(([lon, lat]) => localPoint(lon, lat));
  if (outlinePoints.length < 4) return null;
  const heights = outlinePoints.map(point => {
    let best: { distance: number; y: number } | null = null;
    for (const triangle of triangles) {
      const candidate = closestTriangleHeight(point, triangle);
      if (!best || candidate.distance < best.distance) best = candidate;
    }
    return best && best.distance <= MAX_TRIANGLE_DISTANCE ? best.y : null;
  });
  if (heights.some(height => height == null)) return null;
  outlinePoints.forEach((point, index) => { point.y = heights[index]!; });

  // The mapped polygon has south and north caps plus two longitudinal sides.
  const chainA = outlinePoints.slice(2, 9);
  const chainB = [...outlinePoints.slice(9), outlinePoints[0]!].reverse();
  if (chainA.length < 2 || chainB.length < 2) return null;
  const beams: Beam[] = [];
  for (const chain of [chainA, chainB]) {
    for (let index = 0; index < chain.length - 1; index++) {
      const a = chain[index]!, b = chain[index + 1]!;
      const panels = Math.max(1, Math.ceil(horizontalDistance(a, b) / LOOPLINE_TRUSS_PANEL_LENGTH));
      for (let panel = 0; panel < panels; panel++) {
        const start = sampleChain([a, b], panel / panels), end = sampleChain([a, b], (panel + 1) / panels);
        const lowerA = new T.Vector3(start.x, start.y, start.z), lowerB = new T.Vector3(end.x, end.y, end.z);
        const upperA = lowerA.clone().add(new T.Vector3(0, LOOPLINE_TRUSS_HEIGHT, 0));
        const upperB = lowerB.clone().add(new T.Vector3(0, LOOPLINE_TRUSS_HEIGHT, 0));
        addBeam(beams, lowerA, lowerB); addBeam(beams, upperA, upperB); addBeam(beams, lowerA, upperA);
        if (panel === panels - 1) addBeam(beams, lowerB, upperB);
        addBeam(beams, panel % 2 === 0 ? lowerA : upperA, panel % 2 === 0 ? upperB : lowerB);
      }
    }
  }
  const beamMesh = createBeamMesh(beams, LOOPLINE_TRUSS_SOURCE_ID);
  if (!beamMesh) return null;
  const group = new T.Group();
  group.name = "Loopline mapped truss";
  group.add(createDeckMesh(outlinePoints, LOOPLINE_TRUSS_SOURCE_ID));
  group.add(beamMesh);
  const width = Math.max(horizontalDistance(sampleChain(chainA, 0.5), sampleChain(chainB, 0.5)), 0.1);
  const waterFractions: number[] = [];
  for (let step = 0; step <= 20; step++) {
    const fraction = step / 20;
    const left = sampleChain(chainA, fraction), right = sampleChain(chainB, fraction);
    const center = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2, z: (left.z + right.z) / 2 };
    try { if (waterContains(center.x, center.z)) waterFractions.push(fraction); } catch { /* skip unverified sample */ }
  }
  if (waterFractions.length) {
    const min = Math.min(...waterFractions), max = Math.max(...waterFractions);
    const candidates: SupportCandidate[] = [min + (max - min) / 3, min + 2 * (max - min) / 3].map(fraction => {
      const left = sampleChain(chainA, fraction), right = sampleChain(chainB, fraction);
      const before = sampleChain(chainA, Math.max(0, fraction - 0.01));
      const after = sampleChain(chainA, Math.min(1, fraction + 0.01));
      const longLength = Math.max(0.001, Math.hypot(after.x - before.x, after.z - before.z));
      const crossLength = Math.max(0.001, Math.hypot(right.x - left.x, right.z - left.z));
      return {
        x: (left.x + right.x) / 2, y: (left.y + right.y) / 2, z: (left.z + right.z) / 2,
        crossX: (right.x - left.x) / crossLength, crossZ: (right.z - left.z) / crossLength,
        longX: (after.x - before.x) / longLength, longZ: (after.z - before.z) / longLength,
      };
    });
    const piers = createPiers(candidates, width, waterContains, LOOPLINE_TRUSS_SOURCE_ID);
    if (piers) group.add(piers);
  }
  group.userData.sourceId = LOOPLINE_TRUSS_SOURCE_ID;
  group.userData.derivedFrom = "OpenStreetMap bridge outline; native rail heights; explicitly modelled 3m truss and 0.18m beams";
  group.userData.nonPickable = true;
  group.userData.assumptions = { trussHeightMeters: LOOPLINE_TRUSS_HEIGHT, beamWidthMeters: LOOPLINE_TRUSS_BEAM_WIDTH, panelLengthMeters: LOOPLINE_TRUSS_PANEL_LENGTH, mappedOutlinePoints: outlinePoints.length };
  return group;
}
