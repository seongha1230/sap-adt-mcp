#!/usr/bin/env node

import { config } from "dotenv";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ErrorCode,
} from "@modelcontextprotocol/sdk/types.js";
import type { ADTClient } from "abap-adt-api";
import path from "path";
import { AuthHandlers } from "./handlers/AuthHandlers.js";
import { TransportHandlers } from "./handlers/TransportHandlers.js";
import { ObjectHandlers } from "./handlers/ObjectHandlers.js";
import { ClassHandlers } from "./handlers/ClassHandlers.js";
import { CodeAnalysisHandlers } from "./handlers/CodeAnalysisHandlers.js";
import { ObjectLockHandlers } from "./handlers/ObjectLockHandlers.js";
import { ObjectSourceHandlers } from "./handlers/ObjectSourceHandlers.js";
import { ObjectDeletionHandlers } from "./handlers/ObjectDeletionHandlers.js";
import { ObjectManagementHandlers } from "./handlers/ObjectManagementHandlers.js";
import { ObjectRegistrationHandlers } from "./handlers/ObjectRegistrationHandlers.js";
import { NodeHandlers } from "./handlers/NodeHandlers.js";
import { DiscoveryHandlers } from "./handlers/DiscoveryHandlers.js";
import { UnitTestHandlers } from "./handlers/UnitTestHandlers.js";
import { PrettyPrinterHandlers } from "./handlers/PrettyPrinterHandlers.js";
import { GitHandlers } from "./handlers/GitHandlers.js";
import { DdicHandlers } from "./handlers/DdicHandlers.js";
import { ServiceBindingHandlers } from "./handlers/ServiceBindingHandlers.js";
import { QueryHandlers } from "./handlers/QueryHandlers.js";
import { FeedHandlers } from "./handlers/FeedHandlers.js";
import { DebugHandlers } from "./handlers/DebugHandlers.js";
import { RenameHandlers } from "./handlers/RenameHandlers.js";
import { AtcHandlers } from "./handlers/AtcHandlers.js";
import { TraceHandlers } from "./handlers/TraceHandlers.js";
import { RefactorHandlers } from "./handlers/RefactorHandlers.js";
import { RevisionHandlers } from "./handlers/RevisionHandlers.js";
import { CommunicationScenarioHandlers } from "./handlers/CommunicationScenarioHandlers.js";
import { HttpServiceHandlers } from "./handlers/HttpServiceHandlers.js";
import {
  loadConnectionConfig,
  type SapConnectionConfig,
} from "./lib/connection.js";

import { ConnectionSetupError, openDefaultBrowser, setupTimeout } from "./lib/connectWizard.js";
import { LazyConnection } from "./lib/lazyConnection.js";

function getEnvironmentConnection(): SapConnectionConfig | undefined {
  config({ path: path.resolve(__dirname, "../.env") });
  const hasConnection = ["SAP_URL", "SAP_SERVICE_KEY_JSON", "SAP_AUTH_MODE", "SAP_USER", "SAP_PASSWORD",
    "SAP_LOGIN_URL", "SAP_OAUTH_CLIENT_ID", "SAP_OAUTH_TOKEN_URL"].some(key => process.env[key]?.trim());
  if (!hasConnection) return undefined;
  try {
    return loadConnectionConfig();
  } catch {
    throw new ConnectionSetupError("The SAP environment connection is incomplete or invalid. Check the SAP variables or remove them to use browser setup.");
  }
}

function makeHandlers(client?: ADTClient) {
  return {
    authHandlers: new AuthHandlers(client),
    transportHandlers: new TransportHandlers(client),
    objectHandlers: new ObjectHandlers(client),
    classHandlers: new ClassHandlers(client),
    codeAnalysisHandlers: new CodeAnalysisHandlers(client),
    objectLockHandlers: new ObjectLockHandlers(client),
    objectSourceHandlers: new ObjectSourceHandlers(client),
    objectDeletionHandlers: new ObjectDeletionHandlers(client),
    objectManagementHandlers: new ObjectManagementHandlers(client),
    objectRegistrationHandlers: new ObjectRegistrationHandlers(client),
    nodeHandlers: new NodeHandlers(client),
    discoveryHandlers: new DiscoveryHandlers(client),
    unitTestHandlers: new UnitTestHandlers(client),
    prettyPrinterHandlers: new PrettyPrinterHandlers(client),
    gitHandlers: new GitHandlers(client),
    ddicHandlers: new DdicHandlers(client),
    serviceBindingHandlers: new ServiceBindingHandlers(client),
    queryHandlers: new QueryHandlers(client),
    feedHandlers: new FeedHandlers(client),
    debugHandlers: new DebugHandlers(client),
    renameHandlers: new RenameHandlers(client),
    atcHandlers: new AtcHandlers(client),
    traceHandlers: new TraceHandlers(client),
    refactorHandlers: new RefactorHandlers(client),
    revisionHandlers: new RevisionHandlers(client),
    communicationScenarioHandlers: new CommunicationScenarioHandlers(client),
    httpServiceHandlers: new HttpServiceHandlers(client),
  };
}

export class AbapAdtServer extends Server {
  private readonly handlers = new WeakMap<ADTClient, ReturnType<typeof makeHandlers>>();

  constructor(
    private readonly connection = new LazyConnection(getEnvironmentConnection),
    private readonly openBrowser = openDefaultBrowser,
  ) {
    super(
      {
        name: "mcp-abap-abap-adt-api",
        version: "0.1.0",
      },
      {
        capabilities: {
          tools: {},
        },
      },
    );

    this.setupToolHandlers();
  }

  private serializeResult(result: any) {
    try {
      // Handlers already return a well-formed MCP tool result
      // ({ content: [...] }). Re-wrapping it would double-serialize the payload
      // (every quote in the data gets escaped again), needlessly inflating large
      // responses such as object source (issue #4). Pass those through as-is and
      // only wrap raw values (e.g. the healthcheck object).
      if (result && Array.isArray(result.content)) {
        return result;
      }
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, (key, value) =>
              typeof value === "bigint" ? value.toString() : value,
            ),
          },
        ],
      };
    } catch (error) {
      return this.handleError(
        new McpError(ErrorCode.InternalError, "Failed to serialize result"),
      );
    }
  }

  private handleError(error: unknown) {
    if (!(error instanceof Error)) {
      error = new Error(String(error));
    }
    if (error instanceof McpError) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              error: error.message,
              code: error.code,
            }),
          },
        ],
        isError: true,
      };
    }
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            error: "Internal server error",
            code: ErrorCode.InternalError,
          }),
        },
      ],
      isError: true,
    };
  }

  private setupToolHandlers() {
    const tools = [
      ...Object.values(makeHandlers()).flatMap(handler => handler.getTools()),
      {
        name: "healthcheck",
        description: "Check server health and show the active SAP connection",
        inputSchema: { type: "object" as const, properties: {} },
      },
      {
        name: "sap_connection_change",
        description: "Open browser setup to verify and save a different SAP connection",
        inputSchema: { type: "object" as const, properties: {} },
      },
      {
        name: "sap_connection_clear",
        description: "Remove the saved SAP connection and its OS credential",
        inputSchema: { type: "object" as const, properties: {} },
      },
    ];
    const names = new Set(tools.map(tool => tool.name));
    this.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

    this.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      try {
        const { name } = request.params;
        if (!names.has(name)) throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
        const present = async (url: string, elicitationId: string, signal: AbortSignal) => {
          if (!this.getClientCapabilities()?.elicitation?.url) {
            await this.openBrowser(url);
            return;
          }
          const relatedRequestId = extra.requestId;
          const result = await this.elicitInput({
            mode: "url", elicitationId, url,
            message: "Open the local SAP connection page to set up your SAP ADT connection.",
          }, { relatedRequestId, signal, timeout: setupTimeout });
          if (result.action !== "accept") throw new ConnectionSetupError("SAP connection setup was declined or cancelled.");
          return this.createElicitationCompletionNotifier(elicitationId, { relatedRequestId });
        };
        if (name === "sap_connection_clear") {
          const environmentActive = await this.connection.clear();
          return this.serializeResult({ status: "cleared", environmentActive });
        }
        if (name === "sap_connection_change") {
          await this.connection.replace(present);
          return this.serializeResult({ status: "saved" });
        }
        const { client, config: connectionConfig } = await this.connection.get(present);
        let handlers = this.handlers.get(client);
        if (!handlers) {
          handlers = makeHandlers(client);
          this.handlers.set(client, handlers);
        }
        let result: any;

        switch (request.params.name) {
          case "login":
          case "logout":
          case "dropSession":
            result = await handlers.authHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "transportInfo":
          case "createTransport":
          case "hasTransportConfig":
          case "transportConfigurations":
          case "getTransportConfiguration":
          case "setTransportsConfig":
          case "createTransportsConfig":
          case "userTransports":
          case "transportsByConfig":
          case "transportDelete":
          case "transportRelease":
          case "transportSetOwner":
          case "transportAddUser":
          case "systemUsers":
          case "transportReference":
            result = await handlers.transportHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "lock":
          case "unLock":
            result = await handlers.objectLockHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "objectStructure":
          case "searchObject":
          case "findObjectPath":
          case "objectTypes":
          case "reentranceTicket":
            result = await handlers.objectHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "classIncludes":
          case "classComponents":
            result = await handlers.classHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "syntaxCheckCode":
          case "syntaxCheckCdsUrl":
          case "codeCompletion":
          case "findDefinition":
          case "usageReferences":
          case "syntaxCheckTypes":
          case "codeCompletionFull":
          case "runClass":
          case "codeCompletionElement":
          case "usageReferenceSnippets":
          case "fixProposals":
          case "fixEdits":
          case "fragmentMappings":
          case "abapDocumentation":
            result = await handlers.codeAnalysisHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "getObjectSource":
          case "setObjectSource":
            result = await handlers.objectSourceHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "deleteObject":
            result = await handlers.objectDeletionHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "activateObjects":
          case "activateByName":
          case "inactiveObjects":
            result = await handlers.objectManagementHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "objectRegistrationInfo":
          case "validateNewObject":
          case "createObject":
            result = await handlers.objectRegistrationHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "nodeContents":
          case "mainPrograms":
            result = await handlers.nodeHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "featureDetails":
          case "collectionFeatureDetails":
          case "findCollectionByUrl":
          case "loadTypes":
          case "adtDiscovery":
          case "adtCoreDiscovery":
          case "adtCompatibiliyGraph":
            result = await handlers.discoveryHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "unitTestRun":
          case "unitTestEvaluation":
          case "unitTestOccurrenceMarkers":
          case "createTestInclude":
            result = await handlers.unitTestHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "prettyPrinterSetting":
          case "setPrettyPrinterSetting":
          case "prettyPrinter":
            result = await handlers.prettyPrinterHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "gitRepos":
          case "gitExternalRepoInfo":
          case "gitCreateRepo":
          case "gitPullRepo":
          case "gitUnlinkRepo":
          case "stageRepo":
          case "pushRepo":
          case "checkRepo":
          case "remoteRepoInfo":
          case "switchRepoBranch":
            result = await handlers.gitHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "annotationDefinitions":
          case "ddicElement":
          case "ddicRepositoryAccess":
          case "packageSearchHelp":
            result = await handlers.ddicHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "publishServiceBinding":
          case "unPublishServiceBinding":
          case "bindingDetails":
          case "serviceBindingPreviewUrl":
            result = await handlers.serviceBindingHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "tableContents":
          case "runQuery":
            result = await handlers.queryHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "feeds":
          case "dumps":
            result = await handlers.feedHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "debuggerListeners":
          case "debuggerListen":
          case "debuggerDeleteListener":
          case "debuggerSetBreakpoints":
          case "debuggerDeleteBreakpoints":
          case "debuggerAttach":
          case "debuggerSaveSettings":
          case "debuggerStackTrace":
          case "debuggerVariables":
          case "debuggerChildVariables":
          case "debuggerStep":
          case "debuggerGoToStack":
          case "debuggerSetVariableValue":
            result = await handlers.debugHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "renameEvaluate":
          case "renamePreview":
          case "renameExecute":
            result = await handlers.renameHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "atcCustomizing":
          case "atcCheckVariant":
          case "createAtcRun":
          case "atcWorklists":
          case "atcUsers":
          case "atcExemptProposal":
          case "atcRequestExemption":
          case "isProposalMessage":
          case "atcContactUri":
          case "atcChangeContact":
            result = await handlers.atcHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "tracesList":
          case "tracesListRequests":
          case "tracesHitList":
          case "tracesDbAccess":
          case "tracesStatements":
          case "tracesSetParameters":
          case "tracesCreateConfiguration":
          case "tracesDeleteConfiguration":
          case "tracesDelete":
            result = await handlers.traceHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "extractMethodEvaluate":
          case "extractMethodPreview":
          case "extractMethodExecute":
            result = await handlers.refactorHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "revisions":
            result = await handlers.revisionHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "createCommunicationScenario":
          case "publishCommunicationScenario":
          case "getCommunicationScenario":
          case "getCommunicationInboundService":
          case "listCommunicationInboundServices":
            result = await handlers.communicationScenarioHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "createHttpService":
          case "getHttpService":
          case "updateHttpService":
          case "deleteHttpService":
            result = await handlers.httpServiceHandlers.handle(
              request.params.name,
              request.params.arguments,
            );
            break;
          case "healthcheck":
            result = {
              status: "healthy",
              timestamp: new Date().toISOString(),
              sap: {
                url: connectionConfig.url,
                authMode: connectionConfig.authMode,
                systemId: connectionConfig.sessionNamespace,
                client: connectionConfig.client || undefined,
                language: connectionConfig.language,
              },
            };
            break;
          default:
            throw new McpError(
              ErrorCode.MethodNotFound,
              `Unknown tool: ${request.params.name}`,
            );
        }

        return this.serializeResult(result);
      } catch (error) {
        return this.handleError(error instanceof ConnectionSetupError
          ? new McpError(ErrorCode.InternalError, error.message) : error);
      }
    });
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.connect(transport);
    console.error("MCP ABAP ADT API server running on stdio");

    // Handle shutdown
    process.on("SIGINT", async () => {
      await this.close();
      process.exit(0);
    });

    process.on("SIGTERM", async () => {
      await this.close();
      process.exit(0);
    });

    // Handle errors
    this.onerror = (error) => {
      console.error("[MCP Error]", error);
    };
  }
}

if (require.main === module) {
  new AbapAdtServer().run().catch((error) => {
    console.error("Failed to start MCP server:", error);
    process.exit(1);
  });
}
