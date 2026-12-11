import { McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { BaseHandler } from './BaseHandler';
import type { ToolDefinition } from '../types/tools';
import { session_types } from 'abap-adt-api';

const escapeXml = (value: unknown): string => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

export class HttpServiceHandlers extends BaseHandler {
  getTools(): ToolDefinition[] {
    return [{
      name: 'createHttpService',
      description: 'Create and activate an IF_HTTP_SERVICE_EXTENSION handler class, then create and activate its ABAP HTTP Service. Existing classes are never overwritten.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'HTTP Service object name, for example ZHTTP_HELLO' },
          packageName: { type: 'string', description: 'ABAP package containing the HTTP Service' },
          description: { type: 'string', description: 'Short description' },
          handlerClass: { type: 'string', description: 'New ABAP handler class name. Creation fails if it already exists.' },
          handlerSource: {
            type: 'string',
            description: 'Optional complete ABAP class source. When omitted, a minimal text response handler is generated.'
          },
          responseText: {
            type: 'string',
            description: 'Response text used by the generated handler source; ignored when handlerSource is supplied.'
          },
          initializeHandlerClass: {
            type: 'boolean',
            description: 'Set false to leave SAP\'s automatically generated handler class untouched; defaults to true.'
          },
          responsible: { type: 'string', description: 'Optional responsible SAP user; defaults to the logged-in user' },
          transport: { type: 'string', description: 'Optional transport request number' }
        },
        required: ['name', 'packageName', 'description', 'handlerClass']
      }
    }, {
      name: 'getHttpService',
      description: 'Read an ABAP HTTP Service and optionally its handler class source',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'HTTP Service object name' },
          includeHandlerSource: { type: 'boolean', description: 'Also retrieve the linked handler class source' }
        },
        required: ['name']
      }
    }, {
      name: 'updateHttpService',
      description: 'Update and activate an ABAP HTTP Service and/or its handler source. Requires confirm=true.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Existing HTTP Service object name' },
          description: { type: 'string', description: 'Optional new short description' },
          handlerClass: { type: 'string', description: 'Optional existing replacement handler class' },
          handlerSource: { type: 'string', description: 'Optional complete source for the selected/current handler class' },
          responseText: { type: 'string', description: 'Generate a minimal handler using this response text' },
          transport: { type: 'string', description: 'Optional transport request number' },
          confirm: { type: 'boolean', description: 'Must be true because existing SAP objects are modified' }
        },
        required: ['name', 'confirm']
      }
    }, {
      name: 'deleteHttpService',
      description: 'Delete the generated SCO2 Inbound Service first, then the ABAP HTTP Service. SAP removes the internal *_HTTP_IBS object automatically. Handler deletion is separate and requires an additional confirmation.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'HTTP Service object name' },
          transport: { type: 'string', description: 'Optional transport request number' },
          confirm: { type: 'boolean', description: 'Must be true to delete the HTTP Service' },
          deleteHandlerClass: { type: 'boolean', description: 'Also delete the linked handler class; defaults to false' },
          confirmDeleteHandler: { type: 'boolean', description: 'Must be true when deleteHandlerClass=true' }
        },
        required: ['name', 'confirm']
      }
    }];
  }

  async handle(toolName: string, args: any): Promise<any> {
    switch (toolName) {
      case 'createHttpService': return this.createHttpService(args);
      case 'getHttpService': return this.getHttpService(args);
      case 'updateHttpService': return this.updateHttpService(args);
      case 'deleteHttpService': return this.deleteHttpService(args);
      default: throw new McpError(ErrorCode.MethodNotFound, `Unknown HTTP Service tool: ${toolName}`);
    }
  }

  private async createHttpService(args: any): Promise<any> {
    const startTime = performance.now();
    const completedSteps: string[] = [];
    let lockedClassUrl: string | undefined;
    let lockHandle: string | undefined;
    try {
      const name = this.requiredUppercase(args.name, 'name');
      const packageName = this.requiredUppercase(args.packageName, 'packageName');
      const handlerClass = this.requiredUppercase(args.handlerClass, 'handlerClass');
      const description = String(args.description ?? '').trim();
      if (!description) throw new Error('description is required');

      const language = process.env.SAP_LANGUAGE ?? 'EN';
      // Resolve browser SSO before composing repository metadata. The login
      // preflight replaces the configured login name with SAP's actual user.
      if (typeof (this.adtclient as any).login === 'function') await (this.adtclient as any).login();
      const responsible = String(args.responsible ?? this.adtclient.username).toUpperCase();
      const masterSystem = String(args.masterSystem ?? process.env.SAP_SYSTEM_ID ?? '').toUpperCase();
      if (!masterSystem) throw new Error('SAP_SYSTEM_ID (for example Z5U) is required to create an HTTP Service');
      const transport = args.transport ? String(args.transport).toUpperCase() : '';
      const classUrl = `/sap/bc/adt/oo/classes/${encodeURIComponent(handlerClass.toLowerCase())}`;
      const classSourceUrl = `${classUrl}/source/main`;
      const objectUrl = `/sap/bc/adt/ucon/httpservices/${encodeURIComponent(name.toLowerCase())}`;
      const handlerSource = args.handlerSource
        ? String(args.handlerSource)
        : this.defaultHandlerSource(handlerClass, args.responseText ?? `Hello from ${name}`);

      // Match Eclipse's ObjectWizard model. The wizard only supplies the
      // linked handler class; SAP generates the HTTP/header/text identifiers,
      // versions and repository directory records (including CONDAT). Sending
      // those server-owned fields during creation can leave a visible but
      // incomplete HTTP object which cannot later be deleted.
      const body = `<?xml version="1.0" encoding="UTF-8"?>
<http:abap xmlns:http="http://www.sap.com/uc_object_type_group/http/abapxml"
  xmlns:adtcore="http://www.sap.com/adt/core"
  http:handler_servicehandler="${escapeXml(handlerClass)}"
  adtcore:name="${escapeXml(name)}" adtcore:type="HTTP"
  adtcore:description="${escapeXml(description)}"
  adtcore:responsible="${escapeXml(responsible)}"
  adtcore:language="${escapeXml(language)}"
  adtcore:masterLanguage="${escapeXml(language)}"
  adtcore:masterSystem="${escapeXml(masterSystem)}">
  <adtcore:packageRef adtcore:name="${escapeXml(packageName)}"/>
</http:abap>`;

      // Eclipse's HTTP ObjectWizard performs the object-specific validation
      // before writing the semantic resource. The extra class/package
      // parameters are required for SAP to prepare the linked repository
      // objects (handler, SCO2/SIA6, CONDAT/LSM) consistently.
      await this.adtclient.httpClient.request('/sap/bc/adt/ucon/httpservices/validation', {
        method: 'POST',
        qs: {
          objtype: 'http', objname: name, description,
          class_name: handlerClass, packet_name: packageName
        },
        headers: { Accept: 'application/vnd.sap.as+xml' }
      });
      const transportCheckBody = `<?xml version="1.0" encoding="UTF-8" ?><asx:abap version="1.0" xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA><PGMID></PGMID><OBJECT></OBJECT><OBJECTNAME></OBJECTNAME><DEVCLASS>${escapeXml(packageName)}</DEVCLASS><SUPER_PACKAGE></SUPER_PACKAGE><RECORD_CHANGES></RECORD_CHANGES><OPERATION>I</OPERATION><URI>${escapeXml(objectUrl)}</URI></DATA></asx:values></asx:abap>`;
      const transportCheck = await this.adtclient.httpClient.request('/sap/bc/adt/cts/transportchecks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/vnd.sap.as+xml; charset=UTF-8; dataname=com.sap.adt.transport.service.checkData',
          Accept: 'application/vnd.sap.as+xml;charset=UTF-8;dataname=com.sap.adt.transport.service.checkData'
        },
        body: transportCheckBody
      });
      if (!/<RESULT>S<\/RESULT>/i.test(String(transportCheck.body ?? ''))) {
        throw new Error('SAP CTS transport check did not succeed');
      }
      await this.adtclient.httpClient.request('/sap/bc/adt/ucon/httpservices', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/vnd.sap.adt.uconn.http.v1+xml',
          Accept: 'application/vnd.sap.adt.uconn.http.v1+xml'
        },
        body,
        qs: transport ? { corrNr: transport } : {}
      });
      completedSteps.push('httpServiceCreated', 'handlerClassCreated');

      if (args.initializeHandlerClass !== false) {
        this.adtclient.stateful = session_types.stateful;
        lockedClassUrl = classUrl;
        const lock = await this.adtclient.lock(classUrl);
        lockHandle = lock.LOCK_HANDLE;
        await this.adtclient.setObjectSource(classSourceUrl, handlerSource, lockHandle, transport || undefined);
        completedSteps.push('handlerSourceWritten');
        await this.adtclient.unLock(classUrl, lockHandle);
        lockedClassUrl = undefined;
        lockHandle = undefined;

        const classActivation = await this.adtclient.activate(handlerClass, classUrl);
        this.assertActivationSucceeded(classActivation, 'handler class');
        completedSteps.push('handlerClassActivated');
      }

      this.trackRequest(startTime, true);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            status: 'success',
            name,
            packageName,
            handlerClass,
            classUrl,
            objectUrl,
            completedSteps
          })
        }]
      };
    } catch (error: any) {
      if (lockedClassUrl && lockHandle) {
        try {
          await this.adtclient.unLock(lockedClassUrl, lockHandle);
        } catch (unlockError: any) {
          this.logger.warn('Failed to unlock handler class after an error', {
            objectUrl: lockedClassUrl,
            reason: unlockError?.message ?? String(unlockError)
          });
        }
      }
      this.trackRequest(startTime, false);
      const progress = completedSteps.length ? ` Completed steps: ${completedSteps.join(', ')}.` : '';
      throw new McpError(
        ErrorCode.InternalError,
        `Failed to create HTTP Service: ${error.message || 'Unknown error'}.${progress}`
      );
    }
  }

  private defaultHandlerSource(className: string, responseText: unknown): string {
    const text = String(responseText).replace(/`/g, '``');
    return `CLASS ${className} DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_http_service_extension.
ENDCLASS.

CLASS ${className} IMPLEMENTATION.
  METHOD if_http_service_extension~handle_request.
    response->set_text( \`${text}\` ).
  ENDMETHOD.
ENDCLASS.`;
  }

  private async getHttpService(args: any): Promise<any> {
    const startTime = performance.now();
    try {
      const name = this.requiredUppercase(args.name, 'name');
      const objectUrl = this.serviceUrl(name);
      const body = await this.readServiceXml(objectUrl);
      const handlerClass = this.attribute(body, 'http:handler_servicehandler')?.toUpperCase();
      const description = this.attribute(body, 'adtcore:description');
      const packageName = this.attributeFromTag(body, 'adtcore:packageRef', 'adtcore:name')?.toUpperCase();
      const handlerSource = args.includeHandlerSource && handlerClass
        ? await this.adtclient.getObjectSource(`${this.classUrl(handlerClass)}/source/main`)
        : undefined;
      this.trackRequest(startTime, true);
      return this.result({ status: 'success', name, description, packageName, handlerClass, objectUrl, handlerSource });
    } catch (error: any) {
      this.trackRequest(startTime, false);
      throw new McpError(ErrorCode.InternalError, `Failed to read HTTP Service: ${error.message || 'Unknown error'}`);
    }
  }

  private async updateHttpService(args: any): Promise<any> {
    const startTime = performance.now();
    let lockedUrl: string | undefined;
    let lockHandle: string | undefined;
    const completedSteps: string[] = [];
    try {
      if (args.confirm !== true) throw new Error('confirm=true is required to modify an existing HTTP Service');
      const name = this.requiredUppercase(args.name, 'name');
      const objectUrl = this.serviceUrl(name);
      const transport = args.transport ? String(args.transport).toUpperCase() : '';
      let body = await this.readServiceXml(objectUrl);
      const currentHandler = this.attribute(body, 'http:handler_servicehandler')?.toUpperCase();
      const handlerClass = args.handlerClass
        ? this.requiredUppercase(args.handlerClass, 'handlerClass')
        : currentHandler;
      if (!handlerClass) throw new Error('The HTTP Service does not contain a handler class');

      if (args.handlerSource !== undefined || args.responseText !== undefined) {
        const source = args.handlerSource !== undefined
          ? String(args.handlerSource)
          : this.defaultHandlerSource(handlerClass, args.responseText);
        const handlerUrl = this.classUrl(handlerClass);
        this.adtclient.stateful = session_types.stateful;
        lockedUrl = handlerUrl;
        lockHandle = (await this.adtclient.lock(handlerUrl)).LOCK_HANDLE;
        await this.adtclient.setObjectSource(`${handlerUrl}/source/main`, source, lockHandle, transport || undefined);
        await this.adtclient.unLock(handlerUrl, lockHandle);
        lockedUrl = undefined;
        lockHandle = undefined;
        this.assertActivationSucceeded(await this.adtclient.activate(handlerClass, handlerUrl), 'handler class');
        completedSteps.push('handlerClassUpdated', 'handlerClassActivated');
      }

      const changesService = args.description !== undefined || args.handlerClass !== undefined;
      if (changesService) {
        if (args.description !== undefined) body = this.replaceAttribute(body, 'adtcore:description', String(args.description));
        if (args.handlerClass !== undefined) body = this.replaceAttribute(body, 'http:handler_servicehandler', handlerClass);
        this.adtclient.stateful = session_types.stateful;
        lockedUrl = objectUrl;
        lockHandle = (await this.adtclient.lock(objectUrl)).LOCK_HANDLE;
        await this.adtclient.httpClient.request(objectUrl, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/vnd.sap.adt.uconn.http.v1+xml' },
          body,
          qs: { lockHandle, ...(transport ? { corrNr: transport } : {}) }
        });
        await this.adtclient.unLock(objectUrl, lockHandle);
        lockedUrl = undefined;
        lockHandle = undefined;
        completedSteps.push('httpServiceUpdated');
      }
      if (!completedSteps.length) throw new Error('No changes supplied');
      this.trackRequest(startTime, true);
      return this.result({ status: 'success', name, handlerClass, objectUrl, completedSteps });
    } catch (error: any) {
      await this.unlockAfterFailure(lockedUrl, lockHandle);
      this.trackRequest(startTime, false);
      const progress = completedSteps.length ? ` Completed steps: ${completedSteps.join(', ')}.` : '';
      throw new McpError(ErrorCode.InternalError, `Failed to update HTTP Service: ${error.message || 'Unknown error'}.${progress}`);
    }
  }

  private async deleteHttpService(args: any): Promise<any> {
    const startTime = performance.now();
    let lockedUrl: string | undefined;
    let lockHandle: string | undefined;
    const completedSteps: string[] = [];
    try {
      if (args.confirm !== true) throw new Error('confirm=true is required to delete an HTTP Service');
      if (args.deleteHandlerClass === true && args.confirmDeleteHandler !== true) {
        throw new Error('confirmDeleteHandler=true is required to delete the linked handler class');
      }
      const name = this.requiredUppercase(args.name, 'name');
      const objectUrl = this.serviceUrl(name);
      const transport = args.transport ? String(args.transport).toUpperCase() : undefined;
      const body = await this.readServiceXml(objectUrl);
      const handlerClass = this.attribute(body, 'http:handler_servicehandler')?.toUpperCase();

      this.adtclient.stateful = session_types.stateful;
      const inboundServiceName = `${name}_HTTP`;
      const inboundServiceUrl = `/sap/bc/adt/aps/cloud/com/sco2/${encodeURIComponent(inboundServiceName.toLowerCase())}`;
      const hasInboundService = await this.objectExists(inboundServiceUrl);
      if (hasInboundService) {
        await this.deleteViaDeletionService(inboundServiceUrl, transport);
        completedSteps.push('inboundServiceDeleted');
        // Public Edition removes the generated internal inbound-service and
        // repository records asynchronously after SCO2 deletion. Calling the
        // HTTP deletion immediately can race that cleanup and corrupt CONDAT.
        const settleMs = Number(process.env.SAP_HTTP_INBOUND_SETTLE_MS
          ?? process.env.SAP_HTTP_DELETE_SETTLE_MS ?? '0');
        if (Number.isFinite(settleMs) && settleMs > 0) {
          await new Promise(resolve => setTimeout(resolve, settleMs));
        }
      }

      if (args.deleteHandlerClass === true) {
        if (!handlerClass) throw new Error('Linked handler class could not be determined');
        const handlerUrl = this.classUrl(handlerClass);
        if (await this.objectExists(handlerUrl)) {
          // Eclipse deletes the linked class between SCO2 and HTTP. Keeping
          // the class until after HTTP deletion leaves a CONDAT reference and
          // makes the HTTP deletion fail in Public Edition.
          await this.deleteViaDeletionService(handlerUrl, transport);
          completedSteps.push('handlerClassDeleted');
          const settleMs = Number(process.env.SAP_HTTP_HANDLER_SETTLE_MS
            ?? process.env.SAP_HTTP_DELETE_SETTLE_MS ?? '0');
          if (Number.isFinite(settleMs) && settleMs > 0) {
            await new Promise(resolve => setTimeout(resolve, settleMs));
          }
        } else {
          completedSteps.push('handlerClassAlreadyAbsent');
        }
      }
      await this.deleteHttpObjectWithCondAtRetry(objectUrl, transport);
      completedSteps.push('httpServiceDeleted');
      this.trackRequest(startTime, true);
      return this.result({
        status: 'success', name, handlerClass, inboundServiceName,
        deletedHandlerClass: args.deleteHandlerClass === true, completedSteps
      });
    } catch (error: any) {
      await this.unlockAfterFailure(lockedUrl, lockHandle);
      this.trackRequest(startTime, false);
      const progress = completedSteps.length ? ` Completed steps: ${completedSteps.join(', ')}.` : '';
      throw new McpError(ErrorCode.InternalError, `Failed to delete HTTP Service: ${error.message || 'Unknown error'}.${progress}`);
    }
  }

  private async readServiceXml(objectUrl: string): Promise<string> {
    const response = await this.adtclient.httpClient.request(objectUrl, {
      method: 'GET', headers: { Accept: 'application/vnd.sap.adt.uconn.http.v1+xml' }
    });
    return String(response.body ?? '');
  }

  private async deleteViaDeletionService(objectUrl: string, transport?: string): Promise<void> {
    // Eclipse invokes the central deletion service in a stateless foreground
    // session. Reusing the preceding SCO2 stateful lock session makes SAP read
    // the HTTP object's CONDAT through the wrong workbench transaction.
    this.adtclient.stateful = session_types.stateless;
    const checkBody = `<?xml version="1.0" encoding="UTF-8"?>
<del:checkRequest xmlns:adtcore="http://www.sap.com/adt/core" xmlns:del="http://www.sap.com/adt/deletion">
  <del:object adtcore:uri="${escapeXml(objectUrl)}"/>
</del:checkRequest>`;
    const checkResponse = await this.adtclient.httpClient.request('/sap/bc/adt/deletion/check', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/vnd.sap.adt.deletion.check.request.v1+xml',
        Accept: 'application/vnd.sap.adt.deletion.check.response.v1+xml',
        'sap-language': process.env.SAP_DELETION_LANGUAGE ?? 'EN'
      },
      body: checkBody
    });
    const checkResult = String(checkResponse.body ?? '');
    if (!/\bdel:isDeletable="true"/i.test(checkResult)) {
      const message = checkResult.match(/<del:text>([\s\S]*?)<\/del:text>/i)?.[1]?.trim();
      throw new Error(message || 'SAP deletion check did not mark the object as deletable');
    }
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<del:deletionRequest xmlns:adtcore="http://www.sap.com/adt/core" xmlns:del="http://www.sap.com/adt/deletion">
  <del:object adtcore:uri="${escapeXml(objectUrl)}">
    <del:transportNumber>${escapeXml(transport ?? '')}</del:transportNumber>
  </del:object>
</del:deletionRequest>`;
    const response = await this.adtclient.httpClient.request('/sap/bc/adt/deletion/delete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/vnd.sap.adt.deletion.request.v1+xml',
        Accept: 'application/vnd.sap.adt.deletion.response.v1+xml',
        'sap-language': process.env.SAP_DELETION_LANGUAGE ?? 'EN'
      },
      body
    });
    const result = String(response.body ?? '');
    if (!/\bdel:isDeleted="true"/i.test(result)) {
      const message = result.match(/<del:text>([\s\S]*?)<\/del:text>/i)?.[1]
        ?.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
      throw new Error(message || 'SAP deletion service did not delete the HTTP Service');
    }
  }

  private async deleteHttpObjectWithCondAtRetry(objectUrl: string, transport?: string): Promise<void> {
    const configuredRetries = Number(process.env.SAP_HTTP_CONDAT_RETRIES ?? '2');
    const configuredDelay = Number(process.env.SAP_HTTP_CONDAT_RETRY_MS ?? '60000');
    const retryCount = Number.isFinite(configuredRetries) ? Math.max(0, configuredRetries) : 2;
    const retryDelayMs = Number.isFinite(configuredDelay) ? Math.max(0, configuredDelay) : 60000;
    let sawCondAtError = false;
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.deleteViaDeletionService(objectUrl, transport);
        return;
      } catch (error: any) {
        const message = String(error?.message ?? error);
        const isCondAt = /CONDAT/i.test(message);
        // After the first CONDAT failure SAP may temporarily report a missing
        // directory entry while its asynchronous repository cleanup commits.
        const isTransientDirectory = sawCondAtError
          && /object directory entry|오브젝트 디렉토리 엔트리/i.test(message);
        if ((!isCondAt && !isTransientDirectory) || attempt >= retryCount) throw error;
        sawCondAtError ||= isCondAt;
        this.logger.warn('SAP HTTP deletion is waiting for CONDAT cleanup before retry', {
          objectUrl, attempt: attempt + 1, retryDelayMs, reason: message
        });
        if (retryDelayMs > 0) await new Promise(resolve => setTimeout(resolve, retryDelayMs));
      }
    }
  }

  private serviceUrl(name: string): string {
    return `/sap/bc/adt/ucon/httpservices/${encodeURIComponent(name.toLowerCase())}`;
  }

  private classUrl(name: string): string {
    return `/sap/bc/adt/oo/classes/${encodeURIComponent(name.toLowerCase())}`;
  }

  private async objectExists(objectUrl: string): Promise<boolean> {
    try {
      await this.adtclient.httpClient.request(objectUrl, { method: 'GET', headers: { Accept: '*/*' } });
      return true;
    } catch (error: any) {
      const status = error?.statusCode ?? error?.status ?? error?.response?.status;
      if (status === 404 || /does not exist/i.test(error?.message ?? '')) return false;
      throw error;
    }
  }

  private attribute(xml: string, name: string): string | undefined {
    const match = xml.match(new RegExp(`${name}="([^"]*)"`));
    return match?.[1];
  }

  private attributeFromTag(xml: string, tag: string, name: string): string | undefined {
    const match = xml.match(new RegExp(`<${tag}\\b[^>]*\\b${name}="([^"]*)"`, 'i'));
    return match?.[1];
  }

  private replaceAttribute(xml: string, name: string, value: string): string {
    const pattern = new RegExp(`${name}="[^"]*"`);
    if (!pattern.test(xml)) throw new Error(`HTTP Service response does not contain ${name}`);
    return xml.replace(pattern, `${name}="${escapeXml(value)}"`);
  }

  private async unlockAfterFailure(objectUrl?: string, lockHandle?: string): Promise<void> {
    if (!objectUrl || !lockHandle) return;
    try {
      await this.adtclient.unLock(objectUrl, lockHandle);
    } catch (error: any) {
      this.logger.warn('Failed to unlock object after an error', { objectUrl, reason: error?.message ?? String(error) });
    }
  }

  private result(value: Record<string, unknown>): any {
    return { content: [{ type: 'text', text: JSON.stringify(value) }] };
  }

  private assertActivationSucceeded(result: any, label: string): void {
    if (result?.success === false) {
      const messages = Array.isArray(result.messages)
        ? result.messages.map((message: any) => message.shortText).filter(Boolean).join('; ')
        : '';
      throw new Error(`Failed to activate ${label}${messages ? `: ${messages}` : ''}`);
    }
  }

  private requiredUppercase(value: unknown, field: string): string {
    const result = String(value ?? '').trim().toUpperCase();
    if (!result) throw new Error(`${field} is required`);
    return result;
  }
}
