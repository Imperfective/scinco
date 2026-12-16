---
title: PC에 브리지 설치
description: macOS·Linux에 Scinco 브리지를 설치하고, Windows 상태를 확인하세요.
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

## Windows

아직 지원하지 않아요. 준비되면 [변경 기록](/changelog/)에 올릴게요.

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
| `scinco setup` | 다시 설정 (토큰·기기는 유지) |

## 지우기

```sh
scinco uninstall          # 서비스, 앱, cloudflared, 음성 모델 삭제 (설정·기기 목록은 남김)
scinco uninstall --purge  # 설정과 연결된 기기 목록까지
```

봇 폴더는 지우지 않아요. Orca에서 숨기거나 직접 지우세요.

다음: [연결하기](/start/pairing/)
