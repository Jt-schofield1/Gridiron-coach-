// Which takes become which sim clips. Times in seconds into the take.
// CMU takes are '<subject>_<trial>' (ASF/AMC, 120 Hz); 100STYLE takes are '<Style>_<XX>.bvh' (60 Hz).
// loop: cut one stride (left strike to left strike) and seam it; align: 'travel' faces the
// direction of travel, 'facing' faces where the hips face (side runs, backpedals).
export const CLIPS = [
  { name: 'mc_jog', take: '35_17', loop: true, align: 'travel' },
  { name: 'mc_run', take: '127_07', loop: true, align: 'travel' },
  { name: 'mc_sprint', take: '143_01', loop: true, align: 'travel' },
  // 100STYLE (CC BY 4.0, Ian Mason): backward run with bent knees; the runtime lowers the hips and leans it into a DB backpedal
  { name: 'mc_backpedal', take: 'BentKnees_BR.bvh', loop: true, align: 'facing', from: 52, to: 55.5 },
  // defensive slides (basketball defense, low athletic base, feet never cross)
  { name: 'mc_shuffleR', take: '102_27', loop: 'pose', align: 'facing', from: 0.45, to: 1.42, minCycle: 0.3, maxCycle: 0.6 },
  { name: 'mc_shuffleL', take: '102_28', loop: 'pose', align: 'facing', from: 4.3, to: 5.3, minCycle: 0.3, maxCycle: 0.6 },
  { name: 'mc_start', take: '143_03', align: 'facing' },
  { name: 'mc_cutL', take: '127_15', align: 'facing' },
  { name: 'mc_cutR', take: '127_16', align: 'facing' },
  { name: 'mc_stop', take: '127_05', align: 'facing' },
  // football pass, release at ~0.65 s
  { name: 'mc_throw', take: '33_01', align: 'facing', from: 4.0, to: 5.1 },
]
