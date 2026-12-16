const db = require('../models/database');
const { matchesQuery, parseQuery } = require('../utils/queryMatcher');
const { mapNativeListing } = require('./yahoo');

const WINDOW = 31 * 86400000;
const BUDGET = 4500; // Thousandths of a dollar
const LIMIT = 10;
const STATE = '__apify_yahoo_v1';
const ACTOR = 'lentic_clockss~yahoo-auctions-jp-scraper';

function read() {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(STATE);
    return row ? JSON.parse(row.value) : { charges: [], matches: {} };
}

function write(state) {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(STATE, JSON.stringify(state));
}

const quotaMessage = 'Apify lifetime free run limit reached. Using regular Yahoo and saved matches.';
const keyId = key => require('node:crypto').createHash('sha256').update(key).digest('hex');

function quotaReached(run) {
    return /free plan limit reached|lifetime allowance/i.test(run.statusMessage || '');
}

function block(state, key) {
    state.blockedKey = keyId(key);
    state.message = quotaMessage;
    state.nextAt = null;
    write(state);
}

function status(key) {
    const { nextAt, message, blockedKey } = read();
    if (blockedKey) return key && blockedKey === keyId(key) ? { nextAt: null, message: quotaMessage } : {};
    return { nextAt, message };
}

function interval(cost) {
    const runs = Math.max(1, Math.floor(BUDGET / cost));
    return Math.ceil(WINDOW / runs);
}

function eligible(item) {
    return item.active !== false && item.enabledSites?.yahoo !== false;
}

function mapAuction(row, allowInternational) {
    return mapNativeListing([{
        ...row,
        isFixedPrice: String(row.isFixedPrice).toLowerCase() === 'true',
        isShoppingItem: String(row.isShoppingItem).toLowerCase() === 'true',
        isFleamarketItem: String(row.isFleamarketItem).toLowerCase() === 'true'
    }], allowInternational, 'yahoo');
}

function collect(rows, terms, allowInternational) {
    const found = new Map(terms.map(term => [term, []]));
    for (const row of rows) {
        if (row.rowType !== 'auction' || !found.has(row.searchQuery) ||
            !Array.isArray(row.categoryPath) || !row.categoryPath.map(String).includes('26146')) {
            throw new Error('Unexpected auction response');
        }
        if (String(row.isSold).toLowerCase() === 'true' || !(Date.parse(row.endTime) > Date.now()) ||
            !matchesQuery(row.title, parseQuery(row.searchQuery), true)) continue;
        found.get(row.searchQuery).push(...mapAuction(row, allowInternational));
    }
    return found;
}

function mergeMatches(previous, found, rows, partial) {
    const matches = Object.assign(Object.create(null), previous);
    for (const [term, items] of found) {
        const capped = partial || rows.filter(row => row.searchQuery === term).length >= LIMIT;
        const prior = capped && Object.hasOwn(previous, term) ? previous[term] : [];
        const combined = [...new Map([...prior, ...items].map(item => [item.link, item])).values()];
        matches[term] = combined;
    }
    return matches;
}

function forWatch(matches, item) {
    if (!eligible(item)) return [];
    return (item.terms || [item.term]).flatMap(term => Object.hasOwn(matches, term) ? matches[term] : []);
}

async function request(key, path, input, signal) {
    const timeout = AbortSignal.timeout(65000);
    const response = await fetch('https://api.apify.com/v2/' + path, {
        method: input ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: input ? JSON.stringify(input) : undefined,
        redirect: 'error',
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
}

// Live requests share the account's free credits, but never replace the
// scheduled snapshot or change its next eligible time.
let liveReserved = 0;

async function searchLive(query, settings, strict, filters, signal) {
    if (!settings.apifyKey) throw new Error('Save an Apify key in Yahoo Auctions options first.');
    if (read().blockedKey === keyId(settings.apifyKey)) throw new Error(quotaMessage);
    const api = (path, input) => request(settings.apifyKey, path, input, signal);
    const [{ data: account }, { data: usage }] = await Promise.all([api('users/me'), api('users/me/limits')]);
    const available = Math.floor((usage.limits.maxMonthlyUsageUsd - usage.current.monthlyUsageUsd) * 1000);
    const cap = Math.min(425, available - liveReserved - 100);
    if (account.plan.id !== 'FREE' || !Number.isFinite(cap) || cap < 11) {
        throw new Error('Apify free credits unavailable.');
    }
    liveReserved += cap;
    try {
        // Adult auctions can be buried even with includeAdult. Ask for their
        // category separately in the same Actor run, then merge by auction ID.
        const search = new URL('https://auctions.yahoo.co.jp/search/search');
        search.searchParams.set('p', query);
        const ordinary = search.href;
        search.searchParams.set('auccat', '26146');
        const { data: run } = await api('acts/' + ACTOR + '/runs?timeout=50&waitForFinish=55&maxTotalChargeUsd=' + cap / 1000, {
            searchQueries: [ordinary, search.href], includeAdult: true, auctionStatus: 'open',
            maxResults: Math.floor((cap - 5) / 6), sort: 'newest', includeDetails: false, splitLargeSearches: false
        });
        if (quotaReached(run)) {
            block(read(), settings.apifyKey);
            throw new Error(quotaMessage);
        }
        if (run.status !== 'SUCCEEDED') throw new Error('Apify Yahoo search did not complete.');
        const rows = await api('datasets/' + run.defaultDatasetId + '/items?clean=true&limit=140');
        const parsed = parseQuery(query);
        const excluded = filters.map(term => term.toLowerCase());
        const results = new Map();
        for (const row of rows) {
            if (row.rowType !== 'auction' || typeof row.title !== 'string' ||
                String(row.isSold).toLowerCase() === 'true' || !(Date.parse(row.endTime) > Date.now()) ||
                !matchesQuery(row.title, parsed, strict) ||
                excluded.some(term => row.title.toLowerCase().includes(term))) continue;
            for (const item of mapAuction(row, settings.allowYahooInternationalShipping)) {
                results.set(item.link, item);
            }
        }
        return [...results.values()];
    } finally {
        liveReserved -= cap;
    }
}

async function liveWithFallback(query, settings, strict, filters, signal, ordinary, warn) {
    try {
        return await searchLive(query, settings, strict, filters, signal);
    } catch (error) {
        signal?.throwIfAborted();
        const state = read();
        warn(error.message === quotaMessage ? quotaMessage : 'Apify unavailable. Using regular Yahoo and saved matches.');
        const parsed = parseQuery(query);
        const cached = Object.values(state.matches).flat().filter(item =>
            Date.parse(item.endTime) > Date.now() && matchesQuery(item.title, parsed, true) &&
            !filters.some(term => item.title.toLowerCase().includes(term.toLowerCase())));
        let fresh;
        try {
            fresh = await ordinary();
        } catch (failure) {
            signal?.throwIfAborted();
            if (!cached.length) throw failure;
        }
        if (!cached.length) return fresh;
        if (!Array.isArray(fresh)) warn('Regular Yahoo unavailable. Showing saved matches only.');
        return [...new Map([...cached, ...(Array.isArray(fresh) ? fresh : [])].map(item => [item.link, item])).values()];
    }
}

async function startRun(api, items, state, start) {
    const terms = [...new Set(items.filter(eligible).flatMap(item => item.terms || [item.term]).filter(Boolean))];
    if (!terms.length) return null;
    state.charges = state.charges.filter(entry => entry.time > start - WINDOW);
    const remaining = BUDGET - state.charges.reduce((sum, entry) => sum + entry.cost, 0);
    const { data: account } = await api('users/me');
    const { data: usage } = await api('users/me/limits');
    const available = Math.floor((usage.limits.maxMonthlyUsageUsd - usage.current.monthlyUsageUsd) * 1000);
    const cap = Math.min(remaining, available - 100, 500);
    if (account.plan.id !== 'FREE' || !Number.isFinite(cap) || cap < 10) {
        state.message = 'Paused until free credits are available.';
        state.nextAt = start + 3600000;
        write(state);
        return null;
    }
    // Reserve the entire cap before submission. An ambiguous start or process
    // restart must never trigger a second billable request for this slot.
    const charge = { time: start, cost: cap };
    state.charges.push(charge);
    state.nextAt = start + interval(cap);
    state.message = 'Checking ' + terms.length + ' Yahoo terms.';
    write(state);
    console.log('[Apify] Starting scheduled search for ' + terms.length + ' terms.');
    const { data: run } = await api('acts/' + ACTOR + '/runs?timeout=900&waitForFinish=0&maxTotalChargeUsd=' + cap / 1000, {
        searchQueries: terms, includeAdult: true, categoryId: 26146, auctionStatus: 'open',
        maxResults: LIMIT, sort: 'newest', includeDetails: false, splitLargeSearches: false
    });
    state.inFlight = { id: run.id, terms, cap, start };
    write(state);
    return run;
}

async function search(items, settings) {
    const key = settings.apifyKey;
    if (!key) return null;
    const state = read();
    const now = Date.now();
    if (state.pending) return new Map(Object.entries(state.pending));
    if (!state.inFlight && state.blockedKey === keyId(key)) return null;
    if (state.blockedKey && state.blockedKey !== keyId(key)) {
        delete state.blockedKey;
        state.nextAt = null;
    }
    if (!state.inFlight && state.nextAt > now) return null;
    const api = (path, input) => request(key, path, input);
    try {
        let run = state.inFlight
            ? (await api('actor-runs/' + state.inFlight.id)).data
            : await startRun(api, items, state, now);
        if (!run) return null;
        const { terms, cap, start } = state.inFlight;
        while (['READY', 'RUNNING'].includes(run.status) && Date.now() - start < 960000) {
            run = (await api('actor-runs/' + run.id + '?waitForFinish=45')).data;
        }
        if (quotaReached(run) || read().blockedKey === keyId(key)) {
            state.charges.at(-1).cost = Math.max(5, Math.round((run.usageTotalUsd || 0) * 1000));
            delete state.inFlight;
            block(state, key);
            console.warn('[Apify] ' + quotaMessage);
            return null;
        }
        if (run.status !== 'SUCCEEDED') {
            if (!['READY', 'RUNNING'].includes(run.status)) delete state.inFlight;
            throw new Error('Actor ' + run.status);
        }
        const rows = await api('datasets/' + run.defaultDatasetId + '/items?clean=true&limit=200');
        const cost = Math.max(5 + rows.length * 3, Math.round((run.usageTotalUsd || 0) * 1000));
        state.charges.at(-1).cost = cost;
        state.nextAt = start + interval(cost);
        const found = collect(rows, terms, settings.allowYahooInternationalShipping);
        const partial = cost + 3 > cap || /limit.*reached|charge limit/i.test(run.statusMessage || '');
        // Publish the snapshot only after the watch rows are saved. A crash or
        // interrupted batch can replay the dataset without another paid call.
        delete state.inFlight;
        state.pending = Object.fromEntries(found);
        state.nextMatches = mergeMatches(state.matches, found, rows, partial);
        const count = new Set([...found.values()].flat().map(item => item.link)).size;
        state.message = count + ' matching auctions · $' + (cost / 1000).toFixed(3) + ' · up to ' +
            Math.floor(BUDGET / cost) + ' runs per 31 days' + (partial ? ' · budget cap reached' : '');
        write(state);
        console.log('[Apify] ' + JSON.stringify({ terms: terms.length, rows: rows.length, count, cost,
            partial, elapsedMs: Date.now() - start, nextAt: new Date(state.nextAt) }));
        return found;
    } catch (error) {
        if (read().blockedKey === keyId(key)) {
            block(state, key);
            return null;
        }
        state.message = 'Apify check failed. Previous results retained.';
        if (!(state.nextAt > now)) state.nextAt = now + 3600000;
        write(state);
        console.warn('[Apify] ' + state.message, error.name, /^HTTP |^Actor /.test(error.message) ? error.message : '');
        return null;
    }
}

function finish() {
    const state = read();
    if (!state.pending) return;
    state.matches = state.nextMatches;
    delete state.pending;
    delete state.nextMatches;
    write(state);
}

module.exports = { search, searchLive, liveWithFallback, finish, status, forWatch, read, collect, interval, mergeMatches };
