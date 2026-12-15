# sap-adt-mcp

SAP ABAP 개발 도구(ADT)를 MCP 도구로 제공하는 서버입니다.

## 사용법

빌드된 `dist/`가 저장소에 들어 있어 `npm install`이나 빌드 없이 바로 쓸 수 있습니다. Node.js 18 이상만 있으면 됩니다.

```bash
git clone https://github.com/seongha1230/sap-adt-mcp.git
```

MCP 클라이언트의 실행 명령을 `node <절대경로>/sap-adt-mcp/dist/index.js`로 설정하세요. 도구 목록은 SAP 연결 없이 표시됩니다. 첫 SAP 도구 호출에서 기존 환경 설정 또는 저장된 연결을 사용하며, 둘 다 없으면 브라우저 연결 화면이 열립니다.

### 브라우저에서 SAP 연결

1. 서버 유형을 선택합니다. 기본값인 **SAP Public Cloud**에는 로컬에서 찾은 Cloud ADT 시스템만 표시합니다. SAP GUI 시스템은 **SAP On-Premise**에서 선택할 수 있습니다.
2. 시스템을 선택하거나 주소를 입력합니다. Public Cloud에서는 `my123456`, 테넌트 도메인, Fiori 주소 또는 ADT 주소를 입력할 수 있습니다. ADT 주소와 SSO 로그인 주소는 자동으로 설정됩니다.
3. Public Cloud는 이메일 또는 ID와 비밀번호를 넣고 **로그인 및 연결 확인**을 눌러 SAP SSO를 진행합니다. 한 번 제출하고 SAP가 계정을 거부하면 화면에 오류를 표시합니다. On-Premise는 사용자와 비밀번호를 입력하고 **연결 확인**을 누릅니다.
4. **연결 저장**을 누르면 해당 연결이 기본 서버가 됩니다. Codex는 브라우저가 열리면 설정을 완료해 달라는 안내를 받습니다. 연결을 저장했다고 채팅에 알리면 Codex가 SAP 작업을 다시 진행할 수 있습니다. URL 모드의 다른 MCP 클라이언트는 저장 후 대기 중인 호출을 이어갑니다.

`sap_connection_change`로 브라우저를 열어 저장된 서버를 보고, 새 서버를 추가하거나 기존 서버를 수정하고 전환합니다. 수정할 때는 비밀번호를 다시 입력하고 연결을 확인한 뒤 저장합니다. `sap_connection_list`로 연결 ID를 확인하고 SAP 도구의 `sapConnectionId`에 전달하면 기본 연결을 바꾸지 않고 해당 서버를 사용할 수 있습니다. `sap_connection_clear`는 현재 저장된 연결과 연결에 속한 비밀번호 또는 SSO 티켓을 지웁니다. 환경변수나 `.env`의 연결 설정은 기본 서버를 지정할 때 우선합니다.

| OS | SAP GUI 기본 경로 | 연결 설정 파일 | SAP 비밀번호 보관소 |
| --- | --- | --- | --- |
| macOS | `~/Library/Preferences/SAP/` | `~/Library/Application Support/sap-adt-mcp/connection.json` | 로그인 키체인 |
| Windows | `%APPDATA%\SAP\Common\`, `%WINDIR%\saplogon.ini` | `%APPDATA%\sap-adt-mcp\connection.json` | Windows 자격 증명 관리자의 Credential Locker |
| Linux | `~/.SAPGUI/` | `${XDG_CONFIG_HOME:-~/.config}/sap-adt-mcp/connection.json` | Secret Service (`secret-tool` 및 잠금 해제된 데스크톱 키링 필요) |

SAP GUI는 `SAPUILandscape.xml`, `SAPGUILandscape.xml`, 전역 Landscape 파일과 로컬 include를 읽습니다. `SAPLOGON_LANDSCAPE_FILE`로 별도 파일을 지정할 수 있습니다. Eclipse ADT는 `~/workspace`, `~/eclipse-workspace`와 Eclipse 최근 작업 공간에 있는 `.destination.http.properties`를 읽습니다. VS Code의 SAP ADT 확장은 `~/.adtls/destinations.json`에서 등록된 서버를 읽습니다. 같은 ADT 연결은 출처를 합쳐 표시하며, 선택하면 주소와 함께 저장된 클라이언트, 사용자, 언어를 채웁니다. 별도 설치 경로는 `ECLIPSE_HOME`, 별도 작업 공간은 `SAP_ADT_WORKSPACE`로 지정할 수 있습니다.

### MCP URL 모드

로컬 연결 페이지는 `127.0.0.1`의 임의 포트에서 열리며 최초 접근 시 일회용 링크를 브라우저 세션으로 교환합니다. Codex 또는 `SAP_SETUP_BROWSER=local`에서는 운영체제 기본 브라우저를 직접 엽니다. 다른 클라이언트가 `capabilities.elicitation.url`을 선언하면 SDK `@modelcontextprotocol/sdk` **1.29.0**의 `Server.elicitInput`으로 `mode: "url"`, `url`, `elicitationId`, `message`를 전달합니다. 저장 시 `createElicitationCompletionNotifier`로 완료 알림을 보냅니다. URL 모드가 없는 클라이언트에서는 운영체제 기본 브라우저가 열립니다. 비밀번호는 로컬 페이지에서 입력하며 MCP 메시지와 설정 파일에 포함되지 않습니다. [MCP 2025-11-25 Elicitation 명세](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation#url-mode-elicitation-requests) · [SDK 1.29.0 구현](https://unpkg.com/@modelcontextprotocol/sdk@1.29.0/dist/cjs/server/index.js)

## 환경변수

### SAP On-Premise

```env
SAP_AUTH_MODE=basic
SAP_URL=https://sap-dev.example.internal:44300
SAP_CLIENT=100
SAP_USER=DEVELOPER
SAP_PASSWORD=your-password
SAP_LANGUAGE=EN
```

### SAP Public Cloud (S/4HANA Cloud Public Edition)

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

## 도구 목록 (141개)

| 분류 | 도구 |
| --- | --- |
| 인증 · 상태 | `login`, `logout`, `dropSession`, `healthcheck` |
| SAP 연결 | `sap_connection_list`, `sap_connection_change`, `sap_connection_clear` |
| 객체 검색 · 구조 | `searchObject`, `objectStructure`, `findObjectPath`, `objectTypes`, `reentranceTicket`, `nodeContents`, `mainPrograms`, `classIncludes`, `classComponents` |
| 소스 · 잠금 · 활성화 | `getObjectSource`, `setObjectSource`, `lock`, `unLock`, `activateObjects`, `activateByName`, `inactiveObjects`, `revisions` |
| 객체 생성 · 삭제 | `objectRegistrationInfo`, `validateNewObject`, `createObject`, `deleteObject` |
| 코드 분석 | `syntaxCheckCode`, `syntaxCheckCdsUrl`, `syntaxCheckTypes`, `codeCompletion`, `codeCompletionFull`, `codeCompletionElement`, `findDefinition`, `usageReferences`, `usageReferenceSnippets`, `fixProposals`, `fixEdits`, `fragmentMappings`, `abapDocumentation`, `runClass` |
| 포매터 | `prettyPrinterSetting`, `setPrettyPrinterSetting`, `prettyPrinter` |
| 리팩터링 | `renameEvaluate`, `renamePreview`, `renameExecute`, `extractMethodEvaluate`, `extractMethodPreview`, `extractMethodExecute` |
| 트랜스포트 | `transportInfo`, `createTransport`, `userTransports`, `transportsByConfig`, `transportRelease`, `transportDelete`, `transportSetOwner`, `transportAddUser`, `transportReference`, `systemUsers`, `hasTransportConfig`, `transportConfigurations`, `getTransportConfiguration`, `setTransportsConfig`, `createTransportsConfig` |
| DDIC · 데이터 | `ddicElement`, `ddicRepositoryAccess`, `annotationDefinitions`, `packageSearchHelp`, `tableContents`, `runQuery` |
| 단위 테스트 | `unitTestRun`, `unitTestEvaluation`, `unitTestOccurrenceMarkers`, `createTestInclude` |
| ATC | `atcCustomizing`, `atcCheckVariant`, `createAtcRun`, `atcWorklists`, `atcUsers`, `atcExemptProposal`, `atcRequestExemption`, `isProposalMessage`, `atcContactUri`, `atcChangeContact` |
| 서비스 바인딩 | `publishServiceBinding`, `unPublishServiceBinding`, `bindingDetails`, `serviceBindingPreviewUrl` |
| HTTP Service | `createHttpService`, `getHttpService`, `updateHttpService`, `deleteHttpService` |
| Communication Scenario | `createCommunicationScenario`, `getCommunicationScenario`, `updateCommunicationScenario`, `publishCommunicationScenario`, `deleteCommunicationScenario`, `getCommunicationInboundService`, `listCommunicationInboundServices` |
| abapGit | `gitRepos`, `gitExternalRepoInfo`, `gitCreateRepo`, `gitPullRepo`, `gitUnlinkRepo`, `stageRepo`, `pushRepo`, `checkRepo`, `remoteRepoInfo`, `switchRepoBranch` |
| 디버거 | `debuggerListeners`, `debuggerListen`, `debuggerDeleteListener`, `debuggerSetBreakpoints`, `debuggerDeleteBreakpoints`, `debuggerAttach`, `debuggerSaveSettings`, `debuggerStackTrace`, `debuggerGoToStack`, `debuggerVariables`, `debuggerChildVariables`, `debuggerSetVariableValue`, `debuggerStep` |
| 트레이스 · 덤프 | `tracesList`, `tracesListRequests`, `tracesHitList`, `tracesDbAccess`, `tracesStatements`, `tracesSetParameters`, `tracesCreateConfiguration`, `tracesDeleteConfiguration`, `tracesDelete`, `feeds`, `dumps` |
| ADT 디스커버리 | `adtDiscovery`, `adtCoreDiscovery`, `adtCompatibiliyGraph`, `featureDetails`, `collectionFeatureDetails`, `findCollectionByUrl`, `loadTypes` |

## 시험

`npm ci` 후 `npm run typecheck`, `npm test`, `npm run build`를 실행합니다. 브라우저 시험에는 Chrome, Chromium 또는 `npx playwright-core install chromium`로 설치한 브라우저가 필요합니다. `SAP_BROWSER_PATH`로 실행 파일을 지정할 수 있습니다. 자동 시험은 가짜 ADT 서버와 가짜 비밀 보관소를 사용합니다.

실제 SAP 환경에서는 사람이 다음 항목을 확인합니다.

- 사내망 On-premise에서 시스템 선택, ADT 연결 확인, OS 보관소 저장, 서버 재시작 후 재사용, 연결 삭제를 확인합니다.
- Public Cloud에서 SAP SSO와 추가 인증을 완료하고 최초 도구 호출 및 재시작 후 도구 호출이 성공하는지 확인합니다.
- 각 OS에서 기본 브라우저 열기와 보관소 권한 요청을 확인합니다.

## 라이선스

MIT. 원본 [mcp-abap-abap-adt-api](https://github.com/mario-andreschak/mcp-abap-abap-adt-api) © mario-andreschak.
