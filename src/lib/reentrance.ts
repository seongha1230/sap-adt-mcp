import https from "https";

function request(options: https.RequestOptions, body?: string): Promise<{ status: number; body: string; cookies: string[]; location?: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(options, response => {
      let responseBody = "";
      response.setEncoding("utf8");
      response.on("data", chunk => { responseBody += chunk; });
      response.on("end", () => resolve({
        status: response.statusCode ?? 0,
        body: responseBody,
        cookies: response.headers["set-cookie"] ?? [],
        location: response.headers.location,
      }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

function cookiePairs(setCookies: string[]): string {
  return setCookies
    .map(cookie => cookie.split(";", 1)[0])
    .filter(Boolean)
    .join("; ");
}

export async function exchangeReentranceTicket(
  loginUrl: string,
  apiUrl: string,
  client: string,
  loginCookie: string,
): Promise<string> {
  const login = new URL(loginUrl);
  const redirectUrl = "http://localhost:37373/adt/redirect";
  const ticketResponse = await request({
    protocol: "https:",
    hostname: login.hostname,
    port: login.port || 443,
    method: "GET",
    path: `/sap/bc/adt/core/http/reentranceticket?sap-client=${encodeURIComponent(client)}&redirect-url=${encodeURIComponent(redirectUrl)}`,
    headers: { Cookie: loginCookie, Accept: "text/plain" },
  });
  let ticket = ticketResponse.body.trim();
  if (ticketResponse.location) {
    const returned = new URL(ticketResponse.location, redirectUrl);
    ticket = returned.searchParams.get("ticket")
      ?? returned.searchParams.get("reentrance-ticket")
      ?? returned.searchParams.get("sap-reentrance-ticket")
      ?? "";
  }
  if ((ticketResponse.status !== 200 && (ticketResponse.status < 300 || ticketResponse.status >= 400)) || !ticket) {
    const detail = ticketResponse.body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
    throw new Error(`Could not obtain SAP reentrance ticket (HTTP ${ticketResponse.status})${detail ? `: ${detail}` : ""}`);
  }

  return JSON.stringify({ ticket, cookie: loginCookie });
}
