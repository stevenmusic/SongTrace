# Can we restore missed vocal attacks before score quantization?

**Decision: don't ship either recovery rule.** This diagnostic operates in
seconds on copies of performance-timing events. It is not imported by the Worker
or exporter.

Compared to the v58 optional performance MIDI timing, add a 64–150 ms raw DSP
candidate with a different pitch, or restore a same-pitch reattack inside an
existing note if the preceding raw DSP event has the same pitch. Compare raw
insertion with an arm that requires CREPE pitch support and, for same-pitch
reattacks, an intervening unvoiced frame. The latter does not treat uninterrupted
F0 as proof of a second syllable. No melody score is re-quantized.

## Labelled solo vocals

Two previously used SSVD-v2.0 cohorts, 26 clips / 1,095 notes, not a new holdout.
DSP and neural caches are paired with identical audio and label SHA-256 hashes.
The source is already isolated; this is not full-mix accuracy. Scores use
pitch-matched one-to-one note matching, onset tolerance 50 ms, and release
tolerance max(50 ms, 20% of reference duration).

| Variant | Extra predictions | Correct new onsets | Correct onset | Correct onset + release | Held-note false splits |
| --- | ---: | ---: | ---: | ---: | ---: |
| v58 timing | 0 | — | 593 | 531 | 5 |
| Raw DSP | 4 | 0 | 593 | 530 | 7 |
| Raw DSP + pitch agreement | 1 | 0 | 593 | 531 | 5 |

None recovered an annotated repeat (22/96 already matched as repeated events)
or improved short-note onset + release (8/25). No clip improved against v58;
one clip regressed with raw DSP (one correctly timed release lost), zero with
pitch agreement by matched count. The extra false note still reduces precision
in the corroborated arm. Agreement can reject false alarms but did not supply
new attack information on these clips.

## Full original recordings

Replayed the production Spleeter / Basic Pitch / CREPE Worker traces for both
exact source files, verifying that each trace's hash matches its audio. Raw
DSP alone proposed 20 inserts in 15 estimated bars of 晴天 and 39 in 28 estimated
bars of 青花瓷. Corroboration left 2 in 2 bars and 5 in 5 bars, respectively.
These are predicted change locations, not measured gains or losses. Without
human timestamps there is no basis for calling any of the seven candidates a
correct note. The private report counts estimates by bar and by event type.
No audio, label file, or timing trace is in the repository.

## Reproduce

```sh
node tests/raw-vocal-recovery-test.mjs
node tests/raw-vocal-recovery-ab.mjs \
  NEW_PRIVATE_REPORT.json PRIVATE_STAGE_DIR PRIVATE_NEURAL_DIR \
  AUDIO_A FULL_TRACE_A.json AUDIO_B FULL_TRACE_B.json
```

The stage folder holds the `vocal-onsets.mjs` outputs `ssvd-new.json` and
`ssvd-old.json`. The neural folder has `neural-new` and `neural-old` generated
by `prepare-short-vocals.mjs`. Full traces come from
`trace-melody-worker.mjs` without `--baseline`. An independent detector of
consonant/transient attacks in the isolated vocal, including attacks during
continuous F0, is a better next candidate than lowering the pitch threshold
or substituting a finer score grid.
