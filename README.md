# sap-adt-mcp

SAP ABAP 개발 도구(ADT)를 MCP 도구로 제공하는 서버입니다.

## 사용법

빌드된 `dist/`가 저장소에 들어 있어 `npm install`이나 빌드 없이 바로 쓸 수 있습니다. Node.js 18 이상만 있으면 됩니다.

```bash
git clone https://github.com/seongha1230/sap-adt-mcp.git
```

MCP 클라이언트에 `node <절대경로>/sap-adt-mcp/dist/index.js`와 아래 환경변수를 등록하세요.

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

## 도구 목록 (139개)

| 분류 | 도구 |
| --- | --- |
| 인증 · 상태 | `login`, `logout`, `dropSession`, `healthcheck` |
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

## 라이선스

MIT. 원본 [mcp-abap-abap-adt-api](https://github.com/mario-andreschak/mcp-abap-abap-adt-api) © mario-andreschak.
