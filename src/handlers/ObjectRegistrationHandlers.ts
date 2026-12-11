import { McpError, ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import { BaseHandler } from './BaseHandler';
import type { ToolDefinition } from '../types/tools';

export class ObjectRegistrationHandlers extends BaseHandler {
  getTools(): ToolDefinition[] {
    return [
      {
        name: 'objectRegistrationInfo',
        description: 'Get registration information for an ABAP object',
        inputSchema: {
          type: 'object',
          properties: {
            objectUrl: { type: 'string' }
          },
          required: ['objectUrl']
        }
      },
      {
        name: 'validateNewObject',
        description: 'Validate parameters for a new ABAP object',
        inputSchema: {
          type: 'object',
          properties: {
            options: { type: 'string' }
          },
          required: ['options']
        }
      },
      {
        name: 'createObject',
        description: 'Create a new ABAP object',
        inputSchema: {
          type: 'object',
          properties: {
            objtype: { type: 'string' },
            name: { type: 'string' },
            parentName: { type: 'string' },
            description: { type: 'string' },
            parentPath: { type: 'string' },
            responsible: { type: 'string', optional: true },
            transport: { type: 'string', optional: true },
            service: {
              type: 'string',
              description: 'Service definition name (required for SRVB/SVB)'
            },
            bindingVersion: {
              type: 'string',
              description: 'Service binding version. AUTO prefers V4 and falls back to V2 when V4 is unsupported.'
            },
            category: {
              type: 'string',
              description: 'SAP binding category override. When omitted, Web API is selected (V4=1, V2=0).'
            }
          },
          required: ['objtype', 'name', 'parentName', 'description', 'parentPath']
        }
      }
    ];
  }

  async handle(toolName: string, args: any): Promise<any> {
    switch (toolName) {
      case 'objectRegistrationInfo':
        return this.handleObjectRegistrationInfo(args);
      case 'validateNewObject':
        return this.handleValidateNewObject(args);
      case 'createObject':
        return this.handleCreateObject(args);
      default:
        throw new McpError(ErrorCode.MethodNotFound, `Unknown object registration tool: ${toolName}`);
    }
  }

  async handleObjectRegistrationInfo(args: any): Promise<any> {
    const startTime = performance.now();
    try {
      const info = await this.adtclient.objectRegistrationInfo(args.objectUrl);
      this.trackRequest(startTime, true);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            status: 'success',
            info
          })
        }]
      };
    } catch (error: any) {
      this.trackRequest(startTime, false);
      throw new McpError(
        ErrorCode.InternalError,
        `Failed to get registration info: ${error.message || 'Unknown error'}`
      );
    }
  }

  async handleValidateNewObject(args: any): Promise<any> {
    const startTime = performance.now();
    try {
      const result = await this.adtclient.validateNewObject(args.options);
      this.trackRequest(startTime, true);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            status: 'success',
            result
          })
        }]
      };
    } catch (error: any) {
      this.trackRequest(startTime, false);
      throw new McpError(
        ErrorCode.InternalError,
        `Failed to validate new object: ${error.message || 'Unknown error'}`
      );
    }
  }

  async handleCreateObject(args: any): Promise<any> {
    const startTime = performance.now();
    try {
      const language = process.env.SAP_LANGUAGE ?? 'EN';
      const common = {
        objtype: args.objtype,
        name: args.name,
        parentName: args.parentName,
        description: args.description,
        parentPath: args.parentPath,
        responsible: args.responsible ?? '',
        transport: args.transport ?? '',
        language,
        masterLanguage: language
      };
      const result = args.objtype === 'SRVB/SVB'
        ? await this.createServiceBinding(common, args)
        : await this.adtclient.createObject(common as any);
      this.trackRequest(startTime, true);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            status: 'success',
            result
          })
        }]
      };
    } catch (error: any) {
      this.trackRequest(startTime, false);
      throw new McpError(
        ErrorCode.InternalError,
        `Failed to create object: ${error.message || 'Unknown error'}`
      );
    }
  }

  private async createServiceBinding(common: any, args: any): Promise<{ bindingVersion: 'V4' | 'V2' }> {
    if (!args.service) {
      throw new Error('service is required when objtype is SRVB/SVB');
    }

    const requested = args.bindingVersion ?? 'AUTO';
    if (!['AUTO', 'V4', 'V2'].includes(requested)) {
      throw new Error('bindingVersion must be AUTO, V4, or V2');
    }
    if (args.category !== undefined && !['0', '1'].includes(args.category)) {
      throw new Error('category must be 0 (Web API) or 1 (UI)');
    }
    let bindingVersion: 'V4' | 'V2';
    if (requested === 'V2') {
      bindingVersion = 'V2';
    } else if (requested === 'V4') {
      await this.validateServiceBinding(common, args, 'V4');
      bindingVersion = 'V4';
    } else {
      try {
        await this.validateServiceBinding(common, args, 'V4');
        bindingVersion = 'V4';
      } catch (error: any) {
        this.logger.info('OData V4 service binding is unavailable; falling back to V2', {
          reason: error?.message ?? String(error)
        });
        await this.validateServiceBinding(common, args, 'V2');
        bindingVersion = 'V2';
      }
    }
    // SAP uses opposite category identifiers for V4 and V2 Web API bindings.
    // The backend derives the release contract (C2 for a V4 Web API) from it.
    const category = args.category ?? (bindingVersion === 'V4' ? '1' : '0');

    const escapeXml = (value: unknown) => String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
    const responsible = (common.responsible || this.adtclient.username).toUpperCase();
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<srvb:serviceBinding xmlns:srvb="http://www.sap.com/adt/ddic/ServiceBindings"
  xmlns:adtcore="http://www.sap.com/adt/core"
  adtcore:description="${escapeXml(common.description)}"
  adtcore:name="${escapeXml(common.name)}" adtcore:type="SRVB/SVB"
  adtcore:language="${escapeXml(common.language)}" adtcore:masterLanguage="${escapeXml(common.masterLanguage)}"
  adtcore:responsible="${escapeXml(responsible)}">
  <adtcore:packageRef adtcore:name="${escapeXml(common.parentName)}"/>
  <srvb:services srvb:name="${escapeXml(common.name)}">
    <srvb:content srvb:version="0001">
      <srvb:serviceDefinition adtcore:name="${escapeXml(args.service)}"/>
    </srvb:content>
  </srvb:services>
  <srvb:binding srvb:category="${escapeXml(category)}" srvb:type="ODATA" srvb:version="${bindingVersion}">
    <srvb:implementation adtcore:name=""/>
  </srvb:binding>
</srvb:serviceBinding>`;
    const qs = common.transport ? { corrNr: common.transport } : {};
    await this.adtclient.httpClient.request('/sap/bc/adt/businessservices/bindings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/*' },
      body,
      qs
    });
    return { bindingVersion };
  }

  private async validateServiceBinding(common: any, args: any, version: 'V4' | 'V2'): Promise<void> {
    await this.adtclient.validateNewObject({
      objname: common.name,
      description: common.description,
      objtype: 'SRVB/SVB',
      serviceBindingVersion: `ODATA\\${version}`,
      serviceDefinition: args.service,
      package: common.parentName
    } as any);
  }
}
