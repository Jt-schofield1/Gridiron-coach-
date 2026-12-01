# 3D sim assets and licences

One downloaded art asset ships with the sim: the athlete body and its run cycles. Everything else
on screen is generated at runtime.

## Athlete (`src/sim3d/assets/athlete.glb`, 480 KB)

| | |
| --- | --- |
| Source | Quaternius, **Universal Animation Library** (mannequin + animation clips) |
| Original | https://quaternius.itch.io/universal-animation-library |
| glTF copy used | https://github.com/J-Ponzo/gltf-universal-animation-library, commit `e24c23c` |
| Licence | **CC0 1.0** (public domain dedication); full text in `src/sim3d/assets/athlete.LICENSE-CC0.txt` |
| Built with | `node scripts/build-athlete-glb.mjs <UAL.glb> src/sim3d/assets/athlete.glb` (glTF-Transform, MIT): keeps 13 clips (idle, walk, jog, sprint, crouch, push, hit, roll, jump, punches, death), drops scale/finger tracks and the 2nd UV set, resamples and quantizes |

Not Mixamo and not derived from Mixamo (the three.js Xbot / Soldier / Michelle samples are Mixamo
characters and are not used). Football clips (stances, backpedal, shuffle, kick slide, pull,
tackle) are authored in code in `src/sim3d/rig/clips.ts`. Gear (helmet, facemask, shoulder pads,
numbers) is procedural geometry in `src/sim3d/rig/gear.ts`.

The service worker precaches `*.glb` (vite.config.ts) so the sim works offline.

## Generated at runtime

| What | How | Licence |
| --- | --- | --- |
| Field grass, mowing stripes, apron, track | GLSL noise in `stadium.tsx` (`onBeforeCompile` on `MeshStandardMaterial`) | ours |
| Yard lines, hashes, arrows, numbers, end zones, midfield logo, scoreboard | Merged geometry + `<canvas>` textures painted with the app fonts | ours |
| Bleachers, crowd (instanced), press box, light towers, goalposts, sky | Three.js primitives / shader | ours |
| Helmets, facemasks, pads, numbers | Instanced procedural geometry riding the skeleton (`rig/gear.ts`) | ours |
| Football | Lathe geometry (`ball.tsx`) | ours |
| Reflections on helmets | `RoomEnvironment` from three.js examples (procedural) | MIT (three.js) |
| Fonts on canvas textures | Archivo Variable, Graduate via Fontsource (already app dependencies) | SIL OFL 1.1 |

Code libraries: three (MIT), @react-three/fiber (MIT), @react-three/drei (MIT),
@react-three/rapier (MIT), @dimforge/rapier3d-compat (Apache-2.0), @gltf-transform/core, /extensions, /functions (MIT; build script only, not an app dependency: `npm i --no-save @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions` before running it).

## Not used
- No Mixamo content or Mixamo-derived models (licence forbids it in this project).
- No AGPL / Ultralytics models.
