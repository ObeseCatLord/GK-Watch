const { getTestDb, closeTestDb, clearTestDb } = require('../testSetup');
let apify;
let db;
const settings = { apifyKey: 'test-only-token' };
const watches = [{ terms: ['kit', 'kit'] }, { terms: ['disabled'], enabledSites: { yahoo: false } }];
const auction = {
    rowType: 'auction', title: 'test kit', searchQuery: 'kit', auctionId: 'a1234567890',
    categoryPath: [0, 26146], price: '500', isFixedPrice: 'False', isShoppingItem: 'False',
    endTime: '2099-01-01T00:00:00Z'
};

beforeAll(() => {
    db = getTestDb();
    apify = require('../../scrapers/apifyYahoo');
});
beforeEach(() => clearTestDb());
afterEach(() => jest.restoreAllMocks());
afterAll(() => closeTestDb());

function mockPlan(used = 0, rows = [auction]) {
    const reply = data => ({ ok: true, json: async () => data });
    return jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce(reply({ data: { plan: { id: 'FREE' } } }))
        .mockResolvedValueOnce(reply({ data: { limits: { maxMonthlyUsageUsd: 5 }, current: { monthlyUsageUsd: used } } }))
        .mockResolvedValueOnce(reply({ data: { status: 'SUCCEEDED', defaultDatasetId: 'dataset' } }))
        .mockResolvedValueOnce(reply(rows));
}

test('runs a capped batch once and persists the cost-based 31-day interval', async () => {
    const api = mockPlan();
    const started = Date.now();
    const result = await apify.search(watches, settings);
    expect(result.get('kit')[0]).toMatchObject({ source: 'Yahoo', bidPrice: '¥500' });
    expect(JSON.parse(api.mock.calls[2][1].body).searchQueries).toEqual(['kit']);
    expect(api.mock.calls[2][0]).toContain('maxTotalChargeUsd=0.5');
    expect(apify.status().nextAt).toBeGreaterThanOrEqual(started + Math.ceil(31 * 86400000 / 562));
    expect(await apify.search(watches, settings)).toEqual(result);
    apify.finish();
    expect(await apify.search(watches, settings)).toBeNull();
    expect(api).toHaveBeenCalledTimes(4);
});

test('protects the free balance and rolling budget', async () => {
    const api = mockPlan(4.99);
    await apify.search(watches, settings);
    expect(api).toHaveBeenCalledTimes(2);
    jest.restoreAllMocks();
    const state = { charges: [{ time: Date.now(), cost: 4500 }], matches: {} };
    db.prepare('UPDATE settings SET value=? WHERE key=?').run(JSON.stringify(state), '__apify_yahoo_v1');
    const second = mockPlan();
    await apify.search(watches, settings);
    expect(second).toHaveBeenCalledTimes(2);
});

test('a capped response retains previous auctions while a complete empty response releases them', () => {
    const previous = { kit: [{ link: 'existing' }] };
    const empty = new Map([['kit', []]]);
    expect(apify.mergeMatches(previous, empty, [], true)).toEqual(previous);
    expect(apify.mergeMatches(previous, empty, Array(10).fill(auction), false)).toEqual(previous);
    expect(apify.mergeMatches(previous, empty, [], false)).toEqual({ kit: [] });
});

test('scheduled results survive intervening regular runs and disappear on a confirmed miss', async () => {
    const Settings = require('../../models/settings');
    const Watchlist = require('../../models/watchlist');
    const Scheduler = require('../../scheduler');
    const aggregator = require('../../scrapers');
    const fs = require('fs');
    jest.spyOn(fs, 'writeFileSync').mockImplementation(() => {});
    jest.spyOn(fs, 'unlinkSync').mockImplementation(() => {});
    jest.spyOn(fs, 'renameSync').mockImplementation(() => {});
    jest.spyOn(aggregator, 'searchAll').mockImplementation(async (term, sites, strict, filters, cb) => {
        cb({ source: 'Yahoo', type: 'result', partial: false, items: [] });
        return [];
    });
    await Settings.update({ apifyKey: 'apify_api_unit_testing' });
    const watch = await Watchlist.add({ term: 'kit', emailNotify: false });
    const api = mockPlan();
    const count = () => db.prepare('SELECT count(*) AS n FROM results WHERE hidden=0').get().n;
    await Scheduler.runBatch([watch], 'scheduled');
    expect(count()).toBe(1);
    await Scheduler.runBatch([watch], 'scheduled');
    expect(api).toHaveBeenCalledTimes(4);
    expect(count()).toBe(1);
    const state = apify.read();
    state.nextAt = 0;
    db.prepare('UPDATE settings SET value=? WHERE key=?').run(JSON.stringify(state), '__apify_yahoo_v1');
    api.mockResolvedValueOnce({ ok: true, json: async () => ({ data: { plan: { id: 'FREE' } } }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { limits: { maxMonthlyUsageUsd: 5 }, current: { monthlyUsageUsd: 0 } } }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { status: 'SUCCEEDED', defaultDatasetId: 'second' } }) })
        .mockResolvedValueOnce({ ok: true, json: async () => [] });
    await Scheduler.runBatch([watch], 'scheduled');
    expect(count()).toBe(0);
});

test('a restarted scheduler fetches the existing run instead of charging again', async () => {
    const start = Date.now();
    const state = {
        matches: {}, charges: [{ time: start, cost: 500 }],
        inFlight: { id: 'resume', terms: ['kit'], cap: 500, start },
        nextAt: start + 86400000
    };
    db.prepare('INSERT INTO settings VALUES (?,?)').run('__apify_yahoo_v1', JSON.stringify(state));
    const api = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { status: 'SUCCEEDED', defaultDatasetId: 'dataset' } }) })
        .mockResolvedValueOnce({ ok: true, json: async () => [auction] });
    const rows = await apify.search(watches, settings);
    expect(rows.get('kit')).toHaveLength(1);
    expect(api.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
    expect(apify.read().charges).toEqual([{ time: start, cost: 8 }]);
});

test('live Yahoo combines both scopes, deduplicates IDs, applies filters and preserves scheduled data', async () => {
    const before = apify.read();
    const ordinary = { ...auction, categoryPath: [0, 25464], auctionId: 'b1234567890' };
    const api = mockPlan(0, [auction, auction, ordinary, { ...auction, title: 'excluded kit', auctionId: 'c1234567890' }]);
    const items = await apify.searchLive('kit', settings, true, ['excluded'], null);
    expect(items.map(item => item.link.split('/').pop())).toEqual([auction.auctionId, ordinary.auctionId]);
    const body = JSON.parse(api.mock.calls[2][1].body);
    expect(body.includeAdult).toBe(true);
    expect(body.searchQueries.map(url => new URL(url).searchParams.get('auccat'))).toEqual([null, '26146']);
    expect(apify.read()).toEqual(before);
});

test('live Yahoo requires the saved token before any network request', async () => {
    const api = jest.spyOn(global, 'fetch');
    await expect(apify.searchLive('kit', {}, true, [], null)).rejects.toThrow(/Apify key/);
    expect(api).not.toHaveBeenCalled();
});

test('a successful response with a lifetime quota refusal pauses both modes and keeps active matches', async () => {
    const api = mockPlan();
    await apify.search(watches, settings);
    apify.finish();
    const state = apify.read();
    state.nextAt = 0;
    state.matches.other = [
        { title: 'test kit', link: 'expired', endTime: '2020-01-01' },
        { title: 'blocked kit', link: 'blocked', endTime: auction.endTime },
        { title: 'irrelevant', link: 'other', endTime: auction.endTime }
    ];
    db.prepare('UPDATE settings SET value=? WHERE key=?').run(JSON.stringify(state), '__apify_yahoo_v1');
    for (const data of [{ plan: { id: 'FREE' } }, { limits: { maxMonthlyUsageUsd: 5 }, current: { monthlyUsageUsd: 0 } },
        { status: 'SUCCEEDED', statusMessage: 'Free plan limit reached: you have used 10 of the 10 free runs' }]) {
        api.mockResolvedValueOnce({ok: true, json: async () => ({data})});
    }
    expect(await apify.search(watches, settings)).toBeNull();
    expect(await apify.search(watches, settings)).toBeNull();
    expect(apify.read().matches).toEqual(state.matches);
    expect(apify.status(settings.apifyKey).nextAt).toBeNull();
    const warn = jest.fn();
    const items = await apify.liveWithFallback('kit', settings, true, ['blocked'], null,
        async () => [{link:'regular'}], warn);
    expect(items.map(i => i.link)).toEqual([state.matches.kit[0].link, 'regular']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('lifetime'));
    expect(api).toHaveBeenCalledTimes(7);
});

test('live quota rejection stops further paid attempts, including scheduled runs', async () => {
    const api = jest.spyOn(global, 'fetch');
    for (const data of [{ plan: { id: 'FREE' } }, { limits: { maxMonthlyUsageUsd: 5 }, current: { monthlyUsageUsd: 0 } },
        { status: 'SUCCEEDED', statusMessage: 'Free plan limit reached: lifetime allowance' }]) {
        api.mockResolvedValueOnce({ok: true, json: async () => ({data})});
    }
    const fallback = jest.fn(async () => [{link:'regular'}]);
    for (let i = 0; i < 2; i++) {
        expect(await apify.liveWithFallback('kit', settings, true, [], null, fallback, jest.fn())).toEqual([{link:'regular'}]);
    }
    expect(await apify.search(watches, settings)).toBeNull();
    expect(api).toHaveBeenCalledTimes(3);
    expect(fallback).toHaveBeenCalledTimes(2);
});
