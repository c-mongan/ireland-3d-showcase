# Dublin in 3D

[Explore the River Liffey](https://c-mongan.github.io/ireland-3d-showcase/) · [Watch the 12-second flight](https://c-mongan.github.io/ireland-3d-showcase/liffey.mp4)

[![Central Dublin and the River Liffey, looking north across the bridges](docs/dublin.jpg)](https://c-mongan.github.io/ireland-3d-showcase/)

Select a building to see where its height came from. The same view can contain a mapped height, an estimate based on floor count and a building with no recorded height. The inspector explains the difference and links to the original OpenStreetMap object.

This standalone edition of Ireland 3D follows the Liffey through central Dublin. It includes 3,075 footprint polygons, ten simplified crossings and four camera positions. The geometry is local. The viewer needs no API key or tile server.

## Explore

Drag to orbit. Scroll or pinch to zoom. Right-drag or use two fingers to pan. Select a viewpoint to move along the river. Use the reset arrow to return to the overview. The viewer respects the reduced motion setting.

![A close view of the arched Ha’penny footbridge](docs/hapenny.jpg)

## Run locally

Use Python 3 and a browser with WebGL 2.

```sh
git clone https://github.com/c-mongan/ireland-3d-showcase.git
cd ireland-3d-showcase
python3 -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Open [the viewer](http://127.0.0.1:8000/). The browser loads JavaScript modules over HTTP. Opening the HTML file directly will fail. Run `node --test` with Node.js 22 or later to check the data and release files.

## How it works

```mermaid
flowchart TD
  A[OpenStreetMap extract] --> B[Local coordinates in city.json]
  B --> C[Building footprints and heights]
  B --> D[River polygon and bridge spans]
  C --> E[Single building mesh]
  E --> F[Three.js scene]
  D --> F
  F --> G[Selected triangle]
  G --> H[Footprint ID and height source]
```

[model.js](docs/model.js) extrudes each polygon and preserves courtyard holes. It combines all building triangles in one mesh. A lookup table connects each triangle to its source row. [viewer.js](docs/viewer.js) uses that table to identify a selected building without keeping thousands of separate scene objects. It redraws the scene when the camera or selection changes.

| Height source | Polygons | Display rule                    |
| ------------- | -------: | ------------------------------- |
| Mapped height |       29 | Use the tagged metres           |
| Floor count   |    1,333 | Use 3 m per level               |
| Neither tag   |    1,713 | Show a uniform 10 m placeholder |

This is a visual study of a small area. The ground is flat. Bridge dimensions, colours and untagged heights are illustrative. The scene omits detailed roofs, live transport and the wider island atlas.

## Sources and licences

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), via [Geofabrik](https://download.geofabrik.de/europe/ireland-and-northern-ireland.html). The [complete adapted database](docs/data/city.json) is available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). See [data notes](docs/data/NOTICE.txt) for coordinates and processing details.

The project code uses the [MIT licence](LICENSE). The [Three.js licence](docs/vendor/LICENSE) covers the bundled Three.js 0.180.0 modules and OrbitControls. The images and video show this model with OpenStreetMap attribution.
