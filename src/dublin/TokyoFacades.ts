import * as T from "three";
import { facadeMaterial, shared, setVariant } from "./vendor/tokyo/materials.js";

type ColourAttribute = T.BufferAttribute | T.InterleavedBufferAttribute;
type FacadeRecord = { original: T.MeshStandardMaterial; generated?: T.MeshStandardMaterial; matrix: T.Matrix4; skipped?: boolean; originalColor?: ColourAttribute; generatedColor?: T.BufferAttribute };
const PALETTE = [0x9d5946, 0xb97c65, 0xb0a692, 0xd5d2c8, 0x8f5e4c];
function hash(value: string) { let h = 2166136261; for (const c of value) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
function isBuilding(p: Record<string, unknown>) { return [p.building, p.building_part].some(v => typeof v === "string" && v !== "" && v !== "no") || p.feature_kind === "building-footprint"; }

/** Adapter from tiled Irish geometry to Tokyo's MIT-licensed procedural facade shader. */
export class TokyoFacades {
  private readonly meshes = new Map<T.Mesh, FacadeRecord>();
  private readonly properties = new WeakMap<object, Map<string, Record<string, unknown> | null>>();
  private readonly materials = new Map<T.MeshStandardMaterial, T.MeshStandardMaterial>();
  private readonly materialUsers = new Map<T.MeshStandardMaterial, number>();
  private readonly albedo: T.DataArrayTexture;
  private readonly normal: T.DataArrayTexture;
  private enabled = false;
  constructor() {
    const albedo = new Uint8Array(6 * 4), normal = new Uint8Array(6 * 4);
    for (let i = 0; i < 6; i++) { albedo.set([128, 128, 128, 255], i * 4); normal.set([128, 128, 255, 255], i * 4); }
    this.albedo = new T.DataArrayTexture(albedo, 1, 1, 6); this.normal = new T.DataArrayTexture(normal, 1, 1, 6);
    this.albedo.needsUpdate = this.normal.needsUpdate = true;
    setVariant({ windows: true, abstract: false });
  }
  register(mesh: T.Mesh, matrix: T.Matrix4) {
    if (this.meshes.has(mesh)) return;
    if (!(mesh.material instanceof T.MeshStandardMaterial) || !/BRICK|Plaster|putz|GLASS_WALL|Concrete|TextureAtlas/i.test(mesh.material.name)) return;
    if (!mesh.geometry.attributes.position || !mesh.geometry.attributes.normal) return;
    this.meshes.set(mesh, { original: mesh.material, matrix });
    this.materialUsers.set(mesh.material, (this.materialUsers.get(mesh.material) ?? 0) + 1);
    if (this.enabled) this.prepare(mesh);
  }
  unregister(mesh: T.Mesh) {
    const removed = this.meshes.get(mesh); this.meshes.delete(mesh);
    if (removed) {
      this.restore(mesh, removed);
      const users = (this.materialUsers.get(removed.original) ?? 1) - 1;
      if (users === 0) {
        this.materials.get(removed.original)?.dispose(); this.materials.delete(removed.original);
        this.materialUsers.delete(removed.original);
      } else this.materialUsers.set(removed.original, users);
    }
  }
  private restore(mesh: T.Mesh, record: FacadeRecord) {
    mesh.material = record.original;
    if (record.originalColor) mesh.geometry.setAttribute("color", record.originalColor);
    else if (record.generatedColor) mesh.geometry.deleteAttribute("color");
  }
  private feature(mesh: T.Mesh, id: number): Record<string, unknown> | null {
    const metadata = mesh.userData.structuralMetadata;
    const table = mesh.userData.meshFeatures?.getFeatureInfo()?.[0]?.propertyTable;
    if (!metadata || table == null || !Number.isSafeInteger(id) || id < 0) return null;
    let cache = this.properties.get(metadata);
    if (!cache) { cache = new Map(); this.properties.set(metadata, cache); }
    const key = `${table}:${id}`;
    if (!cache.has(key)) {
      try { cache.set(key, metadata.getPropertyTableData([table], [id], [])[0] ?? null); }
      catch { cache.set(key, null); }
    }
    return cache.get(key)!;
  }
  private prepare(mesh: T.Mesh) {
    const record = this.meshes.get(mesh)!;
    if (record.skipped) return;
    if (!record.generated) {
      const geometry = mesh.geometry, pos = geometry.getAttribute("position"), normal = geometry.getAttribute("normal");
      const ids = geometry.getAttribute("_feature_id_0");
      const bounds = new Map<number, [number, number]>();
      const features = new Map<number, { building: boolean; seed: number; category: number; colour: T.Color }>();
      const point = new T.Vector3(), n = new T.Vector3();
      let hasFacade = false;
      for (let i = 0; i < pos.count; i++) {
        point.fromBufferAttribute(pos, i).applyMatrix4(record.matrix);
        n.fromBufferAttribute(normal, i).transformDirection(record.matrix);
        const id = ids?.getX(i) ?? 0, range = bounds.get(id) ?? [Infinity, -Infinity];
        range[0] = Math.min(range[0], point.y); range[1] = Math.max(range[1], point.y); bounds.set(id, range);
        if (!features.has(id)) {
          const p = this.feature(mesh, id), building = p ? isBuilding(p) : !/TextureAtlas/i.test(record.original.name);
          const seed = hash(String(p?.osm_id ?? id));
          const use = String(p?.building ?? "");
          const category = /GLASS/i.test(record.original.name) ? 5 : /retail|commercial|office|hotel/.test(use) ? 3 : 0;
          features.set(id, { building, seed, category, colour: new T.Color(PALETTE[seed % PALETTE.length]) });
        }
        hasFacade ||= features.get(id)!.building && Math.abs(n.y) < 0.35;
      }
      if (!hasFacade) { record.skipped = true; return; }
      let material = this.materials.get(record.original);
      if (!material) {
        material = facadeMaterial({ wall: { albedo: this.albedo, normal: this.normal, scales: [1, 3, 2, 1, 2, 5], details: [0, 0, 0, 0, 0, 0] } });
        material.name = "Dublin procedural facade / Tokyo";
        material.color.copy(record.original.color);
        material.side = record.original.side;
        material.map = record.original.map;
        const upstreamCompile = material.onBeforeCompile.bind(material);
        const upstreamKey = material.customProgramCacheKey.bind(material);
        material.onBeforeCompile = (shader, renderer) => {
          upstreamCompile(shader, renderer);
          // Keep source roof/ground textures in mixed atlases; generate only building walls.
          shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", "if (vBldg.z > 0.5) {\n#include <map_fragment>\n}");
        };
        material.customProgramCacheKey = () => upstreamKey() + ":dublin-source-roofs-v1";
        this.materials.set(record.original, material);
      }
      const facade = new Float32Array(pos.count * 4), building = new Float32Array(pos.count * 4);
      record.originalColor = geometry.getAttribute("color");
      const color = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const id = ids?.getX(i) ?? 0, [base, top] = bounds.get(id)!;
        point.fromBufferAttribute(pos, i).applyMatrix4(record.matrix);
        n.fromBufferAttribute(normal, i).transformDirection(record.matrix);
        const feature = features.get(id)!, wall = feature.building && Math.abs(n.y) < 0.35;
        facade.set([(Math.abs(n.x) > Math.abs(n.z) ? point.z : point.x) / 3.1, point.y - base, 3.1, (feature.seed % 4096) / 4096], i * 4);
        const layer = /BRICK/i.test(record.original.name) ? 3 : 2;
        building.set([Math.max(3, top - base), layer * 8 + feature.category, wall ? 0 : 2, 3.1], i * 4);
        const original = record.originalColor;
        color.set(wall ? feature.colour.toArray() : [original?.getX(i) ?? 1, original?.getY(i) ?? 1, original?.getZ(i) ?? 1], i * 3);
      }
      geometry.setAttribute("aFacade", new T.BufferAttribute(facade, 4));
      geometry.setAttribute("aBldg", new T.BufferAttribute(building, 4));
      geometry.setAttribute("aPhoto", new T.BufferAttribute(new Float32Array(pos.count * 2), 2));
      geometry.setAttribute("aMark", new T.BufferAttribute(new Float32Array(pos.count), 1));
      record.generatedColor = new T.BufferAttribute(color, 3);
      record.generated = material;
    }
    mesh.geometry.setAttribute("color", record.generatedColor!);
    mesh.material = record.generated;
  }
  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    for (const [mesh, record] of this.meshes) { if (enabled) this.prepare(mesh); else this.restore(mesh, record); }
  }
  setNight(amount: number, sunDirection: T.Vector3) {
    shared.uNight.value = amount; shared.uTime.value = 0;
    shared.uSunDir.value.copy(sunDirection); shared.uGlintOn.value = 0.5;
  }
  dispose() {
    // Restore originals before the tile renderer releases its own resources.
    this.setEnabled(false); this.meshes.clear();
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear(); this.materialUsers.clear(); this.albedo.dispose(); this.normal.dispose();
  }
}
