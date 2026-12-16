#!/usr/bin/env bash
# Makes "Hey Scinco" and other phrases with piper TTS (throwaway venv in $DIR) and scores them with plugin/src/wake.ts.
set -euo pipefail
DIR=${DIR:-/tmp/waketest}; mkdir -p "$DIR"; cd "$DIR"
[ -x venv/bin/python ] || { python3 -m venv venv; venv/bin/pip install -q piper-tts; }
for v in en_US-lessac-medium en_US-ryan-medium; do [ -f $v.onnx ] || venv/bin/python -m piper.download_voices $v; done
gen() { # voice text length_scale out
  echo "$2" | ./venv/bin/python -m piper -m $1 --length-scale $3 --noise-scale 0.8 --noise-w-scale 0.9 -f tmp.wav >/dev/null 2>&1
  ffmpeg -y -loglevel error -i tmp.wav -ar 16000 -ac 1 -f s16le "$4"
}
V=en_US-lessac-medium.onnx
rm -f ./*.pcm
for s in 0.9 1.0 1.12; do gen $V "Hey Scinco." $s enroll-$s.pcm; done
for s in 0.95 1.05 1.2; do gen $V "Hey Scinco." $s pos-$s.pcm; done
for p in "Hey Cisco." "Hey, sing." "Scinco." "Hey Sinko." "Hey buddy." "Hey, think so." "Okay, Scott." "Hey Glass." "Play some music." "What time is it?"; do gen $V "$p" 1.0 "neg-$(echo $p | tr -dc 'a-zA-Z').pcm"; done
gen en_US-ryan-medium.onnx "Hey Scinco." 1.0 other-voice.pcm
node "$OLDPWD/$(dirname "$0")/wake-eval.ts" "$DIR/"
