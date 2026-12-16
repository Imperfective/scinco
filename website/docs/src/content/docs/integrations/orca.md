---
title: Orca
description: Orca에서 도는 에이전트와 Scinco 연결하기 (지원 중).
sidebar:
  order: 1
  badge:
    text: 지원
    variant: success
---

**상태: 지원 중**

[Orca](https://orca.dev)는 여러 AI 에이전트를 동시에 돌리는 IDE예요. %NAME%는 Orca의 런타임에 붙어서 봇(오래 사는 채팅)과 봇이 띄운 워커 세션을 안경으로 가져와요.

## 준비

1. Orca를 설치하고 로그인해요.
2. Orca에 Claude Code를 설치하고 **내 Claude 계정**으로 로그인해요.
3. Orca 앱을 열어 두거나 `orca serve` 로 런타임을 띄워요. `orca status` 로 확인.
4. [브리지 설치](/start/install/). 설치 프로그램이 Orca를 확인하고 기본 봇을 등록해요.

## 어떻게 연결되나요

- 봇 하나 = 자기 폴더를 가진 Orca 채팅 하나. 봇의 규칙과 기억은 그 폴더의 `CLAUDE.md`, `NOTES.md`.
- 봇이 긴 일을 맡기면 Orca 워커가 생기고, 안경의 **세션 목록**에 떠요.
- **직접 지시**는 그 워커에게 바로, **세션 닫기**는 Orca에서 그 워커를 놓아 줘요.
- 모델·노력 목록은 Orca 런타임이 주는 그대로예요.

## 알아 둘 것

- 봇은 Orca 안에서 내 권한으로 일해요. 중요한 저장소는 Orca 권한 설정으로도 지키세요.
- 봇을 삭제해도 Orca에서 폴더는 숨기기만 해요 (Orca에는 저장소 삭제가 없어요).
- 봇이 답하지 않으면 Orca에서 그 봇의 채팅을 열어 Claude 로그인과 사용량을 확인하세요.
