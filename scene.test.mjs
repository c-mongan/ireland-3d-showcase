import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { posix } from "node:path";

const root = new URL("./docs/scene/", import.meta.url);
const read = path => readFileSync(new URL(path, root));
const fields = "osm_id name building building_part source licence height_m height_source osm_height_m osm_height_source osm_levels name_ga name_en".split(" ");

test("all scene references stay local and resolve to original model formats", () => {
  const todo = ["tileset.json"];
  const visited = new Set();
  const totals = { json: 0, glb: 0, texture: 0 };
  while (todo.length) {
    const path = todo.pop();
    if (visited.has(path)) continue;
    visited.add(path);
    function follow(uri) {
      assert.match(uri, /^[a-zA-Z0-9_.\/-]+$/);
      assert.ok(!uri.startsWith("/"));
      const target = posix.join(posix.dirname(path), uri);
      assert.ok(!target.startsWith("../"));
      todo.push(target);
    }
    if (path.endsWith(".json")) {
      const index = JSON.parse(read(path));
      const visit = node => {
        if (node.content) follow(node.content.uri);
        for (const child of node.children ?? []) visit(child);
      };
      visit(index.root);
      totals.json++;
    } else if (path.endsWith(".glb")) {
      const bytes = gunzipSync(read(path + ".bin"));
      assert.equal(bytes.toString("ascii",0,4),"glTF");
      assert.equal(bytes.readUInt32LE(4),2);
      assert.equal(bytes.readUInt32LE(8),bytes.length);
      const gltf=JSON.parse(bytes.toString("utf8",20,20+bytes.readUInt32LE(12)));
      for(const image of gltf.images??[]) if(image.uri)follow(image.uri);
      for(const buffer of gltf.buffers) assert.equal(buffer.uri,undefined);
      for(const table of gltf.extensions.EXT_structural_metadata.propertyTables){
        for(const field of Object.keys(table.properties))assert.ok(fields.includes(field));
      }
      totals.glb++;
    } else {
      const digest=createHash("sha256").update(read(path)).digest("hex");
      assert.equal(posix.parse(path).name,digest);
      totals.texture++;
    }
  }
  assert.deepEqual(totals,{json:157,glb:444,texture:180});
  const files=readdirSync(root,{recursive:true,withFileTypes:true}).filter(item=>item.isFile());
  assert.equal(files.length,visited.size+1);
});

test("corridor retains the footbridge and only the tags used for its rails",()=>{
  const {features}=JSON.parse(read("corridor.geojson"));
  assert.ok(features.some(f=>f.properties.osmId===808122953 && f.properties.tags?.name==="Ha'penny Bridge"));
  for (const {properties} of features){
    for(const key of Object.keys(properties.tags??{})) assert.ok(["name","width"].includes(key));
  }
});
