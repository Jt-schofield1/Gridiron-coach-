# 3D sim assets and licences

The 3D sim ships **no downloaded art assets** (0 bytes of models, textures or HDRIs).
Everything on screen is generated at runtime:

| What | How | Licence |
| --- | --- | --- |
| Field grass, mowing stripes, apron, track | GLSL noise in `stadium.tsx` (`onBeforeCompile` on `MeshStandardMaterial`) | ours |
| Yard lines, hashes, arrows, numbers, end zones, midfield logo, scoreboard | Merged geometry + `<canvas>` textures painted with the app fonts | ours |
| Bleachers, crowd (instanced), press box, light towers, goalposts, sky | Three.js primitives / shader | ours |
| Players | Procedural low-poly rig (lathe torso + capsules + helmet/facemask), instanced per body part (`athletes.tsx`) | ours |
| Football | Lathe geometry (`ball.tsx`) | ours |
| Reflections on helmets | `RoomEnvironment` from three.js examples (procedural) | MIT (three.js) |
| Fonts on canvas textures | Archivo Variable, Graduate via Fontsource (already app dependencies) | SIL OFL 1.1 |

Code libraries: three (MIT), @react-three/fiber (MIT), @react-three/drei (MIT),
@react-three/rapier (MIT), @dimforge/rapier3d-compat (Apache-2.0).

## Not used
- No Mixamo content (licence forbids it in this project).
- Quaternius CC0 rigged characters were planned as an optional upgrade but are not bundled yet.
  If added later: take the CC0 "Universal Animation Library" / "Ultimate Modular Men" packs from
  quaternius.com, record the exact pack name, URL and CC0 notice here, and keep the total under 5 MB (glTF + Draco/meshopt).
