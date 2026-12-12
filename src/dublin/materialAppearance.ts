import * as T from "three";
import { installDublinWaterShader } from "./waterMaterial";

export type SourceMaterial = Pick<T.MeshStandardMaterial, "emissiveIntensity" | "map" | "roughness" | "metalness"> & { color: T.Color; emissive: T.Color };

/** A GLTF material can belong to several meshes. Capture its source state once. */
export function rememberMaterial(states: Map<T.MeshStandardMaterial, SourceMaterial>, material: T.MeshStandardMaterial) {
  if (!states.has(material)) states.set(material, {
    color: material.color.clone(), emissive: material.emissive.clone(),
    emissiveIntensity: material.emissiveIntensity, map: material.map,
    roughness: material.roughness, metalness: material.metalness,
  });
}

export function applyMaterialAppearance(material: T.MeshStandardMaterial, source: SourceMaterial,
  look: "day" | "dusk" | "night" | "model", corridor: boolean) {
  const previousMap = material.map;
  if (material.name === "WATER") installDublinWaterShader(material);
  material.color.copy(source.color);
  material.emissive.copy(source.emissive);
  material.emissiveIntensity = source.emissiveIntensity;
  material.map = look === "model" ? null : source.map;
  material.roughness = source.roughness; material.metalness = source.metalness;
  if (corridor && look !== "model" && material.name === "WATER") {
    material.map = null;
    material.color.set(look === "night" ? 0x183740 : look === "dusk" ? 0x42636b : 0x38656c);
    material.roughness = 0.28; material.metalness = 0.15;
  }
  // Uniform-only changes do not need a shader-program refresh.
  if (previousMap !== material.map) material.needsUpdate = true;
}
