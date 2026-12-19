# Vocal attacks without an existing score note

This diagnostic tests missed attacks directly on the separated vocal waveform,
not as edits to a pre-existing quantized note. It is offline-only. Neither the
analysis worker nor the export code imports it.

- **Energy:** detect a local wideband RMS rise on a 10 ms grid; require three
  supported F0 frames at a pitch immediately after the attack. This can propose
  a reattack even while F0 remains continuous, and can propose a note in a
  previously empty span.
- **Energy + pitch edges:** additionally propose well-supported F0 transitions
  without an obvious amplitude rise. Reject one-frame gaps, small slide steps,
  and octave-like inserts over a held note.
- Compare both with the optional performance-time output, outside the
  notation grid. Discard duplicates near an existing onset at the same pitch.
  An insertion truncates a preceding overlapping note without inventing a
  second onset for its tail. This is not a replacement pitch or notation model.

The test keeps reference notes out of the detector. It reports one-to-one
onset and onset-plus-release matches, note counts, repeats, false splits and
short notes. Same-source hashes are matched before comparing recorded audio
with its feature trace. Mix bar counts are model-estimated and are only
listening targets, not accuracy claims.

## Decision and results

**Do not promote either variant to the shipped detector.** On the two prior
SSVD-v2.0 cohorts (26 solo clips, 1,095 manual note labels), onset matching
tolerates 50 ms and half a semitone, and a joint hit additionally requires
release within max(50 ms, 20% of reference duration). These are not new holdouts.

| Variant | Correct onsets | Added events (matched onsets) | Onset F1 | Onset + release F1 | Repeat hits | Short joint hits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| v58 performance timing | 593 | 0 | 54.70% | 48.99% | 22/96 | 8/25 |
| Energy | 649 | 159 (56) | 55.78% | 46.33% | 25/96 | 10/25 |
| Energy + pitch edges | 651 | 208 (58) | 54.80% | 45.54% | 25/96 | 11/25 |

The clearest signal is recovery in gaps: 54 of the energy arm's 56 new onset
matches occur where the baseline had no covering vocal event. The energy arm
improved onset hit count in 20 clips, with no count regressions. Joint hit count
increased in six clips and declined in one, and overall joint F1 fell because of
extra events (103 of the 159 insertions did not match any onset). Held-note false
splits rose from five to seven. Broadening to F0 edges is not a good trade-off:
it adds 49 predictions for only two net onset matches over energy alone. For the
next experiment, focus on verifying newly proposed gap events and their releases
using independent model onset/activation evidence, not opening the pitch-edge gate.

Both exact originals supplied through Drive were decoded and rerun through
the production Worker (Spleeter, Basic Pitch, CREPE tiny). Fresh features were
taken from the Spleeter vocals and matched by source hash. The score used as the
base contained 470 notes in 晴天 and 457 in 青花瓷:

| Original | Energy insertions / estimated bars | Energy + pitch edges / estimated bars |
| --- | ---: | ---: |
| 晴天 | 59 / 37 | 86 / 49 |
| 青花瓷 | 36 / 23 | 61 / 32 |

Neither recording has manually labelled note or measure times. These are tested
candidate locations only, not improved or regressed bars.

## Reproduce

Build private features/caches per [vocal-transients.md](vocal-transients.md)
and run its A/B command with `--independent`. The reference cohort can be
rebuilt from SSVD-v2.0 test recordings and the IDs and audio/label hashes in
`tests/results/vocal-stage-loss-v49.json`. Keep downloaded audio, labels,
development caches, and timing outputs out of Git.

```sh
node tests/independent-vocal-starts-test.mjs
node tests/vocal-transients-ab.mjs NEW_PRIVATE_REPORT.json FEATURES_DIR NEURAL_DIR \
  SUNNY_FULL_WORKER_TRACE.json BLUE_FULL_WORKER_TRACE.json --independent
```
