"""Unit tests for stt_filters (no model needed).

Run: <stt-venv>/bin/python bridge/stt/test_stt_filters.py
"""
import unittest
from types import SimpleNamespace

import numpy as np

from stt_filters import SAMPLE_RATE, audio_gate, audio_level, is_hallucination, keep_segment, strip_hallucinations

HALLUCINATED = [
    '다음 영상에서 만나요!', '다음 영상에서 만나요~', '구독과 좋아요 부탁드립니다.', '구독과 좋아요',
    '좋아요와 구독 부탁드려요', '구독, 좋아요, 알림설정 부탁드립니다', '시청해 주셔서 감사합니다.',
    '오늘도 시청해주셔서 감사합니다!', 'MBC 뉴스 이덕영입니다.', 'MBC 뉴스', '자막 제공 및 광고',
    '한국어 자막 by 김철수', '다음 영상에서 만나요. 구독과 좋아요 부탁드립니다.', '시청해주셔서 감사합니다 다음 영상에서 만나요',
    'Thank you for watching!', '음...', '', '  ',
]
REAL = [
    '네', '응', '좋아요', '좋아요, 그렇게 진행해 주세요.', '감사합니다', '고마워요', '아니요',
    '다음 영상 편집 작업을 시작해 줘', '자막 파일 좀 확인해 줘', '구독 결제 모듈을 고쳐 줘',
    'MBC 뉴스 크롤러 테스트 돌려 줘', '지금 진행 중인 작업 상태를 알려줘.', '그거 하지 마',
]


def tone(seconds: float, dbfs: float) -> np.ndarray:
    t = np.arange(int(seconds * SAMPLE_RATE)) / SAMPLE_RATE
    return (np.sin(2 * np.pi * 220 * t) * np.sqrt(2) * 10 ** (dbfs / 20)).astype(np.float32)


class Filters(unittest.TestCase):
    def test_hallucinations_dropped(self):
        for t in HALLUCINATED:
            self.assertTrue(is_hallucination(t), t)

    def test_real_speech_kept(self):
        for t in REAL:
            self.assertFalse(is_hallucination(t), t)

    def test_strip_glued_outro(self):
        kept, dropped = strip_hallucinations('지금 상태를 알려줘. 구독과 좋아요 부탁드립니다.')
        self.assertEqual(kept, '지금 상태를 알려줘.')
        self.assertEqual(dropped, ['구독과 좋아요 부탁드립니다.'])
        self.assertEqual(strip_hallucinations('좋아요. 그렇게 해 주세요.'), ('좋아요. 그렇게 해 주세요.', []))
        self.assertEqual(strip_hallucinations('다음 영상에서 만나요!')[0], '')

    def test_gate(self):
        self.assertEqual(audio_gate(tone(0.3, -20)), 'short')
        self.assertEqual(audio_gate(np.zeros(3 * SAMPLE_RATE, np.float32)), 'quiet')
        self.assertEqual(audio_gate(tone(3, -60)), 'quiet')
        self.assertIsNone(audio_gate(tone(2, -30)))
        # one short word in a long, silent clip still counts
        clip = np.concatenate([np.zeros(10 * SAMPLE_RATE, np.float32), tone(0.4, -30)])
        self.assertIsNone(audio_gate(clip))
        self.assertAlmostEqual(audio_level(tone(1, -30))[1], -30, delta=0.5)

    def test_segments(self):
        seg = lambda nsp, lp, cr=1.0: SimpleNamespace(no_speech_prob=nsp, avg_logprob=lp, compression_ratio=cr)
        self.assertTrue(keep_segment(seg(0.37, -0.84)))  # a lone "네"
        self.assertTrue(keep_segment(seg(0.64, -0.68)))  # "네" before a silent tail
        self.assertFalse(keep_segment(seg(0.7, -0.9)))
        self.assertTrue(keep_segment(seg(0.05, -0.2)))
        self.assertFalse(keep_segment(seg(0.9, -0.2)))
        self.assertFalse(keep_segment(seg(0.1, -1.3)))
        self.assertFalse(keep_segment(seg(0.1, -0.2, 3.0)))


if __name__ == '__main__':
    unittest.main()
