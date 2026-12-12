import { applyMaterialAppearance, rememberMaterial, type SourceMaterial } from "./materialAppearance";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { TilesRenderer } from "3d-tiles-renderer/three";
import { GLTFExtensionsPlugin } from "3d-tiles-renderer/three/plugins";
import type { CameraView, SceneManifest } from "../shared/types";
import { cameraPose, geographic, localPoint, viewFromCamera, WORLD_TO_LOCAL } from "./geo";
import { comparisonView, summariseFrames, COMPARISON_SECONDS } from "./comparison";
import { limitCityLiveMarkers, propertiesAt, type CitySelection } from "./feature";
import { CityTilesRenderer, sharedTexturePlugin } from "./sharedTextures";
import { EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode } from "postprocessing";
import { createSky } from "./vendor/tokyo/sky.js";
import { FogEffect } from "./vendor/tokyo/fog.js";
import { TokyoFacades } from "./TokyoFacades";
import { sampleTourCamera, type LiffeyStop } from "./liffeyTour";
import { TourLocator } from "./TourLocator";
import { sceneErrorTarget } from "./detailPolicy";
import { alignLiffeyWater, liffeyWaterFootprint } from "./liffeyWaterSurface";
import { addLooplineBridgeStructure } from "./railBridgeStructure";
import { alignLooplineElevation } from "./railBridgeElevation";
import { geometryRepairDisposer } from "./geometryRepairResources";
import { createLiffeyQuaySkirt } from "./liffeyQuaySkirt";
import { LiffeyDetail, type LiffeyCorridorData, type LiffeyDetailDiagnostics } from "./LiffeyDetail";
import { updateDublinWater } from "./waterMaterial";
import { createCityLoadTimings, markCityLoadPhase, summariseResourceTimings, type CityLoadTimings, type CityResourceSummary } from "./loadingMetrics";

export type CityLook = "day" | "dusk" | "night" | "model";
export interface CityStats {
  renderer: string; detailErrorTarget: number; loadedModels: number; visibleTiles: number; drawCalls: number; triangles: number;
  geometries: number; textures: number; tileBytes: number; errors: number;
  firstContentMs: number | null; camera: CameraView; canvas: [number, number]; pixelRatio: number;
  benchmark: ReturnType<typeof summariseFrames> & { status: "idle" | "running" | "complete" | "paused" };
  transfer: { networkBytes: number; encodedBodyBytes: number; requests: number };
  resourceTiming: CityResourceSummary;
  corridor: LiffeyDetailDiagnostics | null;
  loading: { progress: number; downloading: boolean; parsing: boolean; recentAssets: string[]; bounds: number[]; rootState: unknown; contentStates: unknown[] };
  timings: CityLoadTimings;
}
type Callbacks = { onStats: (stats: CityStats) => void; onSelect: (selection: CitySelection) => void; onError: (message: string, recovery?: "retry" | "reload") => void; onNavigate?: () => void };

export class DublinScene {
  private readonly renderer: T.WebGLRenderer;
  private readonly scene = new T.Scene();
  private readonly camera = new T.PerspectiveCamera(60, 1, 1, 20000);
  private readonly controls: OrbitControls;
  private readonly tourLocator: TourLocator;
  private readonly discoveryLocator: TourLocator<CitySelection>;
  private readonly tiles: TilesRenderer;
  private readonly aborter = new AbortController();
  private readonly sun = new T.DirectionalLight(0xffebcd, 3.2);
  private readonly sunOffset = new T.Vector3();
  private readonly waterSun = new T.Vector3();
  private readonly hemisphere = new T.HemisphereLight(0xcde7ff, 0x64705a, 1.8);
  private readonly markers = new T.Group();
  private readonly liveMarkers = new T.Group();
  private readonly sky = createSky();
  private readonly facades = new TokyoFacades();
  private readonly composer: EffectComposer;
  private readonly bloom = new BloomEffect({ intensity: 0.25, luminanceThreshold: 1.2, mipmapBlur: true });
  private readonly fog: FogEffect;
  private effects = true;
  private readonly pmrem: T.PMREMGenerator;
  private readonly environment: T.WebGLRenderTarget;
  private readonly resize: ResizeObserver;
  private readonly reduced = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly materialState = new Map<T.MeshStandardMaterial, SourceMaterial>();
  private frame = 0;
  private active = true;
  private look: CityLook = "day";
  private windows = false;
  private orbiting = false;
  private flight: { from: CameraView; to: CameraView; elapsed: number; duration: number; resolve: (arrived: boolean) => void } | null = null;
  private benchmarkStatus: CityStats["benchmark"]["status"] = "idle";
  private intervals: number[] = [];
  private elapsed = 0;
  private lastTime = 0;
  private lastReport = 0;
  private loaded = 0;
  private geometryRepairs = new Map<T.Object3D, () => void>();
  private errors = 0;
  private firstContentMs: number | null = null;
  private readonly startTime = performance.now();
  private readonly timings: CityLoadTimings;
  private paintMetricPending = false;
  private pointerDown = { x: 0, y: 0 };
  private readonly gpu: string;
  private readonly mobile: boolean;
  private corridorData: LiffeyCorridorData | null = null;
  private corridorDetail: LiffeyDetail | null = null;
  private corridorEnabled = true;
  private corridorStarted = false;
  private corridorDirty = false;
  private lastCorridorBuild = 0;
  private readonly surfaceSamples = new Map<string, { x: number; z: number; height?: number | null }>();
  private surfaceQueue: Array<{ x: number; z: number; height?: number | null }> = [];


  constructor(private host: HTMLElement, manifest: SceneManifest, view: CameraView, private cb: Callbacks, loadTimings?: CityLoadTimings) {
    this.timings = loadTimings ?? createCityLoadTimings(this.startTime);
    markCityLoadPhase(this.timings, "rendererStart", this.startTime);
    performance.setResourceTimingBufferSize(20000);
    const mobile = this.mobile = matchMedia("(max-width: 700px)").matches;
    this.renderer = new T.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.25 : 1.5));
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer.toneMapping = T.NoToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = !mobile;
    this.renderer.shadowMap.type = T.PCFSoftShadowMap;
    this.renderer.info.autoReset = false;
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute("aria-label", "Dublin 3D city. Drag to orbit, right-drag to pan, scroll to zoom. Arrow keys move. Plus and minus zoom.");
    host.append(this.renderer.domElement);
    this.tourLocator = new TourLocator(host, stop => { this.stop(); this.cb.onSelect({ title: stop.title, lon: stop.lon, lat: stop.lat, properties: { REG_NO: stop.sourceId, WEBSITE_LINK: stop.sourceUrl, source: "National Inventory of Architectural Heritage", licence: stop.licence } }); }, this.locatorHeight);
    this.discoveryLocator = new TourLocator<CitySelection>(host, record => { this.stop(); this.cb.onSelect(record); }, this.locatorHeight, "Public inventory point");
    const gl = this.renderer.getContext();
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    this.gpu = debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    this.pmrem = new T.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environment = this.pmrem.fromScene(room, 0.04);
    room.dispose();
    this.scene.environment = this.environment.texture;
    this.sky.scale.setScalar(15000); this.scene.add(this.sky);
    this.fog = new FogEffect(this.camera);
    this.fog.uniforms.get("uDensity")!.value = 0.000035;
    this.fog.uniforms.get("uGround")!.value = 55;
    this.composer = new EffectComposer(this.renderer, { frameBufferType: T.HalfFloatType });
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new EffectPass(this.camera, this.fog, this.bloom, new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC })));
    this.scene.add(this.hemisphere, this.sun, this.sun.target, this.markers, this.liveMarkers);
    this.sun.castShadow = !mobile && view.height < 1550;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 6000;
    this.sun.shadow.camera.left = this.sun.shadow.camera.bottom = -1800;
    this.sun.shadow.camera.right = this.sun.shadow.camera.top = 1800;
    this.sun.shadow.normalBias = 0.8;
    this.sun.shadow.bias = -0.0001;
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.reduced.matches;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 15;
    this.controls.maxDistance = 13000;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.addEventListener("start", this.stop);
    this.tiles = new CityTilesRenderer(new URL(manifest.tilesetUrl, document.baseURI).href);
    // Keep the logical GLB URL for the loader and relative texture paths.
    this.tiles.registerPlugin({
      name: "PackedCity",
      fetchData(url: string, options: RequestInit) {
        if (!url.endsWith(".glb")) return null;
        return fetch(url + ".bin", options).then(response => {
          if (!response.ok || !response.body) throw new Error("Missing geometry");
          return new Response(response.body.pipeThrough(new DecompressionStream("gzip")));
        });
      }
    });
    this.tiles.registerPlugin(new GLTFExtensionsPlugin({ meshoptDecoder: MeshoptDecoder, autoDispose: false, plugins: [sharedTexturePlugin()] }));
    this.tiles.fetchOptions = { signal: this.aborter.signal, credentials: "omit" };
    this.tiles.group.matrix.copy(WORLD_TO_LOCAL);
    this.tiles.group.matrixAutoUpdate = false;
    // The local-frame transform is static. Set its world matrix once; updating
    // it with `force = true` every frame walks and recomputes every streamed mesh.
    this.tiles.group.updateMatrixWorld(true);
    this.tiles.setCamera(this.camera);
    this.tiles.errorTarget = mobile ? 20 : 16;
    this.tiles.loadAncestors = false;
    this.tiles.loadSiblings = false;
    this.tiles.lruCache.minBytesSize = (mobile ? 256 : 384) * 1024 ** 2;
    this.tiles.lruCache.maxBytesSize = (mobile ? 384 : 512) * 1024 ** 2;
    this.tiles.lruCache.minSize = 0;
    this.tiles.lruCache.maxSize = 1024;
    this.tiles.downloadQueue.maxJobsPerOrigin = 4;
    this.tiles.parseQueue.maxJobs = 1;
    this.tiles.addEventListener("load-model", ({ scene }) => {
      if (!this.active) return;
      // Parsing and texture loading have completed; GPU upload can still follow.
      markCityLoadPhase(this.timings, "firstModelReady");
      this.loaded++;
      // Retry points whose ground was absent before this tile arrived.
      for (const [key, sample] of this.surfaceSamples) if (sample.height === null) this.surfaceSamples.delete(key);
      this.corridorDirty = true;
      scene.updateMatrixWorld(true);
      // NASA parents active-but-hidden scenes to the group without adding them to children.
      const inLocalFrame = scene.parent === this.tiles.group;
      const repairNativeProfile = manifest.id === "dublin-core" && manifest.version === "2026-10-24-atlas-city-ground-routing-v6";
      const nativeMeshes: Array<{ mesh: T.Mesh; meshToDublin: T.Matrix4 }> = [];
      const addedGeometries = new Set<T.BufferGeometry>(), addedMaterials = new Set<T.Material>(), addedGroups: T.Object3D[] = [];
      scene.traverse(object => {
        if (!(object instanceof T.Mesh)) return;
        const meshToDublin = inLocalFrame ? object.matrixWorld.clone() : WORLD_TO_LOCAL.clone().multiply(object.matrixWorld);
        nativeMeshes.push({ mesh: object, meshToDublin });
        if (repairNativeProfile) {
          const original = object.geometry;
          alignLiffeyWater(object, meshToDublin);
          const water = object.geometry;
          alignLooplineElevation(object, meshToDublin);
          if (water !== original && water !== object.geometry) water.dispose();
          if (object.geometry !== original) addedGeometries.add(object.geometry);
        }
        object.castShadow = true; object.receiveShadow = true;
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          if (!(material instanceof T.MeshStandardMaterial)) continue;
          rememberMaterial(this.materialState, material);
          this.applyMaterial(material);
        }
        this.facades.register(object, inLocalFrame ? object.matrixWorld.clone() : WORLD_TO_LOCAL.clone().multiply(object.matrixWorld));
      });
      const waterContains = liffeyWaterFootprint(nativeMeshes);
      for (const { mesh, meshToDublin } of nativeMeshes) {
        if (!repairNativeProfile) continue;
        for (const structure of [createLiffeyQuaySkirt(mesh, meshToDublin), addLooplineBridgeStructure(mesh, meshToDublin, waterContains)]) {
        if (!structure) continue;
        structure.matrix.copy(meshToDublin).invert();
        structure.matrixAutoUpdate = false;
        structure.traverse(object => { if (object instanceof T.Mesh) {
          addedGeometries.add(object.geometry);
          object.castShadow = true; object.receiveShadow = true;
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
            addedMaterials.add(material);
            if (material instanceof T.MeshStandardMaterial) { rememberMaterial(this.materialState, material); this.applyMaterial(material); }
          }
        } });
        mesh.add(structure);
        structure.updateMatrixWorld(true);
        addedGroups.push(structure);
        }
      }
      this.geometryRepairs.set(scene, geometryRepairDisposer(addedGeometries, addedMaterials, addedGroups));
      (this.tiles as CityTilesRenderer).refreshAllocation();
    });
    this.tiles.addEventListener("dispose-model", ({ scene }) => {
      this.loaded--;
      scene.traverse(object => {
        if (object instanceof T.Mesh) {
          this.facades.unregister(object);
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) this.materialState.delete(material as T.MeshStandardMaterial);
        }
      });
      this.geometryRepairs.get(scene)?.();
      this.geometryRepairs.delete(scene);
    });
    this.tiles.addEventListener("load-error", () => {
      if (!this.active) return;
      this.errors++;
      this.cb.onError("A city tile could not load. Loaded tiles remain available. Use Retry tiles.");
    });
    this.scene.add(this.tiles.group);
    this.setView(view);
    this.setLook("day");
    this.resize = new ResizeObserver(this.resizeView);
    this.resize.observe(host);
    this.resizeView();
    this.renderer.domElement.addEventListener("pointerdown", this.onDown);
    this.renderer.domElement.addEventListener("pointerup", this.onPick);
    this.renderer.domElement.addEventListener("keydown", this.onKey);
    this.renderer.domElement.addEventListener("webglcontextlost", this.onContextLost);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.reduced.addEventListener("change", this.onMotion);
    this.frame = requestAnimationFrame(this.render);
  }

  private resizeView = () => {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.fov = this.camera.aspect > 1 ? T.MathUtils.radToDeg(2 * Math.atan(Math.tan(Math.PI / 6) / this.camera.aspect)) : 60;
    this.camera.updateProjectionMatrix();
    this.tiles.setResolutionFromRenderer(this.camera, this.renderer);
    this.composer.setSize(w, h);
  };
  private onContextLost = (event: Event) => {
    event.preventDefault(); this.stop(); this.active = false;
    cancelAnimationFrame(this.frame); this.aborter.abort(); this.controls.enabled = false;
    this.renderer.domElement.tabIndex = -1; this.renderer.domElement.style.pointerEvents = "none";
    this.tourLocator.setStop(null); this.discoveryLocator.setStop(null);
    this.cb.onError("The graphics context was lost. Reload the viewer to restore this scene.", "reload");
  };
  private onMotion = () => { this.controls.enableDamping = !this.reduced.matches; if (this.reduced.matches) this.stop(); };
  private onVisibility = () => {
    this.lastTime = 0;
    if (document.hidden) {
      cancelAnimationFrame(this.frame);
      if (this.benchmarkStatus === "running") this.benchmarkStatus = "paused";
      this.stop();
    } else if (this.active) this.frame = requestAnimationFrame(this.render);
  };
  private onDown = (e: PointerEvent) => { this.stop(); this.pointerDown = { x: e.clientX, y: e.clientY }; };
  private onPick = (e: PointerEvent) => {
    if (e.button !== 0 || Math.hypot(e.clientX - this.pointerDown.x, e.clientY - this.pointerDown.y) > 5) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ray = new T.Raycaster();
    ray.setFromCamera(new T.Vector2((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1), this.camera);
    const hits = ray.intersectObjects([this.tiles.group, this.markers, this.liveMarkers], true);
    const hit = hits.find(item => item.object.visible && !item.object.userData.nonPickable);
    if (!hit) return;
    const loc = geographic(hit.point);
    const marker = hit.instanceId == null ? undefined : (hit.object.userData.records as CitySelection[] | undefined)?.[hit.instanceId];
    if (marker) { this.cb.onSelect(marker); return; }
    try {
      const properties = propertiesAt(hit) ?? {};
      const title = [properties.name, properties.name_ga, properties.name_en].find(v => typeof v === "string" && v.trim()) as string | undefined;
      this.cb.onSelect({ title: title || (properties.building ? "OSM building" : "Selected location"), ...loc, properties });
    } catch {
      this.cb.onSelect({ title: "Selected location", ...loc, properties: { metadata_status: "Feature metadata unavailable" } });
    }
  };
  private onKey = (e: KeyboardEvent) => {
    if (!this.active) return;
    const step = e.shiftKey ? 250 : 75;
    const delta = new T.Vector3();
    if (e.key === "ArrowUp") delta.z = -step;
    else if (e.key === "ArrowDown") delta.z = step;
    else if (e.key === "ArrowLeft") delta.x = -step;
    else if (e.key === "ArrowRight") delta.x = step;
    else if (e.key === "+" || e.key === "=") { this.camera.position.lerp(this.controls.target, 0.15); }
    else if (e.key === "-") { this.camera.position.add(this.camera.position.clone().sub(this.controls.target).multiplyScalar(0.15)); }
    else return;
    e.preventDefault(); this.stop();
    this.camera.position.add(delta); this.controls.target.add(delta); this.controls.update();
  };
  private applyMaterial(material: T.MeshStandardMaterial) {
    const original = this.materialState.get(material);
    if (!original) return;
    applyMaterialAppearance(material, original, this.look, this.corridorEnabled);
  }
  setDiscoveryPoint(record: CitySelection | null) { this.discoveryLocator.setStop(record); }
  setLook(look: CityLook) {
    this.look = look;
    const colors = { day: 0xc6dce6, dusk: 0x616d8b, night: 0x111b2e, model: 0xadc3ce };
    this.scene.background = new T.Color(colors[look]);
    // Effects use the height-integrated Tokyo fog pass. Keep built-in linear fog
    // only as the lightweight fallback when post-processing is turned off.
    this.scene.fog = this.effects ? null : new T.Fog(colors[look], 5000, 14000);
    this.fog.uniforms.get("uColor")!.value.copy(this.scene.background);
    this.sun.intensity = look === "night" ? 0.18 : look === "dusk" ? 1.8 : 3.2;
    this.hemisphere.intensity = look === "night" ? 0.65 : look === "dusk" ? 0.85 : 1.0;
    this.sun.color.set(look === "dusk" ? 0xffa276 : look === "night" ? 0x8dafff : 0xffefd8);
    this.renderer.toneMappingExposure = look === "night" ? 0.85 : 1.05;
    this.scene.environmentIntensity = look === "night" ? 0.15 : 0.35;
    this.sky.material.uniforms.uNight.value = look === "night" ? 1 : look === "dusk" ? 0.55 : 0;
    this.sky.material.uniforms.uCloudCover.value = look === "night" ? 0.1 : look === "dusk" ? 0.42 : 0.30;
    this.facades.setNight(look === "night" ? 1 : look === "dusk" ? 0.6 : 0, new T.Vector3(-1600, 3000, 1800).normalize());
    this.facades.setEnabled(this.windows && look !== "model");
    for (const material of this.materialState.keys()) this.applyMaterial(material);
  }
  setWindows(value: boolean) { this.windows = value; this.setLook(this.look); (this.tiles as CityTilesRenderer).refreshAllocation(); }
  setEffects(value: boolean) {
    this.effects = value;
    this.scene.fog = value ? null : new T.Fog(this.scene.background as T.Color, 5000, 14000);
  }
  setView(view: CameraView) {
    // Keep CPU camera state restorable from a shared link even during graphics recovery.
    this.stop();
    this.applyView(view);
  }
  private applyView(view: CameraView) {
    const pose = cameraPose(view);
    this.camera.position.copy(pose.position); this.camera.up.set(0, 1, 0);
    // Intersect the viewing ray with a local 55 m ellipsoidal-height reference for orbiting only.
    const range = Math.max(30, (pose.position.y - 55) / Math.max(0.05, -pose.direction.y));
    this.controls.target.copy(pose.position).addScaledVector(pose.direction, range);
    this.camera.lookAt(this.controls.target); this.controls.update();
  }
  setTourStop(stop: LiffeyStop | null) { this.tourLocator.setStop(stop); }
  getView() { return viewFromCamera(this.camera.position, this.camera.getWorldDirection(new T.Vector3())); }
  private cancelMotion() {
    this.orbiting = false;
    if (this.benchmarkStatus === "running") this.benchmarkStatus = "paused";
    const flight = this.flight; this.flight = null; flight?.resolve(false);
  }
  stop = () => { this.cancelMotion(); this.cb.onNavigate?.(); };
  /** A tour owns one flight. Manual navigation, replacement and teardown revoke it. */
  flyTo(view: CameraView, durationMs = 2400): Promise<boolean> {
    if (!this.active) return Promise.resolve(false);
    this.cancelMotion();
    if (this.reduced.matches || durationMs <= 0) { this.applyView(view); return Promise.resolve(true); }
    return new Promise(resolve => { this.flight = { from: this.getView(), to: view, elapsed: 0, duration: durationMs, resolve }; });
  }
  get reducedMotion() { return this.reduced.matches; }
  orbit() { if (!this.active) return false; const wasOrbiting = this.orbiting; this.stop(); if (!this.reduced.matches) this.orbiting = !wasOrbiting; return this.orbiting; }
  benchmark() {
    if (!this.active) return;
    if (this.reduced.matches) { this.cb.onError("The comparison flight is disabled by your reduced-motion setting. Static views remain available."); return; }
    this.intervals = []; this.elapsed = 0; this.lastTime = 0; this.orbiting = false;
    this.setView(comparisonView(0)); this.benchmarkStatus = "running";
  }
  private loadCorridor() {
    if (this.corridorStarted || this.corridorData) return;
    this.corridorStarted = true;
    fetch("./scene/corridor.geojson", { signal: this.aborter.signal }).then(async response => {
      if (!response.ok) throw new Error("Liffey street detail is unavailable. The city model still works.");
      const data = await response.json();
      if (data?.type !== "FeatureCollection" || !Array.isArray(data.features) || data.features.length > 5000) throw new Error("The Liffey detail snapshot is invalid.");
      if (!this.active) return;
      this.corridorData = data; this.corridorDirty = true;
    }).catch(cause => {
      this.corridorStarted = false;
      if (this.active && !this.aborter.signal.aborted) this.cb.onError(cause.message);
    });
  }
  setCorridor(enabled: boolean) {
    this.corridorEnabled = enabled; this.corridorDetail?.setEnabled(enabled);
    if (enabled) {
      this.corridorDirty = true;
      if (this.tiles.visibleTiles.size > 0) this.loadCorridor();
    }
    for (const material of this.materialState.keys()) this.applyMaterial(material);
  }
  private requestSurface = (x: number, z: number): number | null => {
    const key = `${x.toFixed(2)},${z.toFixed(2)}`;
    let sample = this.surfaceSamples.get(key);
    if (!sample && this.surfaceSamples.size < 12000) {
      sample = { x, z }; this.surfaceSamples.set(key, sample); this.surfaceQueue.push(sample);
    }
    return sample?.height ?? null;
  };
  private updateCorridor(now: number) {
    this.corridorDetail?.update(this.camera.position);
    if (!this.corridorEnabled || !this.corridorData || !this.tiles.visibleTiles.size || this.benchmarkStatus === "running" || this.flight) return;
    // Bound raycasts per frame; never build the whole corridor synchronously during a camera move.
    for (let i = 0; i < 4 && this.surfaceQueue.length; i++) {
      const sample = this.surfaceQueue.shift()!;
      sample.height = this.surfaceHeight(sample.x, sample.z); this.corridorDirty = true;
    }
    if (this.corridorDirty && now - this.lastCorridorBuild > 1500 && !this.flight) {
      this.lastCorridorBuild = now; this.corridorDirty = false;
      if (this.corridorDetail) { this.scene.remove(this.corridorDetail.group); this.corridorDetail.dispose(); }
      this.corridorDetail = new LiffeyDetail(this.corridorData, this.requestSurface);
      this.scene.add(this.corridorDetail.group);
    }
    this.corridorDetail?.update(this.camera.position);
  }
  private locatorHeight = (x: number, z: number): number | null => {
    const ray = new T.Raycaster(new T.Vector3(x, 250, z), new T.Vector3(0, -1, 0), 0, 260);
    const hit = ray.intersectObject(this.tiles.group, true).find(item => item.object instanceof T.Mesh);
    return hit && Number.isFinite(hit.point.y) ? hit.point.y : null;
  };
  /** Sample streamed mesh surfaces, never the 55 m orbit reference or the Copernicus image. */
  private surfaceHeight = (x: number, z: number): number | null => {
    const ray = new T.Raycaster(new T.Vector3(x, 250, z), new T.Vector3(0, -1, 0), 0, 260);
    const hits = ray.intersectObject(this.tiles.group, true);
    for (const hit of hits) {
      if (!(hit.object instanceof T.Mesh) || !hit.face) continue;
      const properties = propertiesAt(hit);
      if (properties?.building || properties?.building_part || properties?.natural === "tree") return null;
      const material = Array.isArray(hit.object.material) ? hit.object.material[hit.face.materialIndex] : hit.object.material;
      if (!material || !/asphalt|paving|concrete|gravel|ground|grass|sand|road|stone|wood/i.test(material.name)) return null;
      const normal = hit.face.normal.clone().applyNormalMatrix(new T.Matrix3().getNormalMatrix(hit.object.matrixWorld));
      if (normal.y < 0.8 || hit.point.y < 0 || hit.point.y > 110) return null;
      return hit.point.y;
    }
    return null;
  };
  retry() { this.tiles.resetFailedTiles(); this.errors = 0; if (this.corridorEnabled && !this.corridorData) this.loadCorridor(); }
  setEvidence(records: CitySelection[]) {
    for (const child of [...this.markers.children]) { const mesh = child as T.Mesh; mesh.geometry.dispose(); (mesh.material as T.Material).dispose(); this.markers.remove(child); }
    if (!records.length) return;
    const markers = new T.InstancedMesh(new T.SphereGeometry(8, 8, 6), new T.MeshBasicMaterial({ color: 0xffbe73, depthTest: false }), records.length);
    const matrix = new T.Matrix4();
    records.forEach((record, i) => { matrix.makeTranslation(localPoint(record.lon, record.lat, 110)); markers.setMatrixAt(i, matrix); });
    markers.instanceMatrix.needsUpdate = true; markers.renderOrder = 3;
    markers.userData.records = records; markers.computeBoundingSphere(); this.markers.add(markers);
  }
  setLiveMarkers(records: CitySelection[]) {
    for (const child of [...this.liveMarkers.children]) {
      const mesh = child as T.Mesh; mesh.geometry.dispose(); (mesh.material as T.Material).dispose(); this.liveMarkers.remove(child);
    }
    const visible = limitCityLiveMarkers(records);
    if (!visible.length) return;
    const markers = new T.InstancedMesh(
      new T.SphereGeometry(6, 8, 6),
      new T.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, depthTest: false }),
      visible.length,
    );
    const matrix = new T.Matrix4();
    const colors: Record<string, number> = { bikes: 0x42a86c, trains: 0x4c86d8 };
    visible.forEach((record, i) => {
      matrix.makeTranslation(localPoint(record.lon, record.lat, 110));
      markers.setMatrixAt(i, matrix);
      const kind = String(record.properties.live_kind ?? "");
      markers.setColorAt(i, new T.Color(colors[kind] ?? 0xffbe73));
    });
    markers.instanceMatrix.needsUpdate = true;
    if (markers.instanceColor) markers.instanceColor.needsUpdate = true;
    markers.renderOrder = 3;
    markers.userData.records = visible;
    markers.computeBoundingSphere();
    this.liveMarkers.add(markers);
  }
  /**
   * Record timings after browser paint boundaries. The first callback observes
   * the submitted visible frame after one paint; the second observes the
   * first frame in which the camera controls can be used.
   */
  private schedulePaintMetrics(hasVisible: boolean) {
    if (!hasVisible || this.paintMetricPending || (this.timings.firstVisibleMs !== null && this.timings.firstInteractiveFrameMs !== null)) return;
    this.paintMetricPending = true;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!this.active) { this.paintMetricPending = false; return; }
      const paintedAt = performance.now();
      markCityLoadPhase(this.timings, "firstVisible", paintedAt);
      requestAnimationFrame(() => {
        if (this.active) {
          markCityLoadPhase(this.timings, "firstInteractiveFrame");
          if (this.timings.firstVisibleMs !== null && this.timings.firstInteractiveFrameMs !== null && this.tiles.loadProgress >= 1 && !this.tiles.downloadQueue.running && !this.tiles.parseQueue.running && !this.tiles.processNodeQueue.running) {
            markCityLoadPhase(this.timings, "ready");
          }
        }
        this.paintMetricPending = false;
      });
    }));
  }
  private render = (now: number) => {
    if (!this.active || document.hidden) return;
    const delta = this.lastTime ? now - this.lastTime : 0;
    this.lastTime = now;
    if (this.benchmarkStatus === "running") {
      if (delta > 0) { this.intervals.push(delta); this.elapsed += delta / 1000; }
      const view = comparisonView(this.elapsed), pose = cameraPose(view);
      this.camera.position.copy(pose.position); this.camera.up.copy(pose.up);
      this.camera.lookAt(pose.position.clone().add(pose.direction));
      if (this.elapsed >= COMPARISON_SECONDS) {
        this.benchmarkStatus = "complete";
        this.controls.target.copy(this.camera.position).addScaledVector(pose.direction, 2200);
      }
    } else if (this.flight) {
      const flight = this.flight;
      flight.elapsed += Math.min(delta, 100);
      this.applyView(sampleTourCamera(flight.from, flight.to, flight.elapsed / flight.duration));
      if (flight.elapsed >= flight.duration) { this.flight = null; flight.resolve(true); }
    } else {
      if (this.orbiting) this.camera.position.sub(this.controls.target).applyAxisAngle(new T.Vector3(0, 1, 0), Math.min(delta / 1000, 0.1) * 0.12).add(this.controls.target);
      this.controls.update();
    }
    this.sun.target.position.copy(this.controls.target);
    this.sunOffset.set(-1600, this.look === "dusk" ? 1100 : 3000, 1800);
    this.sun.position.copy(this.controls.target).add(this.sunOffset);
    // Shadow detail belongs to close views. The 55 m display reference is not a ground measurement.
    // This applies to normal navigation as well as the comparison route.
    this.sun.castShadow = this.renderer.shadowMap.enabled && this.camera.position.y - 55 < 1500;
    this.camera.updateMatrixWorld();
    this.tiles.errorTarget = sceneErrorTarget(this.camera.position.distanceTo(this.controls.target), this.mobile, this.tiles.errorTarget);
    this.tiles.update();
    this.tourLocator.update(this.camera, this.host.clientWidth, this.host.clientHeight, now);
    this.discoveryLocator.update(this.camera, this.host.clientWidth, this.host.clientHeight, now);
    this.updateCorridor(now);
    this.sky.position.copy(this.camera.position);
    this.sky.material.uniforms.uSunDir.value.copy(this.sun.position).sub(this.sun.target.position).normalize();
    this.sky.material.uniforms.uTime.value = this.reduced.matches || this.benchmarkStatus === "running" ? 0 : now / 1000;
    updateDublinWater(
      this.reduced.matches || this.benchmarkStatus === "running" ? 0 : now / 1000,
      this.waterSun.subVectors(this.sun.position, this.sun.target.position),
      this.scene.background as T.Color,
      this.look === "night" ? 0.02 : this.look === "dusk" ? 0.18 : 0.28,
      this.corridorEnabled && this.look !== "model",
    );
    this.renderer.info.reset();
    if (this.effects) {
      this.renderer.toneMapping = T.NoToneMapping;
      this.composer.render(Math.min(delta / 1000, 0.1));
    } else {
      this.renderer.toneMapping = T.ACESFilmicToneMapping;
      this.renderer.render(this.scene, this.camera);
    }
    const hasVisible = this.tiles.visibleTiles.size > 0;
    if (hasVisible) markCityLoadPhase(this.timings, "firstFrameSubmitted");
    // Preserve the original renderer-relative measure for baseline comparison.
    // The painted-frame measure is timings.firstVisibleMs above.
    if (this.firstContentMs === null && hasVisible) this.firstContentMs = now - this.startTime;
    if (hasVisible && this.corridorEnabled && !this.corridorStarted && !this.corridorData) this.loadCorridor();
    this.schedulePaintMetrics(hasVisible);
    if (this.timings.firstVisibleMs !== null && this.timings.firstInteractiveFrameMs !== null && this.tiles.loadProgress >= 1 && !this.tiles.downloadQueue.running && !this.tiles.parseQueue.running && !this.tiles.processNodeQueue.running) {
      markCityLoadPhase(this.timings, "ready", now);
    }
    if (now - this.lastReport > 1000) {
      this.lastReport = now;
      const resources = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter(r => r.name.startsWith(location.origin + "/"));
      let tileBytes = 0;
      const contentStates: unknown[] = [];
      this.tiles.traverse((tile: object) => { tileBytes += this.tiles.lruCache.getMemoryUsage(tile) || 0; const t = tile as { content?: { uri: string }; traversal: unknown }; if (t.content && contentStates.length < 3) contentStates.push({ uri: t.content.uri, state: t.traversal }); return false; }, null);
      const bound = new T.Sphere(); this.tiles.getBoundingSphere(bound); bound.center.applyMatrix4(WORLD_TO_LOCAL);
      this.cb.onStats({ renderer: this.gpu, detailErrorTarget: this.tiles.errorTarget, loadedModels: this.loaded, visibleTiles: this.tiles.visibleTiles.size,
        drawCalls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles,
        geometries: this.renderer.info.memory.geometries, textures: this.renderer.info.memory.textures,
        tileBytes, errors: this.errors, firstContentMs: this.firstContentMs, camera: this.getView(),
        canvas: [this.host.clientWidth, this.host.clientHeight], pixelRatio: this.renderer.getPixelRatio(),
        benchmark: { ...summariseFrames(this.intervals), status: this.benchmarkStatus },
        corridor: this.corridorDetail?.diagnostics() ?? null,
        loading: { progress: this.tiles.loadProgress, downloading: this.tiles.downloadQueue.running, parsing: this.tiles.parseQueue.running, recentAssets: resources.slice(-8).map(r => new URL(r.name).pathname), bounds: [...bound.center.toArray(), bound.radius], rootState: this.tiles.root?.traversal, contentStates },
        timings: { ...this.timings }, resourceTiming: summariseResourceTimings(resources),
        transfer: { networkBytes: resources.reduce((s, r) => s + r.transferSize, 0), encodedBodyBytes: resources.reduce((s, r) => s + r.encodedBodySize, 0), requests: resources.length } });
    }
    this.frame = requestAnimationFrame(this.render);
  };
  dispose() {
    this.cancelMotion(); this.active = false; this.aborter.abort(); cancelAnimationFrame(this.frame); this.resize.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibility); this.reduced.removeEventListener("change", this.onMotion);
    this.renderer.domElement.removeEventListener("pointerdown", this.onDown); this.renderer.domElement.removeEventListener("pointerup", this.onPick);
    this.renderer.domElement.removeEventListener("keydown", this.onKey); this.renderer.domElement.removeEventListener("webglcontextlost", this.onContextLost);
    this.tourLocator.dispose(); this.discoveryLocator.dispose(); this.corridorDetail?.dispose(); this.surfaceSamples.clear(); this.surfaceQueue = [];
    this.controls.dispose(); this.facades.dispose(); this.tiles.dispose();
    for (const dispose of this.geometryRepairs.values()) dispose();
    this.geometryRepairs.clear();
    this.setEvidence([]); this.setLiveMarkers([]); this.materialState.clear();
    this.sky.geometry.dispose(); this.sky.material.dispose(); this.composer.dispose();
    this.sun.shadow.dispose(); this.environment.dispose(); this.pmrem.dispose(); this.renderer.dispose(); this.renderer.domElement.remove();
  }
}
