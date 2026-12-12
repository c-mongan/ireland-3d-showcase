import { Source, Texture, TextureLoader, Mesh, Object3D, type BufferAttribute } from "three";
import { TilesRenderer } from "3d-tiles-renderer/three";
import { LRUCache, DEFAULT_LRU_CACHE } from "3d-tiles-renderer/core";
import type { Tile } from "3d-tiles-renderer/core";
import type { GLTF, GLTFLoaderPlugin, GLTFParser } from "three/addons/loaders/GLTFLoader.js";

/** Share texture sources, not mutable materials. Three.js reference-counts GPU allocations by Source. */
export function sharedTexturePlugin() {
  const sources = new Map<string, WeakRef<Source>>();
  return (parser: GLTFParser): GLTFLoaderPlugin => {
    // TilesRenderer closes a tile's ImageBitmaps even if another tile shares
    // the Source. HTML images stay valid until all owners release them.
    // ImageLoader cannot send custom headers. Keep the original loader and
    // independent sources for that path instead of changing authentication.
    const shareImages = Object.keys(parser.options.requestHeader ?? {}).length === 0;
    if (shareImages) {
      parser.textureLoader = new TextureLoader(parser.options.manager)
        .setCrossOrigin(parser.options.crossOrigin);
    }
    return {
      name: "IRELAND_shared_image_sources",
      afterRoot: async (_gltf: GLTF) => {
        if (!shareImages) return;
        for (const [object, association] of parser.associations) {
          if (!(object instanceof Texture) || association.textures == null) continue;
          const texture = parser.json.textures[association.textures];
          const image = parser.json.images[texture.source];
          if (!image?.uri || image.uri.startsWith("data:")) continue;
          const key = new URL(image.uri, parser.options.path).href;
          const shared = sources.get(key)?.deref();
          if (shared) object.source = shared;
          else sources.set(key, new WeakRef(object.source));
        }
      },
    };
  };
}

export function sceneBytes(scene: Object3D, buffers: Set<ArrayBufferLike>, images: Set<Source>): number {
  let bytes = 0;
  const add = (array: { buffer: ArrayBufferLike } | undefined) => { if (array && !buffers.has(array.buffer)) { buffers.add(array.buffer); bytes += array.buffer.byteLength; } };
  scene.traverse(object => {
    if (!(object instanceof Mesh)) return;
    for (const attribute of Object.values(object.geometry.attributes) as BufferAttribute[]) add(attribute.array);
    add(object.geometry.index?.array);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      for (const value of Object.values(material)) {
        if (!(value instanceof Texture) || images.has(value.source)) continue;
        images.add(value.source);
        const image = value.source.data as { width?: number; height?: number } | undefined;
        if (image?.width && image.height) bytes += image.width * image.height * 4 * (value.generateMipmaps ? 4 / 3 : 1);
      }
    }
  });
  return bytes;
}

/** Account shared allocations once across tiles, and transfer their cost when an owner unloads. */
export class CityTilesRenderer extends TilesRenderer {
  private readonly models = new Map<Tile, Object3D>();
  constructor(url: string) {
    super(url);
    this.lruCache = new LRUCache();
    this.lruCache.unloadPriorityCallback = DEFAULT_LRU_CACHE.unloadPriorityCallback;
    this.addEventListener("dispose-model", ({ tile }) => { this.models.delete(tile); this.recount(); });
  }
  private recount() {
    const buffers = new Set<ArrayBufferLike>(), images = new Set<Source>();
    for (const [tile, model] of this.models) this.lruCache.setMemoryUsage(tile, sceneBytes(model, buffers, images));
  }
  refreshAllocation() { this.recount(); }
  calculateBytesUsed(tile: Tile, scene?: Object3D) {
    if (scene) this.models.set(tile, scene);
    this.recount();
    return this.lruCache.getMemoryUsage(tile);
  }
}
