---
title: Voice and wake word
description: Press and hold to speak, live speech-to-text, “Hey Scinco”.
---

## Press and hold to speak

Press and hold the touchpad to start listening. Your words appear live; tap **Done speaking** for the confirm screen. You always confirm before anything is sent.

- Speech recognition runs **on your PC** (faster-whisper). Audio goes only to your PC and is not stored.
- English and Korean are understood.
- If nothing was understood you get “Didn't catch that, please say it again”.
- The first recognition takes a while: the model (about 500 MB) downloads first.

## Wake word “%WAKE_EN%” / “%WAKE_KO%”

A hands-free way to start. **Off by default.** Turn it on in the phone settings and record your voice a few times.

- Processed **on your phone only**: the glasses microphone is compared on the phone with your recorded voice. Only features (MFCC) are stored, never audio.
- Only what you say **after** it goes to your PC.
- Works while the app is open and may stop in the background. The microphone stays on, which uses more battery.

While it is on, the **microphone button** in the phone's message box starts listening too, as if you had said “%WAKE_EN%”.
