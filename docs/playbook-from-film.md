# Playbook from film

James asked (2026-12-11) for the app to do what a 36-second Instagram reel showed: a computer-vision model that "recreates a team's playbook from broadcast footage".

## What the reel actually shows

We pulled frames from the reel (Baker Bruce, 2026-12-09). It shows:

- **Detection on broadcast film.** There are boxes around the players, coloured by team, with track IDs. Yard lines are detected (yellow lines) and the line of scrimmage is a pink line. A debug panel sits in the corner.
- **A top-down chart of each tracked player's path** in yards, with labels such as P14 and "P7 (BALL CARRIER)".

He says it was built in a weekend with Ultralytics YOLO and the Roboflow `supervision` library. We found no write-up and no repository.

The reel does **not** show any of these:
- route names
- formation or concept names
- grouping of repeated plays
- anything that lands in a playbook

The IDs also visibly switch mid-play: P0 becomes P46. So "recreates a playbook" means trajectory plots. We can't copy his stack anyway: Ultralytics is AGPL, which this project rules out.

## What Gridiron Coach does instead

We built on the existing film room: RF-DETR football detector, ByteTrack, automatic field registration.

1. **Track repair** (`src/film/ai/stitch.ts`) fixes the ID-switch problem visible in the reel. It links broken tracks in field yards using constant-velocity extrapolation, a cap on running speed, and a team check. Competing fragments are resolved with Hungarian matching and a margin test. After that, `attachOrphans` in `reconstruct.ts` applies a football rule: nobody joins a play after the snap. So any track that starts late is handed to a teammate who was on the field at the snap.
2. **Route reading** (`src/film/ai/routes.ts`) works like template matching (Kinney 2020) against the play builder's own one-tap route tree, at every allowed depth.
   - Paths are compared by arc length, after the track is smoothed.
   - A "settled" check separates hitch, curl and sit routes from go routes.
   - A bubble screen must step back first.
   - Rare routes need more evidence before they are chosen.
   - Because the output is a preset ID, a rebuilt route can be edited like any route: deeper or shorter, flip, spin-off.
3. **Concept naming** (`src/film/ai/concepts.ts`) uses the coaching definitions.
   - Receivers are numbered outside-in, then rules are applied: Smash = #1 hitch + #2 corner, Flood = three levels, Stick, Curl-Flat, Mesh, Dagger, Shallow, Y-Cross, Four Verts, Quick, Bubble, PA Boot.
   - Runs are named from the line's footwork. One guard pulling = Power or Trap. Guard plus tackle = Counter GT. Both guards = Buck Sweep. Zone steps plus an edge press = Outside Zone. Jet, Toss and QB keepers have their own rules.
   - The ball isn't tracked yet, so reads that need it are folded together and graded as such: Zone Read counts as Inside Zone, and Speed Option counts as a toss.
4. **Their playbook** (`src/film/scout/theirBook.ts`, `TheirPlaybook.tsx`) groups the plays.
   - Plays are grouped by formation (either hand) and concept.
   - Each family's base play is the most common route combination, drawn from its best-read rep.
   - Reps with different route combinations become variations.
   - One tap adds a family to the playbook as a base play plus spin-offs (`parentId`), tagged `from-film`, `scout` and the opponent's name. From there it runs in the 3D sim against any defense the coach picks.
5. **Bird's-eye view** in the film review (`TrackingMap.tsx`) is the reel's top-down chart, but kept in step with the video. It draws dots, fading trails, the line of scrimmage, and the route read on each receiver.

## Accuracy (measured, not promised)

All numbers below are from `npx vitest run` (`routes.test.ts`, `concepts.test.ts`, `theirBook.test.ts`, `stitch.test.ts`). The truth data is the app's 56 library plays and a route-tree generator, run through a simulator of film tracking:
- 0.7–0.8 yd of jitter at 5 fps
- a field-map error of ±0.8 yd offset and 3% scale
- broken tracks at 0.25 per player per second
- 4% of players never detected
- receivers who round their cuts and vary their speed

| Measure | Clean tracking | Film-like tracking |
|---|---|---|
| Route family (14 classes, 600 routes) | — | **86%** (97% on the 57% read as confident) |
| Run vs pass | 98% | 94% |
| Formation | 96% | 84% |
| Concept name | **89%** | **61%** |
| Concept when it says "likely" (≥0.6) | 88% | 74% |
| Their-playbook grouping purity | 100% | 95% |
| Families found (7 true) | 8.3 | 13.3 (misreads become "seen once" cards) |
| Track repair: wrong merges | — | 0.7% (merges found: 78%) |

The end-to-end test runs a 20-play opponent script through the real app: pixel traces, the engine, then Dexie. It reads 14 of 20 concepts correctly.

**Honest limits**
- These are synthetic tracks. The real test is the coach's own film after Christmas. Wide high-school film is harder than this simulator in one way (occlusion in the box) and easier in another (fewer camera cuts than broadcast).
- The detector itself finds about 77% of players per frame (docs/detector-eval.md). Missed players lower the read's confidence.
- The closest public comparison, Chalkline (open source, high-school film, hand-scored), reports formation correct 5% of the time and run/pass correct 76%. So the film-like numbers above are a target to beat on real film, not a measured result on it.
- The ball isn't tracked. RPO, option and play-action fakes can't be told apart from their base plays.
- Defenders are left off rebuilt plays. Their traced paths are noise, and the 3D sim lines up any defense against the play anyway.
- Every read is a suggestion. The UI says "likely", "possible" or "check it", never "strong", and every family links back to its reps on film.
