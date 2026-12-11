import { McpError, ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import { BaseHandler } from './BaseHandler.js';
import type { ToolDefinition } from '../types/tools.js';
import { parseServiceBinding } from "abap-adt-api";
import { browserBase, parseBinding, parseV4Details, pickEntity, v2PreviewUrl, v4PreviewUrl } from "../lib/previewUrl.js";

export class ServiceBindingHandlers extends BaseHandler {
    getTools(): ToolDefinition[] {
        return [
            {
                name: 'publishServiceBinding',
                description: 'Publishes a service binding.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        name: {
                            type: 'string',
                            description: 'The name of the service binding.'
                        },
                        version: {
                            type: 'string',
                            description: 'The version of the service binding.'
                        }
                    },
                    required: ['name', 'version']
                }
            },
            {
                name: 'unPublishServiceBinding',
                description: 'Unpublishes a service binding.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        name: {
                            type: 'string',
                            description: 'The name of the service binding.'
                        },
                        version: {
                            type: 'string',
                            description: 'The version of the service binding.'
                        }
                    },
                    required: ['name', 'version']
                }
            },
            {
                name: 'bindingDetails',
                description: 'Retrieves details of a service binding.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        binding: {
                            type: 'string',
                            description: 'The service binding name (e.g. ZUI_TRAVEL_O4), or the binding object.'
                        },
                        index: {
                            type: 'number',
                            description: 'The index of the service binding.',
                            optional: true
                        }
                    },
                    required: ['binding']
                }
            },
            {
                name: 'serviceBindingPreviewUrl',
                description: 'Returns the Fiori elements preview address of a service binding (the page ADT opens with "Preview"), checked against the system. Use this whenever someone needs a link to try the app; never build the address by hand. The binding must be published.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        name: {
                            type: 'string',
                            description: 'The service binding name, e.g. ZUI_TRAVEL_O4.'
                        },
                        entity: {
                            type: 'string',
                            description: 'Entity set the list page opens. Default: the root entity set.'
                        }
                    },
                    required: ['name']
                }
            }
        ];
    }

    async handle(toolName: string, args: any): Promise<any> {
        switch (toolName) {
            case 'publishServiceBinding':
                return this.handlePublishServiceBinding(args);
            case 'unPublishServiceBinding':
                return this.handleUnPublishServiceBinding(args);
            case 'bindingDetails':
                return this.handleBindingDetails(args);
            case 'serviceBindingPreviewUrl':
                return this.handlePreviewUrl(args);
            default:
                throw new McpError(ErrorCode.MethodNotFound, `Unknown service binding tool: ${toolName}`);
        }
    }

    async handlePublishServiceBinding(args: any): Promise<any> {
        const startTime = performance.now();
        try {
            const result = await this.adtclient.publishServiceBinding(args.name, args.version);
            this.trackRequest(startTime, true);
            return {
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify({
                            status: 'success',
                            result
                        })
                    }
                ]
            };
        } catch (error: any) {
            this.trackRequest(startTime, false);
            throw new McpError(
                ErrorCode.InternalError,
                `Failed to publish service binding: ${error.message || 'Unknown error'}`
            );
        }
    }

    async handleUnPublishServiceBinding(args: any): Promise<any> {
        const startTime = performance.now();
        try {
            const result = await this.adtclient.unPublishServiceBinding(args.name, args.version);
            this.trackRequest(startTime, true);
            return {
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify({
                            status: 'success',
                            result
                        })
                    }
                ]
            };
        } catch (error: any) {
            this.trackRequest(startTime, false);
            throw new McpError(
                ErrorCode.InternalError,
                `Failed to unpublish service binding: ${error.message || 'Unknown error'}`
            );
        }
    }

    async handleBindingDetails(args: any): Promise<any> {
        const startTime = performance.now();
        try {
            // A name is what people (and agents) have; the library wants the parsed binding and only knows OData V2.
            let details: any;
            if (typeof args.binding === 'string') {
                const xml = await this.readBinding(args.binding);
                const info = parseBinding(xml);
                const service = info.services[args.index ?? 0];
                if (info.odataVersion === 'V4' && service) {
                    const response = await this.adtclient.httpClient.request(`/sap/bc/adt/businessservices/odatav4/${encodeURIComponent(info.name || args.binding.toUpperCase())}`, {
                        method: 'GET', headers: { Accept: 'application/*' }, qs: { servicename: service.name, serviceversion: service.version, srvdname: service.serviceDefinition }
                    });
                    details = { odataVersion: 'V4', published: info.published, serviceDefinition: service.serviceDefinition, ...parseV4Details(response.body) };
                } else details = await this.adtclient.bindingDetails(parseServiceBinding(xml), args.index);
            } else details = await this.adtclient.bindingDetails(args.binding, args.index);
            this.trackRequest(startTime, true);
            return {
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify({
                            status: 'success',
                            details
                        })
                    }
                ]
            };
        } catch (error: any) {
            this.trackRequest(startTime, false);
            throw new McpError(
                ErrorCode.InternalError,
                `Failed to get binding details: ${error.message || 'Unknown error'}`
            );
        }
    }

    private async readBinding(name: string): Promise<string> {
        const response = await this.adtclient.httpClient.request(`/sap/bc/adt/businessservices/bindings/${encodeURIComponent(String(name).trim().toLowerCase())}`, { method: 'GET', headers: { Accept: 'application/*' } });
        return response.body;
    }

    async handlePreviewUrl(args: any): Promise<any> {
        const startTime = performance.now();
        const name = String(args?.name || '').trim().toUpperCase();
        if (!name) throw new McpError(ErrorCode.InvalidParams, 'name is required');
        try {
            const xml = await this.readBinding(name);
            const binding = parseBinding(xml);
            const service = binding.services[0];
            if (!service) throw new Error(`${name} has no service.`);
            if (!binding.published) {
                this.trackRequest(startTime, true);
                return this.text({ status: 'not_published', binding: name, message: `${name} is not published yet. Publish it (publishServiceBinding with version ${service.version}) and ask again.` });
            }
            let url: string | undefined, entity: string | undefined, entities: string[] = [];
            if (binding.odataVersion === 'V4') {
                const response = await this.adtclient.httpClient.request(`/sap/bc/adt/businessservices/odatav4/${encodeURIComponent(name)}`, {
                    method: 'GET', headers: { Accept: 'application/*' }, qs: { servicename: service.name, serviceversion: service.version, srvdname: service.serviceDefinition }
                });
                const details = parseV4Details(response.body);
                entities = details.entities.map(row => row.name);
                const picked = pickEntity(details.entities, args?.entity);
                if (picked) { entity = picked.name; url = v4PreviewUrl(this.browserUrl(), details, picked); }
            } else {
                const parsed = parseServiceBinding(xml);
                const result: any = await this.adtclient.bindingDetails(parsed, 0);
                const first = result?.services?.[0];
                const collections: any[] = first?.serviceInformation?.collection || [];
                entities = collections.map(row => row.name);
                const picked = args?.entity ? collections.find(row => String(row.name).toLowerCase() === String(args.entity).toLowerCase()) : collections[0];
                if (first && picked) { entity = picked.name; url = v2PreviewUrl(this.browserUrl(), first, picked.name); }
            }
            if (!url) {
                this.trackRequest(startTime, true);
                return this.text({ status: 'no_entity', binding: name, entities, message: args?.entity ? `No entity set ${args.entity} in ${name}.` : `${name} has no entity set to preview.` });
            }
            // Ask the system for the page, so the link we hand out is known to open.
            let verified = false;
            try { const page = await this.adtclient.httpClient.request(url.replace(/^https?:\/\/[^/]+/, ''), { method: 'GET', headers: { Accept: 'text/html' } }); verified = /<html/i.test(String(page.body)); } catch { verified = false; }
            this.trackRequest(startTime, true);
            return this.text({ status: 'success', binding: name, odataVersion: binding.odataVersion || 'V2', entity, entities, url, verified,
                note: 'Opens in a browser on the same system; sign in with your SAP account if asked.' });
        } catch (error: any) {
            this.trackRequest(startTime, false);
            throw new McpError(ErrorCode.InternalError, `Failed to get the preview address: ${error.message || 'Unknown error'}`);
        }
    }

    /** Where the person opens the preview: the login host for browser SSO, otherwise the system URL. */
    private browserUrl(): string { return browserBase(this.systemUrl(), process.env); }

    /** Where the system answers — the preview page is served there. */
    private systemUrl(): string {
        const base = (this.adtclient as any).baseUrl || process.env.SAP_URL || '';
        return String(base).replace(/\/+$/, '');
    }

    private text(value: unknown) {
        return { content: [{ type: 'text', text: JSON.stringify(value) }] };
    }
}
