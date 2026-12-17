"""Interpret the pinned ADT_STR v1.1.0 tau-0.8 reduced drum vocabulary.

With ADTOF_mapping=false its upstream save_midi writes token pitches unchanged,
not General MIDI pitches. Definitions:
https://github.com/pier-maker92/ADT_STR/blob/ce00233422cae0155545d4c897d9a9d6194910e1/utils/mapping_utils.py
For collapsed instruments choose a representative GM note. Leave accessories
such as tambourine and cowbell outside SongTrace's four-group drum score.
"""

REDUCED_ADT_TO_GM = {
    35: 35, 36: 36,
    37: 37, 38: 38, 39: 39, 40: 40,
    41: 41, 45: 47, 47: 50,
    42: 42, 43: 44, 44: 46,
    46: 49, 48: 51, 49: 52, 51: 55,
}
GM_DRUM_DETAIL = {
    p: kind
    for kind, notes in {
        "kick": (35, 36),
        "snare": (37, 38, 39, 40),
        "tom": (41, 43, 45, 47, 48, 50),
        "hihat": (42, 44, 46),
        "cymbal": (49, 51, 52, 53, 55, 57, 59),
    }.items()
    for p in notes
}


def decode_adt_pitch(code):
    """Return (canonical MIDI pitch, score group, specific group), or None."""
    gm = REDUCED_ADT_TO_GM.get(code)
    if gm is None:
        return None
    detail = GM_DRUM_DETAIL[gm]
    return gm, "cymbal" if detail == "hihat" else detail, detail
