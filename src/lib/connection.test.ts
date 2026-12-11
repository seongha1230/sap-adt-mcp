import {
  extractSapUser,
  loadConnectionConfig,
  parseServiceKey,
} from "./connection";

describe("SAP connection configuration", () => {
  test("extracts the logged-in SAP user from system information", () => {
    expect(extractSapUser({ system: { logonUser: "cb9980000261" } })).toBe(
      "CB9980000261",
    );
    expect(extractSapUser('<info userName="developer"/>')).toBe("DEVELOPER");
  });

  test("loads an on-premise Basic connection", () => {
    expect(
      loadConnectionConfig({
        SAP_AUTH_MODE: "basic",
        SAP_URL: "https://sap.local:44300",
        SAP_USER: "DEVELOPER",
        SAP_PASSWORD: "secret",
        SAP_CLIENT: "100",
      }),
    ).toMatchObject({ authMode: "basic", client: "100", user: "DEVELOPER" });
  });

  test("extracts OAuth settings from a nested SAP service key", () => {
    expect(
      parseServiceKey(
        JSON.stringify({
          credentials: {
            url: "https://abap.example",
            uaa: {
              url: "https://auth.example",
              clientid: "client",
              clientsecret: "secret",
            },
          },
        }),
      ),
    ).toMatchObject({
      url: "https://abap.example",
      tokenUrl: "https://auth.example/oauth/token",
      clientId: "client",
      clientSecret: "secret",
    });
  });

  test("rejects incomplete OAuth configuration", () => {
    expect(() =>
      loadConnectionConfig({
        SAP_AUTH_MODE: "oauth2",
        SAP_URL: "https://abap.example",
      }),
    ).toThrow(
      /SAP_OAUTH_TOKEN_URL.*SAP_OAUTH_CLIENT_ID.*SAP_OAUTH_CLIENT_SECRET/,
    );
  });

  test("loads a Public Edition browser SSO connection", () => {
    expect(
      loadConnectionConfig({
        SAP_AUTH_MODE: "browser_sso",
        SAP_URL: "https://my000000-api.s4hana.cloud.sap",
        SAP_LOGIN_URL: "https://my000000.s4hana.cloud.sap/ui",
        SAP_CLIENT: "080",
      }),
    ).toMatchObject({ authMode: "browser_sso", client: "080" });
  });

  test("uses the system ID to isolate concurrent MCP sessions", () => {
    expect(
      loadConnectionConfig({
        SAP_AUTH_MODE: "browser_sso",
        SAP_URL: "https://shared.example",
        SAP_LOGIN_URL: "https://shared.example/ui",
        SAP_CLIENT: "080",
        SAP_SYSTEM_ID: "PUBLIC-CLOUD-DEV",
      }).sessionNamespace,
    ).toBe("PUBLIC-CLOUD-DEV");
  });
});
