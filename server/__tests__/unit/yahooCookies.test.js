const {
    cookiesToHeader,
    getSearchStrategy,
    hasValidCookies,
    isUsableYahooCookie,
    stripCookieOnUnsafeRedirect
} = require('../../scrapers/yahoo');

const futureExpiry = Math.floor(Date.now() / 1000) + 3600;
const pastExpiry = Math.floor(Date.now() / 1000) - 3600;

describe('Yahoo cookie handling', () => {
    test('selects authenticated native search only for a valid Yahoo auth cookie', () => {
        expect(getSearchStrategy([
            { name: 'A', value: 'session-value', domain: '.yahoo.co.jp', expirationDate: futureExpiry }
        ])).toBe('authenticated-native');

        expect(getSearchStrategy([
            { name: 'B', value: 'analytics-value', domain: '.yahoo.co.jp', expirationDate: futureExpiry }
        ])).toBe('doorzo-first');
        expect(getSearchStrategy(null)).toBe('doorzo-first');
        expect(getSearchStrategy(null, { mode: 'live' })).toBe('native-first');
        expect(getSearchStrategy([
            { name: 'A', value: 'session-value', domain: '.yahoo.co.jp', expirationDate: futureExpiry }
        ], { mode: 'live' })).toBe('authenticated-native');
    });

    test('accepts Yahoo session cookies and rejects expired or foreign cookies', () => {
        expect(isUsableYahooCookie({
            name: 'T', value: 'session-value', domain: 'auctions.yahoo.co.jp', expirationDate: null
        })).toBe(true);
        expect(hasValidCookies([
            { name: 'T', value: 'session-value', domain: '.yahoo.co.jp', expirationDate: pastExpiry }
        ])).toBe(false);
        expect(hasValidCookies([
            { name: 'A', value: 'session-value', domain: '.example.com', expirationDate: futureExpiry }
        ])).toBe(false);
        expect(hasValidCookies([
            { name: 'A', value: 'session-value', domain: 'login.yahoo.co.jp', hostOnly: true, expirationDate: futureExpiry }
        ])).toBe(false);
        expect(hasValidCookies([
            { name: 'A', value: 'session-value', domain: '.yahoo.co.jp', path: '/account', expirationDate: futureExpiry }
        ])).toBe(false);
        expect(hasValidCookies([
            { name: 'A', value: '', domain: '.yahoo.co.jp', expirationDate: futureExpiry }
        ])).toBe(false);
        expect(hasValidCookies([
            { name: 'A', value: 'session-value', domain: 'co.jp', expirationDate: futureExpiry }
        ])).toBe(false);
        expect(hasValidCookies([
            { name: 'a', value: 'session-value', domain: '.yahoo.co.jp', expirationDate: futureExpiry }
        ])).toBe(false);
        expect(hasValidCookies([
            { name: 'A', value: 'session-value', domain: '.yahoo.co.jp', expirationDate: 'not-a-date' }
        ])).toBe(false);
    });

    test('builds a header only from safe, unexpired Yahoo cookies', () => {
        const header = cookiesToHeader([
            { name: 'A', value: 'auth-value', domain: '.yahoo.co.jp', expirationDate: futureExpiry },
            { name: 'Y', value: 'prefs-value', domain: 'auctions.yahoo.co.jp' },
            { name: 'expired', value: 'old', domain: '.yahoo.co.jp', expirationDate: pastExpiry },
            { name: 'foreign', value: 'secret', domain: '.example.com', expirationDate: futureExpiry },
            { name: 'unsafe', value: 'one; injected=two', domain: '.yahoo.co.jp', expirationDate: futureExpiry }
        ]);

        expect(header).toBe('A=auth-value; Y=prefs-value');
        expect(header).not.toContain('secret');
        expect(header).not.toContain('injected');
    });

    test('removes cookies from redirects to a different hostname', () => {
        const crossHost = { hostname: 'login.yahoo.co.jp', protocol: 'https:', headers: { Cookie: 'A=auth-value', Accept: 'text/html' } };
        stripCookieOnUnsafeRedirect(crossHost);
        expect(crossHost.headers).toEqual({ Accept: 'text/html' });

        const insecure = { hostname: 'auctions.yahoo.co.jp', protocol: 'http:', headers: { Cookie: 'A=auth-value' } };
        stripCookieOnUnsafeRedirect(insecure);
        expect(insecure.headers).toEqual({});

        const sameHost = { hostname: 'auctions.yahoo.co.jp', protocol: 'https:', headers: { Cookie: 'A=auth-value' } };
        stripCookieOnUnsafeRedirect(sameHost);
        expect(sameHost.headers.Cookie).toBe('A=auth-value');
    });
});

describe('Yahoo live/watch provider routing', () => {
    const nativePage = (items, totalResultsAvailable = items.length, isVectorSearch = false) => ({
        status: 200,
        data: `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
            props: { pageProps: { initialState: { search: { items: {
                listing: { items, totalResultsAvailable, metadata: { searchEngineStatus: '200', isVectorSearch } }
            } } } } }
        })}</script>`
    });

    function loadYahoo({ nativeGet, doorzoPost, cookies = null, realBottleneck = false }) {
        const retry = jest.fn();
        retry.exponentialDelay = jest.fn(() => 100);
        retry.isNetworkOrIdempotentRequestError = jest.fn(() => false);

        jest.resetModules();
        jest.doMock('axios', () => ({
            create: jest.fn(() => ({ get: nativeGet })),
            post: doorzoPost,
            get: jest.fn()
        }));
        jest.doMock('axios-retry', () => ({ default: retry }));
        if (realBottleneck) {
            jest.dontMock('bottleneck');
        } else {
            jest.doMock('bottleneck', () => class {
                wrap(task) { return task; }
            });
        }
        jest.doMock('puppeteer', () => ({ launch: jest.fn() }));
        jest.doMock('fs', () => ({
            ...jest.requireActual('fs'),
            accessSync: jest.fn(() => {
                if (cookies) return;
                const error = new Error('missing');
                error.code = 'ENOENT';
                throw error;
            }),
            readFileSync: jest.fn(() => JSON.stringify(cookies || []))
        }));

        return { yahoo: require('../../scrapers/yahoo'), retry, tamaGet: require('axios').get };
    }

    test('keeps cookie-free watch searches on Doorzo', async () => {
        const nativeGet = jest.fn();
        const doorzoPost = jest.fn().mockResolvedValue({ data: { data: { list: [] } } });
        const { yahoo } = loadYahoo({ nativeGet, doorzoPost });

        await expect(yahoo.search('test', false, false, 'yahoo', [], null, { mode: 'watch' })).resolves.toEqual([]);

        expect(doorzoPost).toHaveBeenCalledTimes(1);
        expect(nativeGet).not.toHaveBeenCalled();
    });

    test('skips the final empty Doorzo request only when the count and next link agree', async () => {
        const page = (id, total) => ({ data: { data: {
            list: [{ Asin: id, Name: 'test item', BidJPYPrice: 500 }],
            nextPage: { Link: '', Active: false }, searchNum: total
        } } });
        const doorzoPost = jest.fn()
            .mockResolvedValueOnce(page('a1234567890', '2'))
            .mockResolvedValueOnce(page('b1234567890', '2'));
        const { yahoo } = loadYahoo({ nativeGet: jest.fn(), doorzoPost });
        const rows = await yahoo.search('test', true, false, 'yahoo');
        expect(rows).toHaveLength(2);
        expect(doorzoPost).toHaveBeenCalledTimes(2);
    });

    const tamaRow = {
        auction_id: 'a1234567890', title: 'test item', price: 500,
        end_epoch: 2100000000, fixed_price: true
    };
    const missing = { title: 'test item', link: 'https://page.auctions.yahoo.co.jp/jp/auction/a1234567890' };

    test('checks a missing active auction and merges strict, unique, unexpired matches', async () => {
        const doorzoPost = jest.fn().mockResolvedValueOnce({ data: { data: { list: [
            { Asin: 'b1234567890', Name: 'test item', BidJPYPrice: 300 }
        ] } } }).mockResolvedValue({ data: { data: { list: [] } } });
        const { yahoo, tamaGet } = loadYahoo({ nativeGet: jest.fn(), doorzoPost });
        tamaGet.mockResolvedValueOnce({ data: { rows: [
            { ...tamaRow, auction_id: 'b1234567890' },
            { ...tamaRow, title: 'irrelevant', auction_id: 'c1234567890' },
            { ...tamaRow, end_epoch: 1, auction_id: 'd1234567890' }
        ], has_next: true } }).mockResolvedValueOnce({ data: { rows: [tamaRow], has_next: false } });
        const rows = await yahoo.search('test', true, false, 'yahoo', [], null, { previousYahoo: [missing] });
        expect(rows).toEqual([
            expect.objectContaining({ bidPrice: '¥300' }),
            expect.objectContaining({ link: missing.link, bidPrice: 'N/A', binPrice: '¥500' })
        ]);
        expect(tamaGet).toHaveBeenCalledTimes(2);
    });

    test('checks suspicious empty results and preserves primary results on timeout', async () => {
        const doorzoPost = jest.fn().mockResolvedValue({ data: { data: { list: [] } } });
        const { yahoo, tamaGet } = loadYahoo({ nativeGet: jest.fn(), doorzoPost });
        tamaGet.mockRejectedValueOnce(new Error('timeout'));
        await expect(yahoo.search('test', true, false, 'yahoo', [], null, { previousYahoo: [missing] }))
            .resolves.toEqual([]);
        expect(tamaGet).toHaveBeenCalledTimes(1);
        await yahoo.search('other', true, false, 'yahoo', [], null, { previousYahoo: [missing] });
        expect(tamaGet).toHaveBeenCalledTimes(1);
    });

    test('uses strict New Tama matches when Doorzo sends malformed data', async () => {
        const nativeGet = jest.fn();
        const doorzoPost = jest.fn().mockResolvedValue({ data: { error: 'invalid' } });
        const { yahoo, tamaGet } = loadYahoo({ nativeGet, doorzoPost });
        tamaGet.mockResolvedValue({ data: { rows: [tamaRow], has_next: false } });
        await expect(yahoo.search('test', true, false, 'yahoo')).resolves.toEqual([
            expect.objectContaining({ link: missing.link })
        ]);
        expect(nativeGet).not.toHaveBeenCalled();
    });

    test('uses native Yahoo first for cookie-free live searches', async () => {
        const nativeGet = jest.fn().mockResolvedValue({
            status: 200,
            data: '<ul class="Products__items"><li class="Product"><a class="Product__titleLink" href="https://auctions.yahoo.co.jp/jp/auction/live1">live item</a><span class="Product__priceValue">500円</span></li></ul>'
        });
        const doorzoPost = jest.fn();
        const { yahoo, retry } = loadYahoo({ nativeGet, doorzoPost });

        await expect(yahoo.search('test', false, false, 'yahoo', [], null, { mode: 'live' })).resolves.toEqual([
            expect.objectContaining({ title: 'live item', price: '¥500' })
        ]);

        expect(nativeGet).toHaveBeenCalledTimes(1);
        expect(doorzoPost).not.toHaveBeenCalled();
        expect(retry).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            retries: 2,
            shouldResetTimeout: true
        }));
    });

    test('returns Mokou auctions from the embedded native results with their bid and buy prices', async () => {
        const title = '藤原妹紅 ガレージキット';
        const nativeGet = jest.fn().mockResolvedValue(nativePage([
            { auctionId: 'x1240546901', title, price: 30000, endTime: '2026-11-27T19:21:51+09:00' },
            { auctionId: 'l1238698003', title, price: 35500, buyNowPrice: 35500, isFixedPrice: true },
            { auctionId: 'z123', title, price: 42000, isFleamarketItem: true },
            { auctionId: 'o123', title, price: 500, prefectureCode: '48' }
        ]));
        const doorzoPost = jest.fn();
        const { yahoo } = loadYahoo({ nativeGet, doorzoPost });

        await expect(yahoo.search(title, true, false, 'yahoo', [], null, { mode: 'live' })).resolves.toEqual([
            expect.objectContaining({
                link: 'https://page.auctions.yahoo.co.jp/jp/auction/x1240546901', bidPrice: '¥30,000',
                binPrice: 'N/A', endTime: '2026-11-27T10:21:51.000Z'
            }),
            expect.objectContaining({
                link: 'https://page.auctions.yahoo.co.jp/jp/auction/l1238698003', bidPrice: 'N/A', binPrice: '¥35,500'
            })
        ]);
        expect(nativeGet).toHaveBeenCalledTimes(1);
        expect(doorzoPost).not.toHaveBeenCalled();
    });

    test('keeps timed Yahoo auctions flagged as shopping items and excludes unrelated cards', async () => {
        const timedCard = {
            title: 'test item', price: 500, isShoppingItem: true,
            startTime: '2026-12-15T21:27:11+09:00', endTime: '2026-12-17T21:27:11+09:00'
        };
        const nativeGet = jest.fn().mockResolvedValue(nativePage([
            { ...timedCard, auctionId: 'm1244537831' },
            { ...timedCard, auctionId: 'l1247321062', isFixedPrice: true, buyNowPrice: 750 },
            { ...timedCard, auctionId: 'n1244537832', startTime: undefined },
            { ...timedCard, auctionId: 's1244537833', isFleamarketItem: true },
            { ...timedCard, auctionId: 'storeproduct12' }
        ]));
        const { yahoo } = loadYahoo({ nativeGet, doorzoPost: jest.fn() });

        await expect(yahoo.search('test', true, false, 'yahoo', [], null, { mode: 'live' })).resolves.toEqual([
            expect.objectContaining({ link: 'https://page.auctions.yahoo.co.jp/jp/auction/m1244537831', bidPrice: '¥500' }),
            expect.objectContaining({ link: 'https://page.auctions.yahoo.co.jp/jp/auction/l1247321062', binPrice: '¥750' })
        ]);
    });

    test('continues native pagination when the first page only contains excluded marketplace listings', async () => {
        const firstPage = Array.from({ length: 50 }, (_, i) => ({
            auctionId: `z${i}`, title: 'test item', isFleamarketItem: true
        }));
        const nativeGet = jest.fn()
            .mockResolvedValueOnce(nativePage(firstPage, 51))
            .mockResolvedValueOnce(nativePage([{ auctionId: 'a51', title: 'test item', price: 500 }], 51));
        const doorzoPost = jest.fn();
        const { yahoo } = loadYahoo({ nativeGet, doorzoPost });

        await expect(yahoo.search('test', true, false, 'yahoo', [], null, { mode: 'live' })).resolves.toEqual([
            expect.objectContaining({ link: 'https://page.auctions.yahoo.co.jp/jp/auction/a51' })
        ]);
        expect(nativeGet).toHaveBeenCalledTimes(2);
        expect(doorzoPost).not.toHaveBeenCalled();
    });

    test('falls back when native HTML is neither a legacy result list nor readable embedded results', async () => {
        const nativeGet = jest.fn().mockResolvedValue({ status: 200, data: '<html>unknown result layout</html>' });
        const doorzoPost = jest.fn().mockResolvedValue({ data: { data: { list: [] } } });
        const { yahoo } = loadYahoo({ nativeGet, doorzoPost });

        await expect(yahoo.search('test', false, false, 'yahoo', [], null, { mode: 'live' })).resolves.toEqual([]);
        expect(doorzoPost).toHaveBeenCalledTimes(1);
    });

    test('keeps authenticated watch searches native after another term times out', async () => {
        const timeout = Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' });
        const nativeGet = jest.fn().mockRejectedValue(timeout);
        const doorzoPost = jest.fn().mockResolvedValue({ data: { data: { list: [] } } });
        const cookies = [{ name: 'A', value: 'auth-value', domain: '.yahoo.co.jp', expirationDate: futureExpiry }];
        const { yahoo } = loadYahoo({ nativeGet, doorzoPost, cookies });

        await expect(yahoo.search('first', false, false, 'yahoo', [], null, { mode: 'watch' })).resolves.toEqual([]);
        await expect(yahoo.search('second', false, false, 'yahoo', [], null, { mode: 'watch' })).resolves.toEqual([]);

        expect(nativeGet).toHaveBeenCalledTimes(2);
        expect(nativeGet).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
            headers: { Cookie: 'A=auth-value' }
        }));
        expect(doorzoPost).toHaveBeenCalledTimes(2);
        expect(yahoo.getNativeState()).toMatchObject({
            cooldown: false,
            cooldownReason: null,
            maxConcurrent: 4
        });
    });

    test('opens native cooldown only for a definite Yahoo challenge response', async () => {
        const blocked = Object.assign(new Error('Request failed with status code 500'), {
            response: { status: 500, data: '<html>しばらく時間をおいてから再度お試しください</html>' }
        });
        const nativeGet = jest.fn().mockRejectedValue(blocked);
        const doorzoPost = jest.fn().mockResolvedValue({ data: { data: { list: [] } } });
        const { yahoo } = loadYahoo({ nativeGet, doorzoPost });

        await expect(yahoo.search('first', false, false, 'yahoo', [], null, { mode: 'live' })).resolves.toEqual([]);
        await expect(yahoo.search('second', false, false, 'yahoo', [], null, { mode: 'live' })).resolves.toEqual([]);

        expect(nativeGet).toHaveBeenCalledTimes(1);
        expect(doorzoPost).toHaveBeenCalledTimes(2);
        expect(yahoo.getNativeState()).toMatchObject({ cooldown: true });
    });

    test('stops queued native searches when one concurrent request is blocked', async () => {
        const releases = [];
        const nativeGet = jest.fn().mockImplementation(() => new Promise(resolve => {
            releases.push(resolve);
        }));
        const doorzoPost = jest.fn().mockResolvedValue({ data: { data: { list: [] } } });
        const { yahoo } = loadYahoo({ nativeGet, doorzoPost, realBottleneck: true });

        const searches = Array.from({ length: 5 }, (_, index) =>
            yahoo.search(`term-${index}`, false, false, 'yahoo', [], null, { mode: 'live' })
        );
        while (nativeGet.mock.calls.length < 4) {
            await new Promise(resolve => setTimeout(resolve, 25));
        }

        releases[0]({
            status: 500,
            data: '<html>しばらく時間をおいてから再度お試しください</html>'
        });
        const product = '<ul class="Products__items"><li class="Product"><a class="Product__titleLink" href="https://auctions.yahoo.co.jp/jp/auction/concurrent1">item</a><span class="Product__priceValue">100円</span></li></ul>';
        for (const release of releases.slice(1)) release({ status: 200, data: product });

        const results = await Promise.all(searches);
        expect(results[0]).toEqual([]);
        expect(results.slice(1, 4)).toEqual([
            [expect.objectContaining({ title: 'item' })],
            [expect.objectContaining({ title: 'item' })],
            [expect.objectContaining({ title: 'item' })]
        ]);
        expect(results[4]).toEqual([]);
        expect(nativeGet).toHaveBeenCalledTimes(4);
        expect(doorzoPost).toHaveBeenCalledTimes(2);
        expect(yahoo.getNativeState()).toMatchObject({ cooldown: true, maxConcurrent: 4 });
    }, 10000);
});

describe('Yahoo authenticated search routing', () => {
    test('searches adult and standard scopes directly while deduplicating Yahoo results', async () => {
        const product = `
            <li class="Product">
                <a class="Product__titleLink" href="https://auctions.yahoo.co.jp/jp/auction/test123">test item</a>
                <span class="Product__priceValue">100円</span>
            </li>`;
        const nativeGet = jest.fn()
            .mockResolvedValueOnce({ data: `<ul class="Products__items">${product}${product}</ul>` })
            .mockResolvedValueOnce({ data: '<html><body>お探しのページは見つかりませんでした</body></html>' });
        const doorzoPost = jest.fn();
        const retry = jest.fn();
        retry.exponentialDelay = jest.fn();
        retry.isNetworkOrIdempotentRequestError = jest.fn(() => false);

        jest.resetModules();
        jest.doMock('axios', () => ({
            create: jest.fn(() => ({ get: nativeGet })),
            post: doorzoPost
        }));
        jest.doMock('axios-retry', () => ({ default: retry }));
        jest.doMock('bottleneck', () => class {
            wrap(task) { return task; }
        });
        jest.doMock('puppeteer', () => ({ launch: jest.fn() }));
        jest.doMock('fs', () => ({
            ...jest.requireActual('fs'),
            accessSync: jest.fn(),
            readFileSync: jest.fn(() => JSON.stringify([
                { name: 'A', value: 'auth-value', domain: '.yahoo.co.jp', expirationDate: futureExpiry },
                { name: 'foreign', value: 'secret', domain: '.example.com', expirationDate: futureExpiry }
            ]))
        }));

        const yahoo = require('../../scrapers/yahoo');
        await expect(yahoo.search('test', false, false, 'yahoo')).resolves.toEqual([
            expect.objectContaining({
                title: 'test item',
                link: 'https://auctions.yahoo.co.jp/jp/auction/test123',
                price: '¥100'
            })
        ]);

        expect(doorzoPost).not.toHaveBeenCalled();
        expect(nativeGet).toHaveBeenNthCalledWith(
            1,
            expect.stringMatching(/\/search\/search\?p=test.*auccat=26146/),
            expect.objectContaining({
                headers: { Cookie: 'A=auth-value' },
                beforeRedirect: expect.any(Function)
            })
        );
        expect(nativeGet).toHaveBeenNthCalledWith(
            2,
            expect.not.stringContaining('auccat=26146'),
            expect.objectContaining({ headers: { Cookie: 'A=auth-value' } })
        );
    });
});
