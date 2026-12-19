---
title: PC에 브리지 설치
description: macOS, Linux, Windows에 한 줄로 Scinco 브리지를 설치하세요.
sidebar:
  order: 2
---

**브리지**는 내 PC에서 도는 작은 프로그램이에요. 안경의 요청을 받아 내 PC의 에이전트(Orca)에 전하고 답을 돌려줘요.

## macOS · Linux

터미널에서:

```sh
curl -fsSL %INSTALL_URL% | sh
```

음성 입력 없이 설치하려면 `| sh -s -- --no-voice`.

설치 프로그램이 하는 일 (sudo 없음):

1. Orca가 설치·실행·로그인돼 있는지, Claude 에이전트가 있는지 확인
2. 앱을 `~/.local/share/scinco`에, 명령 `scinco`를 `~/.local/bin`에 설치
3. cloudflared를 받아 무료 Cloudflare 빠른 터널을 열어요 (계정 필요 없음)
4. 음성 인식(faster-whisper)을 자기 venv에 설치
5. 기본 봇 “%NAME%”를 만들고 Orca에 등록
6. user 서비스로 등록 (Linux: systemd `--user`, macOS: launchd). 재부팅 뒤에도 다시 떠요
7. **PC 주소**와 **6자리 연결 코드**를 보여 줘요

:::tip[Linux에서 로그인 없이 시작하려면]
`sudo loginctl enable-linger $USER` 를 한 번 실행하면 재부팅 뒤 로그인하지 않아도 서비스가 떠요.
:::

## Windows <span class="beta">베타</span>

관리자 권한은 필요 없어요. 어느 창을 열었는지에 따라 한 줄을 골라 붙여 넣으세요.

**PowerShell**: 줄이 `PS C:\>`로 시작하는 창

```powershell
irm %INSTALL_PS1_URL% | iex
```

**명령 프롬프트(cmd)**: 줄이 `C:\>`로 시작하는 창. 이 줄은 PowerShell에서도 돼요.

```bat
powershell -ExecutionPolicy Bypass -Command "irm %INSTALL_PS1_URL% | iex"
```

음성 입력 없이 설치하려면 PowerShell에서:

```powershell
& ([scriptblock]::Create((irm %INSTALL_PS1_URL%))) --no-voice
```

하는 일은 macOS·Linux와 같고, 아래만 달라요.

- 앱은 `%USERPROFILE%\.local\share\scinco`에, 명령은 `%USERPROFILE%\.local\bin`에 두고 이 폴더를 내 PATH에 넣어요. cmd에서 설치했다면 **새 창**부터 `scinco`를 쓸 수 있어요.
- 브리지와 터널은 작업 스케줄러의 `Scinco bridge`, `Scinco tunnel` 작업이에요. Windows에 로그인하면 창 없이 시작하고, 멈추면 다시 켜져요.
- 음성 입력에는 [Python 3](https://python.org)이 필요해요. 없으면 음성만 꺼 두고 설치해요. 나중에 켜려면 Python을 설치하고 새 창에서 `scinco setup`을 실행하세요.

:::note[Windows는 베타예요]
Windows 11에서 시험했어요. 실제로 로그아웃했다가 다시 로그인하기, Windows 10, ARM PC, WSL은 아직 시험하지 않았어요. 문제가 있으면 [GitHub 이슈](%GITHUB%/issues)에 알려 주세요.

아직 안 되는 것:

- 로그인하기 전에는 시작하지 않아요. 로그아웃하면 멈춰요.
- Windows PC는 다른 PC를 모으는 [허브](/multi-pc/)가 될 수 없어요. 허브에 붙거나 폰에 바로 추가하는 것은 돼요.
- 회사 정책으로 PowerShell 스크립트나 Windows Script Host를 막은 PC에서는 돌지 않아요.
:::

## 명령

| 명령 | |
|---|---|
| `scinco pair` | 새 6자리 코드 (+ PC 주소, 폰 브라우저용 QR) |
| `scinco status` | 서비스, 터널 주소, 릴레이, 봇, 연결된 기기 수 |
| `scinco url` | PC 주소와 URL |
| `scinco devices` / `scinco revoke <id>` | 연결된 기기 / 끊기 |
| `scinco logs` | 최근 로그 |
| `scinco start` / `stop` / `restart` | 서비스 |
| `scinco run` | 서비스 관리자 없이 앞에서 실행 (컨테이너 등) |
| `scinco setup` | 다시 설정 (설정·토큰·기기는 유지, 이번에 준 옵션만 바뀜. 바뀌기 전 파일은 `bridge.env.bak`) |
| `scinco update` | 새 버전 설치 (설정은 그대로) |
| `scinco add-pc` | 허브에서: 다른 PC에 붙여 넣을 한 줄 보기 |

## 지우기

```sh
scinco uninstall          # 서비스, 앱, cloudflared, 음성 모델 삭제 (설정·기기 목록은 남김)
scinco uninstall --purge  # 설정과 연결된 기기 목록까지
```

Windows에서도 같은 명령이에요. 작업 스케줄러의 작업과 PATH에 넣은 폴더까지 지워요.

봇 폴더는 지우지 않아요. Orca에서 숨기거나 직접 지우세요.

다음: [연결하기](/start/pairing/)
