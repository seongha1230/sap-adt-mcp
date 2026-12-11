# sap-adt-mcp

SAP ABAP 개발 도구(ADT) API를 MCP(Model Context Protocol) 도구로 노출하는 서버입니다.
Claude Code, Codex, Claude Desktop, Cline 등 MCP 클라이언트에서 SAP 시스템의 ABAP 객체를
검색·조회·수정·활성화하고, 트랜스포트·ATC·단위 테스트·디버거 등을 사용할 수 있습니다.

- **SAP On-Premise / Private Cloud** — Basic 인증 (주소, 클라이언트, 사용자, 비밀번호)
- **SAP S/4HANA Cloud Public Edition** — 브라우저 SSO (Chrome/Edge로 SAP 로그인 페이지에 로그인하고 세션 티켓을 보관)
- (선택) **SAP BTP ABAP Environment** — OAuth 2.0 서비스 키

VS Code, Eclipse, SAP GUI 없이 이 서버가 SAP의 `/sap/bc/adt` 엔드포인트로 HTTPS 요청을 직접 보냅니다.

> [mcp-abap-abap-adt-api](https://github.com/mario-andreschak/mcp-abap-abap-adt-api) (MIT, mario-andreschak)를 기반으로
> Public Cloud 브라우저 SSO, 세션 유지/자동 재로그인, Communication Scenario·HTTP Service·Service Binding 미리보기 도구 등을 추가했습니다.
> 아직 실험 단계입니다. 운영(Production) 시스템에는 주의해서 사용하세요.

---

## 목차

1. [요구 사항](#요구-사항)
2. [설치 및 빌드](#설치-및-빌드)
3. [SAP On-Premise 연결](#sap-on-premise-연결)
4. [SAP Public Cloud 연결](#sap-public-cloud-연결-s4hana-cloud-public-edition)
5. [두 시스템을 동시에 쓰기](#두-시스템을-동시에-쓰기)
6. [환경 변수 전체 목록](#환경-변수-전체-목록)
7. [도구 목록 (139개)](#도구-목록)
8. [문제 해결](#문제-해결)

---

## 요구 사항

- **Node.js 18 이상** (`node -v`로 확인)
- ADT로 접근 가능한 SAP ABAP 시스템
- Public Cloud(브라우저 SSO)를 쓸 경우 **Google Chrome 또는 Microsoft Edge** 설치

## 설치 및 빌드

```bash
git clone https://github.com/seongha1230/sap-adt-mcp.git
cd sap-adt-mcp
npm install
npm run build
```

빌드 결과물은 `dist/index.js`이며, MCP 클라이언트에는 이 파일의 **절대 경로**를 등록합니다.

| 스크립트 | 설명 |
| --- | --- |
| `npm run build` | TypeScript 빌드 (`dist/`) |
| `npm start` | MCP 서버 실행 (stdio) |
| `npm run test:connection` | MCP 클라이언트 없이 SAP 인증과 ADT 접근만 확인 |
| `npm run login` | (Public Cloud) 브라우저 로그인으로 세션 티켓을 미리 받아 둠 |
| `npm test` | 빌드 후 단위 테스트 실행 |

설정은 MCP 클라이언트의 `env`에 직접 넣거나, 프로젝트 루트의 `.env` 파일에 둘 수 있습니다
(`.env.example`을 복사해 `.env`로 사용). `.env`는 `.gitignore`에 포함되어 있습니다.

---

## SAP On-Premise 연결

On-Premise(및 Private Cloud / RISE) 시스템은 **Basic 인증**을 사용합니다.

### 사전 준비

1. 트랜잭션 `SICF`에서 `/sap/bc/adt` 서비스가 활성화되어 있어야 합니다 (Basis 담당자에게 문의).
2. 이 서버를 실행하는 PC에서 SAP 서버의 HTTPS 포트(예: `44300`)로 접속할 수 있어야 합니다 (사내망/VPN).
3. SAP 사용자에게 ADT 개발 권한(`S_ADT_RES`, `S_DEVELOP` 등)이 있어야 합니다.

### 1) 환경 변수

```env
SAP_AUTH_MODE=basic
SAP_URL=https://sap-dev.example.internal:44300
SAP_CLIENT=100
SAP_USER=DEVELOPER
SAP_PASSWORD=your-password
SAP_LANGUAGE=EN          # 선택, 기본값 EN
SAP_SYSTEM_ID=DEV        # 선택, 여러 시스템을 함께 쓸 때 세션 구분용
```

사내 인증서(자체 서명)를 쓰는 개발 시스템이라면 `NODE_TLS_REJECT_UNAUTHORIZED=0`을 추가합니다 (개발용으로만).

### 2) 연결 확인

```bash
npm run test:connection
# Testing basic ADT connection to https://sap-dev.example.internal:44300
# OK: authenticated and reached /sap/bc/adt (412 ms)
```

### 3) MCP 클라이언트 등록

**Claude Code**

```bash
claude mcp add sap-onprem \
  -e SAP_AUTH_MODE=basic \
  -e SAP_URL=https://sap-dev.example.internal:44300 \
  -e SAP_CLIENT=100 \
  -e SAP_USER=DEVELOPER \
  -e SAP_PASSWORD=your-password \
  -- node /absolute/path/to/sap-adt-mcp/dist/index.js
```

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.sap-onprem]
command = "node"
args = ["/absolute/path/to/sap-adt-mcp/dist/index.js"]

[mcp_servers.sap-onprem.env]
SAP_AUTH_MODE = "basic"
SAP_URL = "https://sap-dev.example.internal:44300"
SAP_CLIENT = "100"
SAP_USER = "DEVELOPER"
SAP_PASSWORD = "your-password"
```

**Claude Desktop / Cline 등 JSON 설정**

```json
{
  "mcpServers": {
    "sap-onprem": {
      "command": "node",
      "args": ["/absolute/path/to/sap-adt-mcp/dist/index.js"],
      "env": {
        "SAP_AUTH_MODE": "basic",
        "SAP_URL": "https://sap-dev.example.internal:44300",
        "SAP_CLIENT": "100",
        "SAP_USER": "DEVELOPER",
        "SAP_PASSWORD": "your-password"
      }
    }
  }
}
```

---

## SAP Public Cloud 연결 (S/4HANA Cloud Public Edition)

Public Cloud 테넌트는 Basic 인증으로 ADT에 접속할 수 없으므로 **브라우저 SSO(`browser_sso`)** 방식을 씁니다.

동작 방식:

1. 서버가 Chrome/Edge를 (기본은 창 없이) 띄워 테넌트 로그인 페이지에서
   `/sap/bc/adt/core/http/reentranceticket`을 요청합니다.
2. `SAP_LOGIN_USER` / `SAP_LOGIN_PASSWORD`가 있으면 로그인 폼을 자동으로 채웁니다.
3. 발급된 reentrance ticket을 `-api` 호스트의 ADT 세션으로 교환하고,
   `~/.mcp-abap-adt/sessions`에 티켓을 저장(권한 0700)해 재사용합니다.
4. 2분마다 keep-alive 요청을 보내고, 세션이 만료되면 자동으로 다시 로그인한 뒤 실패한 요청을 한 번 재시도합니다.

### 사전 준비

1. 테넌트 주소 확인 — 예: Fiori 런치패드가 `https://my000000.s4hana.cloud.sap/ui`라면
   - `SAP_URL` (ADT API 주소) = `https://my000000-api.s4hana.cloud.sap`
   - `SAP_LOGIN_URL` (로그인 페이지) = `https://my000000.s4hana.cloud.sap/ui`
2. 사용자가 **개발자 확장성(Developer Extensibility)** 권한이 있는 비즈니스 역할
   (예: `SAP_BR_DEVELOPER` 기반 역할)을 가지고 있어야 합니다.
3. Chrome 또는 Edge 설치 (다른 위치라면 `SAP_BROWSER_PATH`로 지정).
4. 클라이언트/시스템 ID 확인 — 개발 테넌트는 보통 클라이언트 `080`입니다.
   `SAP_SYSTEM_ID`(예: `Z5U`)는 HTTP Service·Communication Scenario 도구에 필요하고 세션 구분에도 쓰입니다.
   `https://my000000-api.s4hana.cloud.sap/sap/bc/adt/discovery`에 로그인 없이 접속했을 때
   `WWW-Authenticate` 헤더의 `[Z5U/080]` 형태에서 확인할 수 있습니다.

### 1) 환경 변수

```env
SAP_AUTH_MODE=browser_sso
SAP_URL=https://my000000-api.s4hana.cloud.sap
SAP_LOGIN_URL=https://my000000.s4hana.cloud.sap/ui
SAP_LOGIN_USER=developer@example.com
SAP_LOGIN_PASSWORD=your-password
SAP_CLIENT=080
SAP_SYSTEM_ID=Z5U
SAP_LANGUAGE=EN
```

회사 IdP(Azure AD 등)로 MFA가 걸려 있어 자동 입력이 안 되는 경우, 비밀번호 없이 브라우저 창을 띄워 직접 로그인하세요:

```bash
SAP_LOGIN_HEADLESS=false npm run login
# OK: SAP login ticket saved for my000000-api.s4hana.cloud.sap
```

저장된 티켓이 유효한 동안 MCP 서버는 다시 로그인하지 않습니다.

### 2) 연결 확인

```bash
npm run test:connection
# Testing browser_sso ADT connection to https://my000000-api.s4hana.cloud.sap
# OK: authenticated and reached /sap/bc/adt (5321 ms)
# OK: subsequent ADT discovery request succeeded
```

### 3) MCP 클라이언트 등록

**Claude Code**

```bash
claude mcp add sap-public-cloud \
  -e SAP_AUTH_MODE=browser_sso \
  -e SAP_URL=https://my000000-api.s4hana.cloud.sap \
  -e SAP_LOGIN_URL=https://my000000.s4hana.cloud.sap/ui \
  -e SAP_LOGIN_USER=developer@example.com \
  -e SAP_LOGIN_PASSWORD=your-password \
  -e SAP_CLIENT=080 \
  -e SAP_SYSTEM_ID=Z5U \
  -- node /absolute/path/to/sap-adt-mcp/dist/index.js
```

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.sap-public-cloud]
command = "node"
args = ["/absolute/path/to/sap-adt-mcp/dist/index.js"]
startup_timeout_sec = 120   # 첫 브라우저 로그인 시간을 고려

[mcp_servers.sap-public-cloud.env]
SAP_AUTH_MODE = "browser_sso"
SAP_URL = "https://my000000-api.s4hana.cloud.sap"
SAP_LOGIN_URL = "https://my000000.s4hana.cloud.sap/ui"
SAP_LOGIN_USER = "developer@example.com"
SAP_LOGIN_PASSWORD = "your-password"
SAP_CLIENT = "080"
SAP_SYSTEM_ID = "Z5U"
```

**JSON 설정**

```json
{
  "mcpServers": {
    "sap-public-cloud": {
      "command": "node",
      "args": ["/absolute/path/to/sap-adt-mcp/dist/index.js"],
      "env": {
        "SAP_AUTH_MODE": "browser_sso",
        "SAP_URL": "https://my000000-api.s4hana.cloud.sap",
        "SAP_LOGIN_URL": "https://my000000.s4hana.cloud.sap/ui",
        "SAP_LOGIN_USER": "developer@example.com",
        "SAP_LOGIN_PASSWORD": "your-password",
        "SAP_CLIENT": "080",
        "SAP_SYSTEM_ID": "Z5U"
      }
    }
  }
}
```

### (선택) SAP BTP ABAP Environment — OAuth 2.0

BTP ABAP Environment(Steampunk)처럼 서비스 키를 발급받는 시스템은 `oauth2` 모드를 쓸 수 있습니다.
토큰은 메모리에만 캐시되며 디스크에 쓰거나 도구 결과로 반환하지 않습니다.

```env
SAP_AUTH_MODE=oauth2
SAP_SERVICE_KEY_JSON={"url":"https://xxxx.abap.eu10.hana.ondemand.com","uaa":{"url":"https://tenant.authentication.eu10.hana.ondemand.com","clientid":"...","clientsecret":"..."}}
SAP_USER=developer@example.com
```

서비스 키 대신 `SAP_URL`, `SAP_OAUTH_TOKEN_URL`, `SAP_OAUTH_CLIENT_ID`, `SAP_OAUTH_CLIENT_SECRET`
(필요 시 `SAP_OAUTH_REFRESH_TOKEN`, `SAP_OAUTH_SCOPE`)을 직접 지정할 수도 있습니다.

---

## 두 시스템을 동시에 쓰기

서버 프로세스 하나는 SAP 시스템 하나에 연결됩니다. On-Premise와 Public Cloud를 함께 쓰려면
**서로 다른 이름으로 두 번 등록**하고 각자 환경 변수를 주면 됩니다 (`sap-onprem`, `sap-public-cloud`).
각 프로세스는 연결 설정, 쿠키, keep-alive, 브라우저 프로필, 티켓 캐시를 따로 가집니다.
같은 호스트나 클라이언트를 쓰는 시스템이 있다면 `SAP_SYSTEM_ID`를 서로 다르게 지정하세요.

---

## 환경 변수 전체 목록

| 변수 | 모드 | 설명 |
| --- | --- | --- |
| `SAP_AUTH_MODE` | 공통 | `basic`(기본) / `browser_sso` / `oauth2` |
| `SAP_URL` | 공통 | ADT 서버 주소. Public Cloud는 `-api` 호스트 |
| `SAP_CLIENT` | 공통 | SAP 클라이언트 번호 (예: `100`, `080`) |
| `SAP_LANGUAGE` | 공통 | 로그온 언어, 기본 `EN` |
| `SAP_SYSTEM_ID` | 공통 | 시스템 ID. 세션 구분 및 HTTP Service/Communication Scenario 도구에 사용 |
| `SAP_USER` / `SAP_PASSWORD` | basic | SAP 사용자 / 비밀번호 |
| `SAP_LOGIN_URL` | browser_sso | 테넌트 로그인 페이지 (`https://myXXXXXX.s4hana.cloud.sap/ui`) |
| `SAP_LOGIN_USER` / `SAP_LOGIN_PASSWORD` | browser_sso | 로그인 폼 자동 입력값 (없으면 `SAP_LOGIN_HEADLESS=false`로 직접 로그인) |
| `SAP_LOGIN_HEADLESS` | browser_sso | `false`면 브라우저 창을 띄워 직접 로그인 (`npm run login`) |
| `SAP_LOGIN_TIMEOUT_MS` | browser_sso | 로그인 대기 시간, 기본 `120000` |
| `SAP_LOGIN_USER_SELECTOR` / `SAP_LOGIN_PASSWORD_SELECTOR` / `SAP_LOGIN_SUBMIT_SELECTOR` | browser_sso | 로그인 폼이 특이할 때 CSS 셀렉터 지정 |
| `SAP_BROWSER_PATH` | browser_sso | Chrome/Edge 실행 파일 경로 |
| `SAP_BROWSER_PROFILE_DIR` | browser_sso | 브라우저 프로필 폴더, 기본 `~/.mcp-abap-adt/browser-profiles` |
| `SAP_SESSION_DIR` | browser_sso | 티켓 저장 폴더, 기본 `~/.mcp-abap-adt/sessions` |
| `SAP_SERVICE_KEY_JSON` | oauth2 | BTP 서비스 키 JSON |
| `SAP_OAUTH_TOKEN_URL` / `SAP_OAUTH_CLIENT_ID` / `SAP_OAUTH_CLIENT_SECRET` | oauth2 | 서비스 키 대신 직접 지정 |
| `SAP_OAUTH_REFRESH_TOKEN` / `SAP_OAUTH_SCOPE` | oauth2 | 선택 |
| `SAP_DELETION_LANGUAGE` | 공통 | 삭제 요청 언어 (기본 `SAP_LANGUAGE`) |
| `SAP_HTTP_CONDAT_RETRIES` / `SAP_HTTP_CONDAT_RETRY_MS` | 공통 | HTTP Service 삭제 시 `CONDAT` 오류 재시도 횟수/간격 |
| `SAP_DEBUG` | 공통 | `1`이면 요청/로그인 디버그 로그 (로그인 실패 시 스크린샷 저장) |
| `NODE_TLS_REJECT_UNAUTHORIZED` | 공통 | `0`이면 자체 서명 인증서 허용 (개발용) |

---

## 도구 목록

총 **139개** 도구를 제공합니다.

### 인증 · 상태 (4)

| 도구 | 설명 |
| --- | --- |
| `login` | SAP 시스템에 로그인 |
| `logout` | SAP 세션 종료 |
| `dropSession` | 로컬 세션 캐시 삭제 |
| `healthcheck` | 서버 상태와 연결 정보(URL, 인증 모드, 클라이언트, 언어) 확인 |

### 객체 검색 · 구조 (9)

| 도구 | 설명 |
| --- | --- |
| `searchObject` | 이름으로 ABAP 객체 검색 (객체 URI 반환) |
| `objectStructure` | 객체 구조/메타데이터 조회 |
| `findObjectPath` | 패키지 트리상의 객체 경로 찾기 |
| `objectTypes` | 객체 유형 목록 |
| `reentranceTicket` | reentrance ticket 조회 |
| `nodeContents` | 저장소 트리 노드 내용 (패키지 탐색) |
| `mainPrograms` | 인클루드의 메인 프로그램 조회 |
| `classIncludes` | 클래스 인클루드 구조 |
| `classComponents` | 클래스 구성요소(메서드·속성 등) 목록 |

### 소스 · 잠금 · 활성화 (8)

| 도구 | 설명 |
| --- | --- |
| `getObjectSource` | 소스 코드 조회 (`startLine`/`maxLines`로 나눠 읽기 지원) |
| `setObjectSource` | 소스 코드 저장 (잠금 핸들 필요) |
| `lock` | 객체 잠금 (`lockHandle` 반환) |
| `unLock` | 객체 잠금 해제 |
| `activateObjects` | 객체 참조 목록으로 활성화 |
| `activateByName` | 이름·URL로 활성화 |
| `inactiveObjects` | 비활성 객체 목록 |
| `revisions` | 객체 버전 이력 |

### 객체 생성 · 삭제 (4)

| 도구 | 설명 |
| --- | --- |
| `objectRegistrationInfo` | 객체 등록 정보 |
| `validateNewObject` | 새 객체 생성 파라미터 검증 |
| `createObject` | 새 ABAP 객체 생성 (프로그램, 클래스, 인터페이스, CDS 등) |
| `deleteObject` | 객체 삭제 |

### 코드 분석 · 편집 지원 (14)

| 도구 | 설명 |
| --- | --- |
| `syntaxCheckCode` | ABAP 소스 문법 검사 |
| `syntaxCheckCdsUrl` | CDS URL 기준 문법 검사 |
| `syntaxCheckTypes` | 문법 검사 유형 조회 |
| `codeCompletion` | 코드 자동 완성 제안 |
| `codeCompletionFull` | 전체 코드 완성 |
| `codeCompletionElement` | 완성 항목 상세 정보 |
| `findDefinition` | 심볼 정의 위치 찾기 |
| `usageReferences` | 사용처(Where-used) 검색 |
| `usageReferenceSnippets` | 사용처 코드 스니펫 |
| `fixProposals` | Quick Fix 제안 조회 |
| `fixEdits` | Quick Fix 적용 |
| `fragmentMappings` | 소스 조각 매핑 |
| `abapDocumentation` | ABAP 키워드 문서(F1) |
| `runClass` | `IF_OO_ADT_CLASSRUN` 클래스 실행 (콘솔 출력 반환) |

### 포매터 (3)

| 도구 | 설명 |
| --- | --- |
| `prettyPrinterSetting` | Pretty Printer 설정 조회 |
| `setPrettyPrinterSetting` | Pretty Printer 설정 변경 |
| `prettyPrinter` | ABAP 코드 서식 정리 |

### 리팩터링 (6)

| 도구 | 설명 |
| --- | --- |
| `renameEvaluate` / `renamePreview` / `renameExecute` | 이름 변경 리팩터링 (평가 → 미리보기 → 실행) |
| `extractMethodEvaluate` / `extractMethodPreview` / `extractMethodExecute` | 메서드 추출 리팩터링 (평가 → 미리보기 → 실행) |

### 트랜스포트 (15)

| 도구 | 설명 |
| --- | --- |
| `transportInfo` | 객체의 트랜스포트 정보 조회 |
| `createTransport` | 트랜스포트 요청 생성 |
| `userTransports` | 사용자별 트랜스포트 목록 |
| `transportsByConfig` | 구성별 트랜스포트 목록 |
| `transportRelease` | 트랜스포트 릴리스 |
| `transportDelete` | 트랜스포트 삭제 |
| `transportSetOwner` | 소유자 변경 |
| `transportAddUser` | 사용자 추가 |
| `transportReference` | 트랜스포트 참조 조회 |
| `systemUsers` | 시스템 사용자 목록 |
| `hasTransportConfig` | 트랜스포트 구성 존재 여부 |
| `transportConfigurations` | 트랜스포트 구성 목록 |
| `getTransportConfiguration` | 특정 트랜스포트 구성 조회 |
| `setTransportsConfig` | 트랜스포트 구성 변경 |
| `createTransportsConfig` | 트랜스포트 구성 생성 |

### DDIC · 데이터 조회 (6)

| 도구 | 설명 |
| --- | --- |
| `ddicElement` | 데이터 요소·도메인 등 DDIC 요소 정보 |
| `ddicRepositoryAccess` | DDIC 저장소 접근 |
| `annotationDefinitions` | CDS 어노테이션 정의 |
| `packageSearchHelp` | 패키지 검색 도움말 |
| `tableContents` | 테이블 데이터 조회 |
| `runQuery` | ABAP SQL 쿼리 실행 |

### 단위 테스트 (4)

| 도구 | 설명 |
| --- | --- |
| `unitTestRun` | ABAP Unit 실행 |
| `unitTestEvaluation` | 테스트 결과 평가 |
| `unitTestOccurrenceMarkers` | 테스트 위치 마커 |
| `createTestInclude` | 클래스 테스트 인클루드 생성 |

### ATC 코드 검사 (10)

| 도구 | 설명 |
| --- | --- |
| `atcCustomizing` | ATC 커스터마이징 정보 |
| `atcCheckVariant` | 체크 변형 정보 |
| `createAtcRun` | ATC 실행 |
| `atcWorklists` | ATC 작업 목록(결과) |
| `atcUsers` | ATC 사용자 목록 |
| `atcExemptProposal` | 면제 제안 조회 |
| `atcRequestExemption` | 면제 요청 |
| `isProposalMessage` | 제안 메시지 여부 확인 |
| `atcContactUri` | 결과 담당자 URI |
| `atcChangeContact` | 결과 담당자 변경 |

### 서비스 바인딩 · RAP (4)

| 도구 | 설명 |
| --- | --- |
| `publishServiceBinding` | 서비스 바인딩 게시 |
| `unPublishServiceBinding` | 서비스 바인딩 게시 해제 |
| `bindingDetails` | 바인딩 상세 정보 |
| `serviceBindingPreviewUrl` | Fiori elements 미리보기 주소 (ADT의 "Preview"와 동일, 게시된 바인딩만) |

### HTTP Service (4) — 주로 Public Cloud, `SAP_SYSTEM_ID` 필요

| 도구 | 설명 |
| --- | --- |
| `createHttpService` | `IF_HTTP_SERVICE_EXTENSION` 핸들러 클래스와 HTTP Service 생성·활성화 (기존 클래스는 덮어쓰지 않음) |
| `getHttpService` | HTTP Service와 핸들러 소스 조회 |
| `updateHttpService` | HTTP Service/핸들러 수정·활성화 (`confirm=true` 필요) |
| `deleteHttpService` | 생성된 SCO2 Inbound Service와 HTTP Service 삭제 (핸들러 삭제는 별도 확인) |

### Communication Scenario (7) — Public Cloud Developer Extensibility

| 도구 | 설명 |
| --- | --- |
| `createCommunicationScenario` | 커뮤니케이션 시나리오(SCO1) 생성 |
| `getCommunicationScenario` | 시나리오 조회 |
| `updateCommunicationScenario` | 게시 전 시나리오 수정 |
| `publishCommunicationScenario` | 시나리오 로컬 게시 |
| `deleteCommunicationScenario` | 게시 전 시나리오 삭제 |
| `getCommunicationInboundService` | 생성된 Inbound Service(SCO2) 조회 |
| `listCommunicationInboundServices` | Inbound Service 검색 |

### abapGit (10)

| 도구 | 설명 |
| --- | --- |
| `gitRepos` | 연결된 저장소 목록 |
| `gitExternalRepoInfo` | 외부 저장소 정보 |
| `gitCreateRepo` | 저장소 연결 생성 |
| `gitPullRepo` | Pull |
| `gitUnlinkRepo` | 저장소 연결 해제 |
| `stageRepo` | 변경 스테이징 |
| `pushRepo` | Push |
| `checkRepo` | 저장소 점검 |
| `remoteRepoInfo` | 원격 저장소 정보 |
| `switchRepoBranch` | 브랜치 전환 |

### 디버거 (13)

| 도구 | 설명 |
| --- | --- |
| `debuggerListeners` / `debuggerListen` / `debuggerDeleteListener` | 디버그 리스너 조회·대기·중지 |
| `debuggerSetBreakpoints` / `debuggerDeleteBreakpoints` | 중단점 설정·삭제 |
| `debuggerAttach` | 디버거 연결 |
| `debuggerSaveSettings` | 디버거 설정 저장 |
| `debuggerStackTrace` / `debuggerGoToStack` | 콜 스택 조회·이동 |
| `debuggerVariables` / `debuggerChildVariables` / `debuggerSetVariableValue` | 변수 조회·하위 변수·값 변경 |
| `debuggerStep` | 스텝 실행 (into / over / return / continue) |

### 트레이스 · 덤프 (11)

| 도구 | 설명 |
| --- | --- |
| `tracesList` / `tracesListRequests` | 트레이스·트레이스 요청 목록 |
| `tracesHitList` / `tracesDbAccess` / `tracesStatements` | 히트 리스트·DB 접근·구문 분석 |
| `tracesSetParameters` | 트레이스 파라미터 설정 |
| `tracesCreateConfiguration` / `tracesDeleteConfiguration` | 트레이스 구성 생성·삭제 |
| `tracesDelete` | 트레이스 삭제 |
| `feeds` | ADT 피드 목록 |
| `dumps` | 런타임 오류(ST22 덤프) 목록 |

### ADT 디스커버리 (7)

| 도구 | 설명 |
| --- | --- |
| `adtDiscovery` / `adtCoreDiscovery` | ADT 서비스 디스커버리 |
| `adtCompatibiliyGraph` | ADT 호환성 그래프 |
| `featureDetails` / `collectionFeatureDetails` / `findCollectionByUrl` | 기능·컬렉션 정보 |
| `loadTypes` | 객체 유형 로드 |

### 일반적인 소스 수정 순서

1. `searchObject` — 객체 URI 찾기
2. `getObjectSource` — `<URI>/source/main` 소스 읽기
3. `transportInfo` — 트랜스포트 번호 확인 (로컬 패키지 `$TMP`는 생략 가능)
4. `lock` — `lockHandle` 받기
5. `setObjectSource` — 수정한 전체 소스 저장
6. `syntaxCheckCode` — 문법 검사
7. `activateByName` 또는 `activateObjects` — 활성화
8. `unLock` — 잠금 해제

---

## 문제 해결

| 증상 | 확인할 것 |
| --- | --- |
| `Missing required SAP connection settings: ...` | 메시지에 나온 환경 변수가 빠졌습니다. 모드별 필수값: basic → `SAP_URL`, `SAP_USER`, `SAP_PASSWORD` / browser_sso → `SAP_URL`, `SAP_LOGIN_URL` / oauth2 → 토큰 URL, client id/secret |
| On-Premise에서 401/403 | 사용자·비밀번호·클라이언트 확인, ADT 권한, `SICF`의 `/sap/bc/adt` 활성 여부 |
| 접속 시간 초과 | 사내망/VPN 연결, 포트, 방화벽 |
| 인증서 오류 | 사내 CA 등록 또는 (개발용) `NODE_TLS_REJECT_UNAUTHORIZED=0` |
| `Chrome/Edge was not found` | Chrome/Edge 설치 또는 `SAP_BROWSER_PATH` 지정 |
| `SAP login stopped at ...` / 로그인 시간 초과 | 비밀번호·MFA 확인. `SAP_LOGIN_HEADLESS=false npm run login`으로 직접 로그인. `SAP_DEBUG=1`이면 실패 화면 스크린샷 저장 |
| Public Cloud에서 403 | `SAP_URL`이 `-api` 호스트인지, 사용자에게 개발자 역할이 있는지 확인 |
| HTTP Service 삭제 중 `CONDAT` 오류 | SAP 정리 작업 대기 중. 자동 재시도(`SAP_HTTP_CONDAT_RETRIES`)되며 잠시 후 다시 시도 |

## 라이선스

[MIT](LICENSE). 원본 [mcp-abap-abap-adt-api](https://github.com/mario-andreschak/mcp-abap-abap-adt-api) © mario-andreschak.
