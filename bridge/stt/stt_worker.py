"""Speech-to-text worker for the Orca Glass bridge (faster-whisper, CPU, int8).

Protocol: one JSON object per line on stdin {"id", "path", "final"}; `path` holds raw PCM
(16 kHz, s16le, mono) as the glasses send it. Answers one JSON line
{"id", "text", "seconds", "dbfs", "dropped"?} or {"id", "error"} on stdout. `text` is "" when
the clip held no usable speech; `dropped` then says why (short, quiet, no-speech,
unsure(...)/hallucination <what Whisper made up>; also set when only some segments were dropped).
The model loads once; requests are handled in order.
Env: STT_MODEL (default small), STT_MODEL_DIR, STT_LANGUAGE (default ko).

Whisper makes up YouTube closing lines on silence and noise; stt_filters.py holds the guards.
"""
import json
import os
import sys

import numpy as np
from faster_whisper import WhisperModel

from stt_filters import audio_gate, audio_level, is_hallucination, keep_segment, strip_hallucinations

VAD = dict(
    threshold=0.5,
    min_speech_duration_ms=200,
    min_silence_duration_ms=600,
    speech_pad_ms=300,
)


def transcribe(model: WhisperModel, pcm: np.ndarray, lang: str, final: bool) -> dict:
    seconds, dbfs = audio_level(pcm)
    out = {'text': '', 'seconds': round(seconds, 2), 'dbfs': round(dbfs, 1)}
    gate = audio_gate(pcm)
    if gate:
        return {**out, 'dropped': gate}
    segments, _ = model.transcribe(
        pcm, language=lang, task='transcribe',
        beam_size=5 if final else 1,
        temperature=[0.0, 0.2, 0.4] if final else 0.0,
        vad_filter=True, vad_parameters=VAD,
        condition_on_previous_text=False,
        no_speech_threshold=0.6, log_prob_threshold=-1.0, compression_ratio_threshold=2.4,
    )
    kept, dropped = [], []
    for s in segments:
        t = s.text.strip()
        if not t:
            continue
        if not keep_segment(s):
            dropped.append(f'unsure({s.no_speech_prob:.2f},{s.avg_logprob:.2f}) {t}')
        else:
            t, made_up = strip_hallucinations(t)
            dropped += [f'hallucination {m}' for m in made_up]
            if t:
                kept.append(t)
    text = ' '.join(kept).strip()
    if text and is_hallucination(text):
        dropped.append(f'hallucination {text}')
        text = ''
    if text:
        return {**out, 'text': text, **({'dropped': '; '.join(dropped)} if dropped else {})}
    return {**out, 'dropped': '; '.join(dropped) or 'no-speech'}


def main() -> None:
    model = WhisperModel(
        os.environ.get('STT_MODEL', 'small'), device='cpu', compute_type='int8',
        download_root=os.environ.get('STT_MODEL_DIR') or None,
    )
    lang = os.environ.get('STT_LANGUAGE', 'ko')
    print(json.dumps({'ready': True}), flush=True)

    for line in sys.stdin:
        try:
            req = json.loads(line)
        except ValueError:
            continue
        try:
            pcm = np.fromfile(req['path'], dtype='<i2').astype(np.float32) / 32768.0
            res = transcribe(model, pcm, lang, bool(req.get('final')))
            print(json.dumps({'id': req.get('id'), **res}, ensure_ascii=False), flush=True)
        except Exception as err:  # noqa: BLE001 - report every failure to the bridge
            print(json.dumps({'id': req.get('id'), 'error': str(err)}), flush=True)


if __name__ == '__main__':
    main()
