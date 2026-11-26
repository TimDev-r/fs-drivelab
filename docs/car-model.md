# Custom CAD Car Model (`public/models/car.glb`)

By default, FS DriveLab renders a procedural Formula Student Driverless EV scaled from your `VehicleParams`. If your team wants to use your real car's CAD model instead, place a `.glb` file at:

```text
public/models/car.glb
```

FS DriveLab automatically checks for `/models/car.glb` at runtime and falls back to the procedural car if the file is absent.

## 1. Exporting from CAD → Blender → glTF

1. **Export from CAD** (SolidWorks / Fusion 360 / CATIA / NX): export an `.stl`, `.obj`, or `.step` (via FreeCAD / CAD Assistant) into Blender.
2. **Coordinate orientation in Blender**:
   - Forward of the car should face **`+X`** (Three.js forward).
   - Upward should face **`+Z`** in Blender (which Blender's glTF exporter maps to **`+Y`** up automatically when *+Y Up* is enabled).
   - Center the car laterally at `Y = 0` and rest the bottom of the tires on `Z = 0`.
3. **Decimate for real-time WebGL**:
   - Remove internal fasteners, battery cells, and wiring harnesses.
   - Use Blender's **Decimate** modifier to bring the total scene below **150,000 triangles** (ideally 40k–80k for smooth mobile FPS).
4. **Name the 4 wheel objects** so FS DriveLab can steer and spin them automatically:
   - Front-left wheel: `wheel_fl` (any name containing `wheel` and `fl`, case-insensitive)
   - Front-right wheel: `wheel_fr`
   - Rear-left wheel: `wheel_rl`
   - Rear-right wheel: `wheel_rr`
   - Set each wheel's **Origin to Geometry** so it spins cleanly around its axle center.
5. **Export glTF 2.0 (`.glb`)**:
   - Format: **glTF Binary (`.glb`)**
   - Enable **+Y Up** and **Apply Modifiers**.
   - Enable **Compression (Draco)** or optimize externally with `gltfpack` / `gltf-transform` to keep the file under a few MB.

## 2. Optional Custom Textures (`public/textures/`)

You can also drop custom PBR textures and team liveries into `public/textures/`:

- `public/textures/asphalt.jpg`
- `public/textures/asphalt_normal.jpg`
- `public/textures/concrete.jpg`
- `public/textures/grass.jpg`
- `public/textures/livery.png` (side-view livery mapped onto the procedural monocoque & sidepods)
