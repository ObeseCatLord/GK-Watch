const axios = require('axios');
const MockAdapter = require('axios-mock-adapter');
const fril = require('../../scrapers/fril');

const backupUrl = /^https:\/\/www\.j-subculture\.com\/en\/searches\/rakuma-lists/;
const nativeUrl = /^https:\/\/fril\.jp\/s\?/;
const doorzoUrl = 'https://sig.doorzo.com/';
const itemId = 'edd0871f2af74b9d826e09a584994285';
const itemUrl = `https://item.fril.jp/${itemId}`;
const backupPage = (total, link, hasNext = false) => `
    <div class="showing">We could find ${total} results for garage kit</div>
    ${link ? `<div class="product-title"><a href="?shopping_url=${encodeURIComponent(link)}">Asuka garage kit</a></div>` : ''}
    ${hasNext ? '<div class="shop-pagination"><a href="?keyword=garage+kit&amp;page=2">2</a></div>' : ''}
`;

describe('Rakuma provider order', () => {
    let mock;

    beforeEach(() => {
        mock = new MockAdapter(axios);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        mock.restore();
    });

    test('returns canonical J-Subculture results when the final page has fewer cards than the reported total', async () => {
        mock.onGet(backupUrl).reply(200, `
            <div class="showing">We could find 2 results for garage kit</div>
            <div class="product-item">
                <h6 class="product-title">
                    <a href="?shopping_url=${encodeURIComponent(itemUrl + '?ref=search')}">Asuka garage kit</a>
                </h6>
                <span class="cur-price-main"><span class="num">9,500</span> JPY</span>
            </div>
            <ul class="shop-pagination"><li><a class="disabled" href="#">1</a></li></ul>`);

        await expect(fril.search('garage kit')).resolves.toEqual([
            expect.objectContaining({ title: 'Asuka garage kit', link: itemUrl, price: '¥9,500' })
        ]);
        expect(mock.history.get.filter(r => backupUrl.test(r.url))).toHaveLength(1);
    });

    test('falls back to Doorzo with the Rakuma selector and skips IDs from other sites', async () => {
        mock.onGet(backupUrl).reply(502);
        mock.onGet(doorzoUrl).reply(200, {
            code: 0,
            data: { items: [
                { Asin: itemId, Name: 'Asuka garage kit', JPYPrice: 9500 },
                { Url: 'z123', Name: 'Another garage kit', JPYPrice: 8000 }
            ] }
        });

        await expect(fril.search('garage kit')).resolves.toEqual([
            expect.objectContaining({ link: itemUrl })
        ]);
        expect(mock.history.get.map(request => request.url)).toEqual([expect.stringMatching(nativeUrl), doorzoUrl]);
        expect(mock.history.get[1].params.website).toBe('rakuma');
    });

    test('uses only the native in-stock search when it completes with matches', async () => {
        mock.onGet(backupUrl).reply(502);
        mock.onGet(doorzoUrl).reply(502);
        const otherUrl = `https://item.fril.jp/${'b'.repeat(32)}`;
        const card = link => `<div class="item-box">
            <div class="item-box__image-wrapper"><a href="${link}"></a></div>
            <div class="item-box__item-name"><span>Asuka garage kit</span></div>
            <div class="item-box__item-price">¥12,000</div>
        </div>`;
        mock.onGet(nativeUrl).reply(({ url }) => {
            const next = new URL(url).searchParams.get('page') === '2';
            return [200, `<div class="search_tab">${next ? card(otherUrl) : card(itemUrl) +
                '<nav class="pagination"><a href="/s?query=garage+kit&amp;transaction=selling&amp;page=2">2</a></nav>'}</div>`];
        });

        await expect(fril.search('garage kit')).resolves.toEqual([
            expect.objectContaining({ link: itemUrl }),
            expect.objectContaining({ link: otherUrl })
        ]);
        expect(mock.history.get.map(request => request.url)).toEqual([
            expect.stringMatching(nativeUrl), expect.stringMatching(nativeUrl)
        ]);
        expect(new URL(mock.history.get[0].url).searchParams.get('transaction')).toBe('selling');
    });

    test('an explicit empty final page preserves prior listings without retrying other providers', async () => {
        mock.onGet(backupUrl).replyOnce(200, `
            <div class="showing">We could find 2 results for garage kit</div>
            <div class="product-title"><a href="?shopping_url=${encodeURIComponent(itemUrl)}">Asuka garage kit</a></div>
            <div class="shop-pagination"><a href="?keyword=garage+kit&amp;page=2">2</a></div>`);
        mock.onGet(backupUrl).replyOnce(200, `
            <div class="showing">We could find 2 results for garage kit</div>
            <div class="no_search_result">No items matched your search.</div>`);
        await expect(fril.search('garage kit')).resolves.toEqual([expect.objectContaining({ link: itemUrl })]);
        expect(mock.history.get.filter(r => backupUrl.test(r.url))).toHaveLength(2);
    });

    test('an explicit empty backup confirms an empty search', async () => {
        mock.onGet(backupUrl).reply(200, '<div class="showing">We could find 0 results for garage kit</div>');
        await expect(fril.search('garage kit')).resolves.toEqual([]);
        expect(mock.history.get.filter(r => backupUrl.test(r.url))).toHaveLength(1);
    });

    test('stops at a terminal empty page when the upstream total falls below the page boundary', async () => {
        mock.onGet(backupUrl).replyOnce(200, backupPage(2, itemUrl, true));
        mock.onGet(backupUrl).replyOnce(200, backupPage(1));

        await expect(fril.search('garage kit')).resolves.toEqual([expect.objectContaining({ link: itemUrl })]);
        expect(mock.history.get.filter(r => backupUrl.test(r.url))).toHaveLength(2);
    });

    test('recovers an intermittent stalled page before switching providers', async () => {
        const nextItem = `https://item.fril.jp/${'b'.repeat(32)}`;
        mock.onGet(backupUrl).replyOnce(200, backupPage(2, itemUrl, true));
        mock.onGet(backupUrl).replyOnce(200, backupPage(2, itemUrl));
        mock.onGet(backupUrl).replyOnce(200, backupPage(2, nextItem));

        await expect(fril.search('garage kit')).resolves.toEqual([
            expect.objectContaining({link: itemUrl}), expect.objectContaining({link: nextItem})
        ]);
        expect(mock.history.get.at(-1).url).toBe(mock.history.get.at(-2).url);
        expect(mock.history.get.filter(r => backupUrl.test(r.url))).toHaveLength(3);
    });

    test('merges partial Doorzo results when J-Subculture repeats a page', async () => {
        const html = `<div class="showing">We could find 2 results for garage kit</div>
            <div class="product-title"><a href="?shopping_url=${encodeURIComponent(itemUrl)}">Asuka garage kit</a></div>
            <div class="shop-pagination"><a href="?keyword=garage+kit&amp;page=2">2</a></div>`;
        const secondId = 'c'.repeat(32);
        mock.onGet(backupUrl).reply(200, html);
        mock.onGet(doorzoUrl).replyOnce(200, {
            code: 0,
            data: { items: [{ Asin: secondId, Name: 'Another garage kit' }], nextPageToken: 'next' }
        });
        const results = await fril.search('garage kit');
        expect(results.map(item => item.link)).toEqual([`https://item.fril.jp/${secondId}`, itemUrl]);
        expect(mock.history.get.filter(r => backupUrl.test(r.url))).toHaveLength(3);
    });

    test('preserves partial results from both providers when pagination fails', async () => {
        const doorzoId = 'b'.repeat(32);
        const nativeUrlItem = `https://item.fril.jp/${'c'.repeat(32)}`;
        mock.onGet(backupUrl).replyOnce(200, backupPage(2, itemUrl, true));
        mock.onGet(backupUrl).reply(502);
        mock.onGet(doorzoUrl).replyOnce(200, {
            code: 0,
            data: { items: [{ Asin: doorzoId, Name: 'Another garage kit' }], nextPageToken: 'page-2' }
        });
        mock.onGet(doorzoUrl).reply(502);
        mock.onGet(nativeUrl).replyOnce(200, `<div class="search_tab"><nav class="pagination"><a href="/s?query=garage+kit&amp;page=2">2</a></nav><div class="item-box">
            <div class="item-box__image-wrapper"><a href="${nativeUrlItem}"></a></div>
            <div class="item-box__item-name"><span>Native garage kit</span></div>
        </div></div>`);

        const results = await fril.search('garage kit');
        expect(results.map(item => item.link)).toEqual([nativeUrlItem, `https://item.fril.jp/${doorzoId}`, itemUrl]);
        expect(mock.history.get[1].url).toMatch(nativeUrl);
    });

    test('checks Doorzo when native Rakuma returns unrelated suggestions', async () => {
        mock.onGet(doorzoUrl).reply(200, { code: 0, data: { items: [{ Asin: itemId, Name: '博麗霊夢 ガレージキット' }] } });
        mock.onGet(nativeUrl).reply(200, `<div class="search_tab"><div class="item-box">
            <div class="item-box__image-wrapper"><a href="${itemUrl}"></a></div>
            <div class="item-box__item-name"><span>博麗霊夢 ポスター</span></div>
        </div></div>`);
        expect(await fril.search('博麗霊夢 ガレージキット')).toEqual([expect.objectContaining({link: itemUrl})]);
        expect(mock.history.get.map(r => r.url)).toEqual([expect.stringMatching(nativeUrl), doorzoUrl]);
    });

    test('deduplicates native hits by ID and skips both backups', async () => {
        const other = 'c'.repeat(32);
        mock.onGet(doorzoUrl).reply(200, { code: 0, data: { items: [{ Asin: itemId, Name: 'Asuka garage kit' }] } });
        const card = id => `<div class="item-box">
            <div class="item-box__image-wrapper"><a href="https://item.fril.jp/${id}"></a></div>
            <div class="item-box__item-name"><span>Asuka garage kit</span></div>
        </div>`;
        mock.onGet(nativeUrl).reply(200, `<div class="search_tab">${card(itemId)}${card(other)}${card(itemId)}</div>`);
        expect((await fril.search('garage kit')).map(i => i.link)).toEqual([itemUrl, `https://item.fril.jp/${other}`]);
        expect(mock.history.get).toHaveLength(1);
    });

    test('returns a provider failure when native Rakuma serves a challenge page', async () => {
        mock.onGet(backupUrl).reply(502);
        mock.onGet(doorzoUrl).reply(502);
        mock.onGet(nativeUrl).reply(200, '<html>challenge page</html>');
        await expect(fril.search('garage kit')).resolves.toBeNull();
    });
});
