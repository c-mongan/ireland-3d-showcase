import * as T from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";
import { blocks, landscape, displayHeight, shape } from "./model.js";

const $ = (selector) => document.querySelector(selector);
const status = $("#status");
const canvas = $("canvas");
const views = [
  [
    [28, 0, -42],
    [205, 480, 545],
  ],
  [
    [0, 0, 0],
    [-114, 94, 83],
  ],
  [
    [264, 0, -105],
    [155, 126, 60],
  ],
  [
    [663, 0, -250],
    [578, 133, -42],
  ],
];

async function start() {
  const response = await fetch("./data/city.json");
  if (!response.ok) throw Error("Map unavailable");
  const data = await response.json();
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene();
  scene.background = new T.Color("#f5eddf");
  scene.fog = new T.Fog("#f5eddf", 650, 1610);
  const camera = new T.PerspectiveCamera(42, 1, 1, 6000);
  const controls = new OrbitControls(camera, canvas);
  controls.maxPolarAngle = Math.PI * 0.43;
  controls.minDistance = 32;
  controls.maxDistance = 1250;
  controls.screenSpacePanning = false;
  controls.maxTargetRadius = 950;
  const draw = () => renderer.render(scene, camera);
  const sun = new T.DirectionalLight("#fff4e3", 2.1);
  sun.position.set(-620, 950, 540);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    left: -1050,
    right: 1050,
    bottom: -850,
    top: 850,
    near: 1,
    far: 3000,
  });
  sun.shadow.normalBias = 0.6;
  scene.add(sun, new T.HemisphereLight("#fffaff", "#e9c5ac", 1.8));
  landscape(scene, data);
  const { mesh, owners } = blocks(data.buildings);
  scene.add(mesh);
  const buttons = [...document.querySelectorAll("nav button")];
  let animation, highlight;
  function clear() {
    $("#info").hidden = true;
    if (highlight) {
      scene.remove(highlight);
      highlight.geometry.dispose();
      highlight.material.dispose();
      highlight = null;
    }
  }
  function stop() {
    cancelAnimationFrame(animation);
    buttons.forEach((b) => b.setAttribute("aria-pressed", "false"));
  }
  function visit(index, instant = false) {
    stop();
    clear();
    buttons[index].setAttribute("aria-pressed", "true");
    const [target, eye] = views[index].map((p) => new T.Vector3(...p));
    if (innerWidth < 600 && index !== 0)
      eye.sub(target).multiplyScalar(1.65).add(target);
    const from = camera.position.clone(),
      origin = controls.target.clone();
    const begin = performance.now();
    const skip =
      instant || matchMedia("(prefers-reduced-motion: reduce)").matches;
    function frame(now) {
      const t = skip ? 1 : Math.min(1, Math.max(0, (now - begin) / 1250));
      const k = t * t * (3 - 2 * t);
      controls.target.lerpVectors(origin, target, k);
      camera.position.lerpVectors(from, eye, k);
      camera.position.y += 95 * Math.sin(Math.PI * t);
      controls.update();
      if (t < 1) animation = requestAnimationFrame(frame);
    }
    frame(begin);
  }
  function resize() {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    draw();
  }
  controls.addEventListener("change", draw);
  canvas.addEventListener("webglcontextrestored", () => {
    renderer.shadowMap.needsUpdate = true;
    draw();
  });
  controls.addEventListener("start", stop);
  buttons.forEach((b, i) => (b.onclick = () => visit(i)));
  $("#reset").onclick = () => visit(0);
  function zoom(scale) {
    stop();
    camera.position
      .sub(controls.target)
      .multiplyScalar(scale)
      .add(controls.target);
    controls.update();
  }
  $("#closer").onclick = () => zoom(0.72);
  $("#farther").onclick = () => zoom(1 / 0.72);
  $("#close").onclick = () => {
    clear();
    draw();
  };
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") $("#close").click();
  });
  const ray = new T.Raycaster();
  let down;
  canvas.addEventListener("pointerdown", (e) => {
    down = e.isPrimary ? e : null;
  });
  canvas.addEventListener("pointerup", (e) => {
    if (
      !down ||
      e.button !== 0 ||
      !e.isPrimary ||
      Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 5
    )
      return;
    clear();
    ray.setFromCamera(
      {
        x: (e.clientX / innerWidth) * 2 - 1,
        y: 1 - (e.clientY / innerHeight) * 2,
      },
      camera,
    );
    const hit = ray.intersectObject(mesh, false)[0];
    if (hit) {
      const row = data.buildings[owners[hit.faceIndex]];
      const [id, , source, rings] = row;
      const h = displayHeight(row);
      highlight = new T.Mesh(
        new T.ExtrudeGeometry(shape(rings), {
          depth: h + 0.25,
          bevelEnabled: false,
        }).rotateX(-Math.PI / 2),
        new T.MeshBasicMaterial({
          color: "#e84822",
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }),
      );
      scene.add(highlight);
      $("#height").textContent = h + " m";
      $("#method").textContent = {
        estimated: "Illustrative height · No height tag",
        "levels-tag": "Estimate · 3 m per mapped level",
        "height-tag": "Height recorded in OpenStreetMap",
      }[source];
      $("#feature").href = "https://www.openstreetmap.org/" + id;
      $("#info").hidden = false;
    }
    draw();
  });
  addEventListener("resize", resize);
  visit(0, true);
  resize();
  renderer.shadowMap.autoUpdate = false;
  status.hidden = true;
}
start().catch((error) => {
  console.error(error);
  status.textContent =
    "Cannot load Dublin. Check WebGL 2 and serve this folder over HTTP.";
});
