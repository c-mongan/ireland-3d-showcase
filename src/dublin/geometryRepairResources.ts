import { InstancedMesh, type BufferGeometry, type Material, type Object3D } from "three";

/** Tile loaders cache original resources before load-model; own later additions explicitly. */
export function geometryRepairDisposer(geometries: Set<BufferGeometry>, materials: Set<Material>, groups: Object3D[]): () => void {
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    for (const group of groups) {
      group.traverse(object => { if (object instanceof InstancedMesh) object.dispose(); });
      group.removeFromParent();
    }
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    geometries.clear(); materials.clear(); groups.length = 0;
  };
}
