# Marketplace search providers

## Current routes

| Marketplace | Search order |
| --- | --- |
| PayPay Flea Market | J-Subculture → Doorzo |
| Mercari | J-Subculture → Doorzo → native API → Neokyo → DEJapan → native Chromium |
| Rakuma / Fril | Native Rakuma in-stock search (up to five pages) → Doorzo → J-Subculture. Each provider finishes before the next starts. |
| Yahoo Auctions | Native Yahoo first for live searches and authenticated watches. Doorzo first for unauthenticated watches. If the optional Apify search fails, live searches use regular Yahoo plus unexpired saved matches. |
| Suruga-ya | Doorzo → Neokyo → DEJapan. Native Suruga-ya item pages can supply missing prices. |
| Mandarake | Native Mandarake with configured cookies, plus catalog metadata for garage-kit mode. |
| Taobao and Goofish | Native browser searches with configured cookies. |

Mercari and PayPay try Doorzo after empty or incomplete J-Subculture searches. Rakuma tries Doorzo after a native failure, incomplete pagination, or no matching titles. J-Subculture is the final backup when Doorzo is incomplete or returns no matches after a native failure. Partial results are deduplicated by marketplace URL.

On December 16, 2026, native Rakuma and Japan Proxy Shopping gave the same first-page strict match counts on five Foundry checks. Native took 0.58–1.24 seconds per page and Japan Proxy Shopping took 2.58–6.18 seconds. Native returned ten visible Asuka kits where Doorzo returned three. Native still sometimes returns HTTP 404, and J-Subculture repeatedly returned HTTP 403.

The Yahoo Apify actor reported a lifetime allowance of ten free runs for this account. It can report success with no rows and charge a start fee when that allowance is exhausted. GKWatch pauses further calls for the affected key when it detects the refusal.

## Free search candidates

November 2026 spot checks used Japanese garage-kit queries and compared canonical listing IDs. “Browser” refers to an interactive browser unless Chromium on Foundry is specified.

| Provider | Verified behavior |
| --- | --- |
| [J-Subculture](https://www.j-subculture.com/en/pages/search) | PayPay, Mercari, Rakuma, and Suruga-ya searches worked over HTTP from Foundry. PayPay recovered ten active listings Doorzo missed and had distinct 100-item pages. Mercari and Rakuma surfaced additional active Asuka listings. In the Suruga-ya sample, apparent differences resolved to existing catalog IDs with branch-number URLs. Yahoo Auctions redirected to sign-in. |
| [Doorzo](https://www.doorzo.com/) | Free HTTP fallback for PayPay, Mercari, Rakuma, Yahoo Auctions, and Suruga-ya. Can omit active items even when a response contains results. |
| [Rakufun](https://www.rakufun.com/newSite/PAYPAY) | PayPay worked over HTTP from Foundry and recovered all ten test misses. Results can include Yahoo Auctions IDs. |
| [Japan Proxy Shopping](https://japanproxyshopping.com/en/products/jdirectitems-fleamarket) | Foundry Chromium found the PayPay Rei and Asuka test listings. The Remilia query timed out. A plain HTTP request returned the app shell. |
| [Sendico](https://sendico.com/shop/paypayfleamarket/catalog), [Buyee](https://buyee.jp/paypayfleamarket/), [FROM JAPAN](https://www.fromjapan.co.jp/japan/en/jdirectitems-fleamarket/category/-/), [Neokyo](https://neokyo.com/en/jdirectitems-fleamarket-introduction) | Local browser searches recovered the missing Rei listings. Foundry HTTP requests for PayPay returned 403. This result applies to PayPay and does not establish the behavior of their other marketplaces. |
| [Direct Yahoo Flea Market](https://paypayfleamarket.yahoo.co.jp/) | Successful native searches provided reference results. Foundry later received 429 with HTTP and Chromium. [Yahoo's mobile app](https://paypayfleamarket.yahoo.co.jp/notice/function/post_1047/) offers alerts for eligible saved searches. |
| [DEJapan](https://www.dejapan.com/en), [Goody Japan](https://www.goody-japan.com/en) | PayPay purchase requests accept known listing URLs. Their tested marketplace selectors lacked PayPay keyword search. DEJapan still has Mercari and Rakuma routes. |
| [Letaoyifan](https://letaoyifan.com/site/PAYPAY), [GS Express](https://www.j-gsexpress.com/gsbuy/index.php/Paypay/category), [JPFans](https://jpfans.com/paypayfleamarket/platform) | Sign-in or verification blocked the tested Foundry routes. |
| [Janbox](https://janbox.com/us/paypay-fleamarket), [Meiluwang](https://www.meiluwang.com/paypay), [Yangtaowang](https://www.yangtaowang.com/paypay), [Rimaiwang](https://www.rimaiwang.com/brands/paypay/y), [Suzuki](https://suzukitrade.com/en/helpcenter/shopping/supported-marketplaces) | Public pages loaded. PayPay keyword coverage remains unverified. |
| [Wameiji](https://meruki.cn/), [ZenMarket](https://zenmarket.jp/en/blog/post/16968/fleamarket-is-here), [JPSearch](https://jpsearch.moe/) | Wameiji shares Doorzo support. ZenMarket announced a December 1 PayPay launch. JPSearch advertises only three free searches per day. |

## Paid reference services

- ReefAPI's public demo recovered all ten known PayPay misses. Searches took 2.2–3.7 seconds per page across four calls. It supports two pages and labels unrelated suggestions when there is no useful match. [ReefAPI](https://reefapi.com/paypay-flea-market-api)
- Apify advertises deeper PayPay paging. Anysite documents PayPay listing search. Live coverage was unverified for both. [Apify](https://apify.com/neverempty/yahoo-fleamarket-japan-listings-monitor) · [Anysite](https://app.anysite.io/docs/api/post-api-paypayfleamarket-products)

For future comparisons, use the same query and stock filters on both providers, paginate, compare IDs with tracking parameters removed, and check missing items on the original marketplace. Distinguish sold items, catalog variants, login pages, and rate limits from genuine misses. The spot checks did not establish sustained throughput at Foundry's scheduled volume.

### Rakuma timing on Foundry

On November 21, 2026, the last scheduled batch before the provider switch took 6m 19s from the first of 86 watch completions to the last. A scheduled batch after the switch took 8m 10s over the same number of watches. Rakuma was the largest regression because empty searches typically ran all four providers, including the blocked DEJapan route.

After the Rakuma fix, a paired replay on Foundry across five queries took a median of 0.52s per query, down from 2.81s. Both versions returned the same listing IDs in that sample. A live test with the first two providers forced unavailable returned 11 active listings from native Rakuma in 2.51s. These replay timings cover Rakuma alone.

GKWatch writes a `[Batch] Rakuma search health` summary after scheduled and manual batches. It records whole-batch elapsed time, Rakuma median and 95th-percentile search latency, empty results, provider fallbacks, and failures. It writes a warning for an exhausted search. Batches with at least ten Rakuma searches also warn at 2s median, 5s 95th percentile, or a 20% fallback rate. Empty searches are counted separately from failures.
