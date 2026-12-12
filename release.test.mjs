import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";

const read = (path) => readFileSync(new URL("./docs/" + path, import.meta.url));
const city = JSON.parse(read("data/city.json"));
function point(pair) {
  assert.equal(pair.length, 2);
  assert.ok(pair.every((n) => Number.isFinite(n) && Math.abs(n) < 5000));
}
test("the published geometry has only the documented fields and counts", () => {
  assert.deepEqual(Object.keys(city).sort(), ["bridges", "buildings", "river"]);
  const totals = { estimated: 0, "levels-tag": 0, "height-tag": 0 };
  for (const row of city.buildings) {
    assert.equal(row.length, 4);
    const [id, h, type, loops] = row;
    assert.match(id, /^(way|relation)\/[0-9]+$/);
    assert.ok(Number.isFinite(h) && h > 0 && h < 200);
    assert.ok(Object.hasOwn(totals, type));
    totals[type]++;
    assert.ok(loops.length > 0);
    for (const ring of loops) {
      assert.ok(ring.length >= 3);
      ring.forEach(point);
    }
  }
  assert.deepEqual(totals, {
    estimated: 1713,
    "levels-tag": 1333,
    "height-tag": 29,
  });
  assert.ok(city.river.length > 100);
  city.river.forEach(point);
  assert.equal(city.bridges.length, 10);
  for (const [a, b, width] of city.bridges) {
    point(a);
    point(b);
    assert.ok(width > 0 && width < 60);
  }
});
test("all static resources resolve below the project path", () => {
  const html = read("index.html").toString() + read("light.html").toString();
  for (const [, url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (!/^(https:|data:)/.test(url)) {
      assert.doesNotMatch(url, /^(\/|\.\.)/);
      assert.ok(read(url).length);
    }
  }
  assert.match(html, /© OpenStreetMap contributors/);
  assert.match(read("data/NOTICE.txt").toString(), /odbl\/1-0/);
  assert.match(read("viewer.js").toString(), /\.\/data\/city.json/);
});
test("Three.js files match the pinned npm release", () => {
  const expected = {
    "three.core.min.js":
      "61ba0df005b05991361d040d8ff670e1aadfd0ce7aeebd1fdb0725957a8957de",
    LICENSE: "bfe119ea4fd413f5f7ca3fcd63adb0c4a073ed39daa2fe7d3e6b769e21272601",
    "OrbitControls.js":
      "b97879c748170baadeb3fb84cea1ffdf4674e283dc06042f34e2acb95a76042c",
    "three.module.min.js":
      "e2b5ee6bccd38fd6d8a2428546b83c5f2426d84b152ef82be8055556e3b40eb6",
  };
  assert.deepEqual(
    readdirSync(new URL("./docs/vendor/", import.meta.url)).sort(),
    Object.keys(expected).sort(),
  );
  for (const [name, hash] of Object.entries(expected))
    assert.equal(
      createHash("sha256")
        .update(read("vendor/" + name))
        .digest("hex"),
      hash,
    );
});
test("the westernmost crossing is at Father Mathew Bridge", () => {
  const x = city.bridges.map(([[a], [b]]) => (a + b) / 2);
  assert.ok(Math.abs(Math.min(...x) + 842) < 3);
});
