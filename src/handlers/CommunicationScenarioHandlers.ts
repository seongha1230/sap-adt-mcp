import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { BaseHandler } from './BaseHandler';
import type { ToolDefinition } from '../types/tools';
import { session_types } from 'abap-adt-api';

const xml = (value: unknown) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const errorDetail = (error: any): string => {
  const details = [error?.localizedMessage, error?.type, error?.namespace]
    .filter((value): value is string => typeof value === 'string' && value.length > 0);
  if (error?.properties && Object.keys(error.properties).length > 0) {
    details.push(JSON.stringify(error.properties));
  }
  const responseBody = error?.response?.body ?? error?.parent?.response?.body;
  if (typeof responseBody === 'string' && responseBody.trim()) details.push(responseBody.slice(0, 2000));
  return [error?.message ?? String(error), ...details].join(' | ');
};

export class CommunicationScenarioHandlers extends BaseHandler {
  getTools(): ToolDefinition[] {
    return [
      {
        name: 'createCommunicationScenario',
        description: 'Create an ADT Developer Extensibility communication scenario (SCO1)',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Communication scenario ID' },
            description: { type: 'string' },
            packageName: { type: 'string' },
            inboundServiceId: { type: 'string', description: 'SCO2 inbound service ID' },
            inboundServiceDescription: { type: 'string', optional: true },
            allowedInstances: { type: 'number', optional: true },
            basicAuth: { type: 'boolean', optional: true },
            x509Auth: { type: 'boolean', optional: true },
            oauth2Auth: { type: 'boolean', optional: true },
            transport: { type: 'string', optional: true }
          },
          required: ['name', 'description', 'packageName', 'inboundServiceId']
        }
      },
      {
        name: 'publishCommunicationScenario',
        description: 'Publish an ADT communication scenario (SCO1) locally',
        inputSchema: {
          type: 'object', properties: { name: { type: 'string' } }, required: ['name']
        }
      },
      {
        name: 'getCommunicationScenario',
        description: 'Read an ADT communication scenario (SCO1)',
        inputSchema: {
          type: 'object', properties: { name: { type: 'string' } }, required: ['name']
        }
      },
      {
        name: 'updateCommunicationScenario',
        description: 'Update an unpublished ADT communication scenario (SCO1)',
        inputSchema: {
          type: 'object', properties: {
            name: { type: 'string' },
            description: { type: 'string', optional: true },
            allowedInstances: { type: 'number', optional: true },
            basicAuth: { type: 'boolean', optional: true },
            x509Auth: { type: 'boolean', optional: true },
            oauth2Auth: { type: 'boolean', optional: true },
            transport: { type: 'string', optional: true },
            confirm: { type: 'boolean', description: 'Must be true because the object is modified' }
          }, required: ['name', 'confirm']
        }
      },
      {
        name: 'deleteCommunicationScenario',
        description: 'Delete an unpublished ADT communication scenario (SCO1)',
        inputSchema: {
          type: 'object', properties: {
            name: { type: 'string' }, transport: { type: 'string', optional: true },
            confirm: { type: 'boolean', description: 'Must be true to delete the object' }
          }, required: ['name', 'confirm']
        }
      },
      {
        name: 'getCommunicationInboundService',
        description: 'Read a generated communication inbound service (SCO2)',
        inputSchema: {
          type: 'object', properties: { name: { type: 'string' } }, required: ['name']
        }
      },
      {
        name: 'listCommunicationInboundServices',
        description: 'Search communication inbound services (SCO2)',
        inputSchema: {
          type: 'object', properties: {
            query: { type: 'string', description: 'Name pattern, for example *G4BA' },
            max: { type: 'number', optional: true }
          }, required: ['query']
        }
      }
    ];
  }

  async handle(toolName: string, args: any): Promise<any> {
    try {
      if (toolName === 'createCommunicationScenario') return await this.create(args);
      if (toolName === 'publishCommunicationScenario') return await this.publish(args);
      if (toolName === 'getCommunicationScenario') return await this.get(args);
      if (toolName === 'updateCommunicationScenario') return await this.update(args);
      if (toolName === 'deleteCommunicationScenario') return await this.delete(args);
      if (toolName === 'getCommunicationInboundService') return await this.getInboundService(args);
      if (toolName === 'listCommunicationInboundServices') return await this.listInboundServices(args);
      throw new McpError(ErrorCode.MethodNotFound, `Unknown communication scenario tool: ${toolName}`);
    } catch (error: any) {
      if (error instanceof McpError) throw error;
      throw new McpError(ErrorCode.InternalError, `${toolName} failed: ${errorDetail(error)}`);
    }
  }

  private path(name: string): string {
    return `/sap/bc/adt/aps/cloud/com/sco1/${encodeURIComponent(name.toLowerCase())}`;
  }

  private async create(args: any) {
    const language = process.env.SAP_LANGUAGE ?? 'EN';
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<sco1:sco1 xmlns:sco1="http://www.sap.com/com/sco1" xmlns:adtcore="http://www.sap.com/adt/core"
 adtcore:name="${xml(args.name)}" adtcore:type="SCO1" adtcore:description="${xml(args.description)}"
 adtcore:language="${xml(language)}" adtcore:masterLanguage="${xml(language)}">
 <adtcore:packageRef adtcore:name="${xml(args.packageName)}"/>
 <sco1:content>
  <sco1:publishIndicator>false</sco1:publishIndicator><sco1:abapLanguageVersion>5</sco1:abapLanguageVersion>
  <sco1:communicationScenarioID>${xml(args.name)}</sco1:communicationScenarioID>
  <sco1:communicationScenarioType>1</sco1:communicationScenarioType>
  <sco1:scopeDependent>false</sco1:scopeDependent><sco1:scopeStatus>3</sco1:scopeStatus>
  <sco1:containsInbound>true</sco1:containsInbound><sco1:containsOutbound>false</sco1:containsOutbound>
  <sco1:allowedInstances>${xml(args.allowedInstances ?? 1)}</sco1:allowedInstances>
  <sco1:badiClassDeploy/><sco1:badiClassRuntime/><sco1:allowCreateByKey>false</sco1:allowCreateByKey>
  <sco1:ibBasicAuth>${args.basicAuth !== false}</sco1:ibBasicAuth>
  <sco1:ibX509Auth>${args.x509Auth !== false}</sco1:ibX509Auth>
  <sco1:ibOAuth2Auth>${args.oauth2Auth === true}</sco1:ibOAuth2Auth>
  <sco1:ibTrustPseID>SSLC_CUSTOMER_DEFAULT</sco1:ibTrustPseID>
  <sco1:ibSignPseID/><sco1:ibEncryptPseID/><sco1:ibRoleID/><sco1:ibSapManagedUserName/>
  <sco1:dbmsUserRequired>false</sco1:dbmsUserRequired>
  <sco1:obNoneAuth>false</sco1:obNoneAuth><sco1:obBasicAuth>true</sco1:obBasicAuth>
  <sco1:obX509Auth>true</sco1:obX509Auth><sco1:obOAuth1Auth>false</sco1:obOAuth1Auth>
  <sco1:obOAuth2Auth>false</sco1:obOAuth2Auth><sco1:obTrustPseID>SSLC_CUSTOMER_DEFAULT</sco1:obTrustPseID>
  <sco1:obSignPseID/><sco1:obEncryptPseID/><sco1:obAuthPseID>SSLC_CUSTOMER_DEFAULT</sco1:obAuthPseID>
  <sco1:obOAuth2MultiConfig>false</sco1:obOAuth2MultiConfig>
  <sco1:obOAuth2ClientProfile>SAP_APS_COM_A4C_CSCN_SCP</sco1:obOAuth2ClientProfile>
  <sco1:obOAuth2GrantType>0</sco1:obOAuth2GrantType><sco1:obOAuth2TargetPath/><sco1:rootProperties/>
  <sco1:inboundServices><sco1:inboundService>
   <sco1:inboundID>0001</sco1:inboundID><sco1:ibsID>${xml(args.inboundServiceId)}</sco1:ibsID>
   <sco1:ibsType>G4BA</sco1:ibsType><sco1:ibsTypeText>OData V4</sco1:ibsTypeText>
   <sco1:text>${xml(args.inboundServiceDescription ?? args.inboundServiceId)}</sco1:text>
   <sco1:isHidden>false</sco1:isHidden><sco1:triggerImmediately>false</sco1:triggerImmediately>
   <sco1:srvcType>HT</sco1:srvcType><sco1:srvcName/>
  </sco1:inboundService></sco1:inboundServices>
  <sco1:inboundServiceProperties/><sco1:outboundServices/><sco1:outboundServiceProperties/>
  <commonAuthorization:auths xmlns:commonAuthorization="http://www.sap.com/aps/common/authorization"/>
  <sco1:publishStatus>n</sco1:publishStatus>
 </sco1:content>
</sco1:sco1>`;
    await this.adtclient.httpClient.request('/sap/bc/adt/aps/cloud/com/sco1', {
      method: 'POST', headers: { 'Content-Type': 'application/*' }, body,
      qs: args.transport ? { corrNr: args.transport } : {}
    });
    return { content: [{ type: 'text', text: JSON.stringify({ status: 'success', name: args.name, objectType: 'SCO1' }) }] };
  }

  private async publish(args: any) {
    const previousState = this.adtclient.stateful;
    // SAP ADT 3.60 PublishingService uses a stateless resource, no request
    // body, and passes the SCO1 name as communicationScenarioID.
    this.adtclient.stateful = session_types.stateless;
    try {
      const response = await this.adtclient.httpClient.request('/sap/bc/adt/aps/cloud/com/sco1/$publish', {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.sap.adt.com.publishing+xml',
          'Content-Type': 'application/vnd.sap.adt.com.publishing+xml'
        },
        qs: { communicationScenarioID: args.name }
      });
      return { content: [{ type: 'text', text: JSON.stringify({
        status: 'success', published: true, response: response.body
      }) }] };
    } finally {
      this.adtclient.stateful = previousState;
    }
  }

  private async get(args: any) {
    const response = await this.adtclient.httpClient.request(this.path(args.name), {
      method: 'GET', headers: { Accept: 'application/*' }
    });
    return { content: [{ type: 'text', text: JSON.stringify({ status: 'success', source: response.body }) }] };
  }

  private replaceAttribute(source: string, attribute: string, value: unknown): string {
    const escaped = xml(value);
    const pattern = new RegExp(`(${attribute}=")[^"]*(")`, 'i');
    if (!pattern.test(source)) throw new Error(`Attribute ${attribute} was not found`);
    return source.replace(pattern, `$1${escaped}$2`);
  }

  private replaceElement(source: string, element: string, value: unknown): string {
    const pattern = new RegExp(`(<${element}>)[\\s\\S]*?(<\\/${element}>)`, 'i');
    if (!pattern.test(source)) throw new Error(`Element ${element} was not found`);
    return source.replace(pattern, `$1${xml(value)}$2`);
  }

  private async update(args: any) {
    if (args.confirm !== true) throw new Error('confirm=true is required to update a communication scenario');
    const objectPath = this.path(args.name);
    const current = await this.adtclient.httpClient.request(objectPath, {
      method: 'GET', headers: { Accept: 'application/*' }
    });
    let body = String(current.body ?? '');
    if (args.description !== undefined) body = this.replaceAttribute(body, 'adtcore:description', args.description);
    if (args.allowedInstances !== undefined) body = this.replaceElement(body, 'sco1:allowedInstances', args.allowedInstances);
    if (args.basicAuth !== undefined) body = this.replaceElement(body, 'sco1:ibBasicAuth', args.basicAuth);
    if (args.x509Auth !== undefined) body = this.replaceElement(body, 'sco1:ibX509Auth', args.x509Auth);
    if (args.oauth2Auth !== undefined) body = this.replaceElement(body, 'sco1:ibOAuth2Auth', args.oauth2Auth);
    if ([args.description, args.allowedInstances, args.basicAuth, args.x509Auth, args.oauth2Auth].every(v => v === undefined)) {
      throw new Error('No changes supplied');
    }
    this.adtclient.stateful = session_types.stateful;
    const lock = await this.adtclient.lock(objectPath);
    try {
      await this.adtclient.httpClient.request(objectPath, {
        method: 'PUT', headers: { 'Content-Type': 'application/*' }, body,
        qs: { lockHandle: lock.LOCK_HANDLE, ...(args.transport ? { corrNr: args.transport } : {}) }
      });
    } finally {
      await this.adtclient.unLock(objectPath, lock.LOCK_HANDLE);
    }
    return { content: [{ type: 'text', text: JSON.stringify({ status: 'success', updated: true, name: args.name }) }] };
  }

  private async delete(args: any) {
    if (args.confirm !== true) throw new Error('confirm=true is required to delete a communication scenario');
    const objectPath = this.path(args.name);
    this.adtclient.stateful = session_types.stateless;
    const checkBody = `<?xml version="1.0" encoding="UTF-8"?><del:checkRequest xmlns:adtcore="http://www.sap.com/adt/core" xmlns:del="http://www.sap.com/adt/deletion"><del:object adtcore:uri="${xml(objectPath)}"/></del:checkRequest>`;
    const check = await this.adtclient.httpClient.request('/sap/bc/adt/deletion/check', {
      method: 'POST', headers: {
        'Content-Type': 'application/vnd.sap.adt.deletion.check.request.v1+xml',
        Accept: 'application/vnd.sap.adt.deletion.check.response.v1+xml',
        'sap-language': process.env.SAP_DELETION_LANGUAGE ?? 'EN'
      }, body: checkBody
    });
    const checkResult = String(check.body ?? '');
    if (!/del:isDeletable="true"/i.test(checkResult)) {
      throw new Error(checkResult.match(/<del:text>([\s\S]*?)<\/del:text>/i)?.[1] || 'Scenario is not deletable');
    }
    const deleteBody = `<?xml version="1.0" encoding="UTF-8"?><del:deletionRequest xmlns:adtcore="http://www.sap.com/adt/core" xmlns:del="http://www.sap.com/adt/deletion"><del:object adtcore:uri="${xml(objectPath)}"><del:transportNumber>${xml(args.transport ?? '')}</del:transportNumber></del:object></del:deletionRequest>`;
    const response = await this.adtclient.httpClient.request('/sap/bc/adt/deletion/delete', {
      method: 'POST', headers: {
        'Content-Type': 'application/vnd.sap.adt.deletion.request.v1+xml',
        Accept: 'application/vnd.sap.adt.deletion.response.v1+xml',
        'sap-language': process.env.SAP_DELETION_LANGUAGE ?? 'EN'
      }, body: deleteBody
    });
    const result = String(response.body ?? '');
    if (!/del:isDeleted="true"/i.test(result)) {
      throw new Error(result.match(/<del:text>([\s\S]*?)<\/del:text>/i)?.[1] || 'Scenario deletion failed');
    }
    return { content: [{ type: 'text', text: JSON.stringify({ status: 'success', deleted: true, name: args.name }) }] };
  }

  private async getInboundService(args: any) {
    const path = `/sap/bc/adt/aps/cloud/com/sco2/${encodeURIComponent(args.name.toLowerCase())}`;
    const response = await this.adtclient.httpClient.request(path, {
      method: 'GET', headers: { Accept: 'application/*' }
    });
    return { content: [{ type: 'text', text: JSON.stringify({
      status: 'success', objectType: 'SCO2', source: response.body
    }) }] };
  }

  private async listInboundServices(args: any) {
    const results = await this.adtclient.searchObject(args.query, 'SCO2', args.max ?? 100);
    return { content: [{ type: 'text', text: JSON.stringify({
      status: 'success', objectType: 'SCO2', results
    }) }] };
  }
}
