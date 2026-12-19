# Even Hub store listing: Scinco

Project **Scinco**, package `dev.scinco.glasses`, hub.evenrealities.com. Name, tagline and
description are set with `evenhub update`; the rest is done in the portal (below). Field limits and review rules:
[CLI › Apps](https://hub.evenrealities.com/docs/cli/apps), [App submission](https://hub.evenrealities.com/docs/ship/app-submission).

## What to paste

| Field | Value |
|---|---|
| Name (≤ 20) | `Scinco` (the same as `plugin/app.json`) |
| Tagline (≤ 50), English | `Your AI coding agents, on your glasses` |
| Tagline (≤ 50), Korean | `내 PC의 AI 코딩 에이전트를 안경에서` |
| Description (≤ 2000) | `description.en.txt` and `description.ko.txt`. If the portal has one field only: English, a blank line, then Korean (together under 2000) |
| Screenshots | `screenshots/en/01…06.png`, `screenshots/ko/01…06.png`, in that order (06 = the PC list) |
| Icon | `images/evenhub/scinco-icon-24.png` (repository root), 24×24; the background layer is drawn in the portal |
| Privacy policy | https://scinco.dev/en/privacy (Korean: https://scinco.dev/privacy) |
| Terms | https://scinco.dev/en/terms (Korean: https://scinco.dev/terms) |
| Website | https://scinco.dev · docs https://docs.scinco.dev · code https://github.com/Imperfective/scinco |
| Developer, contact | Imperfective, hello@scinco.dev |

**Screenshots must be the glasses simulator's original captures: PNG, 576×288, RGBA, green UI on a transparent
background.** Even Hub rejected 0.8.10 for pictures on black ("Black-background screenshots are not acceptable").
Never flatten, resize or re-save them; the ones on black in `website/screens` are for the homepage and docs only.

They must also show what the submitted build draws, with made-up content. The ones here are drawn by this checkout
(`node scripts/app-shots.mjs glasses`, any system; it also writes the docs' and the README's copies). For another version,
take them from a checkout of its tag, in a separate folder with `npm ci` done in its `plugin/`:
`APP_DIR=/path/to/that/checkout scripts/store-shots.sh` (Linux; all six, both languages; only the store's files are written).

Check before every upload; it fails on an opaque, wrong-size, missing or not green file:
`node scripts/check-store-shots.mjs`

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
| Does it need a backend? | Yes, the user's own: the open-source Scinco bridge on their Mac, Linux or Windows (beta) PC, with Orca (https://orca.dev). Install: `curl -fsSL https://scinco.dev/install.sh \| sh`, on Windows `irm https://scinco.dev/install.ps1 \| iex` in PowerShell. Without a paired PC the glasses show what to do. |
| Which domains, and whose? | `relay.scinco.dev`: ours, a Cloudflare Worker (source in `relay/`) that forwards requests to the user's PC and stores no content. `*.trycloudflare.com`: the free Cloudflare quick tunnel the user's own PC opens; its host name is random, so a wildcard is needed. |
| What is stored on our side? | Per PC, in the relay only: bridge id, current tunnel address, hash of the registration secret, relay key, last registration time. Deleted after 60 days without a registration. |
| Payments? | None. Free, open source (MIT). |

## Changelog for the first public version (≤ 500 each)

- English: `See your PC's AI coding agents on your glasses: talk to them, answer with numbered buttons, and follow every session. Needs your own Mac, Linux or Windows (beta) PC with Orca.`
- Korean: `내 PC의 AI 코딩 에이전트를 안경에서: 말로 지시하고, 번호 버튼으로 답하고, 모든 세션을 봅니다. Orca가 설치된 내 Mac, Linux 또는 Windows(베타) PC가 필요합니다.`

## Note to the reviewer

> Scinco needs a PC running our open-source bridge. Please use our demo PC: in the app on the phone, enter the PC address
> and the 6-digit code. After that everything works from the glasses, also with the phone locked. The content is made up
> and nothing real runs, so please press everything. What to try:
> https://github.com/Imperfective/scinco/blob/main/website/store/REVIEWER.md
> PC address: `<address>` · Code: `<code>` · works until `<date>` · questions: hello@scinco.dev

`deploy/demo/demo.sh note` prints the three values. They go into the portal only, never into this repository. Extend the
demo before it ends while the review is open: `deploy/demo/demo.sh start 14`.

## What the owner clicks

Before submitting, on the glasses with the Beta build: lock the phone for 5 minutes and check the app still answers;
double-tap on the first screen and check the system exit dialog; then open Conversate.

In hub.evenrealities.com → **Scinco** → **Edit listing**:

1. **Requires the user's own backend**: change to **Yes**.
2. **Privacy policy** https://scinco.dev/en/privacy and **Terms** https://scinco.dev/en/terms.
3. **Screenshots**: run `node scripts/check-store-shots.mjs`, then upload `screenshots/en/01…06.png` (and `ko/` if the portal takes a second language).
4. **Permissions**, account, API key and domain answers: from the tables above.
5. **Developer, contact**: Imperfective, hello@scinco.dev, https://scinco.dev.
6. **Note to the reviewer**: the text above with the values of `deploy/demo/demo.sh note`.
7. Check the name, tagline, description and icon, which are already set. Save.

Then **Builds** → the version to publish → its **Beta** tag → **Public** → **Submit this build for review?** → **Confirm**. This is the
submission. Confirm stays grey while a listing field is missing. Paste the changelog above if the portal asks for one.

`dev.scinco.glasses` is permanent once published. The decision comes by email from noreply@evenrealities.com; the result
itself is in the portal. A published version cannot be rolled back, only replaced by a higher one.
