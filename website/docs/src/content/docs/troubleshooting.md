---
title: 문제 해결
description: 연결, 음성, 봇 응답 문제를 해결해요.
---

먼저 PC에서 `scinco status` (서비스·터널·릴레이·봇·기기)와 `scinco logs` 를 보세요.

## Windows: “'irm'은(는) 내부 또는 외부 명령 … 이 아닙니다”

PowerShell용 한 줄을 명령 프롬프트(cmd)에 붙여 넣은 거예요. 줄이 `C:\>`로 시작하는 창에서는 이 줄을 쓰세요. `curl … | sh`도 Windows에서는 되지 않아요.

```bat
powershell -ExecutionPolicy Bypass -Command "irm %INSTALL_PS1_URL% | iex"
```

`scinco`를 찾을 수 없다고 나오면 **새 창**을 열어 보세요. 이미 열려 있던 창은 바뀐 PATH를 몰라요.

## “Orca 런타임에 연결할 수 없어요”

Orca 앱을 열어 두거나 `orca serve`. `orca status` 로 확인하세요.

## 폰: “PC에 연결할 수 없어요”

- PC가 켜져 있고 인터넷에 연결돼 있는지 확인하세요.
- `scinco status` 로 서비스와 터널을 확인하고, 멈춰 있으면 `scinco restart`.
- 릴레이 없이 쓰고 있다면 터널 주소가 바뀌었을 수 있어요: `scinco url` 의 새 주소를 폰 설정에 넣으세요.

## “이 주소는 연결했던 PC가 아니에요”

다른 PC의 주소예요. 연결하려는 PC에서 `scinco pair` 로 새 코드를 받으세요.

## 코드를 넣었는데 “잠겼어요”

틀린 코드 5번(또는 틀린 토큰 10번)이면 그 주소가 15분 잠겨요. 15분 뒤 PC의 **새 코드**로 다시 하세요. [보안 모델](/security/)

## 재부팅 뒤 안 떠요 (Linux)

`sudo loginctl enable-linger $USER` 를 한 번 실행하세요. 로그인하지 않아도 user 서비스가 떠요.

## 재부팅 뒤 안 떠요 (Windows)

Windows에 **로그인한 뒤** 시작해요. 로그인했는데도 안 뜨면 `scinco status`를 보고 `scinco start`. 그래도 안 되면 `scinco setup`을 다시 실행하세요.

## 음성이 안 돼요

- Windows: [python.org](https://python.org)에서 Python 3을 설치하고 새 창에서 `scinco setup`.
- macOS·Linux: `python3 -m venv` 가 되는지 확인하세요 (Debian/Ubuntu: `sudo apt install python3-venv`), 그다음 `scinco setup`.
- 첫 인식은 모델(약 500MB)을 받느라 오래 걸려요.
- “못 알아들었어요”가 계속 뜨면 조용한 곳에서 조금 더 크게, 또렷하게 말해 보세요.

## 웨이크 워드가 반응하지 않아요

앱이 열려 있어야 해요. 폰 설정에서 목소리를 다시 등록해 보세요. [음성과 웨이크 워드](/voice/)

## 안경에 알림이 안 떠요

폰에서 Scinco를 한 번 열어 설정의 **안경 알림** 아래 안내를 보고, Even 앱의 스위치를 확인하세요. [안경 알림](/notifications/)

## 봇이 답을 안 해요

에이전트 도구(Orca)에서 그 봇의 채팅을 열어 AI 계정 로그인과 사용량을 확인하세요.

## 그래도 안 되면

`scinco logs` 의 마지막 부분을 붙여 %CONTACT% 로 보내 주세요. 로그에는 토큰이 남지 않지만, 보내기 전에 한 번 훑어 보세요.
