"""Regression for model-token vs GM drum semantics. No model download needed."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "local-analysis"))
from drum_pitches import decode_adt_pitch

# ADT token 43 means pedal hi-hat, not a GM high floor tom.
assert decode_adt_pitch(43) == (44, "cymbal", "hihat")
assert decode_adt_pitch(44) == (46, "cymbal", "hihat")
# Unlike GM 46 and GM 48, these two ADT tokens are crash and ride.
assert decode_adt_pitch(46) == (49, "cymbal", "cymbal")
assert decode_adt_pitch(48) == (51, "cymbal", "cymbal")
assert decode_adt_pitch(49) == (52, "cymbal", "cymbal")
assert decode_adt_pitch(51) == (55, "cymbal", "cymbal")
assert decode_adt_pitch(41) == (41, "tom", "tom")
assert decode_adt_pitch(45) == (47, "tom", "tom")
assert decode_adt_pitch(47) == (50, "tom", "tom")
assert decode_adt_pitch(36) == (36, "kick", "kick")
assert decode_adt_pitch(38) == (38, "snare", "snare")
for invalid in (34, 50, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61):
    assert decode_adt_pitch(invalid) is None, invalid
print("ADT_STR reduced drum codes map to canonical GM; accessories not guessed")
