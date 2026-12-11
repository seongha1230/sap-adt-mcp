// node --test packages/sap-adt-mcp/test/preview-url.test.mjs  (after building the MCP)
import test from 'node:test';
import assert from 'node:assert/strict';
import { browserBase, parseBinding, parseV4Details, pickEntity, v2PreviewUrl, v4PreviewUrl } from '../.tsc/lib/previewUrl.js';

const bindingXml = `<?xml version="1.0" encoding="utf-8"?><srvb:serviceBinding srvb:published="true" adtcore:name="ZUI_FLIGHT_O4" xmlns:srvb="http://www.sap.com/adt/ddic/ServiceBindings" xmlns:adtcore="http://www.sap.com/adt/core"><srvb:services srvb:name="ZUI_FLIGHT_O4"><srvb:content srvb:version="0001" srvb:releaseState="NOT_RELEASED"><srvb:serviceDefinition adtcore:uri="/sap/bc/adt/ddic/srvd/sources/zui_flight" adtcore:type="SRVD/SRV" adtcore:name="ZUI_FLIGHT"/></srvb:content></srvb:services><srvb:binding srvb:type="ODATA" srvb:version="V4" srvb:category="0"><srvb:implementation adtcore:name="ZUI_FLIGHT_O4"/></srvb:binding></srvb:serviceBinding>`;
const detailsXml = `<?xml version="1.0" encoding="utf-8"?><odatav4:serviceGroup odatav4:published="true" adtcore:name="ZUI_FLIGHT_O4" xmlns:odatav4="http://www.sap.com/categories/odatav4" xmlns:adtcore="http://www.sap.com/adt/core"><odatav4:services odatav4:repositoryId="SRVD" odatav4:serviceId="zui_flight_o4" odatav4:serviceVersion="0001" odatav4:serviceUrl="/sap/opu/odata4/sap/zui_flight_o4/srvd/sap/zui_flight_o4/0001/" odatav4:created="true"><serviceInfo:serviceInformation serviceInfo:name="ZUI_FLIGHT_O4" serviceInfo:version="0001" xmlns:serviceInfo="http://www.sap.com/categories/serviceinformation"><serviceInfo:collection serviceInfo:name="Carrier" serviceInfo:isRoot="false"/><serviceInfo:collection serviceInfo:name="Flight" serviceInfo:isRoot="true"><serviceInfo:navigation serviceInfo:name="_Bookings" serviceInfo:target="Booking"/></serviceInfo:collection></serviceInfo:serviceInformation></odatav4:services></odatav4:serviceGroup>`;
const unshift = text => [...text].map(c => String.fromCharCode(c.charCodeAt(0) - 20)).join('');

test('reads the binding: OData version, published, service and its definition', () => {
  assert.deepEqual(parseBinding(bindingXml), { name: 'ZUI_FLIGHT_O4', odataVersion: 'V4', published: true, services: [{ name: 'ZUI_FLIGHT_O4', version: '0001', serviceDefinition: 'ZUI_FLIGHT' }] });
});

test('builds the V4 preview page the way ADT does', () => {
  const details = parseV4Details(detailsXml);
  assert.deepEqual(details.entities.map(e => e.name), ['Carrier', 'Flight']);
  const root = pickEntity(details.entities);
  assert.equal(root.name, 'Flight', 'the root entity set by default');
  assert.equal(pickEntity(details.entities, 'carrier').name, 'Carrier');
  assert.equal(pickEntity(details.entities, 'Nope'), undefined);
  const url = new URL(v4PreviewUrl('https://my000000-api.s4hana.cloud.sap/', details, root));
  assert.equal(url.origin, 'https://my000000-api.s4hana.cloud.sap');
  const [, params] = /^\/sap\/bc\/adt\/businessservices\/odatav4\/feap\/([^/]+)\/flp\.html$/.exec(url.pathname);
  assert.equal(unshift(decodeURIComponent(params)), '/sap/opu/odata4/sap/zui_flight_o4/srvd/sap/zui_flight_o4/0001/##Flight##_Bookings##Booking##ZUI_FLIGHT_O4##0001##ZUI_FLIGHT_O4');
  assert.equal(url.searchParams.get('sap-ui-language'), 'EN');
  assert.equal(url.searchParams.get('sap-ui-xx-viewCache'), 'false');
});

test('builds the V2 preview page without the service url (S/4HANA Cloud leaves it out)', () => {
  const service = { serviceId: 'ZSKY_UI_ROUTE_O2', serviceInformation: { name: 'ZSKY_UI_ROUTE_O2', version: '0001', url: undefined,
    collection: [{ name: 'Route', navigation: [{ name: 'to_Airline', target: 'Airline' }] }, { name: 'CityVH', navigation: [] }] } };
  const url = v2PreviewUrl('https://my000000-api.s4hana.cloud.sap/', service, 'Route');
  const [base, query] = url.split('?feapParams=');
  assert.equal(base, 'https://my000000-api.s4hana.cloud.sap/sap/bc/adt/businessservices/odatav2/feap');
  assert.equal(unshift(decodeURIComponent(query)), 'ZSKY_UI_ROUTE_O2##Route##to_Airline##Airline##ZSKY_UI_ROUTE_O2_VAN##0001');
  assert.equal(v2PreviewUrl('https://x', service, 'Nope'), undefined);
});

test('browser SSO systems open the preview on the login host, not the API host', () => {
  assert.equal(browserBase('https://my000000-api.s4hana.cloud.sap/', { SAP_AUTH_MODE: 'browser_sso', SAP_LOGIN_URL: 'https://my000000.s4hana.cloud.sap/ui' }), 'https://my000000.s4hana.cloud.sap');
  assert.equal(browserBase('https://10.0.0.1:44300', { SAP_AUTH_MODE: 'basic' }), 'https://10.0.0.1:44300');
  assert.equal(browserBase('https://my000000-api.s4hana.cloud.sap', { SAP_AUTH_MODE: 'browser_sso', SAP_LOGIN_URL: 'not a url' }), 'https://my000000-api.s4hana.cloud.sap');
});
