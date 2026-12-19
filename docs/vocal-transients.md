# Same-pitch attacks from vocal transients

**Keep this experiment offline.** Neither variant improved transcription.
The detector does not use a beat grid. It tests for a level valley and rebound
within an existing same-pitch event, with F0 support on each side (not necessarily
interrupted). A second arm also requires two adjacent 10 ms windows with strong
high-frequency emphasis, measured by second-difference energy relative to total
energy. This is a rough consonant cue, not phoneme recognition. Synthetic tests
include a transient paired with a dip, a gain dip alone, a transient without a
dip, vibrato, a level change, and a pitch mismatch.

## Evaluation, versus v58 performance MIDI timing

26 previously used and already isolated SSVD-v2.0 clips, 1,095 annotated notes.
One-to-one exact-pitch (within 0.5 semitone) onset match at 50 ms, joint release
tolerance max(50 ms, 20% of the reference duration). No new holdout/cohort tuning.

| Variant | Extra notes | Correct extra onsets | Total onset hits | Onset + release hits | Repeat sequence hits |
| --- | ---: | ---: | ---: | ---: | ---: |
| Current | 0 | — | 593 | 531 | 22/96 |
| Level rebound | 3 | 0 | 593 | 531 | 22/96 |
| Level + bright transient | 0 | — | 593 | 531 | 22/96 |

The level-only arm's three false additions reduce precision; they all occur
in the 12-clip cohort. No clip improved or lost a matched onset, joint match, or
repeat match in either arm. Short notes remain at 8/25 joint hits.

**Coverage limit:** 29 of the 96 annotated repeat onsets already match any
correct-pitch predicted onset. This is a less strict metric than matching the
onset and its predicted repeat context (22). Of the 67 unmatched repeat onsets,
only 27 have a compatible interior split location within 50 ms. The other 40
are not fixable by this type of split even if a perfect transient cue existed.
The coverage calculation is diagnostic only; it never feeds labels into
transcription. Next, test onset proposals directly on the separated waveform
even where there is no compatible existing pitch event, then corroborate pitch
after the attack. Do not lower the split threshold on the basis of the song
examples below.

## Exact full mixes

The private runner decoded both originals and extracted features with the
production Spleeter model. It verified the original hashes against the existing
full Worker traces (including Basic Pitch and CREPE). The audio, feature traces,
and human note labels are not committed.

| Song | Level alone | Level + bright transient |
| --- | --- | --- |
| 晴天 | 8 proposed splits in 6 estimated bars | 5 in 4 estimated bars |
| 青花瓷 | 21 proposed splits in 15 estimated bars | 4 in 4 estimated bars |

These counts only identify listening targets. No manually timed reference
exists for the exact files, so no bars can be described as better or worse.

## Reproduce

Run `node tests/vocal-transients-test.mjs`. Prepare one private feature JSON per
SSVD source (same name as the corresponding neural cache, without the audio
extension) with `node tests/prepare-vocal-transients.mjs AUDIO NEW_PRIVATE.json`.
For the two mixes add `--mix` and name the feature files `sunny-day.json` and
`blue-and-white-porcelain.json`. Then run:

```sh
node tests/vocal-transients-ab.mjs NEW_PRIVATE_REPORT.json FEATURES_DIR NEURAL_DIR \
  SUNNY_FULL_WORKER_TRACE.json BLUE_FULL_WORKER_TRACE.json
```

No code here is imported into the application, so both notation and MIDI exports
keep their existing behavior.
