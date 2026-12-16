# Continuity: 봇과 세션이 PC 를 넘어 이어지게 (설계)

상태: 설계만 (제품 코드 없음), 2026-12-16. 관련 문서: [연동 설계](../integrations-design.md) (AgentProvider),
[공개판](../public-edition.md) (브리지·릴레이·설치), [다음 단계](../next-steps.md).

## 한국어 요약

- **목표**: PC 를 지워도 봇(정체성·기억)과 세션(요약·대화)이 안경에 남고, 새 PC 에서 그대로 이어간다.
  한 코디네이터에 붙는 것이 아니라 *이어가는 것* 이 핵심.
- **저장 위치**: 사용자 본인의 GitHub 계정에 Scinco 가 만드는 비공개 저장소 하나 (기본 `scinco-memory`).
  Scinco 서버(릴레이)는 아무것도 저장하지 않는다 (지금처럼 stateless).
- **연결 방식 추천**: GitHub App (권한: 그 저장소 하나의 Contents 읽기/쓰기 + Metadata) + 디바이스 플로
  (안경/폰에 8자리 코드, 폰 브라우저에서 승인). OAuth App 의 `repo` 범위는 모든 비공개 저장소를 열어 주므로 쓰지 않는다.
- **무엇을**: 봇 홈(SOUL.md, MEMORY.md, memory/), 세션 목록·요약, 읽을 수 있는 대화(사용자·어시스턴트 글만, 도구 출력 제외),
  열린 작업·결정, 설정(모델·노력·봇), 기기 *이름*. **절대 안 함**: 토큰, 키, .env, 원시 도구 출력. 푸시 전마다 비밀 검사.
- **동기화**: 브리지가 PC 에 로컬 클론을 두고 턴 끝(30초 디바운스)·세션 닫힘(즉시)·기억 파일 변경 때 커밋·푸시.
  여러 PC 는 한 `main` 에 PC 별 append-only 파일 + 봇별 "보유 PC" 리스(lease) 로 충돌을 피한다.
- **안경이 들고 있기**: 폰 앱이 봇·세션 요약과 최근 대화를 로컬에 캐시 → PC 가 꺼져도 읽힘. GitHub 직접 읽기는
  나중 단계(선택)로 두고, MVP 는 PC 경유만 추천 (토큰을 폰에 두지 않음, Even Hub 화이트리스트 변경 불필요).
- **새 PC**: `scinco setup` 이 "이전 기록 있음?" 을 묻거나 `scinco restore` → 저장소 선택 → 봇과 홈 재생성 →
  세션은 *새 세션* 으로 시작하되 요약+최근 대화로 프라이밍 (다른 PC 의 원시 세션은 이어받을 수 없음) → 기기 재연결.
- **단계**: P0 스파이크 2일 → P1 MVP 1주 → P2 여러 PC·폰 화면 1주 → P3 암호화·직접 읽기·다른 저장소 1~2주.

---

## 0. 참고: 실제 사례 (2026-12-16)

소유자의 코디네이터 봇 하나가 쓰던 Mac 을 반납하면서 그 봇의 모든 것을 비공개 GitHub 저장소로 내보냈다:

| 폴더 | 내용 |
|---|---|
| `home/` | 봇 홈: `SOUL.md`, `MEMORY.md`, `memory/journal/`, `bot.json` (id, 이름, 에이전트, 아바타) |
| `items/` | Orca 작업 카드 전부와 댓글 기록, `INDEX.txt` |
| `specs/` | 워커에게 보낸 스펙·핸드오프 |
| `conversations/` | 홈 채팅 전체를 Markdown 으로 (사용자·봇 글만, 도구 호출·출력 제외, 비밀 가림), `INDEX.md` |
| `HANDOVER.md` | 지금 상태와 다음 할 일 ("여기서 시작") |

그리고 서버의 다른 코디네이터가 이 저장소의 클론을 두고 `HANDOVER.md` 를 읽어 이어 일했다. 이 설계는 그 수작업을
제품 기능으로 만드는 것이다. 배운 점:

- 원시 세션 파일(jsonl)은 올리지 않았다. 도구 출력에 비밀이 섞이기 때문. → 이 설계도 같은 원칙.
- 가림 규칙(정규식: Cloudflare/GitHub 토큰, `sk-`, `Bearer`, `token=`, 페어링 URL, 긴 hex)이 실제로 필요했다. → §2.3.
- 작업 카드(Orca items)는 자동으로 옮겨지지 않아서 새 봇이 `HANDOVER.md` 를 보고 다시 만들었다. → §2.1 의 `work/`.
- "이 PC 에서 다시 시작하기" 가 README 의 4단계 수작업이었다. → §5 의 `scinco restore`.

## 1. User flow: GitHub 연결

### 1.1 두 방식 비교

| | OAuth App + 디바이스 플로 | **GitHub App (선택한 저장소만) + 디바이스 플로** |
|---|---|---|
| 권한 범위 | `repo` 범위 = 사용자의 *모든* 비공개 저장소 읽기/쓰기. 더 좁은 범위 없음 | 앱 권한(Contents RW, Metadata R)과 설치 대상 저장소(그 하나)의 교집합 |
| 저장소 만들기 | `POST /user/repos` 바로 가능 | 사용자 토큰 + Administration 권한으로 만들고 `PUT /user/installations/{id}/repositories/{repo}` 로 설치에 추가 (P0 스파이크에서 확인), 안 되면 사용자가 "새 저장소" 링크를 한 번 누름 |
| 토큰 수명 | 만료 없음 (사용자가 끊을 때까지) | 사용자 토큰 8시간 + 갱신 토큰 6개월 (회전) |
| 사용자에게 보이는 것 | "Scinco 가 모든 비공개 저장소에 접근" 경고 | "Scinco 가 scinco-memory 에 접근" |
| 철회 | Settings → Applications → OAuth Apps | Settings → Applications → Installed GitHub Apps (저장소 단위로도) |
| 운영 부담 | 클라이언트 id 만 | 앱 등록(소유 계정/조직), 앱 이름·아이콘, 웹훅 끔. 비밀 키는 *필요 없음* (디바이스 플로의 사용자 토큰만 씀) |

**추천: GitHub App.** 사용자의 코드 저장소 전체를 열어 달라는 것은 "Scinco 는 당신 데이터를 갖지 않는다" 는
약속과 맞지 않는다. GitHub App 의 디바이스 플로는 클라이언트 비밀 없이 동작하므로 브리지(사용자 PC)만으로 충분하고
Scinco 쪽에 서버가 필요 없다. 앱 개인 키(JWT 서명)는 설치 토큰용인데 이 설계는 설치 토큰을 쓰지 않는다.

### 1.2 흐름 (폰 또는 안경에서)

1. 폰 설정 화면 "기록 이어가기 (GitHub)" → 켜기. (안경에서는 봇 목록 맨 아래 "기록" → "GitHub 연결".)
2. 브리지가 `POST https://github.com/login/device/code` (GitHub App 의 client id) → 사용자 코드 `ABCD-1234` 를
   폰과 안경에 표시, 폰은 `github.com/login/device` 를 연다. 사용자가 로그인·승인.
3. 브리지가 폴링해서 사용자 토큰을 받는다. 처음이면 앱 설치 화면(저장소 선택: "Only select repositories")으로 안내.
4. 브리지가 비공개 저장소 `scinco-memory` 를 만든다 (이미 있으면 그대로 쓰고, `scinco.json` 으로 형식 확인).
   이름이 겹치면 `scinco-memory-2` 를 제안.
5. 첫 동기화: 지금 있는 봇과 세션을 올린다. 폰에 "저장됨 · 방금 · github.com/<사용자>/scinco-memory".

토큰 보관: 브리지 상태 폴더 `~/.config/scinco/github.json` (600, 갱신 토큰 포함). 저장소에도, 릴레이에도, 폰에도
두지 않는다 (§4 의 직접 읽기를 켜기 전까지). git 에는 `GIT_ASKPASS` 로 그때그때 넘기고 `.git/config` 에 쓰지 않는다.

CLI 로도 같은 흐름: `scinco memory connect` (터미널에 코드 출력), `scinco memory status`, `scinco memory off`.

## 2. What is saved

### 2.1 저장소 구조

```
scinco-memory/
  README.md                     자동 생성: 이게 무엇인지, 손으로 고쳐도 되는 곳, 복원 방법
  scinco.json                   { format: 1, created, encryption: "none" | "age-scrypt", retentionDays }
  HANDOVER.md                   자동 생성: 봇별 지금 상태, 열린 작업, 마지막 세션 (사람과 새 봇이 처음 읽는 곳)
  settings.json                 언어, 봇 순서, 봇별 모델·노력, 기본 에이전트 (토큰·URL 없음)
  devices.json                  기기 이름·종류·연결 날짜 (토큰, 토큰 해시, IP 없음)
  pcs/<pc-id>.json              PC 이름, OS, Orca/에이전트 버전, 마지막 동기화 (호스트명은 사용자가 정한 이름만)
  bots/<bot-id>/
    bot.json                    id, 이름, 아바타, agent (orca | claude-code | codex | acp:<id> | hermes), 목적
    lease.json                  지금 이 봇을 "가진" PC 와 heartbeat (§3.3)
    home/SOUL.md  home/MEMORY.md  home/memory/**      봇 홈 (Orca 봇, 그리고 홈을 쓰는 다른 에이전트)
    project.json                integrations 봇의 작업 폴더: 이름, git remote, 브랜치 (코드 자체는 저장 안 함)
    sessions/INDEX.md           세션 목록 (최근 먼저)
    sessions/<session-id>/
      meta.json                 제목, 상태, 시작·끝, PC, 에이전트, 모델, 원래 세션 id(참고용)
      summary.md                요약 (턴 끝마다 갱신, 마지막 상태·결정·남은 일)
      transcript/<pc-id>-<seq>.md   읽을 수 있는 대화, append-only 조각 (§3.2)
  work/
    items/<id>.md               열린 작업 카드 (제목, 상태, 담당 봇, 메모)
    decisions/<pc-id>-<yyyymm>.md   사용자 결정 기록 (안경의 "확인 필요" 응답 포함), append-only
```

봇 id 와 세션 id 는 브리지가 이미 쓰는 것 (`bots.json`, `session-<bot>`) 을 그대로. 세션 id 는 PC 에 상관없이
유일해야 하므로 새로 만드는 세션은 `<pc-id>-<원래 id 앞 8자>` 로 정한다.

### 2.2 무엇을 어디서 가져오나 (AgentProvider 에 맞춰)

| 내용 | 출처 |
|---|---|
| 봇 정체성 | `BotRegistry` (`bots.json`): 이름, 아바타, agent, folder |
| 봇 홈 | Orca 봇의 `home` 폴더 (SOUL.md, MEMORY.md, memory/, AGENTS.md·CLAUDE.md 규칙 파일). 허용 목록 방식: 이 이름들만 |
| 세션 목록·상태 | `AgentProvider.sessions()` / Orca `worker-list` (지금 `others.ts` 가 쓰는 것) |
| 요약 | `AgentSession.summary()` 가 있으면 그것, 없으면 브리지의 턴 요약(`summary.ts` 의 headline·files·tests)을 이어 붙임. 세션 닫힐 때 봇에게 한 줄 요청해 다듬는 것은 P2 (비용이 드니 설정) |
| 대화 | `AgentSession.transcript()` 의 `{role, text, at}` 중 user/assistant 만. Orca 는 `orca agent read` |
| 작업·결정 | 안경에서 내린 결정(`confirm.ts` 의 `확인 응답`), 브리지 턴 기록의 "남은 일". Orca items 는 Orca CLI 에 내보내기가 생기면 |
| 설정 | 봇별 모델·노력 (`models.ts`), 언어 |
| 기기 | `devices.json` 의 이름·종류·날짜만 |

인터페이스 추가는 작게: `AgentSession.transcript()` 는 이미 있고, 선택 메서드 하나만 더한다.

```ts
interface AgentProvider {
  // 기존 ...
  /** 다른 PC 에서 온 세션을 새 세션으로 시작할 때 첫 메시지 앞에 붙일 문맥. 없으면 브리지 기본 프라이밍. */
  primeFrom?(ctx: { summary: string; transcript: { role: string; text: string }[]; items: string[] }): string
}
```

모듈은 `bridge/src/continuity/` (integrations 처럼 자기완결, `main.ts` 에 훅 몇 줄): `store.ts` (git 클론·커밋·푸시),
`collect.ts` (위 표), `redact.ts`, `restore.ts`, `github.ts` (디바이스 플로·저장소 만들기). 저장소 종류는
`MemoryStore` 인터페이스 뒤에 둬서 GitLab/Gitea/로컬 폴더를 나중에 붙인다 (§6).

### 2.3 절대 저장하지 않는 것과 가림

- **경로 거부 목록**: `.env*`, `*.pem`, `*.key`, `id_*`, `bridge.env`, `github.json`, `devices.json`(원본), `tunnel.json`,
  `~/.config/scinco/**`, `.git/`, 500 KB 넘는 파일, 바이너리. 봇 홈에서 허용 목록 밖의 파일은 올리지 않는다.
- **원시 도구 출력·도구 입력**은 대화에서 뺀다 ("(도구 3개 실행)" 처럼 개수만). 파일 diff 도 안 올린다.
- **가림 규칙** (텍스트에 적용, 실제 사례의 정규식을 넓힘): GitHub `gh[opsu]_`/`github_pat_`, Cloudflare `cfut_`,
  OpenAI/Anthropic `sk-…`, AWS `AKIA…`, Slack `xox[abp]-`, JWT 세 조각, `Bearer …`, `token|secret|password|api_key = …`,
  URL 의 `?token=`/`key=`, 페어링 URL, PEM 블록, 48자 넘는 hex/base64, Scinco 기기 토큰 형식, 6자리 연결 코드 문맥.
  사용자가 설정에 추가 패턴을 넣을 수 있다.
- **푸시 전 비밀 검사**: 가림 뒤 스테이징된 변경 전체에 다시 검사 (내장 규칙 + 설치돼 있으면 `gitleaks protect --staged`).
  하나라도 걸리면 그 파일은 커밋에서 빼고 로컬 `quarantine/` 에 두고, 폰·안경에 "기록 1건 보류: 비밀처럼 보이는 내용"
  → 사용자가 보고 "가리고 올리기 / 빼기" 를 고른다. 검사기가 실패하면 푸시하지 않는다 (fail closed).
- **암호화 (선택, P3)**: `age` 의 scrypt 암호문 수신자(passphrase)로 파일별 암호화 (`*.md.age`). 구조(폴더·파일 이름,
  세션 id, 시간)는 평문으로 남아 동기화·충돌 처리가 그대로 동작한다.
  - 장점: GitHub 직원·침해·법적 요청에도 내용이 안 보인다. 토큰이 새도 내용은 안전.
  - 단점: 암호문을 잃으면 복구 불가 (Scinco 도 못 도움). GitHub 웹에서 못 읽음, diff 무의미, 저장소가 조금 큼.
    폰이 직접 읽으려면 JS 구현(typage)과 폰에서 암호문 입력이 필요. scrypt 는 폰에서 느림 (파생 키를 폰 저장소에 캐시).
  - 추천: 기본 꺼짐, 연결 화면에 한 줄로 권함. 켤 때 암호문을 두 번 받고 "잃으면 복구 불가" 를 확인. 파일 이름에
    민감한 내용이 들어가지 않게 세션 제목은 meta.json 안에만 둔다.

## 3. Sync

### 3.1 언제 쓰나

| 사건 | 동작 |
|---|---|
| 턴 끝 (`done`) | 그 세션의 summary.md·대화 조각 갱신, 30초 디바운스 후 커밋 (연속 턴은 하나로) |
| 세션 닫힘·봇 끄기/삭제 | 즉시 커밋·푸시. 봇 삭제는 `bots/<id>/` 를 지우지 않고 `bot.json` 에 `deleted` (7일 휴지통과 같은 규칙, 이후 지움) |
| 봇 홈 파일 변경 | 파일 감시, 60초 디바운스 |
| 결정·작업 변경 | 턴 끝과 함께 |
| 주기 | 변경이 있으면 최대 10분마다 한 번, 없으면 아무것도 안 함 |
| 오프라인·실패 | 로컬 커밋은 계속, 푸시는 지수 백오프 (1분→30분). 폰에 "저장 대기 n건" |

커밋 메시지는 기계용 한 줄 (`turn: <bot>/<session> @<pc>`), 작성자는 `Scinco <noreply>` (사용자 이메일 노출 없음).

### 3.2 git 배치와 여러 PC

로컬 클론: `~/.config/scinco/memory/` (브리지 상태 폴더 아래, 700). 푸시는 항상 `fetch → rebase → push`, 실패하면 재시도.

충돌을 *구조로* 없앤다:

- **append-only, PC 별 파일**: 대화는 `transcript/<pc-id>-<seq>.md` 조각 (조각당 최대 200 KB 또는 하루), 결정은
  `work/decisions/<pc-id>-<yyyymm>.md`. 두 PC 가 같은 파일을 고치지 않으므로 rebase 가 항상 깨끗하다.
- **덮어쓰는 파일**(summary.md, meta.json, settings.json, 봇 홈)은 리스를 가진 PC 만 쓴다 (§3.3).
- 그래도 충돌이 나면 (사용자가 GitHub 웹에서 MEMORY.md 를 고친 경우 등): 3-way 머지 시도 → 실패하면 원격 쪽을
  이기게 하고 로컬 것을 `MEMORY.conflict-<pc-id>-<날짜>.md` 로 남기고 안경에 알린다. 기억은 절대 조용히 버리지 않는다.

PC 별 브랜치(`pc/<id>`)도 검토했다: 충돌은 없지만 "지금 상태" 를 보려면 브랜치를 합쳐 읽어야 하고, 폰·새 PC 가
여러 브랜치를 다뤄야 한다. 한 `main` + PC 별 파일이 읽기 쉽고 같은 효과라 이쪽을 추천.

### 3.3 봇 리스: 봇은 한 번에 한 PC 에서

`bots/<id>/lease.json = { pc, since, heartbeat }`. 브리지는 봇을 켤 때 리스를 잡고 (커밋·푸시가 성공해야 잡은 것),
5분마다 heartbeat 를 갱신한다 (변경이 있을 때 커밋에 실어서, 없으면 30분마다 한 번). 다른 PC 의 브리지는 리스가
살아 있는 봇을 "다른 PC 에서 실행 중" 으로 *읽기 전용* 으로 보여 준다 (0.7.2 의 그룹 카드처럼). heartbeat 가 2시간
넘게 끊기면 (PC 가 꺼졌거나 지워짐) 안경에 "이 PC 로 가져오기" 버튼. 사용자가 누르면 강제로 리스를 가져온다.
실제 사례의 "서버 코디네이터가 클론을 두고 읽는다" 는 바로 이 읽기 전용 PC 다.

### 3.4 크기 제한과 정리

- GitHub: 파일 100 MB 하드 제한(50 MB 경고), 저장소 1 GB 권장 이하. 우리 목표: 저장소 200 MB 이하.
- 조각 200 KB, 메시지 하나 20 KB 넘으면 자르고 "(… 잘림)". 봇 홈 파일 500 KB 넘으면 올리지 않고 알림.
- 보존: 기본 180일 (`retentionDays`). 지난 세션은 대화 조각을 지우고 summary.md 와 meta.json 만 남긴다. 봇 홈과
  결정은 지우지 않는다.
- 지운 파일도 git 기록에는 남는다. 저장소가 150 MB 를 넘으면 `scinco memory compact` 를 제안: 지금 트리로 새
  고아 커밋을 만들어 강제 푸시 (리스를 가진 모든 PC 에 알리고, 사용자 확인 두 번). 복원은 항상 `--depth 1` 클론이라
  기록 크기와 상관없이 빠르다.

## 4. Glasses keep it

폰 앱(WebView)이 안경의 기억을 들고 있는다. PC 가 꺼지거나 지워져도 읽힌다.

- **캐시 내용**: 봇 목록(이름, 아바타, agent, 마지막 PC), 봇별 세션 목록과 summary.md, 세션별 최근 대화 40개 메시지,
  열린 작업, 최근 결정 20개, 저장소 이름과 마지막 동기화 시각, 예전 기기 이름. 총 2 MB 상한 (오래된 세션부터 대화를
  빼고 요약만 남김). `sdk.setLocalStorage` + `localStorage` (지금 `plugin/src/main.ts` 와 같은 저장 방식). 실제 용량
  한도는 실기기에서 P0 에 확인.
- **채우는 방법**: 브리지가 `/memory/snapshot?since=` 를 주고 폰이 연결될 때·턴 끝마다 받는다 (지금의 상태 폴링에 얹음).
- **PC 없이 보이는 것**: 안경 첫 화면이 "PC 연결 안 됨" 일 때 "기록 보기" → 봇 → 세션 → 요약·대화 (읽기 전용). 새 PC
  안내 ("새 PC 에서 `scinco restore` 를 실행하세요, 저장소: …/scinco-memory").

GitHub 를 폰이 직접 읽을지:

| | PC 경유만 (**추천, MVP**) | 폰이 GitHub 직접 읽기 (P3, 선택) |
|---|---|---|
| 토큰 위치 | PC 만 | 폰에도 (읽기만 필요해도 GitHub App 사용자 토큰은 앱 권한 전체: 그 저장소 쓰기 포함) |
| Even Hub | 화이트리스트 변경 없음 | `https://api.github.com` (+ 큰 파일은 `raw.githubusercontent.com`) 를 app.json 에 추가하고 심사 |
| PC 가 지워진 동안 | 캐시만 (마지막 동기화까지) | 다른 PC 가 그 사이 쓴 것도 보임 |
| 암호화 | 브리지가 풂 | 폰에서 age 풀기 + 암호문 입력 |

추천: **MVP 는 PC 경유 + 폰 캐시.** 소유자의 요구("PC 가 지워져도 안경에 남는다") 는 캐시로 충족되고, 새 PC 는 어차피
GitHub 를 직접 읽는다. 폰 직접 읽기는 여러 PC 를 자주 오가는 사용자가 생기면 P3 에서 켠다 (설정에서 선택, 기본 꺼짐).

## 5. Continue on a new computer

### 5.1 `scinco restore`

설치기 `scinco setup` 이 마지막에 묻는다: "예전에 쓰던 Scinco 기록이 있나요? (GitHub)". 또는 나중에 `scinco restore
[--repo <owner>/<name>] [--bot <id>]`. 폰이 이미 저장소 이름을 알고 있으면 연결 직후 폰에 "이 PC 에 기록 복원" 버튼.

1. GitHub 연결 (§1.2 디바이스 플로; 코드가 터미널과 폰에 동시에).
2. 사용자 저장소 중 `scinco.json` 이 있는 것을 찾아 고르게 한다 (보통 하나). 암호화돼 있으면 암호문.
3. `--depth 1` 클론, 이 PC 의 새 `pc-id` 와 이름 (`pcs/<id>.json`).
4. 봇 재생성: 봇마다 `bots.json` 항목을 만들고, 홈 폴더를 만들어 `home/` 을 복사. agent 별로:
   - **Orca**: 홈 폴더에 Orca 봇 채팅 (지금 `orca-bots.ts` 가 하는 방식). 규칙 파일(CLAUDE.md/AGENTS.md)도 복사.
   - **Claude Code / Codex / ACP**: `project.json` 의 작업 폴더가 이 PC 에 없으면 "이 저장소를 어디에 클론할까요?" 를
     묻거나 (git remote 이 있으면 `git clone` 제안) 폴더 선택 화면으로. 에이전트 CLI 가 없거나 로그인 안 돼 있으면
     `status()` 결과대로 안내하고 봇은 꺼진 상태로 둔다.
   - **hermes-agent**: 새 `HERMES_SESSION_ID`, 홈의 기억 파일은 hermes 의 기억 폴더 규칙에 맞춰 복사 (어댑터에서 정함).
5. 리스: 예전 PC 의 리스가 살아 있으면 물어보고 가져온다.
6. 세션: 예전 세션은 모두 "이전 PC · <이름>" 으로 *기록* 에 보인다 (읽기 전용). 사용자가 그 세션에서 "이어가기" 를
   누르면 같은 봇에 **새 세션** 을 시작한다. 다른 PC 의 원시 세션(`~/.claude/projects/*.jsonl`, Codex thread, Orca
   채팅)은 그 PC 에만 있고 옮겨도 경로·도구 상태가 맞지 않아 `--resume` 할 수 없기 때문이다.
   첫 메시지 앞에 프라이밍 문맥 (`primeFrom` 또는 기본):
   ```
   이 세션은 다른 PC 에서 하던 일을 이어갑니다. 원래 세션: <제목>, <날짜>, <PC 이름>.
   요약: <summary.md>
   열린 작업: <work/items 중 이 세션·봇 것>
   최근 대화 (마지막 N개, 최대 12,000자): <transcript>
   전체 기록: 기억 저장소의 bots/<id>/sessions/<sid>/ (필요하면 읽으세요)
   ```
   새 세션의 meta.json 에 `continuedFrom: <원래 sid>` 를 남겨 안경에서 한 줄기로 보인다.
7. 기기: 토큰은 저장돼 있지 않으므로 모든 폰·확장(Scinco Link)은 다시 연결해야 한다. `devices.json` 의 이름으로
   "예전에 연결된 기기: <이름> (iPhone) → `scinco pair` 코드로 다시 연결하세요" 를 보여 준다. 폰은 브리지 id 가 바뀐
   것을 보고 ([공개판](../public-edition.md)의 브리지 id 확인) 새 PC 로 연결을 바꾸고, 캐시는 유지한다.
8. `HANDOVER.md` 를 다시 만들고 푸시. 안경에 "복원됨: 봇 3, 세션 41 (이어가기 가능)".

### 5.2 PC 를 잃지 않고 옮길 때

예전 PC 가 살아 있으면 `scinco memory handoff` 가 마지막 동기화와 리스 반납을 한 번에 한다 (실제 사례의 Mac 반납
직전 수작업에 해당).

## 6. Privacy, terms, failure cases

- **GitHub 가 읽을 수 있다**: 비공개 저장소도 GitHub 는 기술적으로 읽을 수 있고, GitHub 이용약관·개인정보 처리방침과
  법적 요청의 대상이다. 연결 화면에 한 줄로 알리고 암호화(§2.3)를 권한다. 비공개 저장소 내용의 AI 학습 사용 여부는
  출시 전에 GitHub 의 당시 정책으로 다시 확인해 문서에 적는다.
- **Scinco 가 보는 것**: 없음. 토큰·내용은 사용자 PC 와 GitHub 사이에서만 오가고 릴레이를 지나지 않는다 (릴레이는
  폰↔PC 만 중계). 디바이스 플로도 PC 가 GitHub 에 직접 요청한다. 개인정보 처리방침에 "Scinco 는 기억 저장소에 접근하지
  않는다" 를 쓸 수 있도록 GitHub App 에 웹훅·설치 토큰·서버를 두지 않는다.
- **토큰 철회·만료**: 401 → 상태 "GitHub 연결 끊김", 로컬 커밋은 계속 쌓고 폰·안경에 "다시 연결" (디바이스 플로).
  갱신 토큰 6개월 만료도 같은 경로. 앱 설치에서 저장소를 뺀 경우(403/404)도 같은 안내.
- **사용자가 저장소를 지움 / 이름을 바꿈**: 이름 변경은 GitHub 가 리다이렉트하지만 저장소 id 로 다시 찾는다. 지워졌으면
  "기억 저장소가 없어졌어요: 이 PC 의 사본으로 다시 만들까요 / 끌까요". 로컬 클론은 지우지 않는다.
- **비공개 → 공개로 바뀜**: 동기화 때마다 `private` 를 확인하고, 공개면 푸시를 멈추고 경고 (암호화 안 된 경우).
- **rate limit**: 사용자 토큰 REST 5,000회/시간, 콘텐츠 생성 2차 제한. 우리는 git push(HTTPS) 가 대부분이고 디바운스로
  시간당 수십 번 이하. 429/2차 제한이면 `Retry-After` 를 따르고 커밋을 묶는다.
- **GitHub 장애·오프라인**: 로컬 우선. 모든 기록은 로컬 클론에 먼저 있고 푸시는 나중에.
- **비밀이 이미 올라감**: 검사가 놓친 경우를 위해 `scinco memory purge <패턴>` (기록 재작성 + 강제 푸시) 과 "토큰을 바로
  회전하세요" 안내. 예방이 우선이라 검사는 fail closed.
- **대안 저장소 (나중)**: `MemoryStore` 뒤에 (a) 임의의 git 원격 (GitLab, Gitea, Forgejo: 개인 토큰 또는 각자의 디바이스
  플로), (b) 로컬 폴더 (USB, Syncthing·iCloud Drive·Dropbox 폴더; git 없이 같은 구조 + PC 별 파일이라 동기화 도구와도
  충돌이 적음). GitHub 계정이 없거나 회사 정책상 못 쓰는 사용자를 위해.

## 7. Phases

| 단계 | 내용 | 노력 |
|---|---|---|
| **P0 스파이크** | GitHub App 등록(테스트 계정), 디바이스 플로, 사용자 토큰으로 저장소 만들기 + 설치에 추가가 되는지, 안 되면 대체 흐름. Even Hub 로컬 저장소 실제 용량. 가림 규칙을 실제 사례 대화에 돌려 오탐·미탐 확인 | 2일 |
| **P1 MVP** | `bridge/src/continuity/` (store, collect, redact, github), `scinco memory connect/status/off`, 턴 끝·세션 닫힘 동기화, 봇 홈·요약·대화·설정·기기 이름, 푸시 전 검사, `HANDOVER.md`. `scinco restore` (Orca 봇, 한 PC). 폰 설정에 연결 화면과 "마지막 저장" | 1주 |
| **P2** | 여러 PC: PC 별 조각, 리스와 "이 PC 로 가져오기", 충돌 파일. 폰·안경 캐시와 "기록 보기" 화면, 이어가기 버튼. Claude Code·Codex·ACP·hermes 복원과 `primeFrom`. 작업·결정. 보존 정리, quarantine 화면 | 1주 |
| **P3** | age 암호화, 폰 직접 읽기(화이트리스트 심사), compact/purge, GitLab/Gitea/로컬 폴더, `handoff`, 세션 닫힐 때 봇이 다듬는 요약 | 1~2주 |

공개판 브랜치와 같은 원칙: 비공개판(Orca Glass) 동작은 그대로, Continuity 는 `BRIDGE_CONTINUITY=1` 또는 연결했을 때만.
비공개판도 나중에 같은 모듈로 소유자 서버의 기억 저장소를 쓸 수 있다.

## 8. 소유자에게 물을 것

1. GitHub App 을 어느 계정이 소유하나 (개인 계정 vs `scinco` 조직). 앱 이름 (`Scinco Memory`?) 과 저장소 기본 이름 `scinco-memory`.
2. 대화 전체를 기본으로 저장할지, 요약만 기본이고 대화는 켜는 방식일지.
3. 암호화 기본값 (추천: 꺼짐 + 권함) 과, 켠 사용자에게 폰 직접 읽기를 허용할지.
4. 보존 기본 180일이 맞는지.
5. 폰에 GitHub 토큰을 두는 P3 를 할지 (Even Hub 화이트리스트에 `api.github.com` 추가 심사 포함).
6. Orca 작업 카드(items): Orca CLI 에 읽기 명령이 없으면 MVP 에서는 브리지가 아는 결정·남은 일만. Orca 팀에 내보내기를 요청할지.
7. 비공개판(Orca Glass, 소유자 서버)도 P1 부터 같은 기능으로 기억을 올릴지, 지금의 수동 인수인계 저장소를 유지할지.
8. 이용약관·개인정보 처리방침 문구 ("Scinco 는 기억 저장소에 접근하지 않는다") 를 사이트에 넣을지.
