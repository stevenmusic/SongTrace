"""Render piano benchmark + aligned labels without committing sample assets.

Usage: python tests/render-piano-fixture.py /path/to/TimGM6mb.sf2 /tmp/piano
The optional benchmark requires libfluidsynth on your machine. The default
test suite, application and browser do not depend on this utility.
"""
import ctypes as c
import ctypes.util
import json
from pathlib import Path
import sys
import wave

NOTES = [
    (.2, .48, 48, 95), (.2, .40, 60, 88), (.2, .4, 64, 82), (.2, .45, 67, 92),
    (.73, .19, 72, 92), (1.08, .31, 72, 80), (1.25, .31, 76, 72),
    (1.43, .18, 77, 82), (1.63, .15, 79, 82), (1.82, .2, 81, 82), (2.2, .60, 30, 92),
]
SR = 22050

def render(soundfont, output):
    libname = ctypes.util.find_library('fluidsynth')
    if not libname:
        raise RuntimeError('libfluidsynth is required for this optional benchmark')
    lib = c.CDLL(libname)
    def api(name, result, *args):
        fn = getattr(lib, name)
        fn.restype, fn.argtypes = result, args
        return fn
    p, i, s = c.c_void_p, c.c_int, c.c_char_p
    settings = api('new_fluid_settings', p)()
    api('fluid_settings_setnum', i, p, s, c.c_double)(settings, b'synth.sample-rate', SR)
    synth = api('new_fluid_synth', p, p)(settings)
    try:
        if api('fluid_synth_sfload', i, p, s, i)(synth, bytes(soundfont), 1) < 0:
            raise RuntimeError('could not load requested SoundFont')
        api('fluid_synth_program_change', i, p, i, i)(synth, 0, 0)
        noteon = api('fluid_synth_noteon', i, p, i, i, i)
        noteoff = api('fluid_synth_noteoff', i, p, i, i)
        stereo = api('fluid_synth_write_s16', i, p, i, p, i, i, p, i, i)
        events = sorted(
            [(round(t * SR), 1, pitch, v) for t, _, pitch, v in NOTES]
            + [(round((t + d) * SR), 0, pitch, v) for t, d, pitch, v in NOTES]
        ) + [(SR * 4, -1, 0, 0)]
        last = 0
        with wave.open(str(output) + '.wav', 'wb') as w:
            w.setparams((1, 2, SR, 0, 'NONE', 'not compressed'))
            for at, kind, pitch, velocity in events:
                n, last = at - last, at
                if n:
                    samples = (c.c_int16 * (2 * n))()
                    stereo(synth, n, samples, 0, 2, samples, 1, 2)
                    mono = (c.c_int16 * n)(*(int((samples[k] + samples[k + 1]) / 2)
                                               for k in range(0, 2 * n, 2)))
                    w.writeframes(mono)
                if kind == 1:
                    noteon(synth, 0, pitch, velocity)
                elif kind == 0:
                    noteoff(synth, 0, pitch)
        Path(str(output) + '.json').write_text(json.dumps([note[:3] for note in NOTES]))
    finally:
        api('delete_fluid_synth', None, p)(synth)
        api('delete_fluid_settings', None, p)(settings)

if __name__ == '__main__':
    render(Path(sys.argv[1]), Path(sys.argv[2]))
