import { CommunicationScenarioHandlers } from './CommunicationScenarioHandlers';

describe('CommunicationScenarioHandlers', () => {
  it('creates SCO1 linked to a G4BA SCO2 inbound service', async () => {
    const adt = {
      httpClient: { request: jest.fn().mockResolvedValue({ body: '' }) },
      searchObject: jest.fn()
    } as any;
    const handler = new CommunicationScenarioHandlers(adt);

    await handler.handle('createCommunicationScenario', {
      name: 'ZCS_MD_LSH', description: 'Master data API', packageName: 'ZRAP100_LSH',
      inboundServiceId: 'ZUI_MD_O4_LSH_0001_G4BA'
    });

    const body = adt.httpClient.request.mock.calls[0][1].body;
    expect(body).toContain('adtcore:type="SCO1"');
    expect(body).toContain('<sco1:ibsID>ZUI_MD_O4_LSH_0001_G4BA</sco1:ibsID>');
    expect(body).toContain('<sco1:ibsType>G4BA</sco1:ibsType>');
  });

  it('lists only SCO2 objects', async () => {
    const adt = {
      httpClient: { request: jest.fn() },
      searchObject: jest.fn().mockResolvedValue([])
    } as any;
    const handler = new CommunicationScenarioHandlers(adt);

    await handler.handle('listCommunicationInboundServices', { query: '*G4BA', max: 10 });

    expect(adt.searchObject).toHaveBeenCalledWith('*G4BA', 'SCO2', 10);
  });

  it('publishes SCO1 through the collection function import', async () => {
    const adt = {
      httpClient: { request: jest.fn().mockResolvedValue({ body: '<publishingStatus />' }) },
      searchObject: jest.fn(),
      lock: jest.fn().mockResolvedValue({ LOCK_HANDLE: 'LOCK' }),
      unLock: jest.fn().mockResolvedValue('')
    } as any;
    const handler = new CommunicationScenarioHandlers(adt);

    await handler.handle('publishCommunicationScenario', { name: 'ZCS_MD_LSH' });

    expect(adt.httpClient.request).toHaveBeenCalledTimes(1);
    expect(adt.httpClient.request).toHaveBeenCalledWith(
      '/sap/bc/adt/aps/cloud/com/sco1/$publish',
      expect.objectContaining({
        method: 'POST',
        qs: { communicationScenarioID: 'ZCS_MD_LSH' },
        headers: expect.objectContaining({
          Accept: 'application/vnd.sap.adt.com.publishing+xml'
        })
      }));
    expect(adt.lock).not.toHaveBeenCalled();
  });

});
