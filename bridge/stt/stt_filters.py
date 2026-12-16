"""Guards against Whisper hallucinations for the Orca Glass voice input.

Whisper, trained on subtitled video, turns silence, noise or very short clips into YouTube-style
closing lines ("다음 영상에서 만나요", "구독과 좋아요", "MBC 뉴스 ..."). Three layers stop them:
1. `audio_gate`: skip clips that are too short or too quiet to hold speech (no transcription).
2. `keep_segment`: drop segments Whisper itself is unsure about (no_speech_prob, avg_logprob,
   compression ratio). VAD (in stt_worker.py) removes the silent stretches before that.
3. `is_hallucination`: drop a transcript made only of known hallucination phrases.
Pure numpy/stdlib so it can be tested without the model (test_stt_filters.py).
"""
import re
import unicodedata

import numpy as np

SAMPLE_RATE = 16000

# --- 1. audio gate ----------------------------------------------------------------------------
MIN_SECONDS = 0.5
# Level of the loudest 300 ms (10 loudest 30 ms frames), so one short word in a long clip still
# counts. Quiet room ≈ -60..-70 dBFS, speech at the mic ≈ -35..-12 dBFS. -50 leaves room for soft
# speech; VAD and the segment filters handle louder noise.
MIN_SPEECH_DBFS = -50.0
FRAME = int(0.03 * SAMPLE_RATE)
LOUDEST_FRAMES = 10


def audio_level(pcm: np.ndarray) -> tuple[float, float]:
    """(seconds, dBFS of the loudest 300 ms) for float32 PCM in [-1, 1]."""
    seconds = len(pcm) / SAMPLE_RATE
    n = len(pcm) // FRAME
    if n == 0:
        return seconds, -120.0
    frames = pcm[: n * FRAME].reshape(n, FRAME).astype(np.float64)
    rms = np.sqrt(np.mean(frames * frames, axis=1))
    loud = float(np.sqrt(np.mean(np.sort(rms * rms)[-LOUDEST_FRAMES:])))
    return seconds, 20 * np.log10(max(loud, 1e-6))


def audio_gate(pcm: np.ndarray) -> str | None:
    """Why the clip cannot hold speech ('short' / 'quiet'), or None when it is worth transcribing."""
    seconds, dbfs = audio_level(pcm)
    if seconds < MIN_SECONDS:
        return 'short'
    if dbfs < MIN_SPEECH_DBFS:
        return 'quiet'
    return None


# --- 2. segment confidence --------------------------------------------------------------------
# VAD already cut the silence, so no_speech_prob alone only drops a segment when it is very high;
# a lone "네" before a silent tail scores 0.64 / -0.68 and must stay.
NO_SPEECH_PROB = 0.85
UNSURE_NO_SPEECH = 0.6  # ... or above this with a weak logprob
UNSURE_LOGPROB = -0.8
# Short real words score low too (a lone "네" ≈ -0.85, no_speech 0.37).
LOW_LOGPROB = -1.0
MAX_COMPRESSION = 2.4  # repetitive loops ("감사합니다 감사합니다 ...")


def keep_segment(seg) -> bool:
    """`seg` is a faster-whisper Segment (no_speech_prob, avg_logprob, compression_ratio)."""
    if seg.no_speech_prob > NO_SPEECH_PROB:
        return False
    if seg.avg_logprob < LOW_LOGPROB:
        return False
    if seg.no_speech_prob > UNSURE_NO_SPEECH and seg.avg_logprob < UNSURE_LOGPROB:
        return False
    if seg.compression_ratio > MAX_COMPRESSION:
        return False
    return True


# --- 3. known hallucination phrases (the one list) ---------------------------------------------
# Matched loosely: spaces, punctuation and case are ignored, and a transcript is dropped only when
# nothing but these phrases (and filler) remains. Regexes over the normalized text (no spaces).
_PLEASE = r'(부탁(드립니다|드려요|해요|합니다)|눌러(주세요|주시고)|해(주세요|주시고)|잊지마세요)?'
HALLUCINATIONS = [
    r'다음영상에서(도|또)?(만나요|뵙겠습니다|봬요|뵐게요|만나겠습니다|만날게요)',
    r'다음(시간|에)에?(또|도)?(만나요|뵙겠습니다|봬요|뵐게요)',
    # "구독" must be there (a bare "좋아요" is a real answer)
    r'(좋아요|알림설정|댓글)?(와|과|및|하고|랑|이랑|그리고)?구독(과|와|하고|이랑|및|그리고)?(좋아요)?(와|과|및|그리고)?(알림설정)?' + _PLEASE,
    r'좋아요(와|과|및|하고|랑|이랑|그리고)(구독|알림설정)' + _PLEASE,
    r'(오늘도)?(끝까지)?(시청|청취)해?주셔서(정말)?(대단히)?(감사|고맙)(합니다|드립니다|해요|습니다)',
    r'(시청|청취)(감사|고맙)(합니다|드립니다)',
    r'(mbc|kbs|sbs|jtbc|ytn|ebs|연합)뉴스([가-힣]{2,4}(입니다|기자))?',
    r'[가-힣]{2,4}(입니다|기자)(mbc|kbs|sbs|jtbc|ytn|연합)뉴스',
    r'(한국어)?자막(제공|제작|협찬)(및광고)?(by[a-z0-9가-힣]+)?',
    r'(한국어)?자막by[a-z0-9가-힣]+',
    r'(영상)?편집(자막)?by[a-z0-9가-힣]+',
    r'(이|그)?영상은[가-힣a-z0-9]{0,20}(제작|지원|협찬)(되었습니다|받았습니다|했습니다|을받았습니다)',
    r'(thankyou|thanks)forwatching',
    r'(please)?(like(and)?)?subscribe',
    r'[음어아]+',  # filler only ("네", "응" are real answers and stay)
]
_HALLU = re.compile('(?:' + '|'.join(HALLUCINATIONS) + ')')


def normalize(text: str) -> str:
    text = unicodedata.normalize('NFKC', text).lower()
    return re.sub(r'[\W_]+', '', text)


def is_hallucination(text: str) -> bool:
    """True when `text` is made only of known hallucination phrases (or nothing at all)."""
    norm = normalize(text)
    return not _HALLU.sub('', norm)


def strip_hallucinations(text: str) -> tuple[str, list[str]]:
    """Drops the sentences of `text` that are only hallucination phrases (Whisper often glues
    "구독과 좋아요 부탁드립니다." onto real speech followed by silence). Returns (kept, dropped)."""
    parts = [p.strip() for p in re.split(r'(?<=[.!?~…])\s+', text.strip()) if p.strip()]
    kept = [p for p in parts if not is_hallucination(p)]
    return ' '.join(kept), [p for p in parts if is_hallucination(p)]
