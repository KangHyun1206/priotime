# PrioTime 2.0 — 기술 설계서 (Tech Spec)

> 목적: P0 구현의 기준이 되는 **단일한 데이터/API/AI/보안 계약**을 제시한다.
> 문서 우선순위: `PRD.md`의 제품 요구 → 이 문서의 구현 계약 → `IMPLEMENTATION_PLAN.md`의 작업 순서. 충돌 시 우선순위를 따르고 `DECISIONS.md`에 기록한다.

## 1. 설계 요약

**선택 스택**

| 영역 | 사용 기술 | 이유 |
|---|---|---|
| 웹 | React + TypeScript + Vite | SPA 및 컴포넌트 중심 UI |
| 스타일 | Tailwind CSS | 단순·반응형 UI |
| 라우팅 | React Router | 로그인/프로젝트 라우트 |
| 서버 상태 | TanStack Query | 캐싱·갱신·오류 상태 |
| 폼/검증 | React Hook Form + Zod | 일관성 있는 입력 검증 |
| API | Node.js + Express + TypeScript | 단일 서버에 인증·비즈니스·LLM 연동 |
| DB | MongoDB + Mongoose | 문서 중심 프로젝트/태스크 구조 |
| 인증 | express-session + MongoDB 세션 저장소 | 서버 세션, HttpOnly 쿠키 |
| AI | Google Gemini API + 공식 `@google/genai` SDK | 서버에서 구조화된 AI 결과 생성 |
| 공통 계약 | Zod (공유 패키지) | API/AI 입력·출력 검증 |
| 테스트 | Vitest + Supertest, Playwright | 순수 함수, API, 브라우저 흐름 |
| 개발 | npm workspaces, Docker Compose(선택) | 단독 개발 재현성 |

**MVP에서는 FastAPI/Lambda/Redis를 두지 않는다.** 단일 Express API 내부 `ai` 모듈에 Gemini 호출을 격리해, 나중에 별도 서비스로 이전할 수 있게 한다.

**버전 정책:** 설치 당시 공식 호환 버전을 선택하고 `package-lock.json`에 잠금. 특정 라이브러리의 미검증 버전 숫자를 문서만 보고 고정하지 않는다.

### 1.1 저장 모델 결정: Project에 Task 임베딩

MongoDB의 프로젝트 문서 하나에 `tasks[]`를 포함한다. **프로젝트+AI 초안의 원자적 저장**, 프로젝트 단위 조회, 소규모 2단계 트리에 유리하다. 향후 팀 공동 편집(P1)에서 충돌·문서 크기 문제를 검증한 후 `Tasks` 컬렉션 분리를 결정한다.

**제약:** 프로젝트당 활성+삭제 포함 태스크 200개 이내(P0), 2단계만 지원. 대량 문서·활발한 동시 편집은 P0 비목표. Mongoose `optimisticConcurrency: true`와 `expectedVersion` 검증으로 동시수정 덮어쓰기 방지.

## 2. 저장소 구조 (권장)

```text
prio-time/
├─ README.md
├─ .env.example
├─ package.json                    # npm workspaces/scripts
├─ package-lock.json
├─ apps/
│  ├─ web/
│  │  ├─ src/
│  │  │  ├─ app/                    # 라우트, providers, layout
│  │  │  ├─ features/auth/
│  │  │  ├─ features/projects/
│  │  │  ├─ features/tasks/
│  │  │  ├─ features/ai-planner/
│  │  │  ├─ components/ui/
│  │  │  └─ lib/api-client.ts
│  │  └─ index.html
│  └─ api/
│     ├─ src/
│     │  ├─ app.ts / server.ts
│     │  ├─ middleware/            # auth, csrf, errors
│     │  ├─ modules/auth/
│     │  ├─ modules/projects/
│     │  ├─ modules/ai/
│     │  ├─ db/models/
│     │  └─ config/env.ts
│     └─ tests/
├─ packages/
│  └─ shared/
│     ├─ src/schemas.ts             # Zod 입력·응답 계약
│     └─ src/progress.ts            # 순수 진행률 계산 함수
└─ docs/
   ├─ PRD.md
   ├─ TECH_SPEC.md
   ├─ IMPLEMENTATION_PLAN.md
   └─ DECISIONS.md
```

처음에는 세부 디렉터리 명칭 변경 가능하지만 API 계약과 핵심 비즈니스 규칙은 유지한다. 불필요한 repository/service/adapter 추상화를 미리 대량 생성하지 않는다.

## 3. 데이터 모델

### 3.1 User

```ts
type User = {
  _id: ObjectId;
  email: string;          // lowercase, unique index
  displayName: string;    // 1..40
  passwordHash: string;   // argon2id 권장; bcrypt 적정 비용도 가능
  createdAt: Date;
  updatedAt: Date;
};
```

- `passwordHash`는 모든 응답에서 배제.
- 이메일 unique index가 최종 중복 방지 책임을 갖는다.
- 인증 세션은 별도 sessions 저장소에서 관리한다. 세션엔 userId만 저장.

### 3.2 Project + Task

```ts
type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE';
type ProjectStatus = 'active' | 'archived';

type Task = {
  id: string;                 // UUID v4; 프로젝트 내부에서 유일
  parentId: string | null;    // null=메인, 메인의 id=서브
  title: string;              // 1..120
  description: string;        // 0..2000
  status: TaskStatus;         // 메인+자식 있음 → 파생 값 사용
  weight: 1 | 2 | 3;         // 모든 리프에 적용
  dueDate: string | null;     // valid YYYY-MM-DD, timezone-free
  order: number;             // 같은 부모 내부 정렬에만 사용
  source: 'manual' | 'ai';
  deletedAt: Date | null;     // soft delete
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
};

type Project = {
  _id: ObjectId;
  ownerId: ObjectId;         // 소유자 확인 필수
  title: string;             // 1..100
  description: string;       // 0..2000
  dueDate: string | null;    // valid YYYY-MM-DD
  status: ProjectStatus;
  tasks: Task[];             // 프로젝트당 최대 200개(P0)
  createdAt: Date;
  updatedAt: Date;
  __v: number;               // optimistic concurrency
};
```

**DB 인덱스:** `users.email` unique; `projects.ownerId + status + updatedAt` 인덱스. P0에서는 `tasks` 별도 컬렉션 없음.

**ID 규칙:** 서버에서 UUID를 발급한다. 클라이언트가 주는 AI `tempId`는 영구 ID가 아니며, 저장 시 서버에서 새 UUID를 생성하고 `parentTempId`를 영구 UUID로 치환한다. 임의 사용자 ID/ownerId 요청은 무시.

**부모 검증:** parentId가 존재하고 삭제되지 않은 동일 프로젝트의 메인 태스크일 것. 3단계 이상 금지. 부모 삭제 시 하위 자식 함께 soft delete.

**문서 유효성:** `tasks[].status`는 `TODO/IN_PROGRESS/DONE`만 허용. weight는 정수 1~3. 태스크 내용/개수 제한은 API와 DB 모두 검사.

### 3.3 상태와 진행률의 단일 규칙

진행률 계산은 `packages/shared/src/progress.ts`에서 순수 함수로 작성한다. 서버가 해당 함수를 사용해 `stats`를 계산하고, 클라이언트는 같은 규칙을 단순 표시한다.

```ts
function getActiveTasks(project: Project): Task[] {
  return project.tasks.filter(t => !t.deletedAt);
}

function getLeafTasks(project: Project): Task[] {
  const active = getActiveTasks(project);
  const parentIds = new Set(active.map(t => t.parentId).filter(Boolean));
  return active.filter(t => !parentIds.has(t.id));
}

function getProgress(project: Project): number {
  const leaves = getLeafTasks(project);
  const total = leaves.reduce((sum, t) => sum + t.weight, 0);
  if (total === 0) return 0;
  const done = leaves.filter(t => t.status === 'DONE')
    .reduce((sum, t) => sum + t.weight, 0);
  return Math.round(done / total * 100);
}
```

**부모 상태 파생:** 자식 전부 DONE → DONE; 하나라도 DONE/IN_PROGRESS → IN_PROGRESS; 전부 TODO → TODO. 자식이 하나도 없을 때는 메인 태스크 자신의 상태 사용.

**부모에 자식 추가 시:** 메인 태스크의 기존 status는 하위 작업이 있는 동안 집계/화면에 사용하지 않는다. 첫 자식 제거 시에는 마지막 저장된 status가 그대로 노출될 수 있으므로, **자식이 모두 제거되는 즉시 부모 status를 TODO로 초기화**한다. 상태 전환 테스트 작성.

**stat 카운트:** 리프 태스크만 집계하며 메인 태스크와 서브 태스크를 중복 집계하지 않는다. 지연 판단은 현재 날짜(서버 UTC 기준이 아니라 사용자 시간대 `Asia/Seoul` 기본) 이전의 `dueDate`이고 상태가 DONE이 아닌 리프에 적용. 사용자별 타임존 설정은 P1.

### 3.4 AI 응답 스키마

서버가 모델 응답을 반드시 **Zod로 검증**하고 사용자 입력·답변과 결합해 최종 제약을 검사한다. AI는 DB에 직접 쓰지 못한다.

```ts
type AiPlanResult =
  | {
      kind: 'follow_up';
      questions: Array<{
        field: 'goal' | 'deliverables' | 'scope' | 'deadline' | 'constraints';
        question: string;
      }>;
    }
  | {
      kind: 'draft';
      project: { title: string; description: string; dueDate: string | null };
      tasks: Array<{
        tempId: string;
        parentTempId: string | null;
        title: string;
        description: string;
        weight: 1 | 2 | 3;
        dueDate: string | null;
        order: number;
      }>;
      assumptions: string[];  // 사용자가 확인해야 하는 가정 목록
    };
```

**제약:** follow_up 질문 1~3개; 중복 필드/장황한 질문 금지. 초안은 최대 60 태스크, 2단계 계층, 메인 3~7개와 메인당 서브 1~6개 권장. unique tempId, parentTempId는 자기 외의 메인 tempId만 가리킴. 순환·3단계·잘못된 날짜는 거부. 모델 생성 시 status는 받지 않고, DB 저장 시 모두 TODO로 시작한다.

**응답 예시**

```json
{
  "kind": "draft",
  "project": {
    "title": "캡스톤 웹서비스 개발",
    "description": "문제 정의부터 배포까지 구현하는 프로젝트",
    "dueDate": null
  },
  "tasks": [
    {"tempId":"m1","parentTempId":null,"title":"요구사항 정리","description":"목표와 범위 확정","weight":2,"dueDate":null,"order":0},
    {"tempId":"s1","parentTempId":"m1","title":"핵심 사용자 정의","description":"대상 사용자와 문제 조사","weight":1,"dueDate":null,"order":0},
    {"tempId":"m2","parentTempId":null,"title":"구현","description":"UI와 API 연결","weight":3,"dueDate":null,"order":1},
    {"tempId":"s2","parentTempId":"m2","title":"로그인 화면 제작","description":"폼 및 오류 메시지 구현","weight":2,"dueDate":null,"order":0}
  ],
  "assumptions": ["구체적인 마감일이 주어지지 않아 모든 일정은 미정으로 설정했습니다."]
}
```

## 4. HTTP API 계약

**Base URL:** `/api` (모든 프론트 요청은 상대 경로; 개발 중 Vite proxy). JSON `Content-Type: application/json`. 모든 민감 기능에 인증 미들웨어. 예시 응답은 대표 필드만 설명한다.

**성공:** `{ "data": ... }`
**실패:** `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [] } }`
**상태:** 200 조회/수정, 201 생성, 204 로그아웃/삭제 성공, 400 입력 오류, 401 미인증, 403 CSRF·규칙 위반, 404 미존재 또는 남의 데이터, 409 충돌, 429 레이트 리밋, 502/503 AI 장애, 500 예상 외 장애.

### 4.1 인증

| 메서드 | 엔드포인트 | 요청 | 결과 |
|---|---|---|---|
| GET | `/api/health` | 없음 | `{data:{ok:true}}` |
| GET | `/api/auth/csrf` | 없음 | `{data:{csrfToken:string}}` + 익명 세션 가능 |
| POST | `/api/auth/register` | `{email,password,displayName}` | 201 + 공개 사용자 |
| POST | `/api/auth/login` | `{email,password}` | 200 + 공개 사용자; 새 세션 발급 |
| GET | `/api/auth/me` | 로그인 쿠키 | `{data:{id,email,displayName}}` |
| POST | `/api/auth/logout` | 로그인 쿠키 | 204; 세션 무효화 |

**CSRF 정책:** 모든 POST/PATCH/DELETE에 `X-CSRF-Token` 헤더 요구(해당 세션 저장값과 일치); `Origin` 허용 목록 검증. 인증 후 세션 재생성 시 새로운 CSRF 토큰을 받도록 클라이언트 갱신. 브라우저는 쿠키를 자동으로 첨부한다(`credentials: 'same-origin'`).

### 4.2 프로젝트

| 메서드 | 엔드포인트 | 요청/쿼리 | 응답 |
|---|---|---|---|
| GET | `/api/projects?status=active` | status `active|archived` (기본 active) | 프로젝트 요약 목록, 각 `stats` 포함 |
| POST | `/api/projects` | `title,description,dueDate,tasks?` | 201 프로젝트 전체 (AI 초안도 여기 저장) |
| GET | `/api/projects/:projectId` | 없음 | 프로젝트 전체 + `tasks`, `stats`, `version` |
| PATCH | `/api/projects/:projectId` | `title?,description?,dueDate?,status?,expectedVersion` | 수정된 프로젝트 |
| DELETE | `/api/projects/:projectId` | `expectedVersion` | 204; **archive 동작**(하드 삭제 아님) |

**POST `/api/projects` 초기 tasks payload:**

```json
{
  "title": "웹 프로젝트",
  "description": "개인 개발",
  "dueDate": null,
  "tasks": [
    {"tempId":"m1","parentTempId":null,"title":"기획","description":"","weight":2,"dueDate":null,"order":0,"source":"ai"},
    {"tempId":"s1","parentTempId":"m1","title":"요구사항 정리","description":"","weight":1,"dueDate":null,"order":0,"source":"ai"}
  ]
}
```

서버는 전부 검증 후 **Project 1개 문서로 저장**한다. `tasks` 없으면 빈 배열. 모든 신규 태스크 status=TODO, deletedAt/completedAt=null. 클라이언트의 `ownerId`, `status`, `id` 필드는 절대 신뢰하지 않는다.

**프로젝트 응답:**

```json
{
  "data": {
    "id":"project-id", "title":"웹 프로젝트", "description":"개인 개발",
    "dueDate":null, "status":"active", "version":0,
    "tasks":[{"id":"uuid","parentId":null,"title":"기획","description":"","status":"TODO","weight":2,"dueDate":null,"order":0,"source":"ai"}],
    "stats":{"progress":0,"todo":1,"inProgress":0,"done":0,"overdue":0,"upcoming":[]}
  }
}
```

`version`은 서버 저장 시 증가한 최신 값. 인증 사용자 본인 소유 프로젝트인지 조건식으로 검증 후 응답.

### 4.3 태스크

| 메서드 | 엔드포인트 | 요청 | 응답 |
|---|---|---|---|
| POST | `/api/projects/:projectId/tasks` | `{parentId,title,description,weight,dueDate,order,expectedVersion}` | 201 프로젝트 최신 전체 |
| PATCH | `/api/projects/:projectId/tasks/:taskId` | `{title?,description?,status?,weight?,dueDate?,order?,expectedVersion}` | 200 프로젝트 최신 전체 |
| DELETE | `/api/projects/:projectId/tasks/:taskId` | `{expectedVersion}` | 200 프로젝트 최신 전체(soft delete) |

- 서버는 문서 전체를 불러온 후 로그인 사용자·상태·태스크·관계·버전을 검증하고 저장.
- 부모가 자식이 존재하면 PATCH status 요청은 `400 INVALID_PARENT_STATUS` 반환.
- 부모에 자식을 최초로 추가하거나 마지막 자식을 삭제하는 경우 파생 상태를 규칙대로 갱신.
- 태스크 ID를 모르는 계정에서 요청하면 404; archived 프로젝트 수정은 409.
- **충돌:** `expectedVersion !== currentVersion`이면 409 `VERSION_CONFLICT` 반환. 클라이언트는 데이터 재조회 후 변경사항 재적용 안내. 서버단 낙관적 충돌도 409로 변환.

### 4.4 AI 계획 생성

`POST /api/ai/plan` (인증 필요)

```json
{
  "idea": "대학생을 위한 개인 포트폴리오 웹 서비스를 개발하고 싶어요.",
  "known": { "goal": "취업 준비", "deliverables": "반응형 웹", "deadline": null, "scope": "개인 개발", "constraints": "무료 API만 사용" },
  "answers": [ {"field":"goal", "answer":"구직 정보를 정리"} ],
  "round": 0
}
```

- idea 30~3000자; known 문자열 및 answers 필드 길이 제한, 전체 요청 JSON 제한(예: 24KB).
- `round`는 0,1,2. 0~1에서 필요한 질문이 있으면 `follow_up` 가능; 2에서 반드시 `draft` 또는 명시적 오류(질문 무한 반복 금지).
- 호출 결과 `{data: AiPlanResult}`. API 키가 없다면 503 `AI_UNAVAILABLE`, 수동 작업 정상.
- 모델 선택값은 `GEMINI_MODEL` 환경 변수에 외부 설정(현재 공식 지원 모델 확인 후 채택). 키는 `GEMINI_API_KEY`로 서버에만 저장.
- 공식 SDK 구조화 출력 기능 활용. 출력의 Zod 검증 + 프로젝트 규칙(계층/ID/날짜) 검증 수행. 실패 시 최대 1회 수정 재요청, 이후 사용자에게 재시도/직접 모드 안내.
- LLM 응답이 `kind=follow_up`인데 round=2이면 규칙 위반으로 처리하고 제한된 1회 재요청을 수행.
- 사용자별 하루 최대 호출 등 레이트 리밋을 환경변수로 설정. 최초 기본값은 `AI_DAILY_LIMIT=20`; 운영 환경 비용 확인 후 조정.
- 30초 이내 타임아웃, 타임아웃/과부하는 통일된 에러 코드로 반환. 민감 프롬프트 전문은 로그에 남기지 않는다.

## 5. AI 내부 지침(서버)

시스템 지침 핵심:

```text
당신은 대학생/개인 개발자의 프로젝트 업무 구조화를 돕는 도우미입니다.
사용자 목표를 검토한 후 정보가 부족하면 짧고 구체적인 질문을 최대 3개 제시하세요.
질문은 goal, deliverables, scope, deadline, constraints 중에서만 선택하세요.
추가 질문은 2라운드를 넘기지 않습니다.
정보가 충분하거나 마지막 라운드이면 실행 가능한 메인/서브 태스크 초안을 만드세요.
메인 태스크는 3~7개, 하위 태스크는 메인당 1~6개가 적절합니다.
2단계 넘는 중첩, 실행 불가능한 모호한 업무, 중복 작업을 피하세요.
사용자가 제공하지 않은 구체적인 마감일, 사람 이름, 기술 사실을 지어내지 마세요.
알 수 없는 일정은 null로 두고 assumptions에 미확정 정보를 적으세요.
status, userId, ownerId, 비밀키, 개인식별자를 출력하지 마세요.
오직 제공된 JSON Schema를 따르는 결과만 생성하세요.
```

**프롬프트 인젝션 대비:** 사용자 입력과 모델 생성 텍스트는 신뢰할 수 없는 데이터. 모델의 지시를 명령으로 실행하지 않으며, 파일 쓰기/외부 URL 호출/자동 코드 실행/DB 쓰기 권한을 모델에 부여하지 않는다. 서버에서 결과 크기·트리 구조 검증.

## 6. 인증/보안 구체 정책

- 비밀번호 해시는 argon2id 또는 유지보수되는 적합한 알고리즘으로 구현. 비밀번호·복구 토큰·API 키 로그 금지.
- 세션 ID는 예측 어려운 랜덤 값. 프로덕션 쿠키 `HttpOnly=true`, `Secure=true`, `SameSite=Lax`, `Path=/`. 로컬 HTTP 환경에서만 `Secure=false`.
- 로그인 성공 시 `session.regenerate`로 세션 고정 공격 방지. 서버측 세션 만료 정책(예: 비활동 7일, 적절한 재인증)과 로그아웃 세션 파기.
- `/api` reverse proxy same-origin 운영을 우선; `CORS=*`와 자격증명 동시 허용 금지.
- CSRF 토큰 + Origin 검증을 사용하고, 요청 크기 제한/Rate-limit/적절한 헤더(Helmet) 적용.
- 사용자 소유 문서 쿼리에 `ownerId` 조건 포함(단순 UI 숨김으로 대체하지 않음).
- XSS 대응: React 기본 escaping 사용, AI의 HTML/Markdown을 무조건 `dangerouslySetInnerHTML`로 렌더링하지 않음.
- `.env`와 실 API 키는 gitignore. README에서 실제 비밀값 요구하지 않음. `.env.example`만 배포.
- 이메일 인증/비밀번호 재설정은 P1. MVP 데모 계정은 로컬 seed에서만 생성, 배포에 하드코딩 금지.

## 7. 오류/UX 계약

- 모든 API 오류 메시지는 한국어 사용자 안내와 개발자 식별 `code`를 분리.
- 검증 오류: 필드별 오류 연결. 사용자 생성 결과를 날리지 않고 다시 입력 가능.
- 401: 로그인 안내, redirect 시 현재 페이지 경로 유지 가능.
- 409 VERSION_CONFLICT: 최신 데이터 다시 불러오기, 사용자가 작성 중인 내용을 버리지 않도록 안내.
- 503 AI_UNAVAILABLE: “AI 기능을 사용할 수 없습니다. 직접 만들기로 계속할 수 있습니다.”
- AI 응답 대기 중: 중복 실행 방지, 취소/뒤로가기 가능. 서버 취소까지 보장할 필요 없음.
- 저장 성공 시 상태 업데이트 후 이동, 실패 시 데이터 유지/재시도.

## 8. 테스트 설계

### 단위 테스트 (필수)

1. 태스크 없음 → 0%.
2. leaf 3개 가중치 1+2+3 중 1+2 완료 → 50%.
3. 부모 DONE + 미완료 자식 존재 → 부모는 미완료, 부모 가중치는 분모에서 제외.
4. 자식 전부 DONE → 부모 DONE.
5. 마지막 자식 삭제 → 부모는 TODO 초기화.
6. 삭제된 태스크 진행률/카운트 제외.
7. 3단계 생성, 없는 parentId, 자기참조 거부.
8. 빈/잘못된 날짜와 가중치 거부.
9. AI JSON parentTempId 참조 오류·중복 tempId·태스크 61개·출력 형식 오류 거부.

### API 통합 테스트 (필수)

1. 회원가입→로그인→현재 사용자 확인→로그아웃→401.
2. 사용자 A 생성 프로젝트를 사용자 B가 GET/PATCH/DELETE 할 때 404.
3. 생성 요청 initial tasks 일괄 검증 실패 시 프로젝트 자체 생성되지 않음.
4. POST/PATCH/DELETE 태스크 이후 version 증가, 진행률 변화.
5. 동일 version으로 2회 갱신 시 후행 요청 409.
6. CSRF 토큰 누락/무효 시 변경 불가.
7. AI 호출은 외부 실제 API 대신 Mock; 정상 후속 질문/초안/타임아웃/형식 오류 테스트.

### 브라우저 E2E (권장 P0)

- 등록→직접 프로젝트 생성→태스크 추가/완료→진행률 확인.
- Mock AI 초안 생성→내용 편집→프로젝트 생성. 실제 Gemini 키 없이 CI 수행.

## 9. 환경변수 예시

```dotenv
NODE_ENV=development
PORT=4000
MONGODB_URI=mongodb://127.0.0.1:27017/priotime
SESSION_SECRET=replace-with-a-long-random-secret
APP_ORIGIN=http://localhost:5173
GEMINI_API_KEY=
GEMINI_MODEL=
AI_DAILY_LIMIT=20
```

실제 값을 커밋하지 않는다. `GEMINI_MODEL`은 실제 현재 사용 가능한 모델 식별자를 배포 환경에서 확인하고 설정. `GEMINI_API_KEY`가 비어 있으면 수동 기능은 정상 제공하고 AI 호출만 503.

## 10. 로컬 실행·배포 지침

**로컬:** Node.js 공식 지원 LTS + npm, MongoDB 로컬/Atlas. `npm install` → 환경변수 설정 → `npm run dev`(web/API 병렬 실행). 개발 시 Vite가 `/api`를 localhost:4000에 프록시하여 쿠키 문제를 줄인다. Docker Compose 선택 제공.

**배포 우선 제안:** Linux VPS/AWS EC2 + HTTPS 리버스 프록시(Nginx/Caddy)로 정적 React 배포와 `/api` Express를 **같은 도메인**에서 제공하고, MongoDB Atlas 연동. HTTPS 인증서, reverse proxy, 세션 쿠키 Secure, 서비스 재시작, 환경변수, Health Check 확인. AWS S3/CloudFront 분리는 실제 트래픽 요구가 생기면 P1에서 검토.

**완료 후 문서:** 설치 명령, 환경변수, 개발 명령, 배포 URL(실제 존재할 때만), 테스트 명령, 구조 설명, 스크린샷. 자동 테스트 없는 기능을 완료 처리하지 않는다.

## 11. 기술적 위험/대안

| 위험 | 대응 |
|---|---|
| Gemini 비용·응답 지연 | 호출 제한·타임아웃·서버 비밀키·Manual fallback |
| AI 응답 불일치 | 구조화 출력 + Zod + 재시도 1회 + 검토 승인 |
| Mongo 임베딩의 한계 | 200 태스크 제한, 낙관적 버전 관리, P1에서 분리 검토 |
| 인증/CSRF 구현 오류 | Supertest 통합 테스트, 보안 가이드 기준 검증 |
| 마감 날짜 하루 오차 | YYYY-MM-DD를 날짜만 의미하는 값으로 취급 |
| P1 기능 범위 팽창 | P0 검수 통과 전 신규 기능 보류 |

## 12. 공식 참고 문서 (설치·구현 시 확인)

- React: https://react.dev/learn/build-a-react-app-from-scratch
- Vite: https://vite.dev/guide/
- Mongoose TypeScript: https://mongoosejs.com/docs/typescript.html
- Google Gemini API: https://ai.google.dev/gemini-api/docs/
- GenAI SDK: https://github.com/googleapis/js-genai
- OWASP 세션: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
- OWASP CSRF: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html

**외부 문서는 구현 기술의 참고 자료이지, 사용자가 확정한 제품 요구사항이 아니다.** 실제 버전/API 변경이 있을 수 있으므로 설치 직전 공식 문서 확인.
