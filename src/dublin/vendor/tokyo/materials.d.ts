import { MeshStandardMaterial, Texture, Uniform, Color, Vector3 } from "three";
export function facadeMaterial(textures: { wall: { albedo: Texture; normal: Texture; scales: number[]; details: number[] } }): MeshStandardMaterial;
export const shared: { uNight: Uniform<number>; uTime: Uniform<number>; uSunDir: Uniform<Vector3>; uSunGlint: Uniform<Color>; uGlintOn: Uniform<number> };
export function setVariant(changes: { abstract?: boolean; windows?: boolean }): void;
