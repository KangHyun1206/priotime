# PrioTime Git → Netlify 배포 로드맵

기준일: 2026-11-30. 로컬 구현과 배포 설정을 준비한 상태이며 GitHub 업로드·실제 Netlify 배포는 아직 실행하지 않았습니다. 현재 폴더에는 Git 저장소가 없습니다. 기획서·발표 자료는 `deliverables/`에 있습니다.

## 1. 배포 구조와 준비된 설정

- React 정적 파일: `apps/web/dist`. 루트 `npm run build`가 shared → API → web 순으로 빌드합니다.
- Express API: `netlify/functions/api.mjs` → `apps/api/dist/netlify.js`. serverless-http 어댑터로 실행합니다. 장기 실행 `npm start` 서버가 필요하지 않습니다.
- `netlify.toml`은 Node 24, esbuild Functions, API 우선 rewrite, React 직접 URL 접근용 SPA fallback을 설정합니다.
- DB와 로그인 세션은 외부 MongoDB에 보관합니다. Functions의 임시 파일·메모리에 영속 데이터를 저장하지 않습니다.
- HTTPS·보안 쿠키와 CSRF 검증을 유지합니다. Netlify가 제공하는 접속 IP만 검증해서 사용하고 임의 X-Forwarded-For를 신뢰하지 않습니다.

## 2. Git에 올리기 전

1. 루트에서 `npm ci`, `npm run typecheck`, `npm run lint`, `npm run test`, `npm run test:e2e`, `npm run build`를 실행합니다. 브라우저 검증은 격리된 테스트 DB와 AI 모형을 사용합니다.
2. `.gitignore`의 `.env`, `.env.*`(예제 제외), node_modules, dist, Mongo 캐시, `.netlify`, `.artifact-build` 제외 규칙을 확인합니다. 원본 개발 자료도 공유 가능한 자료인지 확인합니다.
3. GitHub에서 빈 저장소를 생성합니다. 실제 계정/저장소 주소가 필요합니다. API 키·DB URI·세션 비밀키를 소스나 문서에 넣지 않습니다.

```powershell
git init -b main
git add .
git status --short
git diff --cached --stat
# 아래 출력에서 환경 파일이나 비밀키가 없는지 확인한 후 커밋
git diff --cached
git commit -m "feat: complete PrioTime collaboration and Netlify deployment setup"
git remote add origin https://github.com/YOUR_ACCOUNT/priotime.git
git push -u origin main
```

이미 저장소를 초기화했다면 init을 반복하지 않고 `git status`, `git remote -v`부터 확인합니다. 위 명령은 실행 계획이며 현재 실행되지 않았습니다.

## 3. Netlify 설정

Netlify의 Import an existing project에서 GitHub 저장소를 선택합니다. **Base directory는 저장소 루트**입니다. Build command `npm run build`, Publish directory `apps/web/dist`, Functions directory `netlify/functions`를 확인합니다. 설정은 저장소의 netlify.toml을 기준으로 관리합니다.

먼저 생성되는 `https://사이트명.netlify.app` 주소를 확인하고 아래 환경 변수를 설정한 후 재배포합니다. 비밀 값은 Netlify 환경 변수 UI에만 입력하고 **Functions 런타임에서 사용 가능하도록** 합니다. 프런트엔드 `VITE_` 변수로 노출하지 않습니다.

| 변수           | 설정                                                               |
| -------------- | ------------------------------------------------------------------ |
| MONGODB_URI    | MongoDB Atlas의 영속 DB 연결 문자열. 최소 권한의 전용 사용자 사용  |
| SESSION_SECRET | 32자 이상 무작위 값. 재배포할 때마다 변경하면 기존 로그인은 만료됨 |
| APP_ORIGIN     | 실제 HTTPS 사이트 원점. 경로·끝 슬래시 없음                        |
| GEMINI_API_KEY | 본인 Gemini 키. AI 사용 시 필요                                    |
| GEMINI_MODEL   | 해당 키로 사용할 수 있는 모델 ID. 미설정 시 AI 설정 상태 확인      |
| AI_DAILY_LIMIT | 필요 시 계정별 일일 AI 요청 한도 설정                              |

새 비밀키를 로컬에서 생성하려면 `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`를 사용하고 결과를 외부에 공유하지 않습니다. MongoDB Atlas의 네트워크 허용 목록에서 배포 함수의 DB 접근을 허용해야 합니다. 접속 오류는 함수 로그와 Atlas 설정에서 확인합니다.

Deploy Preview는 별도 DB·비밀키·정확한 APP_ORIGIN을 설정하거나 비활성화합니다. 운영 DB를 시험 데이터로 오염시키지 않습니다. 사용자 지정 도메인으로 변경하면 APP_ORIGIN도 변경하고 재배포합니다.

## 4. 배포 직후 확인

1. `/api/health`, `/api/ready`: JSON 응답과 DB 연결 확인. 비정상 환경에서는 안전한 503 응답.
2. 회원가입 → 로그인 → 새로고침 → 로그아웃: Secure 쿠키·세션 저장 확인.
3. 프로젝트 상세 주소를 직접 열어 SPA fallback 확인.
4. 두 계정으로 초대·참여 → 서브 태스크 담당 요청 → PM 수락 → 완료 요청 → PM 승인 확인. 메인 태스크에는 담당 버튼이 없어야 함.
5. 메시지·오른쪽 하단 알림·읽음 저장·프로젝트 메모 확인.
6. 종료 후 6항목 평가 → 배터리와 계정의 평가 인원/건수 확인.
7. 실제 Gemini 추가 질문·초안·검토·승인과 기존 프로젝트 변경을 확인. 로컬 모형 테스트 통과가 실제 모델 응답을 보장하지는 않음.
8. 모바일·다크 모드·권한 없는 URL 접근 확인.

## 5. 운영 제한과 되돌리기

Netlify 동기 함수 제한은 현재 공식 문서상 60초입니다. AI 호출 예산은 약 28초이지만 콜드 스타트와 DB 연결 시간도 포함되므로 실제 배포 환경에서 확인해야 합니다. Express의 메모리 기반 요청 제한은 함수 인스턴스마다 독립적입니다. DB에 저장하는 계정별 AI 한도와 별개로, 대규모 운영에는 공유 요청 제한 저장소 검토가 필요합니다. 알림은 폴링 방식이며 브라우저가 닫힌 상태의 푸시 알림은 제공하지 않습니다.

문제가 생기면 Netlify에서 이전 정상 배포로 되돌리고, 소스는 `git revert <문제커밋>` 후 push하여 이력을 보존합니다. DB 백업은 별도로 유지합니다. 소스 롤백만으로 DB 변경이 되돌아가지는 않습니다.

공식 참고: [Express Functions](https://docs.netlify.com/build/frameworks/framework-setup-guides/express/), [Functions 설정과 제한](https://docs.netlify.com/build/functions/configuration/), [모노레포](https://docs.netlify.com/build/configure-builds/monorepos/), [Node 버전](https://docs.netlify.com/build/configure-builds/manage-dependencies/).
