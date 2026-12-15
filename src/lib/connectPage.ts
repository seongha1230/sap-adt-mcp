// This function runs in the setup page and has no dependencies on the server.
function setupPage() {
  const form = document.querySelector("form")!;
  const types = document.querySelector<HTMLFieldSetElement>("#kinds")!;
  const select = document.querySelector<HTMLSelectElement>("#system")!;
  const status = document.querySelector("#status")!;
  const basic = document.querySelector<HTMLFieldSetElement>("#basic")!;
  const usernameLabel = document.querySelector("#username-label")!;
  const sso = document.querySelector<HTMLFieldSetElement>("#sso")!;
  const controls = document.querySelector<HTMLFieldSetElement>("#controls")!;
  const check = document.querySelector<HTMLButtonElement>("#check")!;
  const save = document.querySelector<HTMLButtonElement>("#save")!;
  const cancel = document.querySelector<HTMLButtonElement>("#cancel")!;
  const profiles = document.querySelector<HTMLElement>("#profiles")!;
  const saved = document.querySelector<HTMLElement>("#saved")!;
  const savedList = document.querySelector<HTMLFieldSetElement>("#saved-list")!;
  const formTitle = document.querySelector("#form-title")!;
  const stopEditing = document.querySelector<HTMLButtonElement>("#stop-editing")!;
  let editId = "";
  let systems: {
    label: string; url: string; client: string; systemId: string; cloud: boolean;
    user?: string; language?: string; sources?: ("eclipse" | "vscode")[];
  }[] = [];
  const isCloud = () => types.querySelector<HTMLInputElement>("input:checked")?.value === "cloud";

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
  function message(text: string, tone = "") {
    status.textContent = text;
    status.setAttribute("data-tone", tone);
  }
  function invalidate() {
    if (!save.disabled) message("변경한 정보로 연결을 다시 확인해 주세요.");
    save.disabled = true;
  }
  function showSystems() {
    const previous = select.value;
    select.replaceChildren(new Option("직접 입력", ""));
    systems.forEach((system, index) => {
      if (system.cloud !== isCloud()) return;
      const sources = system.sources?.map(source => source === "eclipse" ? "Eclipse" : "VS Code");
      const label = [system.label, sources?.join(" · ")].filter(Boolean).join(" — ");
      select.add(new Option(label, String(index)));
    });
    if (Array.from(select.options).some(option => option.value === previous)) select.value = previous;
    select.closest("label")!.hidden = select.options.length === 1;
  }
  function syncKind() {
    basic.hidden = basic.disabled = isCloud();
    sso.hidden = sso.disabled = !isCloud();
    field("url").placeholder = isCloud() ? "my123456.s4hana.cloud.sap" : "https://sap.example.com:443";
    usernameLabel.textContent = isCloud() ? "이메일 또는 ID" : "사용자";
    field("user").placeholder = isCloud() ? "name@company.com" : "SAP 사용자 ID";
    field("user").inputMode = isCloud() ? "email" : "text";
    check.textContent = isCloud() ? "로그인 및 연결 확인" : "연결 확인";
    showSystems();
  }
  function lock(locked: boolean) {
    controls.disabled = check.disabled = savedList.disabled = locked;
    cancel.disabled = locked;
  }
  function complete(text: string) {
    field("password").value = "";
    form.hidden = saved.hidden = true;
    message(text, "success");
  }
  types.addEventListener("change", () => {
    select.value = "";
    for (const key of ["url", "client", "systemId", "loginUrl", "password", "user", "language"]) field(key).value = "";
    syncKind();
    invalidate();
  });
  select.addEventListener("change", () => {
    const system = select.value ? systems[Number(select.value)] : undefined;
    field("url").value = system?.url ?? "";
    field("client").value = system?.client ?? "";
    field("systemId").value = system?.systemId ?? "";
    field("loginUrl").value = "";
    field("user").value = system?.user ?? "";
    field("language").value = system?.language ?? "";
    field("password").value = "";
    invalidate();
  });
  stopEditing.addEventListener("click", () => {
    editId = "";
    select.value = "";
    for (const key of ["label", "url", "client", "systemId", "loginUrl", "password", "user", "language"]) field(key).value = "";
    formTitle.textContent = "새 연결 추가";
    stopEditing.hidden = true;
    save.disabled = true;
    save.textContent = "연결 저장";
    message("");
    field("label").focus();
  });
  form.addEventListener("input", invalidate);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    lock(true);
    save.disabled = true;
    message(isCloud() ? "입력한 계정으로 SAP에 로그인하고 있습니다…" : "SAP ADT 연결을 확인하고 있습니다…");
    try {
      await api("/check", { ...data, editId });
      message("연결을 확인했습니다. 저장하면 이 서버를 사용합니다.", "success");
      save.disabled = false;
    } catch (error) {
      message(error instanceof Error ? error.message : "연결 확인에 실패했습니다.", "error");
    } finally {
      lock(false);
    }
  });
  save.addEventListener("click", async () => {
    lock(true);
    save.disabled = true;
    try {
      await api("/save", {});
      complete(editId ? "연결 변경 사항을 저장했습니다. 이 탭을 닫아도 됩니다." : "연결을 저장했습니다. 이 탭을 닫아도 됩니다.");
    } catch (error) {
      message(error instanceof Error ? error.message : "연결을 저장하지 못했습니다.", "error");
      lock(false);
      save.disabled = false;
    }
  });
  cancel.addEventListener("click", async () => {
    await api("/cancel", {}).catch(() => undefined);
    form.hidden = saved.hidden = true;
    field("password").value = "";
    message("연결 설정을 취소했습니다.");
  });
  void api("/systems").then(result => {
    systems = result.systems;
    showSystems();
  }).catch(() => undefined);
  void api("/connections").then(result => {
    for (const connection of result.connections) {
      const row = document.createElement("li");
      const info = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = connection.active ? `${connection.label} · 사용 중` : connection.label;
      const detail = document.createElement("p");
      detail.textContent = [
        connection.cloud ? "Public Cloud" : "On-Premise",
        new URL(connection.url).host,
        connection.client ? `클라이언트 ${connection.client}` : "",
      ].filter(Boolean).join(" · ");
      info.append(title, detail);
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "이 서버 사용";
      button.addEventListener("click", async () => {
        lock(true);
        const wasVerified = !save.disabled;
        save.disabled = true;
        message("저장된 서버로 전환하고 있습니다…");
        try {
          await api("/activate", { id: connection.id });
          complete(`${connection.label} 연결을 선택했습니다. 이 탭을 닫아도 됩니다.`);
        } catch (error) {
          message(error instanceof Error ? error.message : "서버를 전환하지 못했습니다.", "error");
          lock(false);
          save.disabled = !wasVerified;
        }
      });
      const edit = document.createElement("button");
      edit.type = "button";
      edit.textContent = "수정";
      edit.setAttribute("aria-label", `${connection.label} 수정`);
      edit.addEventListener("click", async () => {
        lock(true);
        const wasVerified = !save.disabled;
        save.disabled = true;
        try {
          const details = await api("/connection-details", { id: connection.id });
          editId = connection.id;
          types.querySelector<HTMLInputElement>(`input[value="${details.cloud ? "cloud" : "on-premise"}"]`)!.checked = true;
          select.value = "";
          syncKind();
          for (const key of ["label", "url", "client", "systemId", "loginUrl", "user", "language"]) field(key).value = details[key] ?? "";
          field("password").value = "";
          formTitle.textContent = `${connection.label} 수정`;
          save.textContent = "변경 사항 저장";
          stopEditing.hidden = false;
          message("비밀번호를 입력하고 연결을 확인한 뒤 저장해 주세요.");
          lock(false);
          field("label").focus();
        } catch (error) {
          message(error instanceof Error ? error.message : "저장된 연결을 불러오지 못했습니다.", "error");
          lock(false);
          save.disabled = !wasVerified;
        }
      });
      const actions = document.createElement("div");
      actions.className = "profile-actions";
      actions.append(edit, button);
      row.append(info, actions);
      profiles.append(row);
    }
    saved.hidden = !profiles.childElementCount;
  }).catch(() => message("저장된 연결 목록을 불러오지 못했습니다.", "error"));
  syncKind();
}

export const connectScript = `(${setupPage.toString()})();`;

export const connectHtml = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>SAP ADT MCP 연결 설정</title><link rel="stylesheet" href="/style.css"><script defer src="/setup.js"></script></head>
<body><main>
<header><h1>SAP ADT MCP 연결 설정</h1></header>
<section class="card" aria-label="연결 설정">
<form method="post">
<fieldset id="controls">
<section id="saved" hidden><h2>저장된 서버</h2><fieldset id="saved-list" aria-label="저장된 서버"><ul id="profiles"></ul></fieldset></section>
<div class="form-heading"><h2 id="form-title">새 연결 추가</h2><button id="stop-editing" type="button" hidden>수정 취소</button></div>
<fieldset id="kinds">
<legend>SAP 환경</legend>
<div class="segments">
<label><input type="radio" name="kind" value="cloud" checked><span>SAP Public Cloud</span></label>
<label><input type="radio" name="kind" value="on-premise"><span>SAP On-Premise</span></label>
</div>
</fieldset>
<input type="hidden" name="language">
<label hidden>이 컴퓨터에서 찾은 SAP 시스템<select id="system"><option value="">직접 입력</option></select></label>
<label>연결 이름 <span>(선택)</span><input name="label" maxlength="80" placeholder="예: 개발 시스템"></label>
<label>SAP 주소<input name="url" spellcheck="false" autocapitalize="off" placeholder="my123456.s4hana.cloud.sap" required></label>
<div class="row"><label>클라이언트 <span>(선택)</span><input name="client" inputmode="numeric" pattern="[0-9]{3}" maxlength="3" placeholder="예: 080"></label></div>
<fieldset id="basic" hidden disabled>
<label>시스템 ID <span>(선택)</span><input name="systemId" maxlength="100"></label>
</fieldset>
<div class="row"><label><span id="username-label">이메일 또는 ID</span><input name="user" autocomplete="username" required></label>
<label>비밀번호<input type="password" name="password" autocomplete="current-password" required></label></div>
<fieldset id="sso">
<details><summary>SSO 로그인 주소 설정</summary>
<label>SSO 로그인 URL <span>(선택)</span><input type="url" name="loginUrl" placeholder="SAP 주소에서 자동 설정"></label></details>
</fieldset>
</fieldset>
<div class="actions">
<button id="check">로그인 및 연결 확인</button><button id="save" disabled type="button">연결 저장</button>
<button id="cancel" type="button">취소</button>
</div>
</form><p id="status" role="status" aria-live="polite"></p>
</section>
</main></body></html>`;

export const connectStyle = `
:root { color-scheme: light; font: 16px system-ui, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif; color: #14243b; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; min-height: 100vh; background: radial-gradient(ellipse at 30% 0%, #deebfb, transparent 46%), #f4f7fc; }
main { max-width: 44rem; margin: 0 auto; padding: clamp(2rem, 7vw, 5rem) 1rem 3rem; }
header { padding: 0 .2rem 1.6rem; }
h1 { font-size: clamp(1.65rem, 5vw, 2.3rem); margin: 0; letter-spacing: -.045em; }
.card { background: #fff; border: 1px solid #dce5f1; box-shadow: 0 16px 48px #1d396419; border-radius: 1.35rem; padding: clamp(1rem, 4.5vw, 2rem); }
fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
h2 { font-size: 1.04rem; margin: 1.45rem 0 .85rem; padding-top: 1.2rem; border-top: 1px solid #e5ebf3; }
label { display: block; font-size: .88rem; font-weight: 650; margin: 0 0 .85rem; }
legend { padding: 0; font-size: .88rem; font-weight: 650; }
#kinds { margin-bottom: .9rem; }
.segments { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .22rem; padding: .22rem; margin-top: .38rem; border: 1px solid #d6e0ee; border-radius: .72rem; background: #edf3fa; }
.segments label { position: relative; margin: 0; cursor: pointer; }
.segments input { position: absolute; inset: 0; height: 100%; margin: 0; opacity: 0; cursor: inherit; }
.segments label span { display: grid; place-items: center; min-height: 2.55rem; padding: .45rem .25rem; color: #36577c; font-weight: 650; text-align: center; border: 1px solid transparent; border-radius: .5rem; }
.segments input:checked + span { background: #fff; border-color: #c6d6e9; color: #173c68; box-shadow: 0 1px 3px #233e6222; }
.segments input:focus-visible + span { outline: 3px solid #3677bc; outline-offset: 1px; }
.segments input:disabled + span { opacity: .65; cursor: default; }
label span:not(#username-label) { font-weight: 400; color: #52677f; }
input, select { display: block; margin-top: .38rem; padding: .69rem .8rem; width: 100%; min-height: 2.7rem; border: 1px solid #c7d4e4; border-radius: .56rem; font: inherit; font-weight: 450; background: #fbfdff; color: inherit; }
input::placeholder { color: #667990; }
.row { display: grid; gap: 0 .85rem; grid-template-columns: repeat(2, minmax(0, 1fr)); }
summary { cursor: pointer; color: #36577c; font-size: .88rem; }
details label { margin-top: .8rem; }
.actions { display: flex; flex-wrap: wrap; gap: .6rem; margin-top: 1.45rem; }
button { padding: .7rem .95rem; border-radius: .55rem; border: 1px solid #c7d4e4; background: #fff; color: #214569; font: inherit; font-weight: 650; cursor: pointer; }
button:hover:not(:disabled) { border-color: #4473a7; }
#check { background: #214e83; border-color: #214e83; color: #fff; }
#check:hover:not(:disabled) { background: #173c68; }
button:disabled { color: #52677f; background: #eaf0f7 !important; border-color: #e0e7f0 !important; cursor: default; }
:focus-visible { outline: 3px solid #3677bc; outline-offset: 2px; }
#profiles { list-style: none; margin: 0; padding: 0; display: grid; gap: .6rem; }
#profiles li { display: flex; align-items: center; justify-content: space-between; gap: .7rem; padding: .7rem .8rem; background: #f5f8fd; border: 1px solid #e4ebf5; border-radius: .65rem; }
#profiles li div { min-width: 0; overflow-wrap: anywhere; }
#saved h2 { border: 0; margin-top: 0; padding-top: 0; }
.form-heading { display: flex; align-items: center; justify-content: space-between; gap: .75rem; margin: 1.45rem 0 .85rem; padding-top: 1.15rem; border-top: 1px solid #e5ebf3; }
#saved[hidden] + .form-heading { margin-top: 0; padding-top: 0; border: 0; }
.form-heading h2 { padding: 0; margin: 0; border: 0; overflow-wrap: anywhere; }
.form-heading button, .profile-actions button { font-size: .8rem; }
.profile-actions { display: flex; gap: .35rem; flex-shrink: 0; }
#profiles p { margin: .25rem 0 0; color: #52677f; font-size: .79rem; }
#profiles button { flex-shrink: 0; font-size: .8rem; }
#status { margin: 1rem 0 0; padding: .7rem .9rem; border-radius: .55rem; background: #edf4fd; font-size: .9rem; }
#status:empty { margin: 0; padding: 0; }
#status[data-tone=success] { background: #e9f6ef; color: #175435; }
#status[data-tone=error] { background: #fcecee; color: #8a2234; }
@media(max-width: 30rem) { .row { grid-template-columns: 1fr; } .actions #check { width: 100%; } #profiles li { flex-wrap: wrap; } }
`;
