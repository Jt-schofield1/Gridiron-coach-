# Training data attribution

This detector is RF-DETR (Apache-2.0, Roboflow) fine-tuned on the data below. The weights are
a derivative of these datasets; the CC BY 4.0 sets require this credit to travel with them.

## CC BY 4.0 datasets

- "High School Football" by Jonathan Kerbelis (https://universe.roboflow.com/jonathan-kerbelis-h8vqg/high-school-football-yyjqo), 424 images. Licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).

Changes made: all person classes (players, officials) relabelled to one `player` class; balls and
non-person classes dropped; near-duplicate images and anything matching the held-out evaluation
images removed; images resized and augmented (downscaled mosaics, flips, brightness, motion blur) for training.

## Public-domain sources (US-government works; no attribution required, listed for provenance)

1617 files.
- commons: 1617 files (full list in licence-manifest.json)

No broadcast, league (NFL/NCAA), Hudl or YouTube footage was knowingly used; see licence-manifest.json for each decision.
