# sap-adt-mcp

SAP ABAP 개발 도구(ADT)를 MCP 도구로 제공하는 서버입니다.

## 사용법

빌드된 `dist/`가 저장소에 들어 있어 `npm install`이나 빌드 없이 바로 쓸 수 있습니다. Node.js 18 이상만 있으면 됩니다.

```bash
git clone https://github.com/seongha1230/sap-adt-mcp.git
```

MCP 클라이언트의 실행 명령을 `node <절대경로>/sap-adt-mcp/dist/index.js`로 설정하세요. 도구 목록은 SAP 연결 없이 표시됩니다. 첫 SAP 도구 호출에서 기존 환경 설정 또는 저장된 연결을 사용하며, 둘 다 없으면 브라우저 연결 화면이 열립니다.

### 브라우저에서 SAP 연결

1. **SAP On-premise** 또는 **SAP Public Cloud**를 선택합니다.
2. SAP GUI 또는 Eclipse ADT에서 찾은 시스템을 선택합니다. SAP URL, 클라이언트, 시스템 ID가 채워지며 모두 직접 수정할 수 있습니다. SAP GUI 항목에서 추정한 HTTPS 포트가 실제 ADT 포트와 다르면 URL을 수정합니다.
3. On-premise는 사용자와 비밀번호를 입력한 후 **Check connection**을 누릅니다. Public Cloud는 **Sign in and check connection**을 누르고 Chrome 또는 Edge에서 SAP SSO를 완료합니다. API 호스트와 로그인 호스트가 다르면 SSO 로그인 URL을 입력할 수 있습니다.
4. 확인 결과가 성공이면 **Save connection**을 누릅니다. 저장이 끝나면 대기 중인 도구 호출이 이어집니다.

`sap_connection_change`로 새 연결을 확인하고 저장할 수 있습니다. `sap_connection_clear`는 저장된 연결과 해당 비밀번호 또는 남아 있는 SSO 티켓을 지웁니다. 같은 SAP SSO 브라우저 프로필은 다음 로그인에 재사용됩니다. 환경변수와 저장소 루트의 `.env`로 설정한 연결이 우선합니다.

| OS | SAP GUI 기본 경로 | 연결 설정 파일 | On-premise 비밀번호 보관소 |
| --- | --- | --- | --- |
| macOS | `~/Library/Preferences/SAP/` | `~/Library/Application Support/sap-adt-mcp/connection.json` | 로그인 키체인 |
| Windows | `%APPDATA%\SAP\Common\`, `%WINDIR%\saplogon.ini` | `%APPDATA%\sap-adt-mcp\connection.json` | Windows 자격 증명 관리자의 Credential Locker |
| Linux | `~/.SAPGUI/` | `${XDG_CONFIG_HOME:-~/.config}/sap-adt-mcp/connection.json` | Secret Service (`secret-tool` 및 잠금 해제된 데스크톱 키링 필요) |

SAP GUI는 `SAPUILandscape.xml`, `SAPGUILandscape.xml`, 전역 Landscape 파일과 로컬 include를 읽습니다. `SAPLOGON_LANDSCAPE_FILE`로 별도 파일을 지정할 수 있습니다. Eclipse ADT는 `~/workspace`, `~/eclipse-workspace`와 Eclipse 최근 작업 공간에 있는 `.destination.http.properties`를 읽습니다. 별도 설치 경로는 `ECLIPSE_HOME`, 별도 작업 공간은 `SAP_ADT_WORKSPACE`로 지정할 수 있습니다.

### MCP URL 모드

로컬 연결 페이지는 `127.0.0.1`의 임의 포트에서 열리며 최초 접근 시 일회용 링크를 브라우저 세션으로 교환합니다. 클라이언트가 `capabilities.elicitation.url`을 선언하면 SDK `@modelcontextprotocol/sdk` **1.29.0**의 `Server.elicitInput`으로 `mode: "url"`, `url`, `elicitationId`, `message`를 전달합니다. 저장 시 `createElicitationCompletionNotifier`로 완료 알림을 보냅니다. URL 모드가 없는 클라이언트에서는 운영체제 기본 브라우저가 열립니다. 비밀번호는 로컬 페이지에서 입력하며 MCP 메시지와 설정 파일에 포함되지 않습니다. [MCP 2025-11-25 Elicitation 명세](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation#url-mode-elicitation-requests) · [SDK 1.29.0 구현](https://unpkg.com/@modelcontextprotocol/sdk@1.29.0/dist/cjs/server/index.js)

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
| SAP 연결 | `sap_connection_change`, `sap_connection_clear` |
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
