# 3D sim assets and licences

One downloaded art asset ships with the sim: the athlete body with its animation clips (CC0 rig,
motion capture retargeted onto it). Everything else on screen is generated at runtime.

## Athlete (`src/sim3d/assets/athlete.glb`, ~680 KB, + `athlete.motions.json`)

| | |
| --- | --- |
| Source | Quaternius, **Universal Animation Library** (mannequin + animation clips) |
| Original | https://quaternius.itch.io/universal-animation-library |
| glTF copy used | https://github.com/J-Ponzo/gltf-universal-animation-library, commit `e24c23c` |
| Licence | **CC0 1.0** (public domain dedication); full text in `src/sim3d/assets/athlete.LICENSE-CC0.txt` |
| Built with | `node scripts/build-athlete-glb.mjs <UAL.glb> src/sim3d/assets/athlete.glb` (glTF-Transform, MIT): keeps 13 clips (idle, walk, jog, sprint, crouch, push, hit, roll, jump, punches, death), drops scale/finger tracks and the 2nd UV set, resamples and quantizes |

### Motion capture retargeted onto the athlete

| Clip | Source take | Licence / terms |
| --- | --- | --- |
| `mc_jog`, `mc_run`, `mc_sprint`, `mc_start`, `mc_cutL`, `mc_cutR`, `mc_stop`, `mc_throw`, `mc_shuffleL`, `mc_shuffleR` | CMU Graphics Lab Motion Capture Database (http://mocap.cs.cmu.edu), takes 35_17, 127_07, 143_01, 143_03, 127_15, 127_16, 127_05, 33_01, 102_27, 102_28 | Free to use, including in commercial products; the raw data may not be resold. Credit: "The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217." |
| `mc_backpedal` | 100STYLE dataset, `BentKnees_BR.bvh` 52–55.5 s (Ian Mason, Sebastian Starke, Taku Komura, "Real-Time Style Modelling of Human Locomotion via Feature-Wise Transformations and Local Motion Phases", 2022) | **CC BY 4.0**: credit "The 100STYLE Dataset – Ian Mason" (https://www.ianxmason.com/100style/) |

Walk, idle and push loops stay the original Quaternius clips. No Mixamo, no AGPL/GPL data.

Rebuild (sources are not committed; fetch them into /tmp first):
`node scripts/mocap/build-motions.mjs <UAL AnimationLibrary_Godot_Standard.gltf> <CMU asf/amc dir> <100STYLE bvh dir> src/sim3d/assets/athlete.glb`.
The pipeline (`scripts/mocap/`): ASF/AMC and BVH parsers + forward kinematics, world-rotation retargeting
from a shared T-pose with per-limb direction alignment and hip-height scaling, loop cutting at foot strikes
or matching poses, in-place root extraction, then the same prune / resample / quantize as the old script.
`athlete.motions.json` records each clip's measured speed and gait cycle (the planted toe's sweep on the
target rig; `src/sim3d/rig/foot.test.ts` keeps the gait table within 12% of it) so feet don't skate.

Not Mixamo and not derived from Mixamo (the three.js Xbot / Soldier / Michelle samples are Mixamo
characters and are not used). Stances, tackle and arm overlay poses are authored in code in
`src/sim3d/rig/clips.ts`; snaps, handoffs and blocks put the hands on the ball / the opponent with
arm IK at runtime (`src/sim3d/rig/hands.ts`, `rig/ik.ts`). Gear (helmet, facemask, shoulder pads,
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
| Finger grip poses (`assets/fingers.json`) | Four frames (Rest, Catch, Cup, Toss) sampled from [Handcraft](https://github.com/kevintngo/handcraft) `library/hands.glb` and retargeted onto the UAL hand by `scripts/fingers/bake.mjs` (our own retarget, Handcraft's code is not used). Copyright (c) 2026 Kevin Ngo | MIT |

Code libraries: three (MIT), @react-three/fiber (MIT), @react-three/drei (MIT),
@gltf-transform/core, /extensions, /functions (MIT; build script only, not an app dependency: `npm i --no-save @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions` before running it).

## Not used
- No Mixamo content or Mixamo-derived models (licence forbids it in this project).
- No AGPL / Ultralytics models.

## Handcraft licence (MIT)
Copyright (c) 2026 Kevin Ngo

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
