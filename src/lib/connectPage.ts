// This function runs in the setup page and has no dependencies on the server.
function setupPage() {
  const form = document.querySelector("form")!;
  const select = document.querySelector<HTMLSelectElement>("#system")!;
  const status = document.querySelector("#status")!;
  const details = document.querySelector<HTMLElement>("#details")!;
  const basic = document.querySelector<HTMLFieldSetElement>("#basic")!;
  const sso = document.querySelector<HTMLFieldSetElement>("#sso")!;
  const kinds = document.querySelector<HTMLFieldSetElement>("#kinds")!;
  const check = document.querySelector<HTMLButtonElement>("#check")!;
  const save = document.querySelector<HTMLButtonElement>("#save")!;
  const cancel = document.querySelector<HTMLButtonElement>("#cancel")!;
  let systems: { label: string; url: string; client: string; systemId: string; cloud: boolean }[] = [];

  function field(name: string) {
    return form.elements.namedItem(name) as HTMLInputElement;
  }
  async function api(endpoint: string, data?: object) {
    const response = await fetch(endpoint, data && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message);
    return result;
  }
  function invalidate() {
    if (!save.disabled) status.textContent = "Check the updated connection before saving.";
    save.disabled = true;
  }
  function showSystems() {
    select.replaceChildren(new Option("Enter manually", ""));
    systems.forEach((system, index) => {
      select.add(new Option(system.label, String(index)));
    });
  }
  kinds.addEventListener("change", () => {
    const cloud = field("kind").value === "cloud";
    details.hidden = false;
    basic.hidden = basic.disabled = cloud;
    sso.hidden = sso.disabled = !cloud;
    field("password").value = "";
    check.textContent = cloud ? "Sign in and check connection" : "Check connection";
    check.disabled = false;
    showSystems();
    invalidate();
  });
  select.addEventListener("change", () => {
    const system = systems[Number(select.value)];
    if (select.value && system) {
      field("url").value = system.url;
      field("client").value = system.client;
      field("systemId").value = system.systemId;
      field("loginUrl").value = "";
    }
    invalidate();
  });
  form.addEventListener("input", invalidate);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    // Disable all connection fields while the server verifies this snapshot.
    const controls = document.querySelector<HTMLFieldSetElement>("#controls")!;
    controls.disabled = true;
    check.disabled = save.disabled = true;
    status.textContent = data.kind === "cloud" ? "Complete SAP sign-in in the browser window." : "Checking SAP ADT…";
    try {
      await api("/check", data);
      status.textContent = "Connection verified. Save to continue.";
      save.disabled = false;
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Connection check failed.";
    } finally {
      controls.disabled = false;
      check.disabled = false;
    }
  });
  save.addEventListener("click", async () => {
    const controls = document.querySelector<HTMLFieldSetElement>("#controls")!;
    controls.disabled = true;
    check.disabled = save.disabled = cancel.disabled = true;
    try {
      await api("/save", {});
      field("password").value = "";
      status.textContent = "Connection saved. You can close this tab.";
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Could not save the connection.";
      controls.disabled = check.disabled = save.disabled = cancel.disabled = false;
    }
  });
  cancel.addEventListener("click", async () => {
    await api("/cancel", {}).catch(() => undefined);
    form.hidden = true;
    field("password").value = "";
    status.textContent = "Connection setup cancelled.";
  });
  void api("/systems").then(result => {
    systems = result.systems;
    showSystems();
  }).catch(() => undefined);
}

export const connectScript = `(${setupPage.toString()})();`;

export const connectHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect to SAP</title><link rel="stylesheet" href="/style.css"><script defer src="/setup.js"></script></head>
<body><main><h1>Connect to SAP</h1>
<form method="post">
<fieldset id="controls">
<fieldset id="kinds"><legend>SAP environment</legend>
<label class="choice"><input type="radio" name="kind" value="on-premise"> SAP On-premise</label>
<label class="choice"><input type="radio" name="kind" value="cloud"> SAP Public Cloud</label>
</fieldset>
<section id="details" hidden>
<label>Systems on this computer<select id="system"><option value="">Enter manually</option></select></label>
<label>SAP URL<input type="url" name="url" placeholder="https://sap.example.com" required></label>
<div class="row"><label>Client<input name="client" inputmode="numeric" pattern="[0-9]{3}" maxlength="3"></label>
<label>System ID<input name="systemId" maxlength="100"></label></div>
<fieldset id="basic" hidden disabled>
<label>User<input name="user" autocomplete="username" required></label>
<label>Password<input type="password" name="password" autocomplete="current-password" required></label>
</fieldset>
<fieldset id="sso" hidden disabled>
<label>SSO login URL (optional)<input type="url" name="loginUrl" placeholder="Defaults to the SAP URL"></label>
</fieldset>
</section>
</fieldset>
<div class="actions">
<button id="check" disabled>Check connection</button><button id="save" disabled type="button">Save connection</button>
<button id="cancel" type="button">Cancel</button>
</div>
</form><p id="status" role="status" aria-live="polite"></p></main></body></html>`;

export const connectStyle = `
:root { color-scheme: light dark; font: 16px system-ui, sans-serif; }
body { margin: 0; background: Canvas; color: CanvasText; }
main { max-width: 38rem; margin: 7vh auto; padding: 0 1.5rem 2rem; }
h1 { font-size: 2rem; margin: 0 0 1.5rem; }
fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
legend, label { font-weight: 600; }
label { display: block; margin: .8rem 0; }
.choice { display: inline-block; margin-right: 1rem; font-weight: 400; }
.choice input { accent-color: #1765cb; }
select, input:not([type=radio]) { display: block; margin-top: .35rem; padding: .55rem; width: 100%; box-sizing: border-box; }
.row { display: grid; gap: 1rem; grid-template-columns: repeat(2,minmax(0,1fr)); }
.actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: 1.35rem; }
button { padding: .55rem .8rem; font: inherit; cursor: pointer; }
button:disabled { cursor: default; }
#status { min-height: 1.5rem; }
`;
