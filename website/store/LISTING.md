# Even Hub store listing: Scinco (prepared, not submitted)

Project **Scinco**, package `dev.scinco.glasses`, hub.evenrealities.com. Field limits and review rules:
[CLI › Apps](https://hub.evenrealities.com/docs/cli/apps), [App submission](https://hub.evenrealities.com/docs/ship/app-submission).

## What to paste

| Field | Value |
|---|---|
| Name (≤ 20) | `Scinco` (the same as `plugin/app.json`) |
| Tagline (≤ 50), English | `Your AI coding agents, on your glasses` |
| Tagline (≤ 50), Korean | `내 PC의 AI 코딩 에이전트를 안경에서` |
| Description (≤ 2000) | `description.en.txt` and `description.ko.txt`. If the portal has one field only: English, a blank line, then Korean (together under 2000) |
| Screenshots | `screenshots/en/01…05.png`, `screenshots/ko/01…05.png`, in that order |
| Icon | `images/evenhub/scinco-icon-24.png` (repository root), 24×24; the background layer is drawn in the portal |
| Privacy policy | https://scinco.dev/en/privacy (Korean: https://scinco.dev/privacy) |
| Terms | https://scinco.dev/en/terms (Korean: https://scinco.dev/terms) |
| Website | https://scinco.dev · docs https://docs.scinco.dev · code https://github.com/Imperfective/scinco |
| Developer, contact | Imperfective, hello@scinco.dev |

The Even Hub docs give no pixel size for screenshots, only "capture them via the simulator's screenshot function".
Ours are the simulator's captures at the display's own 576×288, with made-up content. Take them again when the screens
or the version change: `PY=python-with-Pillow scripts/store-shots.sh`.

## Permissions

| Permission | English | Korean |
|---|---|---|
| `network` | Connects only to the Scinco bridge on your own PC, through relay.scinco.dev or your own Cloudflare tunnel address. | 내 PC의 Scinco 브리지에만 연결합니다. relay.scinco.dev 또는 내 Cloudflare 터널 주소를 거칩니다. |
| `g2-microphone` | What you say while holding (or after "Hey Scinco", if you turn it on) goes to your own PC for speech-to-text. The wake word is off by default and detected on the phone. | 길게 누르는 동안(또는 켠 경우 "헤이 신코" 다음에) 말한 것만 내 PC로 보내 글자로 바꿉니다. 웨이크 워드는 기본 꺼짐이고 폰 안에서 판별합니다. |

## Account, API key and backend questions

| Question | Answer |
|---|---|
| Does the app need an account? | No Scinco account. The user pairs the app with their own PC by a one-time 6-digit code (5 minutes). The agents on that PC use the user's own AI account, signed in on the PC, never in the app. |
| Does it need an API key? Are keys in the package? | No. The app asks for no API key and the `.ehpk` contains none. The only credential is a token the user's PC gives to each paired phone; the PC stores its hash and can revoke it. |
| Does it need a backend? | Yes, the user's own: the open-source Scinco bridge on their Mac or Linux PC, with Orca (https://orca.dev). Install: `curl -fsSL https://scinco.dev/install.sh \| sh`. Without a paired PC the glasses show what to do. |
| Which domains, and whose? | `relay.scinco.dev`: ours, a Cloudflare Worker (source in `relay/`) that forwards requests to the user's PC and stores no content. `*.trycloudflare.com`: the free Cloudflare quick tunnel the user's own PC opens; its host name is random, so a wildcard is needed. |
| What is stored on our side? | Per PC, in the relay only: bridge id, current tunnel address, hash of the registration secret, relay key, last registration time. Deleted after 60 days without a registration. |
| Payments? | None. Free, open source (MIT). |

## Changelog for the first public version (≤ 500 each)

- English: `See your PC's AI coding agents on your glasses: talk to them, answer with numbered buttons, and follow every session. Needs your own Mac or Linux PC with Orca.`
- Korean: `내 PC의 AI 코딩 에이전트를 안경에서: 말로 지시하고, 번호 버튼으로 답하고, 모든 세션을 봅니다. Orca가 설치된 내 Mac 또는 Linux PC가 필요합니다.`

## Note to the reviewer

> Scinco needs a PC running our open-source bridge, so please use the review PC below. In the app on the phone, enter
> the PC address and the 6-digit code; after that everything works from the glasses, also with the phone locked.
> PC address: `<address>`. Code: write to hello@scinco.dev and we send a fresh one (a code is valid for 5 minutes).

The review PC should be a separate bridge with made-up data, never someone's real one: `cd bridge && npm run demo`
(`BRIDGE_ADAPTER=fake`) behind its own tunnel, kept on during the review. It is not set up yet.

## What the owner clicks

Before submitting:

1. Decide the name. `dev.scinco.glasses` is permanent once published, and "Scinco" must be cleared as a trademark.
2. Read `privacy.*.md` and `terms.*.md`, which are live at the addresses above.
3. Set up the review PC (above) and choose how the reviewer gets a code.
4. On the glasses, with the Beta build: lock the phone for 5 minutes and check the app still answers; double-tap on the
   first screen and check the system exit dialog; then open Conversate.

In hub.evenrealities.com → **Scinco**:

1. **Builds** → upload the final `.ehpk` → paste the changelog → **Add build**.
2. Click its **Private** tag → **Beta** → **Promote to Beta**. Do the glasses checks with this build.
3. **Edit listing**: paste name, tagline, description, permissions, developer information, privacy policy; add the
   screenshots; set the icon and its background. Save.
4. Click the build's tag → **Public** → **Submit this build for review?** → **Confirm**. This is the submission.
   Confirm stays grey while a listing field is missing.
5. The decision comes by email from noreply@evenrealities.com; the result itself is in the portal. A published version
   cannot be rolled back, only replaced by a higher one.
