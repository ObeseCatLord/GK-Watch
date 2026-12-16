/**
 * Unit Tests: Scheduler saveResults
 * 
 * Verifies that the new item state and counts are preserved
 * correctly across subsequent runs.
 */

const { getTestDb, closeTestDb, clearTestDb } = require('../testSetup');

// Mock out dependencies
const mockSearchAggregator = { reset: jest.fn(), searchAll: jest.fn() };
jest.mock('../../scrapers', () => mockSearchAggregator);

let Scheduler;
let Watchlist;
let FavoriteItems;
let BlockedItems;
let Cleanup;
let db;

beforeAll(() => {
    db = getTestDb();
    Scheduler = require('../../scheduler');
    Watchlist = require('../../models/watchlist');
    FavoriteItems = require('../../models/favorite_items');
    BlockedItems = require('../../models/blocked_items');
    Cleanup = require('../../utils/cleanup');
});

afterAll(() => {
    closeTestDb();
});

beforeEach(() => {
    clearTestDb();
    FavoriteItems._resetCache();
    BlockedItems._resetCache();
});

describe('Scheduler.saveResults', () => {
    test.each(['same-link', 'relisted-link'])('remembers Fril listings after they disappear and return as %s', async returningLink => {
        const watch = await Watchlist.add({ term: 'fril-history', strict: false });
        const original = {
            link: 'same-link', title: 'Garage Kit', source: 'Rakuma', price: '¥1,000',
            image: 'https://example.test/kit-photo.jpg'
        };
        const initial = Scheduler.saveResults(watch.id, [original]);
        expect(initial.newItems).toHaveLength(1);
        Scheduler.clearNewFlags(watch.id);

        // Simulate a long absence, including the normal scheduled cleanup pass.
        const oldTimestamp = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
        db.prepare('UPDATE results SET first_seen = ?, last_seen = ? WHERE watch_id = ?')
            .run(oldTimestamp, oldTimestamp, watch.id);
        expect(Scheduler.saveResults(watch.id, [], '', { successfulSources: new Set(['fril']) }).totalCount).toBe(0);
        expect(db.prepare('SELECT hidden, is_new FROM results WHERE watch_id = ?').get(watch.id))
            .toEqual({ hidden: 1, is_new: 0 });
        Cleanup.cleanupExpiredResults();

        const returned = { ...original, link: returningLink, source: 'Fril', price: '¥900' };
        const result = Scheduler.saveResults(watch.id, [returned]);
        expect(result.newItems).toHaveLength(0);
        expect(result.totalCount).toBe(1);
        const apiResults = await Scheduler.getResults(watch.id, { hidden: false });
        expect(apiResults.newCount).toBe(0);
        expect(apiResults.items).toHaveLength(1);
        expect(apiResults.items[0]).toMatchObject({ link: returningLink, firstSeen: oldTimestamp, isNew: false });
    });

    test('a Fril relist preserves unread status and a distinct listing is still new', async () => {
        const watch = await Watchlist.add({ term: 'fril-relist', strict: false });
        const original = {
            link: 'old-link', title: 'Garage Kit', source: 'Rakuma', image: 'https://example.test/kit-photo.jpg'
        };
        Scheduler.saveResults(watch.id, [original]);

        const result = Scheduler.saveResults(watch.id, [
            { ...original, link: 'new-link' },
            { ...original, link: 'distinct-link', image: 'https://example.test/another-kit-photo.jpg' }
        ]);
        expect(result.newItems.map(item => item.link)).toEqual(['distinct-link']);
        expect(result.totalCount).toBe(2);
        const apiResults = await Scheduler.getResults(watch.id);
        expect(apiResults.newCount).toBe(2);
        expect(apiResults.items.find(item => item.link === 'new-link').isNew).toBe(true);
    });

    test.each([
        ['Mercari', 'https://jp.mercari.com/item/m123', 'https://jp.mercari.com/item/m456'],
        ['Yahoo', 'https://page.auctions.yahoo.co.jp/jp/auction/a123', 'https://page.auctions.yahoo.co.jp/jp/auction/a456'],
        ['PayPay Flea Market', 'https://paypayfleamarket.yahoo.co.jp/item/z123', 'https://paypayfleamarket.yahoo.co.jp/item/z456'],
        ['Suruga-ya', 'https://www.suruga-ya.jp/product/detail/602323035', 'https://www.suruga-ya.jp/product/detail/602325284'],
        ['Mandarake', 'https://order.mandarake.co.jp/order/detailPage/item?itemCode=123', 'https://order.mandarake.co.jp/order/detailPage/item?itemCode=456'],
        ['Fril', 'https://item.fril.jp/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'https://item.fril.jp/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb']
    ])('%s records a different listing ID with the same title as new', async (source, oldLink, newLink) => {
        const watch = await Watchlist.add({ term: 'same title', strict: false });
        Scheduler.saveResults(watch.id, [{ title: 'Garage Kit', link: oldLink, source }]);
        const oldDate = new Date(Date.now() - 60_000).toISOString();
        db.prepare('UPDATE results SET first_seen = ? WHERE watch_id = ?').run(oldDate, watch.id);
        Scheduler.clearNewFlags(watch.id);

        const result = Scheduler.saveResults(watch.id, [{ title: 'Garage Kit', link: newLink, source }]);
        expect(result.newItems.map(item => item.link)).toEqual([newLink]);
        const rows = db.prepare('SELECT link, first_seen, is_new, hidden FROM results WHERE watch_id = ? ORDER BY id').all(watch.id);
        expect(rows[0]).toMatchObject({ link: oldLink, first_seen: oldDate, is_new: 0, hidden: 1 });
        expect(rows[1]).toMatchObject({ link: newLink, is_new: 1, hidden: 0 });
        expect(rows[1].first_seen > oldDate).toBe(true);
    });

    test('preserves listing history when only a tracking parameter changes', async () => {
        const watch = await Watchlist.add({ term: 'tracked link', strict: false });
        const original = {
            title: 'Garage Kit', source: 'Mandarake',
            link: 'https://order.mandarake.co.jp/order/detailPage/item?itemCode=123&ref=list'
        };
        Scheduler.saveResults(watch.id, [original]);
        Scheduler.clearNewFlags(watch.id);

        const result = Scheduler.saveResults(watch.id, [{ ...original, link: original.link.replace('ref=list', 'lang=ja') }]);
        expect(result.newItems).toEqual([]);
        const rows = db.prepare('SELECT link, is_new, hidden FROM results WHERE watch_id = ?').all(watch.id);
        expect(rows).toEqual([{ link: original.link, is_new: 0, hidden: 0 }]);
    });

    test('preserves isNew flag on repeated runs and accurately counts new items', async () => {
        // Create a watch item
        const watch = await Watchlist.add({ term: 'test', strict: false });

        // Mock some results
        const resultsParamsRun1 = [
            { link: 'link1', title: 'item1', source: 'yahoo', price: '1000' },
            { link: 'link2', title: 'item2', source: 'mercari', price: '2000' }
        ];

        // First run
        const run1 = await Scheduler.saveResults(watch.id, resultsParamsRun1, 'test');
        expect(run1.newItems.length).toBe(2);
        expect(run1.totalCount).toBe(2);

        // Check meta
        const meta1 = db.prepare('SELECT new_count FROM results_meta WHERE watch_id = ?').get(watch.id);
        expect(meta1.new_count).toBe(2);

        // Second run with the same items plus one more
        const resultsParamsRun2 = [
            { link: 'link1', title: 'item1', source: 'yahoo', price: '1000' },
            { link: 'link2', title: 'item2', source: 'mercari', price: '2000' },
            { link: 'link3', title: 'item3', source: 'surugaya', price: '3000' }
        ];

        const run2 = await Scheduler.saveResults(watch.id, resultsParamsRun2, 'test');
        expect(run2.newItems.length).toBe(1); // Only 1 newly discovered item
        expect(run2.totalCount).toBe(3);

        const meta2 = db.prepare('SELECT new_count FROM results_meta WHERE watch_id = ?').get(watch.id);
        expect(meta2.new_count).toBe(3); // Should be 3 (2 old unread + 1 new unread)

        // Verify the existing items in DB still have is_new = 1
        const items = db.prepare('SELECT link, is_new FROM results WHERE watch_id = ?').all(watch.id);
        items.forEach(item => {
            expect(item.is_new).toBe(1);
        });

        // Mark explicitly read
        Scheduler.clearNewFlags(watch.id);

        const itemsRead = db.prepare('SELECT link, is_new FROM results WHERE watch_id = ?').all(watch.id);
        itemsRead.forEach(item => {
            expect(item.is_new).toBe(0); // Everything should become 0
        });

        const meta3 = db.prepare('SELECT new_count FROM results_meta WHERE watch_id = ?').get(watch.id);
        expect(meta3.new_count).toBe(0);

        // Third run
        const run3 = await Scheduler.saveResults(watch.id, resultsParamsRun2, 'test');
        expect(run3.newItems.length).toBe(0);

        const itemsRun3 = db.prepare('SELECT link, is_new FROM results WHERE watch_id = ?').all(watch.id);
        itemsRun3.forEach(item => {
            expect(item.is_new).toBe(0); // Should remain 0
        });

        const meta4 = db.prepare('SELECT new_count FROM results_meta WHERE watch_id = ?').get(watch.id);
        expect(meta4.new_count).toBe(0);
    });

    test('returns favorite price updates with old and new prices', async () => {
        const watch = await Watchlist.add({ term: 'favorite-price', strict: false });

        FavoriteItems.add(
            'favorite-link',
            'Favorite Price Item',
            '',
            '¥1,000',
            'mercari'
        );

        const run1 = await Scheduler.saveResults(watch.id, [
            { link: 'favorite-link', title: 'Favorite Price Item', source: 'mercari', price: '¥1,500' }
        ], 'favorite-price');

        expect(run1.favoritePriceUpdates).toHaveLength(1);
        expect(run1.favoritePriceUpdates[0].oldPrice).toBe('¥1,000');
        expect(run1.favoritePriceUpdates[0].newPrice).toBe('¥1,500');

        const storedUpdate = db.prepare('SELECT is_new, new_type FROM results WHERE watch_id = ? AND link = ?').get(watch.id, 'favorite-link');
        expect(storedUpdate.is_new).toBe(1);
        expect(storedUpdate.new_type).toBe('updated');

        const apiResults = await Scheduler.getResults(watch.id);
        expect(apiResults.newCount).toBe(1);
        expect(apiResults.items[0].isNew).toBe(true);
        expect(apiResults.items[0].isUpdated).toBe(true);
        expect(apiResults.items[0].newType).toBe('updated');

        const refreshedFavorite = FavoriteItems.getByUrlMap().get('favorite-link');
        expect(refreshedFavorite.price).toBe('¥1,500');

        Scheduler.clearNewFlags(watch.id);

        const run2 = await Scheduler.saveResults(watch.id, [
            { link: 'favorite-link', title: 'Favorite Price Item', source: 'mercari', price: '¥1,500' }
        ], 'favorite-price');

        expect(run2.favoritePriceUpdates).toHaveLength(0);
        const meta = db.prepare('SELECT new_count FROM results_meta WHERE watch_id = ?').get(watch.id);
        expect(meta.new_count).toBe(0);
    });

    test.each(['firstSeen', 'title', 'price', 'favorite'])('keeps unread favorite price updates ahead of seen results before pagination with %s sorting', async sortBy => {
        const watch = await Watchlist.add({ term: 'updated-order', strict: false });
        const favorite = { link: 'updated-favorite', title: 'Z Favorite', source: 'mercari', price: '1000' };
        const seen = { link: 'seen-result', title: 'A Seen', source: 'mercari', price: '100' };
        Scheduler.saveResults(watch.id, [favorite, seen]);
        Scheduler.clearNewFlags(watch.id);
        db.prepare('UPDATE results SET first_seen = ? WHERE link = ?').run('2000-01-01T00:00:00.000Z', favorite.link);
        FavoriteItems.add(favorite.link, favorite.title, '', favorite.price, favorite.source);
        Scheduler.saveResults(watch.id, [{ ...favorite, price: '1500' }, seen]);

        const options = { page: 1, pageSize: 1, sortBy, sortDirection: sortBy === 'firstSeen' ? 'desc' : 'asc', hidden: false };
        const firstPage = await Scheduler.getResults(watch.id, options);
        expect(firstPage.totalPages).toBe(2);
        expect(firstPage.items[0]).toMatchObject({ link: favorite.link, isNew: true, isUpdated: true });
        expect((await Scheduler.getResults(watch.id, { ...options, page: 2 })).items[0].link).toBe(seen.link);
        expect((await Scheduler.getResults(watch.id)).items[0].link).toBe(favorite.link);

        Scheduler.clearNewFlags(watch.id);
        const cleared = await Scheduler.getResults(watch.id, options);
        expect(cleared.items[0]).toMatchObject({ link: seen.link, isNew: false, isUpdated: false });
    });

    test('skips scraper error and missing-link results before saving', async () => {
        const watch = await Watchlist.add({ term: 'bad-results', strict: false });

        const run = await Scheduler.saveResults(watch.id, [
            { error: 'timeout of 30000ms exceeded', source: 'Mandarake' },
            { title: 'No Link Item', source: 'Mercari', price: '¥1,000' },
            { link: 'valid-link', title: 'Valid Item', source: 'Mandarake', price: '¥2,000' }
        ], 'bad-results');

        expect(run.newItems).toHaveLength(1);
        expect(run.newItems[0].link).toBe('valid-link');
        expect(run.totalCount).toBe(1);

        const rows = db.prepare('SELECT link, title, source FROM results WHERE watch_id = ?').all(watch.id);
        expect(rows).toEqual([
            { link: 'valid-link', title: 'Valid Item', source: 'Mandarake' }
        ]);

        const meta = db.prepare('SELECT new_count FROM results_meta WHERE watch_id = ?').get(watch.id);
        expect(meta.new_count).toBe(1);
    });

    test('returns server-side paginated, filtered, allowlisted-sort results when requested', async () => {
        const watch = await Watchlist.add({ term: 'paged-results', strict: false });
        await Scheduler.saveResults(watch.id, [
            { link: 'https://example.test/charlie', title: 'Charlie', source: 'Mercari', price: '300' },
            { link: 'https://example.test/alpha', title: 'Alpha', source: 'Mercari', price: '100' },
            { link: 'https://example.test/bravo', title: 'Bravo', source: 'Yahoo', price: '200' }
        ], 'paged-results');

        const paged = await Scheduler.getResults(watch.id, {
            page: 1,
            pageSize: 1,
            source: 'mercari',
            sortBy: 'title',
            sortDirection: 'asc'
        });

        expect(paged.total).toBe(2);
        expect(paged.page).toBe(1);
        expect(paged.pageSize).toBe(1);
        expect(paged.totalPages).toBe(2);
        expect(paged.items.map(item => item.title)).toEqual(['Alpha']);
        expect(paged.sources).toEqual(['Mercari', 'Yahoo']);

        const searched = await Scheduler.getResults(watch.id, {
            page: 1,
            pageSize: 10,
            search: 'bravo',
            sortBy: 'not_a_column; DROP TABLE results',
            sortDirection: 'ascending'
        });
        expect(searched.total).toBe(1);
        expect(searched.items[0].title).toBe('Bravo');
        expect(db.prepare('SELECT COUNT(*) AS count FROM results').get().count).toBe(3);
    });

    test('excludes blocked and blacklisted rows from paginated totals and pages', async () => {
        const watch = await Watchlist.add({ term: 'blocked-page', strict: false });
        await Scheduler.saveResults(watch.id, [
            { link: 'https://example.test/alpha', title: 'Alpha', source: 'Mercari', price: '100' },
            { link: 'https://example.test/bravo', title: 'Bravo Recast', source: 'Yahoo', price: '200' },
            { link: 'https://example.test/charlie', title: 'Charlie', source: 'Mercari', price: '300' }
        ], 'blocked-page');
        db.prepare('INSERT INTO blocked_items (id, url, blocked_at) VALUES (?, ?, ?)').run('blocked-1', 'https://example.test/alpha', new Date().toISOString());
        db.prepare('INSERT INTO blacklist (id, term, added_at) VALUES (?, ?, ?)').run('term-1', 'recast', new Date().toISOString());

        const paged = await Scheduler.getResults(watch.id, {
            page: 1,
            pageSize: 10,
            sortBy: 'title',
            sortDirection: 'asc',
            hidden: false
        });

        expect(paged.total).toBe(1);
        expect(paged.totalPages).toBe(1);
        expect(paged.items.map(item => item.title)).toEqual(['Charlie']);
        expect(paged.sources).toEqual(['Mercari']);
    });

    test('stores blocked observations without exposing, counting, or notifying them', async () => {
        const watch = await Watchlist.add({ term: 'blocked-observation', strict: false });
        BlockedItems.add('https://example.test/blocked', 'Blocked Item');
        FavoriteItems.add('https://example.test/blocked', 'Blocked Item', '', '100', 'Mercari');

        const saved = Scheduler.saveResults(watch.id, [
            { link: 'https://example.test/blocked', title: 'Blocked Item', source: 'Mercari', price: '200' },
            { link: 'https://example.test/visible', title: 'Visible Item', source: 'Mercari', price: '300' }
        ], 'blocked-observation');

        expect(saved.newItems.map(item => item.link)).toEqual(['https://example.test/visible']);
        expect(saved.favoritePriceUpdates).toEqual([]);
        expect(saved.totalCount).toBe(1);
        expect(db.prepare('SELECT hidden, is_new FROM results WHERE link = ?').get('https://example.test/blocked')).toEqual({ hidden: 1, is_new: 0 });
        expect(db.prepare('SELECT new_count FROM results_meta WHERE watch_id = ?').get(watch.id).new_count).toBe(1);
        expect(FavoriteItems.getByUrlMap().get('https://example.test/blocked').price).toBe('100');

        const legacy = await Scheduler.getResults(watch.id);
        expect(legacy.items.map(item => item.link)).toEqual(['https://example.test/visible']);
    });

    test('confirms and clears a blocked observation only after a successful source miss exceeds grace', async () => {
        const watch = await Watchlist.add({ term: 'blocked-missing', strict: false });
        const url = 'https://example.test/gone';
        BlockedItems.add(url, 'Gone Item');
        Scheduler.saveResults(watch.id, [{ link: url, title: 'Gone Item', source: 'Mercari' }], 'blocked-missing');
        db.prepare("UPDATE results SET last_seen = datetime('now', '-3 days') WHERE watch_id = ? AND link = ?").run(watch.id, url);

        Scheduler.saveResults(watch.id, [], 'blocked-missing', { successfulSources: new Set(['mercari']) });

        expect(db.prepare('SELECT 1 FROM results WHERE watch_id = ? AND link = ?').get(watch.id, url)).toBeUndefined();
        expect(db.prepare('SELECT missing_confirmed_at FROM blocked_items WHERE url = ?').get(url).missing_confirmed_at).not.toBeNull();
        expect(BlockedItems.clearMissingFromResults()).toBe(1);
    });

    test('does not age out a blocked observation when its source failed', async () => {
        const watch = await Watchlist.add({ term: 'blocked-failed-source', strict: false });
        const url = 'https://example.test/source-failed';
        BlockedItems.add(url, 'Source Failed Item');
        Scheduler.saveResults(watch.id, [{ link: url, title: 'Source Failed Item', source: 'Mercari' }], 'blocked-failed-source');
        db.prepare("UPDATE results SET last_seen = datetime('now', '-3 days') WHERE watch_id = ? AND link = ?").run(watch.id, url);

        Scheduler.saveResults(watch.id, [], 'blocked-failed-source', { successfulSources: new Set() });

        expect(db.prepare('SELECT hidden FROM results WHERE watch_id = ? AND link = ?').get(watch.id, url)).toEqual({ hidden: 1 });
        expect(db.prepare('SELECT missing_confirmed_at FROM blocked_items WHERE url = ?').get(url).missing_confirmed_at).toBeNull();
        expect(BlockedItems.clearMissingFromResults()).toBe(0);
    });

    test('source outcome tracking lets failures override successful term searches', () => {
        const outcomes = Scheduler.createSourceOutcomeTracker();
        outcomes.onProgress({ type: 'result', source: 'Mercari', items: [], partial: false });
        outcomes.onProgress({ type: 'result', source: 'Yahoo', items: [], partial: false });
        outcomes.onProgress({ type: 'error', source: 'Mercari', error: 'timeout' });

        expect([...outcomes.successfulSources()]).toEqual(['yahoo']);
    });
});

test('a retained Apify auction survives ordinary searches and cleanup until rechecked', async () => {
    const watch = await Watchlist.add({ term: 'kit' });
    const row = { title: 'kit', link: 'https://page.auctions.yahoo.co.jp/jp/auction/a1234567890', source: 'Yahoo' };
    Scheduler.saveResults(watch.id, [row]);
    const state = { matches: { kit: [row] }, charges: [] };
    db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('__apify_yahoo_v1', JSON.stringify(state));
    db.prepare('UPDATE results SET last_seen = ?').run('2026-01-01T00:00:00Z');
    Cleanup.cleanupExpiredResults();
    const retained = Scheduler.retainedYahoo(watch);
    expect(retained.size).toBe(1);
    expect(Scheduler.saveResults(watch.id, [], '', { successfulSources: new Set(['yahoo']), retained }).totalCount).toBe(1);
    expect(Scheduler.saveResults(watch.id, [], '', { successfulSources: new Set(), removed: retained }).totalCount).toBe(0);
});
