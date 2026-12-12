import { Mesh, SphereGeometry, ShaderMaterial, Color } from "three";
export function createSky(options?: { sunDisc?: number; ground?: Color }): Mesh<SphereGeometry, ShaderMaterial>;
