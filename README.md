# Scinco

**Your IDE. Beyond the screen.**

🌐 **[scinco.dev](https://scinco.dev/en/)** · [Docs](https://docs.scinco.dev/en/)

[한국어](#한국어) · [English](#english)

**Every Orca on every PC, on your glasses.** Scinco is a free, open-source app for **Even Realities G2** smart
glasses: see what your AI coding agents are doing, answer them, and give them work by voice.
Your bots run in **Orca** on your own PC with your own Claude account. The glasses app talks only to your PC.

```
[G2 glasses] ⇄ BLE ⇄ [Even app: Scinco] ⇄ HTTPS ⇄ (relay) ⇄ Cloudflare tunnel ⇄ [your PC: scinco bridge] ⇄ Orca ⇄ Claude
```

<p>
<img src="images/en/01-chat.png" width="288" alt="A bot's answer on the glasses, with what is left of the AI account at the top right">
<img src="images/en/02-choice.png" width="288" alt="A decision as numbered buttons">
<img src="images/en/03-sessions.png" width="288" alt="Worker sessions at a glance">
<img src="images/en/04-bots.png" width="288" alt="Several bots">
<img src="images/en/06-pcs.png" width="288" alt="Several PCs in one list">
<img src="images/en/05-speak.png" width="288" alt="Speaking to a bot">
</p>
<p><img src="website/screens/en/widget.png" width="584" alt="The Widget on the glasses: a line per work with its mark, name and time, and the AI account's limit on the last line. Left the card, right opened"></p>
<p>
<img src="website/screens/en/phone-chat.png" width="195" alt="The phone: a question from the bot, with reply buttons in the chat">
<img src="website/screens/en/phone-switcher.png" width="195" alt="Switch PC or bot: each PC with its bots">
<img src="website/screens/en/phone-settings.png" width="195" alt="The phone's settings on another PC: PC, bot and session, the bot's limit, Send limits on">
<img src="website/screens/en/phone-black.png" width="195" alt="The phone in the black theme: the bot asks whether to allow a command">
</p>

*Made-up content. Glasses screens (576x288) as the app draws them in the Even Hub simulator. The Widget is drawn by the
glasses themselves: here its text from the relay, laid out with the app's own drawing code. The phone page in Chrome.*

Install on your PC, then run `scinco pair`:

```sh
curl -fsSL https://scinco.dev/install.sh | sh     # macOS, Linux
```
```powershell
irm https://scinco.dev/install.ps1 | iex          # Windows (beta), in PowerShell (lines start with PS C:\>)
```
```bat
powershell -ExecutionPolicy Bypass -Command "irm https://scinco.dev/install.ps1 | iex"
```

*The last line is for the Windows Command Prompt, cmd (lines start with `C:\>`).*

> Maintained by [Imperfective](https://github.com/Imperfective) · releases: [GitHub Releases](../../releases) · history: [docs/history.md](docs/history.md) · contributing: [CONTRIBUTING.md](CONTRIBUTING.md).

---

## 한국어

홈페이지: **[scinco.dev](https://scinco.dev/)** · 설명서: [docs.scinco.dev](https://docs.scinco.dev/)

### 무엇인가요

**Your IDE. Beyond the screen.** Scinco 는 AI 코딩 에이전트를 위한 무료·오픈 소스 원격 인터페이스입니다. Even Realities
G2 안경에서 시작해, 화면을 보지 않고도 에이전트가 무엇을 하는지 보고, 승인하고, 지시합니다.

- 안경에서 봇과 이야기합니다: 길게 눌러 말하기(또는 웨이크 워드 "헤이 신코"), 답은 안경 화면에.
- 봇은 PC 의 Orca 에서 도는 Claude 채팅입니다. 봇마다 자기 폴더(규칙 `CLAUDE.md`, 기억 `NOTES.md`)가 있고,
  긴 일은 워커 세션으로 맡깁니다. 안경에서 봇 → 세션 → 내용 세 단계로 보고, 직접 지시하고, 닫습니다.
- 봇이 결정을 물으면 안경·폰에 번호 버튼이 뜹니다. 위험한 선택(push, 배포, 삭제 …)은 두 번 눌러야 합니다.
- 안경 화면은 한눈에 읽힙니다. 표시 하나는 어디서나 같은 뜻입니다: ● 답변 필요, ○ 작업 중, ■ 끝남.
  머리줄 오른쪽 끝에는 AI 계정의 남은 한도가 나옵니다.
- 안경 알림과 위젯 (Even 앱 2.5.0 이상): 답이 필요하거나 일이 끝나면 안경에 알림이 뜹니다. 위젯은 일마다 한 줄
  (표시, 이름, 시간)인 보드이고, 마지막 줄에 남은 한도가 나옵니다.
- 폰의 Scinco 는 내 봇과 주고받는 메신저입니다. 질문에는 대화 안의 버튼으로 답하고, 웨이크 워드를 켜면 메시지 칸의
  마이크 버튼으로 말합니다. 테마는 기본, 밝게, 검정. 설정은 지금 있는 곳을 PC › 봇 › 세션으로 보여 줍니다.
- 위의 봇 이름을 누르면 PC·봇 바꾸기가 열리고, 봇이 그 PC 아래에 묶여 있습니다(PC › 봇).
- Orca 의 **Needs you** 항목도 그 봇의 "확인 필요 (n)" 에 함께 나옵니다(등록한 다른 PC 의 봇 포함). 고르거나 말한 답은
  그 봇에게 내 메시지로 가고, 항목 상태는 봇이 바꿉니다. 자세히: [docs/orca-adapter.md](docs/orca-adapter.md#needs-you-항목)
- 모델·노력 바꾸기, 봇 만들기·끄기·삭제, 연결된 기기 관리.

<p>
<img src="images/ko/01-chat.png" width="288" alt="안경에 뜬 봇의 답. 오른쪽 위에 AI 계정의 남은 한도">
<img src="images/ko/02-choice.png" width="288" alt="번호 버튼으로 고르기">
<img src="images/ko/06-pcs.png" width="288" alt="여러 PC 를 한 목록에">
</p>
<p><img src="website/screens/ko/widget.png" width="584" alt="안경의 위젯: 일마다 표시, 이름, 시간 한 줄, 마지막 줄에 남은 한도. 왼쪽은 카드, 오른쪽은 펼친 모습"></p>
<p>
<img src="website/screens/ko/phone-chat.png" width="195" alt="폰: 봇의 질문과 대화 안의 답 버튼">
<img src="website/screens/ko/phone-switcher.png" width="195" alt="PC·봇 바꾸기: PC 마다 그 PC 의 봇">
<img src="website/screens/ko/phone-settings.png" width="195" alt="다른 PC 에 있을 때의 폰 설정: PC, 봇, 세션, 그 봇의 한도, 켜진 한도 보내기">
<img src="website/screens/ko/phone-black.png" width="195" alt="검정 테마의 폰: 명령을 허용할지 묻는 봇">
</p>

*예시 내용입니다. 안경 화면은 Even Hub 시뮬레이터에서 앱이 그린 그대로이고, 위젯은 안경이 직접 그리므로 릴레이가 만든
글을 앱의 그리기 코드로 배치했습니다. 폰 화면은 Chrome 에서 연 실제 페이지입니다.*

### 모든 PC의 Orca를 한곳에서

서버, 맥북, 집 PC, SSH로 쓰는 서버. Orca가 어디에서 돌든 안경 하나로 보고 지시하는 것이 Scinco 의 목표입니다.

- **PC → 봇 → 세션** (0.8.9): 모든 PC를 한 목록에 모으고, 답을 기다리는 PC를 먼저 보여 줍니다. 꺼진 PC는 **꺼짐**과 마지막
  상태로 남습니다. PC를 넣는 방법은 두 가지이고 함께 써도 됩니다.
  - **허브에 등록**: 늘 켜 두는 PC(허브)에만 Scinco 를 설치하고, 허브에서 `scinco add-pc` 가 보여 주는 한 줄을
    다른 PC의 터미널에 붙여 넣습니다. 그 PC에는 Orca 만 있으면 됩니다. ([아래](#다른-pc-붙이기-한-줄))
  - **폰에 추가**: 그 PC에도 Scinco 를 설치하고, 폰의 PC 목록 아래 "PC 추가"에 주소와 6자리 코드를 넣습니다. 허브가 꺼져도 됩니다.
- **PC가 꺼지거나 초기화돼도 이어지는 기록**: 봇과 세션, 대화를 암호화해 내 GitHub 비공개 저장소에 보관합니다
  (`scinco memory connect`). 새 PC에서는 `scinco restore --repo=<owner/name>` 으로 되살립니다.

자세히: [여러 PC에서 쓰기](website/docs/src/content/docs/multi-pc.md)

### 지원 도구

| 도구 | 상태 | 어떻게 |
|---|---|---|
| [Orca](https://orca.dev) | 지원 | 봇 = Orca 의 Claude 채팅, 긴 일은 Orca 워커 세션 |
| Claude Code (`claude`) | 베타 | "+ 새 세션"/"+ 새 봇" 에서 에이전트로 고르기 (내 계정으로 로그인된 CLI) |
| OpenAI Codex (`codex`) | 베타 | 같은 방식 (`codex app-server`) |
| ACP 에이전트 | 베타 | OpenCode, Gemini CLI, Claude Code ACP 어댑터, Antigravity(`agy`), GitHub Copilot CLI 등 |
| VS Code 계열 에디터 | 베타 | `vscode/` 의 Scinco Link 확장: VS Code, Cursor, Windsurf, Antigravity, VSCodium |

각 도구의 이용 약관과 요금은 그 도구의 것입니다. Scinco 는 내 PC 에 설치된 도구를 내 계정으로 실행할 뿐입니다.

### 에이전트와 에디터 (베타)

Orca 봇 말고도 PC 에 설치된 코딩 에이전트를 안경에서 바로 다룰 수 있습니다. 모두 **내 계정**으로 로그인된 내 PC 의
CLI 를 브리지가 실행할 뿐이고, Scinco 는 AI 계정 정보를 보관하지 않습니다.

- **"+ 새 세션"**: 에이전트(봇의 Orca 워커, Claude Code, Codex, ACP 에이전트)를 고르고, 최근 폴더나 "찾아보기"로
  프로젝트 폴더를 고른 뒤 할 일을 말합니다. 세션은 그 봇의 세션 목록에 나오고, 에이전트의 질문·승인은 번호 버튼으로
  옵니다(마지막 "기타"는 말로 답하기). 폰/브라우저 `/chat` 에서도 같습니다.
- **"+ 새 봇"**: 할 일을 말한 뒤 에이전트와 폴더를 고르면 그 에이전트로 도는 봇이 됩니다. 고른 프로젝트 폴더는
  "봇 삭제" 로 지워지지 않습니다.
- 지원: Claude Code(`claude`), OpenAI Codex(`codex`), ACP(Agent Client Protocol) 에이전트 — OpenCode, Gemini CLI,
  Claude Code ACP 어댑터, Antigravity(`agy`), GitHub Copilot CLI 등. 각 도구를 설치하고 한 번 로그인해 두세요.
- **에디터**: `vscode/` 의 Scinco Link 확장(VS Code, Cursor, Windsurf, Antigravity, VSCodium)을 설치하고
  "Scinco: Connect" 에 연결 코드를 넣으면, 안경 봇 목록에 "▣ 에디터" 가 생깁니다. 문제(오류·경고, 눌러서 그 줄 열기),
  열린 파일, 작업 실행, 알림 보내기. 터미널 명령은 에디터에서 한 번 더 확인합니다.
- 폴더 찾아보기는 홈 폴더 안만 됩니다(`AGENT_ROOTS` 로 바꿀 수 있음).

### 필요한 것

- Even Realities G2 안경과 Even 앱 (iPhone 또는 Android)
- PC: macOS, Linux 또는 Windows ([베타](#windows-베타))
- PC 에 [Orca](https://orca.dev) 설치, 로그인, Orca 에 Claude Code 설치 후 **내 Claude 계정(구독)으로 로그인**.
  봇은 내 Claude 사용량으로 돕니다.
- Node.js 22.18 이상 (없으면 Orca 에 들어 있는 Node 를 씁니다), 음성 입력에는 python3 (venv).
  Windows 는 [python.org](https://python.org) 의 Python 3. 없으면 음성만 꺼 두고 설치합니다

### 설치 (PC)

**macOS · Linux** — 터미널에서:

```sh
curl -fsSL https://scinco.dev/install.sh | sh
```

**Windows(베타), PowerShell** — 줄이 `PS C:\>` 로 시작하는 창에서:

```powershell
irm https://scinco.dev/install.ps1 | iex
```

**Windows(베타), 명령 프롬프트(cmd)** — 줄이 `C:\>` 로 시작하는 창에서 (PowerShell 에서도 됩니다):

```bat
powershell -ExecutionPolicy Bypass -Command "irm https://scinco.dev/install.ps1 | iex"
```

`'irm'은(는) 내부 또는 외부 명령 … 이 아닙니다` 가 나오면 PowerShell 용 줄을 cmd 에 붙여 넣은 것입니다. 위의 cmd 용 줄을 쓰세요.

같은 파일이 저장소에도 있습니다: [install.sh](install.sh), [install.ps1](install.ps1)
(`https://raw.githubusercontent.com/Imperfective/scinco/main/…`). 먼저 읽어 보고 실행해도 됩니다.

설치 프로그램이 하는 일 (sudo·관리자 권한 없음):

1. Orca 가 설치·실행·로그인되어 있는지, Claude 에이전트가 있는지 확인
2. 앱을 `~/.local/share/scinco` 에, 명령 `scinco` 을 `~/.local/bin` 에 (Windows 는 `%USERPROFILE%` 아래 같은 자리, 내 PATH 에도 추가)
3. cloudflared 를 받아 무료 Cloudflare 빠른 터널(계정 필요 없음)을 엽니다
4. 음성 인식: faster-whisper 를 자기 venv 에 설치 (모델은 처음 쓸 때 받음). 끄려면 `| sh -s -- --no-voice`,
   Windows PowerShell 에서는 `& ([scriptblock]::Create((irm https://scinco.dev/install.ps1))) --no-voice`
5. 기본 봇 "Scinco" 을 `~/Scinco/Scinco` 에 만들고 Orca 에 등록
6. user 서비스로 등록 (Linux: systemd `--user`, macOS: launchd, Windows: 작업 스케줄러) — 재부팅 후에도 다시 뜹니다.
   Windows 는 로그인한 뒤 창 없이 시작합니다
7. **PC 주소**와 **6자리 연결 코드**를 보여 줍니다 (휴대폰 브라우저 채팅용 QR 도)

### 다른 PC 붙이기 (한 줄)

늘 켜 두는 PC(허브, macOS 또는 Linux)에 Scinco 를 설치했다면, 허브에서 `scinco add-pc` 를 실행하세요. 허브 주소가 채워진
한 줄이 운영체제별로 나옵니다. 붙일 PC 에서 Orca 를 켜 두고 그 줄을 터미널에 붙여 넣으면 끝입니다. 줄에 비밀 값은 없습니다.

```sh
curl -fsSL https://scinco.dev/add-pc.sh | bash -s -- <사용자>@<허브> '집 PC'
```
```bat
powershell -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((irm https://scinco.dev/add-pc.ps1))) <사용자>@<허브> '집 PC'"
```

위는 macOS·Linux, 아래는 Windows(베타, PowerShell 과 cmd 모두)입니다. 그 PC 가 허브로 SSH 터널을 열고(공유기 포트 안 엶), Orca 의
연결 링크를 그 SSH 로만 보냅니다. 화면 원격 조작 권한은 주지 않습니다. macOS·Linux 는 허브에 키로 들어가져야 하고
(`ssh-copy-id`), Windows 는 키가 없으면 만들고 허브 비밀번호를 한 번 묻습니다.
빼려면 같은 줄의 `<사용자>@<허브> '집 PC'` 자리에 `--remove` 를 넣으세요.
같은 줄이 그 PC 의 AI 계정 남은 한도를 5분마다 허브로 보내는 작업도 켭니다(퍼센트·창 길이·리셋 시각만, 이메일·계정 이름은
안 보냄). 그래서 그 PC 의 봇 머리줄에도 한도가 나옵니다. macOS·Linux 는 Node.js 가 필요하고(Orca 에 들어 있음), 없으면 그렇다고
알려 줍니다. 허브가 이미 다른 방법으로 아는 PC(Orca 에서 직접 연결)는 같은 줄 끝에 `--limits-only` 를 붙여 한도만 보내세요.
폰의 설정 › 이 PC 의 설정 › 한도 보내기로 PC 마다 끄고 켤 수 있고, 끄면 그 PC 의 한도는 어디에도 안 보이고 허브도 저장하지 않습니다.
메일로만 허브에 닿는 PC 는 한도가 나오지 않습니다. Orca 밖(따로 연 터미널, claude.ai, 데스크톱 앱)에서 쓴 계정은 "사용 중"으로 잡히지 않고,
모델 전용 한도(Fable 주간)는 브리지 봇에만 나옵니다.

### Windows (베타)

Windows 11 에서 시험했습니다. 실제로 로그아웃했다가 다시 로그인하기, Windows 10, ARM, WSL 은 아직 시험하지 않았습니다.
문제가 있으면 [이슈](../../issues)에 알려 주세요. 안 되는 것:

- 로그인하기 전에는 시작하지 않고, 로그아웃하면 멈춥니다.
- Windows PC 는 허브가 될 수 없습니다. 허브에 붙거나, Scinco 를 설치해 폰에 바로 추가하는 것은 됩니다.
- Windows Script Host 나 PowerShell 을 막은 회사 PC 에서는 돌지 않습니다.

### 연결 (폰)

1. Even 앱 > Even Hub 에서 **Scinco** 설치 후 열기
2. 첫 화면 "PC에서 scinco 를 실행하고 6자리 코드를 입력하세요" 에 PC 에 나온 **PC 주소**와 **6자리 코드** 입력
3. 끝. 코드는 5분 동안 한 번만 쓸 수 있습니다. 새 코드: PC 에서 `scinco pair`

Even Hub 의 Scinco 는 Even 의 심사를 거친 뒤에 새 버전으로 바뀝니다. 이 페이지는 가장 새 버전을 설명하고, 버전마다
바뀐 점은 [docs/history.md](docs/history.md) 에 있습니다.

폰 브라우저에서도 같은 봇과 이야기할 수 있습니다: PC 에 나온 `…/chat` 주소(또는 QR)를 열고 같은 방식으로 코드를 넣으세요.

### PC 주소가 바뀌면

무료 빠른 터널은 cloudflared 가 다시 시작될 때(재부팅 등) 주소가 바뀝니다.

- **릴레이 사용 (기본)**: PC 는 바뀐 터널 주소를 릴레이에 스스로 다시 등록합니다. 폰은 고정된 PC 주소
  (`abcd-efgh-jkmn` 같은 브리지 id)로 릴레이를 거쳐 오므로 **아무것도 다시 할 필요가 없습니다**.
- **릴레이 없이** (`scinco setup --no-relay`): PC 주소는 터널 이름(`단어-단어-단어-단어`)입니다. 바뀌면
  `scinco url` 로 새 주소를 보고, 폰 설정 화면에 **주소만** 넣으면 됩니다 (코드 필요 없음, 같은 PC 인지 확인 후
  다시 연결).
- 자기 Cloudflare 이름 있는 터널이나 고정 주소가 있으면: `scinco setup --url=https://glass.my-domain.com`.
  (Even 앱은 앱에 등록된 주소로만 접속할 수 있어서, 이 경우 그 주소를 허용한 앱 빌드가 필요합니다.)

### 보안 모델

- **토큰**: 폰마다 연결할 때 자기 토큰을 받습니다. PC 는 토큰의 SHA-256 만 저장합니다 (`~/.config/scinco/devices.json`, 600).
- **연결 코드**는 PC 터미널(`scinco pair`) 이나 이미 연결된 기기에서만 만들 수 있습니다. 6자리, 5분, 한 번.
  틀린 코드 5번이면 그 IP 는 15분 잠기고, 한 코드는 20번 틀리면 버려집니다. 틀린 토큰 10번(10분)도 15분 잠김.
- **PC 의 마스터 토큰**은 PC 의 관리 소켓(`~/.config/scinco/admin.sock`, 600)에서만 통합니다. 터널로는 절대 안 통합니다.
- **연결된 기기**: 폰·브라우저 설정 또는 `scinco devices` / `scinco revoke <id>` 로 보고 끊습니다. 끊은 기기는 즉시 잠깁니다.
- **폰은 연결했던 PC 인지 확인합니다**: 토큰을 보내기 전에 브리지 id 를 확인하므로, 잘못된 주소로 토큰을 보내지 않습니다.
- **데이터**: 대화·코드·음성은 내 PC 와 내 Claude 계정에만 갑니다. 분석·추적 없음.
  - 릴레이를 쓰면 요청은 릴레이(Cloudflare Worker)를 지나갑니다. TLS 는 Cloudflare 에서 끝나므로 릴레이는 지나가는
    요청(경로, 헤더의 기기 토큰, 본문)을 메모리에서 볼 수 있지만 **아무것도 기록·저장하지 않습니다** (로그·관측 꺼짐).
    릴레이가 저장하는 것: 브리지 id, 지금 터널 주소, 등록 비밀의 해시, 릴레이 키, 마지막 등록 시각. 코드는 `relay/` 에 있고 직접 띄울 수도 있습니다.
  - 릴레이 없이 쓰면 폰 ⇄ Cloudflare 터널 ⇄ 내 PC 뿐입니다 (Cloudflare 가 TLS 를 끝내는 것은 같음).
- **웨이크 워드**(기본 꺼짐)는 폰 안에서만 처리합니다: 안경 마이크 소리를 내가 등록한 목소리(MFCC 특징만 저장, 소리는
  저장 안 함)와 폰에서 비교하고, "헤이 신코" 을 들은 뒤에 한 말만 PC 로 갑니다. 앱이 열려 있을 때만 동작하고
  백그라운드에서는 멈출 수 있으며, 마이크가 계속 켜져 있어 배터리를 더 씁니다.
- 봇은 Orca 안에서 내 권한으로 돕니다. 봇 규칙(`CLAUDE.md`)은 push·배포·삭제 같은 일 전에 반드시 묻게 되어 있지만,
  규칙은 규칙일 뿐입니다: 중요한 저장소는 Orca 의 권한 설정으로도 지키세요.

### 자주 묻는 질문

- **무료인가요?** 네. 결제 기능이 없고, 모든 기능이 이 저장소에 있으며 내 PC 에서 돕니다. AI 사용량은 내 Claude·Codex 등 계정의 것입니다.
- **개발자 서버가 내 대화를 보나요?** 아니요. 대화·코드·음성은 폰 ⇄ (릴레이) ⇄ 내 PC 로만 갑니다. 릴레이는 PC 주소를
  고정해 줄 뿐 지나가는 요청을 기록·저장하지 않습니다 (아래 "보안 모델"). 원하면 릴레이 없이 쓰거나 직접 띄울 수 있습니다.
- **PC 를 끄면?** 봇도 멈춥니다. 봇은 내 PC 에서 돌기 때문입니다. 다시 켜면 서비스가 스스로 다시 뜨고, 릴레이를 쓰면 폰에서 할 일은 없습니다.
- **Windows 는요?** 됩니다. 아직 베타입니다. PowerShell 이나 cmd 에 [한 줄](#설치-pc)을 붙여 넣으세요. 관리자 권한은 필요 없습니다.
  시험한 범위와 안 되는 것은 [Windows (베타)](#windows-베타)에 있습니다.
- **G2 말고 다른 안경이나 폰·워치는?** 지금은 G2 와 폰/브라우저 웹 채팅(`/chat`)입니다. 다른 기기는 계획 중입니다.
- **폰을 잃어버렸어요.** PC 에서 `scinco devices` 로 보고 `scinco revoke <id>` 로 끊으세요. 그 토큰은 바로 막힙니다.
- **봇이 위험한 일을 마음대로 하나요?** 봇 규칙은 push·배포·삭제 전에 묻게 되어 있고, 안경에서는 두 번 눌러야 합니다.
  그래도 중요한 저장소는 Orca·에이전트의 권한 설정으로도 지키세요.
- **회사 코드에 써도 되나요?** 코드는 회사 PC 를 떠나지 않지만 (내 AI 계정으로는 갑니다), 회사의 AI 도구 정책을 먼저 확인하세요.

### 명령

| 명령 | |
|---|---|
| `scinco pair` | 새 6자리 코드 (+ PC 주소, 웹 채팅 QR) |
| `scinco status` | 서비스, 터널 주소, 릴레이, 봇, 연결된 기기 수 |
| `scinco url` | PC 주소와 URL |
| `scinco devices` / `scinco revoke <id>` | 연결된 기기 / 끊기 |
| `scinco logs` | 최근 로그 |
| `scinco start` / `stop` / `restart` | 서비스 |
| `scinco run` | 서비스 관리자 없이 앞에서 실행 (컨테이너 등) |
| `scinco setup` | 다시 설정 (설정·토큰·기기는 유지, 이번에 준 옵션만 바뀜. 바뀌기 전 파일은 `bridge.env.bak`) |
| `scinco update` | 새 버전 설치 (설정은 유지). 설치 줄을 다시 붙여 넣어도 같습니다 |
| `scinco add-pc` | 허브에서: 다른 PC 에 붙여 넣을 한 줄 |

### 지우기

```sh
scinco uninstall          # 서비스, 앱, cloudflared, 음성 모델 삭제 (설정·기기 목록은 남김)
scinco uninstall --purge  # 설정과 연결된 기기 목록까지
```

Windows 에서도 같은 명령이고, 작업 스케줄러의 작업과 PATH 에 넣은 폴더까지 지웁니다.
봇 폴더(`~/Scinco`)는 지우지 않습니다. Orca 에서 숨기거나 직접 지우세요. 폰에서는 Even 앱에서 Scinco 을 지우면 됩니다.

### 문제 해결

- **"Orca 런타임에 연결할 수 없어요"**: Orca 앱을 열어 두거나 `orca serve`. `orca status` 로 확인.
- **폰이 "PC 에 연결할 수 없어요"**: `scinco status` 로 서비스·터널 확인, `scinco logs`. 터널 주소가 바뀌었으면 (릴레이 없이 쓸 때) `scinco url` 의 새 주소를 폰에 넣기.
- **"이 주소는 연결했던 PC 가 아니에요"**: 다른 PC 의 주소입니다. 그 PC 에서 `scinco pair` 로 새 코드.
- **재부팅 후 안 뜸 (Linux)**: `sudo loginctl enable-linger $USER` (로그인 없이 user 서비스 시작).
- **재부팅 후 안 뜸 (Windows)**: 로그인한 뒤 시작합니다. `scinco status`, `scinco start`, 그래도 안 되면 `scinco setup`.
- **`scinco` 를 찾을 수 없음 (Windows)**: 새 창을 여세요. 이미 열려 있던 창은 바뀐 PATH 를 모릅니다.
- **음성이 안 됨**: `python3 -m venv` 가 되는지 (Debian/Ubuntu: `sudo apt install python3-venv`, Windows: python.org 의 Python 3), 그다음 새 창에서 `scinco setup`.
  첫 음성 인식은 모델(약 500MB)을 받느라 오래 걸립니다.
- **봇이 답을 안 함**: Orca 앱에서 그 봇의 채팅을 열어 Claude 로그인·사용량을 확인.

### 무료·오픈 소스

Scinco 는 무료입니다. 연결, 봇, 세션, 승인, 음성, 알림이 모두 이 저장소에 있고 내 PC 에서 돕니다.
의견과 기여: [이슈](../../issues), [CONTRIBUTING.md](CONTRIBUTING.md), 보안 문제는 공개 이슈 말고
[SECURITY.md](SECURITY.md) (security@scinco.dev), 행동 강령 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

---

## English

Website: **[scinco.dev](https://scinco.dev/en/)** · Docs: [docs.scinco.dev](https://docs.scinco.dev/en/)

### What it is

- Talk to your bots from the glasses: hold to speak (or the wake word "Hey Scinco"), answers on the glasses display.
- A bot is a Claude chat running in Orca on your PC, with its own folder (rules in `CLAUDE.md`, memory in
  `NOTES.md`). Long work goes to worker sessions. On the glasses: bot → sessions → content; give direct
  instructions, stop and close sessions.
- When a bot needs a decision, numbered buttons appear on the glasses and phone. Risky choices (push, deploy,
  delete …) need a second tap.
- The glasses screens read at a glance. One mark has one meaning everywhere: ● needs you, ○ working, ■ done.
  What is left of the AI account is at the right end of the header.
- Glasses notifications and a Widget (Even app 2.5.0 or newer): a notice on the glasses when a bot needs you or work
  is done. The Widget is a board with a line per work (mark, name, time) and the limit on its last line.
- On the phone, Scinco is a messenger with your own bot. Answer questions with the buttons in the chat, or speak with
  the microphone button once the wake word is on. Themes: default, light and black. The settings show where you are
  as PC › bot › session.
- Tap the bot's name at the top to switch PC or bot: the bots are listed under their PC (PC › bot).
- Orca Items in **Needs you** are listed there too, for bots on your other registered PCs as well. The answer you tap
  or say goes to that bot as your message, and the bot updates its item. Details:
  [docs/design/multi-pc.md](docs/design/multi-pc.md#orca-items-that-need-the-owner)
- Change model and effort, make / turn off / delete bots, manage paired devices.

### Every PC in one place

A server, a MacBook, a PC at home, a machine you reach over SSH: Scinco’s goal is to show and drive the Orca on all of
them from one pair of glasses.

- **PC → bot → session** (0.8.9): one list of every PC, with the one that needs you on top. A PC that is off shows
  **off** and its last known state.
- **Two ways to add a PC**: [one line](#connect-another-pc-one-line), pasted on that PC, puts it on a hub (that PC only needs Orca); or
  install the bridge there too and add it on the phone with its address and 6-digit code.
- **History that outlives the PC**: bots, sessions and conversations are encrypted and kept in a private repository on
  your own GitHub (`scinco memory connect`). On a new PC, `scinco restore --repo=<owner/name>` brings them back.

More: [Using several PCs](website/docs/src/content/docs/en/multi-pc.md)

### Supported tools

| Tool | Status | How |
|---|---|---|
| [Orca](https://orca.dev) | Supported | A bot is a Claude chat in Orca; long work goes to Orca worker sessions |
| Claude Code (`claude`) | Beta | Pick it as the agent in "+ New session" / "+ New bot" (your own signed-in CLI) |
| OpenAI Codex (`codex`) | Beta | The same (`codex app-server`) |
| ACP agents | Beta | OpenCode, Gemini CLI, the Claude Code ACP adapter, Antigravity (`agy`), GitHub Copilot CLI and others |
| VS Code family editors | Beta | The Scinco Link extension in `vscode/`: VS Code, Cursor, Windsurf, Antigravity, VSCodium |

Each tool's terms and pricing are its own. Scinco only runs the tools installed on your PC, with your accounts.

### Agents and editors (beta)

Besides Orca bots, the glasses can drive coding agents installed on your PC. The bridge only runs **your own**
CLIs, signed in with your own accounts; Scinco never holds AI credentials.

- **"+ New session"**: pick an agent (the bot's Orca worker, Claude Code, Codex or an ACP agent), then a recent
  folder or browse to a project folder, then say the task. The session shows on that bot's session list; the
  agent's questions and approvals come as numbered buttons (the last one, "Other", answers by voice). The same
  works on the phone/browser `/chat` page.
- **"+ New bot"**: after the purpose, pick an agent and a folder and the bot runs on that agent. A chosen project
  folder is never removed by "Delete bot".
- Supported: Claude Code (`claude`), OpenAI Codex (`codex`), ACP (Agent Client Protocol) agents such as OpenCode,
  Gemini CLI, the Claude Code ACP adapter, Antigravity (`agy`) and GitHub Copilot CLI. Install each tool and sign
  in once.
- **Editors**: install the Scinco Link extension from `vscode/` (VS Code, Cursor, Windsurf, Antigravity, VSCodium)
  and enter a pairing code in "Scinco: Connect". An "▣ Editors" entry appears on the glasses: problems (errors and
  warnings, tap to open the line), open files, run a task, send a notice. Terminal commands are confirmed in the
  editor first.
- Folder browsing is limited to your home folder (change with `AGENT_ROOTS`).

### Requirements

- Even Realities G2 glasses and the Even app (iPhone or Android)
- A PC with macOS, Linux or Windows ([beta](#windows-beta))
- [Orca](https://orca.dev) installed and signed in on that PC, with Claude Code installed in Orca and **signed in
  with your own Claude account/subscription**. Your bots run on your Claude usage.
- Node.js 22.18+ (Orca's bundled Node is used if you have none); python3 with venv for voice input.
  On Windows: Python 3 from [python.org](https://python.org); without it, everything but voice is installed

### Install (PC)

**macOS · Linux**, in a terminal:

```sh
curl -fsSL https://scinco.dev/install.sh | sh
```

**Windows (beta), PowerShell**, the window whose lines start with `PS C:\>`:

```powershell
irm https://scinco.dev/install.ps1 | iex
```

**Windows (beta), Command Prompt (cmd)**, the window whose lines start with `C:\>` (also works in PowerShell):

```bat
powershell -ExecutionPolicy Bypass -Command "irm https://scinco.dev/install.ps1 | iex"
```

`'irm' is not recognized …` means the PowerShell line was pasted into cmd: use the cmd line above.

The same files are in this repository: [install.sh](install.sh), [install.ps1](install.ps1)
(`https://raw.githubusercontent.com/Imperfective/scinco/main/…`). Read them first if you like.

What it does (no sudo, no administrator):

1. Checks that Orca is installed, running and signed in, and has the Claude agent
2. Installs the app in `~/.local/share/scinco` and the `scinco` command in `~/.local/bin` (on Windows the same places
   under `%USERPROFILE%`, and your PATH gets the second one)
3. Downloads cloudflared and opens a free Cloudflare quick tunnel (no account needed)
4. Speech-to-text: faster-whisper in its own venv (the model downloads on first use). Skip with `| sh -s -- --no-voice`,
   in PowerShell with `& ([scriptblock]::Create((irm https://scinco.dev/install.ps1))) --no-voice`
5. Makes the default bot "Scinco" in `~/Scinco/Scinco` and registers it in Orca
6. Installs user services (Linux: systemd `--user`, macOS: launchd, Windows: Task Scheduler), so it comes back after a
   reboot. On Windows it starts, without a window, when you sign in
7. Prints the **PC address** and a **6-digit pairing code** (and a QR for the phone browser chat)

### Connect another PC (one line)

With Scinco on a PC that stays on (the hub, macOS or Linux), run `scinco add-pc` there. It prints one line for each system
with the hub's address filled in. On the PC to add, keep Orca open and paste that line into a terminal. It holds no secret.

```sh
curl -fsSL https://scinco.dev/add-pc.sh | bash -s -- <user>@<hub> 'Home PC'
```
```bat
powershell -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((irm https://scinco.dev/add-pc.ps1))) <user>@<hub> 'Home PC'"
```

The first is for macOS and Linux, the second for Windows (beta; PowerShell and cmd). The PC opens an SSH tunnel to the hub (no router
port is opened) and sends Orca's pairing link only over that SSH connection. Desktop control is never granted. On macOS and
Linux you need key access to the hub (`ssh-copy-id`); on Windows a key is made if there is none and the hub's password is
asked once. To undo it, put `--remove` in place of `<user>@<hub> 'Home PC'`.
The same line starts a job that sends the hub what is left of that PC's AI accounts every 5 minutes (percentages, window
lengths and reset times only; no email or account name), so its bots show their limit too. On macOS and Linux it needs
Node.js (Orca brings one) and says so when there is none. For a PC the hub already reaches another way (paired by hand in
Orca), add `--limits-only` at the end to send only the limits. The phone's Settings › This PC › Send limits switches this off
and on for each PC; off, that PC's limits are shown nowhere and the hub keeps nothing of them. PCs that reach the hub only by mail show no limit. An
account used only outside Orca (a terminal of its own, claude.ai, the desktop app) does not count as in use, and a model's
own limit (Fable's weekly) shows only for the bridge's bots.

### Windows (beta)

Tested on Windows 11. Not tested yet: a real sign-out and sign-in, Windows 10, ARM and WSL. Please report problems in the
[issues](../../issues). What does not work:

- It does not start before you sign in, and stops when you sign out.
- A Windows PC cannot be the hub. It can join one, or have Scinco installed and be added on the phone.
- It does not run where a company policy blocks Windows Script Host or PowerShell.

### Pairing (phone)

1. Install **Scinco** from Even Hub in the Even app and open it
2. On "Run scinco on your PC and enter the 6-digit code", enter the **PC address** and the **code** your PC shows
3. Done. A code works once, for 5 minutes. A new one: `scinco pair` on the PC

Scinco in Even Hub moves to a new version after Even's review. This page describes the newest version; what each
version changed is in [docs/history.md](docs/history.md).

You can also chat with the same bots from a phone browser: open the `…/chat` URL (or QR) your PC prints and pair the same way.

### When the PC address changes

A free quick tunnel gets a new URL whenever cloudflared restarts (reboot, crash).

- **With the relay (default)**: your PC re-registers its new tunnel URL with the relay by itself. The phone
  always uses the same PC address (a bridge id such as `abcd-efgh-jkmn`) through the relay, so **nothing to redo**.
- **Without the relay** (`scinco setup --no-relay`): the PC address is the tunnel name (`word-word-word-word`).
  When it changes, `scinco url` shows the new one; enter **just the address** on the phone (no code; the app
  checks it is the same PC before it reconnects).
- Your own Cloudflare named tunnel or fixed URL: `scinco setup --url=https://glass.my-domain.com`. (The Even
  app only reaches addresses its build allows, so this needs a build that allows that address.)

### Security model

- **Tokens**: every phone gets its own token when it pairs. The PC stores only their SHA-256 (`~/.config/scinco/devices.json`, 600).
- **Pairing codes** can only be made on the PC terminal (`scinco pair`) or by an already paired device. 6 digits,
  5 minutes, single use. 5 wrong codes lock that IP out for 15 minutes; a code is burned after 20 wrong guesses.
  10 wrong tokens in 10 minutes also lock the IP out for 15 minutes.
- **The PC's master token** only works on the PC's admin socket (`~/.config/scinco/admin.sock`, 600), never through the tunnel.
- **Paired devices**: see and disconnect them in the phone/browser settings or with `scinco devices` /
  `scinco revoke <id>`. A disconnected device is locked out at once.
- **The phone checks it reached the same PC**: before it sends its token it checks the bridge id, so a wrong
  address never receives your token.
- **Data**: conversations, code and voice go only to your PC and your Claude account. No analytics, no tracking.
  - With the relay, requests pass through the relay (a Cloudflare Worker). TLS ends at Cloudflare, so the relay
    has each request (path, headers including the device token, body) in memory while it passes, but **logs and
    stores none of it** (logs and observability off). It stores: bridge id, current tunnel URL, a hash of the
    registration secret, the relay key, last registration time. The code is in `relay/`; you can run your own.
  - Without the relay: phone ⇄ Cloudflare tunnel ⇄ your PC (Cloudflare ends TLS there too).
- **Wake word** (off by default) runs on the phone only: the glasses microphone is compared on the phone with your
  recorded voice (only MFCC features are stored, no audio), and only what you say after "Hey Scinco" goes to
  your PC. It works only while the app is open, may stop in the background, and keeps the microphone on (more battery).
- Bots act with your permissions inside Orca. Their rules (`CLAUDE.md`) make them ask before push, deploy, delete
  and similar, but rules are rules: protect important repositories with Orca's own permission settings too.

### FAQ

- **Is it free?** Yes. There is nothing to pay for; everything is in this repository and runs on your PC. AI usage is on your own Claude, Codex, … accounts.
- **Does a developer server see my conversations?** No. Conversations, code and voice go phone ⇄ (relay) ⇄ your PC only. The
  relay only gives your PC a fixed address and logs or stores none of what passes through (see "Security model").
  You can skip the relay or run your own.
- **What if my PC is off?** Your bots stop too: they run on your PC. When it is back, the services start by themselves; with the relay there is nothing to redo on the phone.
- **Windows?** Yes, in beta. Paste [one line](#install-pc) into PowerShell or cmd; no administrator needed. What is
  tested and what does not work: [Windows (beta)](#windows-beta).
- **Other glasses, phones, watches?** For now G2 and the phone/browser web chat (`/chat`). Other devices are planned.
- **I lost my phone.** On the PC, `scinco devices`, then `scinco revoke <id>`. Its token stops working at once.
- **Can a bot do risky things on its own?** Bot rules make it ask before push, deploy, delete; on the glasses risky
  choices need a second tap. Still, protect important repositories with Orca's and your agent's own permission settings.
- **Can I use it for work code?** Code stays on your work PC (apart from what your AI account sees), but check your employer's AI tool policy first.

### Commands

| Command | |
|---|---|
| `scinco pair` | new 6-digit code (+ PC address, web chat QR) |
| `scinco status` | services, tunnel URL, relay, bots, paired devices |
| `scinco url` | PC address and URLs |
| `scinco devices` / `scinco revoke <id>` | paired devices / disconnect one |
| `scinco logs` | recent logs |
| `scinco start` / `stop` / `restart` | services |
| `scinco run` | run in the foreground without a service manager (containers) |
| `scinco setup` | set up again (settings, token and devices are kept; only the options you give change; the file before the change is `bridge.env.bak`) |
| `scinco update` | install the newest version (settings are kept). Pasting the install line again does the same |
| `scinco add-pc` | on a hub: the line to paste on another PC |

### Uninstall

```sh
scinco uninstall          # services, app, cloudflared, voice model (settings and devices are kept)
scinco uninstall --purge  # settings and paired devices too
```

The same commands work on Windows; they also remove the Task Scheduler tasks and the folder added to your PATH.
Bot folders (`~/Scinco`) are kept: hide them in Orca or delete them yourself. On the phone, remove Scinco in the Even app.

### Troubleshooting

- **"Cannot reach the Orca runtime"**: keep the Orca app open or run `orca serve`; check with `orca status`.
- **Phone: "Cannot reach your PC"**: `scinco status` (services, tunnel), `scinco logs`. Without the relay, if the tunnel URL changed, enter the new `scinco url` address on the phone.
- **"This address is not the PC you paired with"**: that is another PC's address. Run `scinco pair` on your PC for a new code.
- **Not starting after a reboot (Linux)**: `sudo loginctl enable-linger $USER`.
- **Not starting after a reboot (Windows)**: it starts after you sign in. `scinco status`, `scinco start`, then `scinco setup`.
- **`scinco` is not found (Windows)**: open a new window; the ones already open do not know the new PATH.
- **No voice**: check `python3 -m venv` works (Debian/Ubuntu: `sudo apt install python3-venv`; Windows: Python 3 from python.org), then `scinco setup` in a new window. The first recognition downloads the model (about 500 MB).
- **A bot does not answer**: open its chat in the Orca app and check your Claude sign-in and usage.

### Free and open source

Scinco is free. Pairing, bots, sessions, approvals, voice and notifications are all in this repository and run on
your own PC. Feedback and contributions: [issues](../../issues), [CONTRIBUTING.md](CONTRIBUTING.md),
[SECURITY.md](SECURITY.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

### Repository

- `bridge/` — the PC bridge (Node 22, TypeScript, no runtime dependencies), `bridge/stt/` speech-to-text worker
- `plugin/` — the glasses app (Even Hub SDK); `scripts/pack.sh` builds the `.ehpk`
- `relay/` — the relay (Cloudflare Worker): `relay/deploy.sh`
- `cli/`, `install.sh`, `install.ps1` — setup and the `scinco` command; `scripts/add-pc.*` — connect a PC to a hub; `templates/` — the bots' rules

Tests: `cd bridge && npm i && npm test`, `cd plugin && npm i && npm test`, `node relay/test.mjs`.

## License · 라이선스

MIT, see [LICENSE](LICENSE). © 2026 Imperfective and Scinco contributors. "Scinco" and the 신코 mascot are not
covered by the code license. Even Realities' SDK and tools (`@evenrealities/*`) are their own packages under their
own terms, installed from npm, not part of this repository. The phone page ships the Pretendard font
(`plugin/public/fonts`, © Kil Hyung-jin, SIL Open Font License 1.1, see `Pretendard-LICENSE.txt` there).

MIT 라이선스 ([LICENSE](LICENSE)). "Scinco" 이름과 신코 마스코트는 코드 라이선스에 포함되지 않습니다. Even Realities 의
SDK·도구(`@evenrealities/*`)는 npm 에서 받는 별도 패키지로 각자의 약관을 따르며, 이 저장소에 들어 있지 않습니다.
휴대폰 화면에 들어 있는 Pretendard 글꼴(`plugin/public/fonts`)은 SIL 오픈 폰트 라이선스 1.1 을 따릅니다(같은 폴더의
`Pretendard-LICENSE.txt`).
