import { HttpServiceHandlers } from './HttpServiceHandlers';

describe('HttpServiceHandlers', () => {
  beforeAll(() => {
    process.env.SAP_SYSTEM_ID = 'Z5U';
    process.env.SAP_HTTP_DELETE_SETTLE_MS = '0';
  });
  const serviceXml = `<?xml version="1.0"?>
    <http:abap xmlns:http="http://www.sap.com/uc_object_type_group/http/abapxml"
      xmlns:adtcore="http://www.sap.com/adt/core" adtcore:name="ZHTTP_HELLO"
      adtcore:description="Old description" http:handler_servicehandler="ZCL_HTTP_HELLO">
      <adtcore:packageRef adtcore:name="ZHTTP_DEMO"/>
    </http:abap>`;
  const deletableXml = '<del:object del:isDeletable="true"/>';
  const deletedXml = '<del:object del:isDeleted="true"/>';

  it('creates an HTTP Service linked to its handler class', async () => {
    const adt = {
      username: 'developer',
      httpClient: { request: jest.fn().mockResolvedValue({ body: '<RESULT>S</RESULT>' }) },
      createObject: jest.fn().mockResolvedValue(undefined),
      lock: jest.fn().mockResolvedValue({ LOCK_HANDLE: 'LOCK' }),
      setObjectSource: jest.fn().mockResolvedValue(undefined),
      unLock: jest.fn().mockResolvedValue(undefined),
      activate: jest.fn().mockResolvedValue({ success: true, messages: [] })
    } as any;
    const handler = new HttpServiceHandlers(adt);

    const result = await handler.handle('createHttpService', {
      name: 'zhttp_hello',
      packageName: 'zhttp_demo',
      description: 'Hello HTTP endpoint',
      handlerClass: 'zcl_http_hello',
      transport: 'devk900001'
    });

    expect(adt.httpClient.request).toHaveBeenNthCalledWith(
      1,
      '/sap/bc/adt/ucon/httpservices/validation',
      {
        method: 'POST',
        qs: {
          objtype: 'http', objname: 'ZHTTP_HELLO',
          description: 'Hello HTTP endpoint',
          class_name: 'ZCL_HTTP_HELLO', packet_name: 'ZHTTP_DEMO'
        },
        headers: { Accept: 'application/vnd.sap.as+xml' }
      }
    );
    expect(adt.httpClient.request).toHaveBeenNthCalledWith(
      2,
      '/sap/bc/adt/cts/transportchecks',
      expect.objectContaining({ method: 'POST' })
    );
    expect(adt.httpClient.request).toHaveBeenNthCalledWith(
      3,
      '/sap/bc/adt/ucon/httpservices',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'Content-Type': 'application/vnd.sap.adt.uconn.http.v1+xml',
          Accept: 'application/vnd.sap.adt.uconn.http.v1+xml'
        },
        qs: { corrNr: 'DEVK900001' }
      })
    );
    const body = adt.httpClient.request.mock.calls[2][1].body;
    expect(body).toContain('adtcore:name="ZHTTP_HELLO"');
    expect(body).toContain('adtcore:type="HTTP"');
    expect(body).toContain('http:handler_servicehandler="ZCL_HTTP_HELLO"');
    expect(body).toContain('adtcore:masterSystem="Z5U"');
    expect(body).toContain('adtcore:name="ZHTTP_DEMO"');
    expect(adt.createObject).not.toHaveBeenCalled();
    expect(adt.setObjectSource).toHaveBeenCalledWith(
      '/sap/bc/adt/oo/classes/zcl_http_hello/source/main',
      expect.stringContaining('INTERFACES if_http_service_extension.'),
      'LOCK',
      'DEVK900001'
    );
    expect(adt.activate).toHaveBeenNthCalledWith(1, 'ZCL_HTTP_HELLO', '/sap/bc/adt/oo/classes/zcl_http_hello');
    expect(adt.activate).toHaveBeenCalledTimes(1);
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      status: 'success', name: 'ZHTTP_HELLO', handlerClass: 'ZCL_HTTP_HELLO',
      completedSteps: [
        'httpServiceCreated', 'handlerClassCreated', 'handlerSourceWritten',
        'handlerClassActivated'
      ]
    });
  });

  it('escapes XML values', async () => {
    const adt = {
      username: 'DEVELOPER',
      httpClient: { request: jest.fn().mockResolvedValue({ body: '<RESULT>S</RESULT>' }) },
      createObject: jest.fn().mockResolvedValue(undefined),
      lock: jest.fn().mockResolvedValue({ LOCK_HANDLE: 'LOCK' }),
      setObjectSource: jest.fn().mockResolvedValue(undefined),
      unLock: jest.fn().mockResolvedValue(undefined),
      activate: jest.fn().mockResolvedValue({ success: true, messages: [] })
    } as any;
    const handler = new HttpServiceHandlers(adt);

    await handler.handle('createHttpService', {
      name: 'ZHTTP_HELLO', packageName: 'ZHTTP_DEMO',
      description: 'A & B', handlerClass: 'ZCL_HTTP_HELLO'
    });

    expect(adt.httpClient.request.mock.calls[2][1].body).toContain('A &amp; B');
  });

  it('unlocks the class when writing its source fails', async () => {
    const adt = {
      username: 'DEVELOPER',
      httpClient: { request: jest.fn().mockResolvedValue({ body: '<RESULT>S</RESULT>' }) },
      createObject: jest.fn().mockResolvedValue(undefined),
      lock: jest.fn().mockResolvedValue({ LOCK_HANDLE: 'LOCK' }),
      setObjectSource: jest.fn().mockRejectedValue(new Error('write failed')),
      unLock: jest.fn().mockResolvedValue(undefined),
      activate: jest.fn()
    } as any;
    const handler = new HttpServiceHandlers(adt);

    await expect(handler.handle('createHttpService', {
      name: 'ZHTTP_HELLO', packageName: 'ZHTTP_DEMO', description: 'Demo',
      handlerClass: 'ZCL_HTTP_HELLO'
    })).rejects.toThrow('write failed');

    expect(adt.unLock).toHaveBeenCalledWith('/sap/bc/adt/oo/classes/zcl_http_hello', 'LOCK');
    expect(adt.httpClient.request).toHaveBeenCalledTimes(3);
  });

  it('reads the service and linked handler source', async () => {
    const adt = {
      httpClient: { request: jest.fn()
        .mockResolvedValueOnce({ body: serviceXml })
        .mockResolvedValueOnce({ body: '' }) },
      getObjectSource: jest.fn().mockResolvedValue('CLASS zcl_http_hello DEFINITION.')
    } as any;
    const handler = new HttpServiceHandlers(adt);

    const result = await handler.handle('getHttpService', {
      name: 'zhttp_hello', includeHandlerSource: true
    });

    expect(adt.getObjectSource).toHaveBeenCalledWith('/sap/bc/adt/oo/classes/zcl_http_hello/source/main');
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      name: 'ZHTTP_HELLO', packageName: 'ZHTTP_DEMO', handlerClass: 'ZCL_HTTP_HELLO',
      handlerSource: 'CLASS zcl_http_hello DEFINITION.'
    });
  });

  it('updates and activates handler source and service metadata', async () => {
    const adt = {
      httpClient: { request: jest.fn()
        .mockResolvedValueOnce({ body: serviceXml })
        .mockResolvedValueOnce({ body: '' }) },
      lock: jest.fn().mockResolvedValue({ LOCK_HANDLE: 'LOCK' }),
      setObjectSource: jest.fn().mockResolvedValue(undefined),
      unLock: jest.fn().mockResolvedValue(undefined),
      activate: jest.fn().mockResolvedValue({ success: true, messages: [] })
    } as any;
    const handler = new HttpServiceHandlers(adt);

    const result = await handler.handle('updateHttpService', {
      name: 'ZHTTP_HELLO', description: 'New description', responseText: 'Changed',
      transport: 'DEVK900002', confirm: true
    });

    const put = adt.httpClient.request.mock.calls[1];
    expect(put[0]).toBe('/sap/bc/adt/ucon/httpservices/zhttp_hello');
    expect(put[1]).toEqual(expect.objectContaining({ method: 'PUT', qs: { lockHandle: 'LOCK', corrNr: 'DEVK900002' } }));
    expect(put[1].body).toContain('adtcore:description="New description"');
    expect(adt.setObjectSource).toHaveBeenCalledWith(
      '/sap/bc/adt/oo/classes/zcl_http_hello/source/main', expect.stringContaining('Changed'), 'LOCK', 'DEVK900002'
    );
    expect(JSON.parse(result.content[0].text).completedSteps).toEqual([
      'handlerClassUpdated', 'handlerClassActivated', 'httpServiceUpdated'
    ]);
  });

  it('requires confirmation before update or delete', async () => {
    const handler = new HttpServiceHandlers({} as any);
    await expect(handler.handle('updateHttpService', { name: 'ZHTTP_HELLO' })).rejects.toThrow('confirm=true');
    await expect(handler.handle('deleteHttpService', { name: 'ZHTTP_HELLO' })).rejects.toThrow('confirm=true');
  });

  it('deletes the service without deleting its handler by default', async () => {
    const adt = {
      httpClient: { request: jest.fn()
        .mockResolvedValueOnce({ body: serviceXml })
        .mockResolvedValueOnce({ body: '<sco2/>' })
        .mockResolvedValueOnce({ body: deletableXml })
        .mockResolvedValueOnce({ body: deletedXml })
        .mockResolvedValueOnce({ body: deletableXml })
        .mockResolvedValueOnce({ body: deletedXml }) },
      lock: jest.fn().mockResolvedValue({ LOCK_HANDLE: 'LOCK' }),
      deleteObject: jest.fn().mockResolvedValue(undefined),
      unLock: jest.fn()
    } as any;
    const handler = new HttpServiceHandlers(adt);

    const result = await handler.handle('deleteHttpService', {
      name: 'ZHTTP_HELLO', transport: 'DEVK900003', confirm: true
    });

    expect(adt.httpClient.request.mock.calls[3][1].body)
      .toContain('adtcore:uri="/sap/bc/adt/aps/cloud/com/sco2/zhttp_hello_http"');
    expect(adt.httpClient.request).toHaveBeenNthCalledWith(
      6, '/sap/bc/adt/deletion/delete', expect.objectContaining({
        method: 'POST',
        headers: {
          'Content-Type': 'application/vnd.sap.adt.deletion.request.v1+xml',
          Accept: 'application/vnd.sap.adt.deletion.response.v1+xml',
          'sap-language': 'EN'
        },
        body: expect.stringContaining('<del:transportNumber>DEVK900003</del:transportNumber>')
      })
    );
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      inboundServiceName: 'ZHTTP_HELLO_HTTP', deletedHandlerClass: false,
      completedSteps: ['inboundServiceDeleted', 'httpServiceDeleted']
    });
  });

  it('requires a second confirmation before deleting the handler class', async () => {
    const handler = new HttpServiceHandlers({} as any);
    await expect(handler.handle('deleteHttpService', {
      name: 'ZHTTP_HELLO', confirm: true, deleteHandlerClass: true
    })).rejects.toThrow('confirmDeleteHandler=true');
  });

  it('uses the transport selected by the DELETE lock', async () => {
    const adt = {
      httpClient: { request: jest.fn()
        .mockResolvedValueOnce({ body: serviceXml })
        .mockRejectedValueOnce({ statusCode: 404 })
        .mockResolvedValueOnce({ body: deletableXml })
        .mockResolvedValueOnce({ body: '<del:object del:isDeleted="true"/>' }) },
      lock: jest.fn().mockResolvedValue({ LOCK_HANDLE: 'LOCK', CORRNR: 'DEVK900004' }),
      deleteObject: jest.fn().mockResolvedValue(undefined), unLock: jest.fn()
    } as any;
    const handler = new HttpServiceHandlers(adt);

    await handler.handle('deleteHttpService', { name: 'ZHTTP_HELLO', confirm: true });

    expect(adt.httpClient.request.mock.calls[3][1].body)
      .toContain('<del:transportNumber></del:transportNumber>');
  });

  it('checks the generated SCO2 Inbound Service and never deletes SIA6 directly', async () => {
    const adt = {
      httpClient: { request: jest.fn()
        .mockResolvedValueOnce({ body: serviceXml })
        .mockResolvedValueOnce({ body: '<sco2/>' })
        .mockResolvedValueOnce({ body: deletableXml })
        .mockResolvedValueOnce({ body: deletedXml })
        .mockResolvedValueOnce({ body: deletableXml })
        .mockResolvedValueOnce({ body: deletedXml }) },
      lock: jest.fn().mockResolvedValue({ LOCK_HANDLE: 'LOCK' }),
      deleteObject: jest.fn().mockResolvedValue(undefined), unLock: jest.fn()
    } as any;
    const handler = new HttpServiceHandlers(adt);

    await handler.handle('deleteHttpService', { name: 'ZHTTP_HELLO', confirm: true });

    expect(adt.httpClient.request).toHaveBeenNthCalledWith(
      2, '/sap/bc/adt/aps/cloud/com/sco2/zhttp_hello_http',
      { method: 'GET', headers: { Accept: '*/*' } }
    );
    expect(adt.deleteObject).not.toHaveBeenCalledWith(
      expect.stringContaining('/sia6/'), expect.anything(), expect.anything()
    );
  });

  it('treats an already absent handler class as successful cleanup', async () => {
    const adt = {
      httpClient: { request: jest.fn()
        .mockResolvedValueOnce({ body: serviceXml })
        .mockRejectedValueOnce({ statusCode: 404 })
        .mockRejectedValueOnce({ statusCode: 404 })
        .mockResolvedValueOnce({ body: deletableXml })
        .mockResolvedValueOnce({ body: '<del:object del:isDeleted="true"/>' }) },
      lock: jest.fn().mockResolvedValue({ LOCK_HANDLE: 'LOCK' }),
      deleteObject: jest.fn().mockResolvedValue(undefined), unLock: jest.fn()
    } as any;
    const handler = new HttpServiceHandlers(adt);

    const result = await handler.handle('deleteHttpService', {
      name: 'ZHTTP_HELLO', confirm: true,
      deleteHandlerClass: true, confirmDeleteHandler: true
    });

    expect(JSON.parse(result.content[0].text).completedSteps).toEqual([
      'handlerClassAlreadyAbsent', 'httpServiceDeleted'
    ]);
  });
});
