import * as T from "three";

export function shape(rings) {
  const paths = rings.map((points) =>
    points.map(([x, z]) => new T.Vector2(x, -z)),
  );
  const outline = new T.Shape(paths[0]);
  outline.holes = paths.slice(1).map((points) => new T.Path(points));
  return outline;
}

export function displayHeight([, height, source]) {
  return source === "estimated" ? 10 : height;
}

// Merge geometry once. Each triangle retains an index into the footprint table.
export function blocks(rows) {
  const positions = [],
    colors = [],
    owners = [];
  const palette = [
    "#d69877",
    "#dbac88",
    "#ebcd9e",
    "#c57c5e",
    "#f2dcbc",
    "#c9a790",
  ];
  rows.forEach((row, index) => {
    const height = displayHeight(row);
    const geometry = new T.ExtrudeGeometry(shape(row[3]), {
      depth: height,
      bevelEnabled: false,
    });
    geometry.rotateX(-Math.PI / 2);
    const { position, normal } = geometry.attributes;
    const wall = new T.Color(palette[index % palette.length]);
    const roof = wall.clone().lerp(new T.Color("#fff7e2"), 0.48);
    for (let i = 0; i < position.count; i++) {
      positions.push(position.getX(i), position.getY(i), position.getZ(i));
      const color = normal.getY(i) > 0.9 ? roof : wall;
      colors.push(color.r, color.g, color.b);
      if (i % 3 === 0) owners.push(index);
    }
    geometry.dispose();
  });
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const mesh = new T.Mesh(
    geometry,
    new T.MeshStandardMaterial({ vertexColors: true }),
  );
  mesh.castShadow = mesh.receiveShadow = true;
  return { mesh, owners };
}

export function landscape(scene, { river, bridges }) {
  function add(geometry, color, y) {
    const object = new T.Mesh(geometry, new T.MeshStandardMaterial({ color }));
    object.position.y = y;
    object.receiveShadow = true;
    scene.add(object);
    return object;
  }
  add(new T.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2), "#eee6d4", -0.2);
  add(new T.ShapeGeometry(shape([river])).rotateX(-Math.PI / 2), "#238a95", 0);
  for (const [[x, z], [u, v], width] of bridges) {
    const length = Math.hypot(u - x, v - z);
    if (width === 4) {
      // A simplified arched footbridge with railings and cross ribs.
      const bridge = new T.Group();
      bridge.position.set((x + u) / 2, 0, (z + v) / 2);
      bridge.rotation.y = Math.atan2(u - x, v - z);
      scene.add(bridge);
      const iron = new T.MeshStandardMaterial({ color: "#fffbed" });
      const paving = new T.MeshStandardMaterial({ color: "#a77954" });
      const elevation = (t) => 0.4 + 3.1 * (1 - 4 * (t - 0.5) ** 2);
      const count = 36;
      const span = length / count;
      function piece(w, h, d, x, y, z, material, angle = 0) {
        const part = new T.Mesh(new T.BoxGeometry(w, h, d), material);
        part.position.set(x, y, z);
        part.rotation.x = angle;
        part.castShadow = true;
        bridge.add(part);
      }
      for (let j = 0; j < count; j++) {
        const a = elevation(j / count),
          b = elevation((j + 1) / count);
        const mid = (a + b) / 2,
          along = (j + 0.5) * span - length / 2;
        const tilt = -Math.atan2(b - a, span);
        const segment = Math.hypot(span, b - a) + 0.06;
        piece(width, 0.42, segment, 0, mid, along, paving, tilt);
        for (const side of [-1, 1]) {
          const edge = (side * width) / 2;
          for (const y of [-0.32, 0.7, 1.42])
            piece(0.19, 0.18, segment, edge, mid + y, along, iron, tilt);
          piece(0.16, 1.7, 0.16, edge, mid + 0.6, along, iron);
        }
      }
      continue;
    }
    const deck = add(new T.BoxGeometry(width, 1.8, length), "#fff4d8", 1);
    deck.position.set((x + u) / 2, 1, (z + v) / 2);
    deck.rotation.y = Math.atan2(u - x, v - z);
    deck.castShadow = true;
    for (const side of [-1, 1]) {
      const rail = new T.Mesh(
        new T.BoxGeometry(0.55, 1.2, length),
        new T.MeshStandardMaterial({ color: "#344f51" }),
      );
      rail.position.set(side * (width / 2 - 0.3), 1.45, 0);
      deck.add(rail);
    }
  }
}
