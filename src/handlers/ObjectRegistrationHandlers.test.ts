import { ObjectRegistrationHandlers } from './ObjectRegistrationHandlers';

const bindingArgs = {
  objtype: 'SRVB/SVB',
  name: 'ZTEST_BINDING',
  parentName: 'ZTEST_PACKAGE',
  parentPath: '/sap/bc/adt/packages/ztest_package',
  description: 'Test binding',
  service: 'ZTEST_SERVICE'
};

function client(validateNewObject: jest.Mock) {
  return {
    username: 'TESTUSER',
    validateNewObject,
    httpClient: { request: jest.fn().mockResolvedValue({}) }
  } as any;
}

describe('service binding version selection', () => {
  it('uses OData V4 when the system validates V4', async () => {
    const adt = client(jest.fn().mockResolvedValue({ success: true }));
    const handler = new ObjectRegistrationHandlers(adt);

    const response = await handler.handleCreateObject(bindingArgs);

    expect(adt.validateNewObject).toHaveBeenCalledWith(expect.objectContaining({
      serviceBindingVersion: 'ODATA\\V4'
    }));
    expect(adt.httpClient.request.mock.calls[0][1].body).toContain('srvb:version="V4"');
    expect(adt.httpClient.request.mock.calls[0][1].body).toContain('srvb:category="1"');
    expect(JSON.parse(response.content[0].text).result.bindingVersion).toBe('V4');
  });

  it('falls back to OData V2 only when V4 validation fails', async () => {
    const adt = client(jest.fn()
      .mockRejectedValueOnce(new Error('V4 unavailable'))
      .mockResolvedValueOnce({ success: true }));
    const handler = new ObjectRegistrationHandlers(adt);

    const response = await handler.handleCreateObject(bindingArgs);

    expect(adt.validateNewObject).toHaveBeenNthCalledWith(2, expect.objectContaining({
      serviceBindingVersion: 'ODATA\\V2'
    }));
    expect(adt.httpClient.request.mock.calls[0][1].body).toContain('srvb:version="V2"');
    expect(adt.httpClient.request.mock.calls[0][1].body).toContain('srvb:category="0"');
    expect(JSON.parse(response.content[0].text).result.bindingVersion).toBe('V2');
  });

});
