# Dublin in 3D

**[Open the full city](https://c-mongan.github.io/ireland-3d-showcase/)** · [Light version](https://c-mongan.github.io/ireland-3d-showcase/light.html) · [Sources and licences](docs/sources.txt)

[![View west along the River Liffey with textured buildings and bridges](docs/riverside.jpg)](https://c-mongan.github.io/ireland-3d-showcase/)

Start at the river and fly over central Dublin. The Three.js viewer streams a model with 42,023 building records. It includes the terrain, textured buildings, bridges, roads and water. Select a building to inspect its modelled height. Choose **Explore the Liffey** to visit five places with links to the National Inventory of Architectural Heritage.

## Controls

| Action | Control |
| --- | --- |
| Move around | Drag to orbit, right-drag to pan and scroll to zoom. On touchscreens, pinch to zoom. |
| Use the keyboard | Focus the map. Use the arrow keys to move and the plus and minus keys to zoom. |
| Change the light | Open **Scene style**. Select Day, Dusk, Night or Model. Toggle generated façades, atmosphere and street details. |
| Share a viewpoint | Select **Share view**. The link encodes the camera position and display settings. |
| Reduce data use | Open the [light edition](https://c-mongan.github.io/ireland-3d-showcase/light.html). It uses 3,075 footprint polygons and flat ground. [Watch its 12-second preview](https://c-mongan.github.io/ireland-3d-showcase/liffey.mp4). |

![Dusk over the Ha’penny Bridge in the original Three.js scene](docs/liffey.jpg)

## How the scene loads

The browser loads a spatial index and requests the tiles that intersect the camera view. Twelve overview models cover the initial area. The renderer selects among three levels of detail for each of 144 grid cells. A shared texture cache limits repeated allocations. The full scene archive is about 362 MB. Moving through the city can transfer a substantial part of it.

```mermaid
flowchart TD
  A[Camera position] --> B[3D Tiles index]
  B --> C[Overview or detail tiles]
  C --> D[Browser gzip decompression]
  D --> E[Meshopt and glTF decoding]
  F[Shared textures] --> G[Three.js scene]
  E --> G
  G --> H[Building selection and height source]
  I[Local heritage and river data] --> G
```

[The scene renderer](src/dublin/DublinScene.ts) converts the earth-centred tile coordinates into a local frame. It applies the river surface and rail bridge adjustments, lighting and optional procedural façades. [The page controls](src/main.ts) connect it to the static dataset. The viewer uses no API key or application server.

## Run locally

Use a current browser with WebGL 2 and DecompressionStream. The repository includes the compiled viewer and its data.

```sh
git clone --depth 1 https://github.com/c-mongan/ireland-3d-showcase.git
cd ireland-3d-showcase
python3 -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Open [the viewer](http://127.0.0.1:8000/). To rebuild the JavaScript, use Node.js 22 or later.

```sh
npm ci
npm run build
npm test
```

The tests walk the tile hierarchy, decompress each model, check its metadata fields and verify each texture against its content hash. GitHub Pages serves the docs directory. The stored .glb.bin files contain gzip streams. Serve them as ordinary binary files without a Content-Encoding header.

## Scope and credits

The scene covers central Dublin. Missing heights are estimated. Generated façades, bridge clearances, river levels and lighting are illustrative. This edition has no live feeds or wider island atlas.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), via Geofabrik. The [adapted database](docs/scene) is available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The scene uses OSM2World and its CC0 default style.

Terrain produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.

Tour records © Government of Ireland, National Inventory of Architectural Heritage, Department of Housing, Local Government and Heritage. Selected and summarised under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

The [MIT licence](LICENSE) covers the application code. See [source notes](docs/sources.txt) for data, attribution and third-party terms, including the sky, fog and façade work adapted from Yong Su’s Tokyo project.
