import * as T from "three";
import { localPoint } from "./geo";
import type { LiffeyCorridorData, LiffeyFeature } from "./LiffeyDetail";

export const LIFFEY_BRIDGE_ID = 808122953;
export const LIFFEY_BRIDGE_RAIL_HEIGHT = 1.1;
const BALUSTER_SPACING = 1;
const WHITE = 0xf2f0e8;

type Placement = { position: T.Vector3; quaternion: T.Quaternion; scale: T.Vector3 };

function isBridgeWay(feature: LiffeyFeature) {
  return feature.geometry.type === "LineString" && feature.properties.osmType === "way" &&
    feature.properties.osmId === LIFFEY_BRIDGE_ID && feature.properties.tags?.name === "Ha'penny Bridge";
}

function meshFromPlacements(group: T.Group, name: string, geometry: T.BufferGeometry, placements: Placement[]) {
  if (!placements.length) { geometry.dispose(); return 0; }
  const mesh = new T.InstancedMesh(geometry, new T.MeshStandardMaterial({ color: WHITE, roughness: 0.78 }), placements.length);
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  const helper = new T.Object3D();
  placements.forEach(({ position, quaternion, scale }, index) => {
    helper.position.copy(position);
    helper.quaternion.copy(quaternion);
    helper.scale.copy(scale);
    helper.updateMatrix();
    mesh.setMatrixAt(index, helper.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  group.add(mesh);
  return placements.length;
}

/** Build schematic Ha'penny railings above source-sampled deck positions. */
export function createLiffeyBridge(data: LiffeyCorridorData, surfaceHeight: (x: number, z: number) => number | null): T.Group {
  const group = new T.Group();
  group.name = "Ha'penny Bridge railing detail";
  const feature = data?.type === "FeatureCollection" ? data.features.find(isBridgeWay) : undefined;
  const width = feature?.properties.tags?.width;
  const widthMeters = typeof width === "string" && /^\d+(?:\.\d+)?$/.test(width) ? Number(width) : NaN;
  const halfWidth = widthMeters / 2;
  const balusters: Placement[] = [];
  const rails: Placement[] = [];
  let renderedSegments = 0;
  let skippedSegmentsWithoutDeckHeight = 0;

  if (feature && Number.isFinite(widthMeters) && widthMeters > 0) {
    const coordinates = feature.geometry.type === "LineString" ? feature.geometry.coordinates : [];
    const points = coordinates.map(([lon, lat]) => {
      const position = localPoint(lon, lat);
      const height = surfaceHeight(position.x, position.z);
      return Number.isFinite(height) ? new T.Vector3(position.x, height!, position.z) : null;
    });
    const postGeometry = new T.BoxGeometry(0.055, LIFFEY_BRIDGE_RAIL_HEIGHT, 0.055).translate(0, LIFFEY_BRIDGE_RAIL_HEIGHT / 2, 0);
    const railGeometry = new T.BoxGeometry(1, 0.07, 0.07);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (!a || !b) { skippedSegmentsWithoutDeckHeight++; continue; }
      const dx = b.x - a.x, dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 0.1) continue;
      const nx = -dz / length, nz = dx / length;
      const balustersPerSide = Math.ceil(length / BALUSTER_SPACING) + 1;
      for (const side of [-1, 1]) {
        const ox = nx * halfWidth * side, oz = nz * halfWidth * side;
        for (let j = 0; j < balustersPerSide; j++) {
          const t = Math.min(j * BALUSTER_SPACING / length, 1);
          balusters.push({
            position: new T.Vector3(a.x + dx * t + ox, a.y + (b.y - a.y) * t, a.z + dz * t + oz),
            quaternion: new T.Quaternion(), scale: new T.Vector3(1, 1, 1),
          });
        }
        const railStart = new T.Vector3(a.x + ox, a.y + LIFFEY_BRIDGE_RAIL_HEIGHT, a.z + oz);
        const railEnd = new T.Vector3(b.x + ox, b.y + LIFFEY_BRIDGE_RAIL_HEIGHT, b.z + oz);
        const direction = railEnd.clone().sub(railStart);
        const railLength = direction.length();
        rails.push({
          position: railStart.add(railEnd).multiplyScalar(0.5),
          quaternion: new T.Quaternion().setFromUnitVectors(new T.Vector3(1, 0, 0), direction.normalize()),
          scale: new T.Vector3(railLength, 1, 1),
        });
      }
      renderedSegments++;
    }
    meshFromPlacements(group, "Ha'penny railing balusters", postGeometry, balusters);
    meshFromPlacements(group, "Ha'penny top rails", railGeometry, rails);
  }

  group.userData.diagnostics = {
    sourceId: feature ? `way/${LIFFEY_BRIDGE_ID}` : null,
    renderedSegments,
    balusterInstances: balusters.length,
    railInstances: rails.length,
    widthMeters: Number.isFinite(widthMeters) && widthMeters > 0 ? widthMeters : null,
    assumedRailingHeightMeters: LIFFEY_BRIDGE_RAIL_HEIGHT,
    materialColor: "off-white",
    skippedSegmentsWithoutDeckHeight,
  };
  return group;
}
