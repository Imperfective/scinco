---
title: 필요한 것
description: Scinco를 쓰려면 필요한 안경, 폰, PC, AI 계정.
sidebar:
  order: 1
---

## 안경과 폰

- **Even Realities G2** 안경
- 폰의 **Even 앱** (iPhone 또는 Android). %NAME%는 Even 앱의 **Even Hub**에서 설치해요.

## PC

| 운영체제 | 상태 |
|---|---|
| macOS | 지원 |
| Linux | 지원 (systemd user 서비스) |
| Windows | 베타 ([시험한 범위](/start/install/#windows-베타)) |

- **[Orca](https://orca.dev)** 를 설치하고 로그인해 두세요. %NAME%의 봇은 Orca에서 돌아요. 다른 도구는 [연동](/integrations/)을 보세요.
- Orca 안의 Claude Code를 **내 Claude 계정(구독)** 으로 로그인. 에이전트는 내 AI 사용량으로 돌아요.
- **Node.js 22.18 이상** (없으면 Orca에 들어 있는 Node를 써요)
- 음성 입력: **python3** (venv), Windows는 [python.org](https://python.org)의 **Python 3**. 음성 인식 모델은 처음 쓸 때 받아요 (약 500MB).
- PC는 켜져 있고 인터넷에 연결돼 있어야 해요. 공유기 포트를 열 필요는 없어요 (Cloudflare 터널을 씁니다).

## 무료예요

%NAME%는 무료예요. 에이전트는 내 AI 계정으로 돌고, AI 사용량은 그 계정 기준이에요.

다음: [PC에 브리지 설치](/start/install/)
