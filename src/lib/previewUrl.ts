// The Fiori elements preview of a service binding — the page Eclipse ADT opens with "Preview…".
// Eclipse builds it on the client: the service's fields joined with "##" (navigation joined with "@@"),
// every character shifted by 20, under /sap/bc/adt/businessservices/odata{v2|v4}/feap. The page is served by
// the system itself, so it opens on the system's own address (the same one ADT talks to).

const shift = (text: string) => [...text].map(c => String.fromCharCode(c.charCodeAt(0) + 20)).join('');
const attr = (xml: string, name: string) => new RegExp(`${name.replace(':', ':')}="([^"]*)"`).exec(xml)?.[1] ?? '';
const unescapeXml = (text: string) => text.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export type BindingInfo = { name: string; odataVersion: 'V2' | 'V4' | ''; published: boolean; services: Array<{ name: string; version: string; serviceDefinition: string }> };

/** /sap/bc/adt/businessservices/bindings/<name> → what the preview needs. */
export function parseBinding(xml: string): BindingInfo {
  const services: BindingInfo['services'] = [];
  for (const block of xml.match(/<srvb:services\b[\s\S]*?<\/srvb:services>/g) || []) {
    const name = attr(block, 'srvb:name');
    for (const content of block.match(/<srvb:content\b[\s\S]*?<\/srvb:content>/g) || []) {
      services.push({ name, version: attr(content, 'srvb:version'), serviceDefinition: /<srvb:serviceDefinition\b[^>]*adtcore:name="([^"]*)"/.exec(content)?.[1] ?? '' });
    }
  }
  const binding = /<srvb:binding\b[^>]*>/.exec(xml)?.[0] ?? '';
  const version = attr(binding, 'srvb:version').toUpperCase();
  return { name: attr(xml, 'adtcore:name'), odataVersion: version === 'V2' || version === 'V4' ? version : '', published: attr(xml, 'srvb:published') === 'true', services };
}

export type ServiceEntity = { name: string; isRoot: boolean; navigation: Array<{ name: string; target: string }> };
export type ServiceDetails = { groupName: string; serviceId: string; serviceVersion: string; serviceUrl: string; entities: ServiceEntity[] };

/** /sap/bc/adt/businessservices/odatav4/<binding>?servicename&serviceversion&srvdname → the service and its entity sets. */
export function parseV4Details(xml: string): ServiceDetails {
  const service = /<odatav4:services\b[^>]*>/.exec(xml)?.[0] ?? '';
  const entities: ServiceEntity[] = [];
  for (const match of xml.matchAll(/<serviceInfo:collection\b([^>]*?)(\/>|>([\s\S]*?)<\/serviceInfo:collection>)/g)) {
    const navigation = [...(match[3] || '').matchAll(/<serviceInfo:navigation\b[^>]*>/g)].map(nav => ({ name: attr(nav[0], 'serviceInfo:name'), target: attr(nav[0], 'serviceInfo:target') }));
    entities.push({ name: attr(match[1], 'serviceInfo:name'), isRoot: attr(match[1], 'serviceInfo:isRoot') === 'true', navigation });
  }
  return { groupName: attr(/<odatav4:serviceGroup\b[^>]*>/.exec(xml)?.[0] ?? '', 'adtcore:name'), serviceId: attr(service, 'odatav4:serviceId'),
    serviceVersion: attr(service, 'odatav4:serviceVersion'), serviceUrl: unescapeXml(attr(service, 'odatav4:serviceUrl')), entities };
}

/** Which entity set the list page opens: the one asked for, else the root, else the first. */
export function pickEntity(entities: ServiceEntity[], wanted?: string): ServiceEntity | undefined {
  if (wanted) return entities.find(entity => entity.name.toLowerCase() === wanted.toLowerCase());
  return entities.find(entity => entity.isRoot) ?? entities[0];
}

/** The preview page of an OData V4 binding, on `systemUrl` (e.g. https://my000000-api.s4hana.cloud.sap). */
export function v4PreviewUrl(systemUrl: string, details: ServiceDetails, entity: ServiceEntity, language = 'EN'): string {
  const names = entity.navigation.map(nav => nav.name).join('@@');
  const targets = entity.navigation.map(nav => nav.target).join('@@');
  const params = [details.serviceUrl, entity.name, names, targets, details.serviceId.toUpperCase(), details.serviceVersion, details.groupName].join('##');
  const base = systemUrl.replace(/\/+$/, '');
  return `${base}/sap/bc/adt/businessservices/odatav4/feap/${encodeURIComponent(shift(params))}/flp.html?sap-ui-language=${encodeURIComponent(language)}&sap-ui-xx-viewCache=false`;
}

export type V2Service = { serviceId: string; serviceInformation: { name: string; version: string; collection: Array<{ name: string; navigation?: Array<{ name: string; target: string }> }> } };

/** The preview page of an OData V2 binding, on `systemUrl`. Built like ADT (and abap-adt-api) but from the system's
 * own address: on S/4HANA Cloud the binding details carry no service url, which made the library throw. */
export function v2PreviewUrl(systemUrl: string, service: V2Service, collectionName: string): string | undefined {
  const { serviceId, serviceInformation: { collection, name, version } } = service;
  const entity = (collection || []).find(row => row.name === collectionName);
  if (!entity) return undefined;
  const navigation = entity.navigation || [];
  const params = [serviceId, entity.name, navigation.map(nav => nav.name).join('@@'), navigation.map(nav => nav.target).join('@@'), `${String(name).slice(0, 28)}_VAN`, version].join('##');
  return `${systemUrl.replace(/\/+$/, '')}/sap/bc/adt/businessservices/odatav2/feap?feapParams=${encodeURIComponent(shift(params))}`;
}

/** Where a person opens the preview in a browser. A system signed in with browser SSO (S/4HANA Cloud) serves its
 * pages on the login host (myXXXX.s4hana.cloud.sap); the API host (myXXXX-api…) only takes technical users and
 * shows a bare user/password prompt that a business user cannot pass. Basic and OAuth logins keep the system URL. */
export function browserBase(systemUrl: string, env: { SAP_AUTH_MODE?: string; SAP_LOGIN_URL?: string }): string {
  const mode = String(env.SAP_AUTH_MODE || '').toLowerCase();
  if (mode === 'browser_sso' && env.SAP_LOGIN_URL) {
    try { const login = new URL(env.SAP_LOGIN_URL); if (login.protocol === 'https:') return login.origin; } catch { /* keep the system URL */ }
  }
  return systemUrl.replace(/\/+$/, '');
}
