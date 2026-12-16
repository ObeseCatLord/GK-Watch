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

## Rakuma provider comparison · December 16, 2026

**Keep native Rakuma first.** Japan Proxy Shopping had the best coverage among the proxies tested. New Tama was faster in these measurements but missed two known listings. Neither is enabled in GKWatch. The deployed route runs one provider at a time, using Doorzo and then J-Subculture for recovery.

The reference set is ten distinct in-stock Rakuma IDs matching `アスカ ガレージキット` on native page one. Scores show how many of those IDs appeared in the response, not the fraction of all marketplace listings found. The additional control was [this Idolmaster kit](https://item.fril.jp/eba715766316a207d4611a9b2cf0ffa0). We also checked `博麗霊夢 ガレージキット`, `藤原妹紅 ガレージキット` and an invented keyword on the leading candidates. Timings are individual Foundry observations, including warm responses. They are not service guarantees.

| Source | Asuka overlap | Foundry observations | Local and pagination checks |
| --- | ---: | --- | --- |
| [Native Rakuma](https://fril.jp/s) | 10/10 | 1.18 s in the ID comparison. Use `transaction=selling`, relevance order and title checks. Found the Idolmaster control. Intermittent 404s and unrelated suggestions occur. | Local 10/10. Distinct second page. Full Foundry Asuka search 2.21 s. |
| [Japan Proxy Shopping](https://japanproxyshopping.com/en/products/rakuma) | 10/10 | 6.62 s in the ID comparison. First pages took 2.58–6.18 s across five paired searches. Use `keyword`, `translateKeyword=false` and `page`. Found the Idolmaster control. | Local 10/10 in 6.74 s. Distinct second pages on Idolmaster and Mokou. One Asuka page two was empty before a repeat returned 40 cards. |
| [New Tama](https://go.new-tama.com/rakuma) | 8/10 | Public storefront uses `/api/fashion-search` with `site=rakuma`, `status=available`, `per=42`, `q` and `cursor`. 0.82–1.81 s across five initial queries. Found the Idolmaster control. | Local 8/10. The returned `next` value gave 40 rows with one repeat, zero additional Asuka matches and a much broader total. Check Japanese titles even for zero-hit queries. |
| [Rakufun](https://www.rakufun.com/new_good_cate/RAKUMA) | 8/10 | 1.56–6.79 s. Use `keyword` on the linked route. Found the Idolmaster control. | Local 8/10. Adding `page=2` repeated page one in earlier checks. Avoid the generic storefront route. |
| [BEX Market](https://bex.market/zh_tc/search) | 4/10 | 1.17 s. Use `providers[0]=rakuma_provider`. Check stock before relying on its results. | Local 4/10. Two distinct pages of 30 IDs. |
| [Doorzo](https://www.doorzo.com/) | 3 visible matches | 3.52 s for the full Asuka search after GKWatch filters. 76 candidates across five pages. This is a filtered count, not a raw ID comparison. | The existing in-stock integration follows page tokens. A completed response can miss relevant listings. |
| [ESENMART](https://www.esenmart.com/RakutenRakuma) | 0/10 strict | The storefront's `Exterior/rakuten2_search` returned six Asuka candidates, all unrelated. Missed the Idolmaster control. Narrow queries took 0.75–1.38 s. | Local also missed both. Broad `ガレージキット` returned two disjoint 40-item pages on both hosts. Use `search_str`, `results=40`, and `start=1` then `2`. |
| [J-Subculture](https://www.j-subculture.com/en/searches/rakuma-lists) | Blocked | Foundry repeatedly returned 403. | Local 10/10 in 0.78 s. The Idolmaster control was also present. |
| [Neokyo](https://neokyo.com/en/rakuma-introduction), [Buyee](https://buyee.jp/rakuma/search), [ZenMarket](https://zenmarket.jp/en/rakuma.aspx), [FROM JAPAN](https://www.fromjapan.co.jp/), [Sendico](https://sendico.com/shop/rakuma/catalog) | Blocked | Search URLs returned 403. | Same responses locally. |
| [DEJapan](https://www.dejapan.com/en/shopping/rakuma/list/search), [Japamart](https://www.japamart.com/rakuma/rakuma_search.php) | Blocked | DEJapan returned 405 verification. Japamart's search returned 403 in Chromium despite a working homepage. | DEJapan also returned 405 locally. |
| [Ribenhaitao](https://www.ribenhaitao.com/rakuma), [Meiluwang](https://www.meiluwang.com/rakuma), [Yangtaowang](https://www.yangtaowang.com/rakuma) | 0/10 in HTML | All three loaded Rakuma search pages. No reference IDs in the HTML or verifiable listing cards after browser submission. | A successful page load alone cannot establish empty inventory. |
| [OneMall](https://www.onemall.jp/site/rakuma), [GS Express](https://www.j-gsexpress.com/gsbuy/index.php/Rakuma/category), [BuyHub](https://buyhub.app/en/marketplaces/rakuma) | Unverified | OneMall's browser submission did not establish a matching ID. GS Express redirected to login. BuyHub served its search box once and returned 403 on repeat. | No dependable anonymous search confirmed. |

### Other Rakuma leads

[Rakuma's official partner list](https://faq.fril.jp/hc/ja/articles/39006498131341) identifies purchasing services. The following checks cover access and discoverability only. They do not establish search coverage.

| Providers | What the public checks established |
| --- | --- |
| [TOKUKAI](https://tokukai.com/help/page.php?id=240), [Bibian](https://www.bibian.co.jp/), [SAZO](https://sazoshop.com/), [BIDBUY Korea](https://www.bidbuy.co.kr/) | Both hosts got 403 on the first three entry pages and 405 verification on BIDBUY. |
| [Letao Taiwan](https://www.letao.com.tw/), [Funbid](https://www.funbid.com.hk/), [Daigobang](https://tw.daigobang.com/), [Rakutao](https://rakutao.com/) | Foundry Chromium saw blank Letao and Funbid pages, verification on Daigobang and a direct link back to Fril on Rakutao. |
| [JPGOODBUY](https://www.jpgoodbuy.com/), [Leyifan](https://www.leyifan.com/), [JpDeliver](https://tw.jpdeliver.com/?page_id=56), [TokyoDoor](https://www.tokyodoor.com/), [ANYBUY](https://duki.jp/purchase-agency) | Public pages exposed shipping tools, URL purchasing or service information. No independent Rakuma keyword results verified. |
| [Ritao](https://m.ritao.hk/Help/buy?site_id=9), [SAO Shopping](https://www.saoshopping.com/pages/search-japan), [Letaoyifan](https://www.letaoyifan.com/), [Remambo](https://www.remambo.jp/) | Sites loaded. No validated Rakuma keyword feed located. |
| [JPSearch](https://jpsearch.moe/dashboard), [FleaHunter](https://furima-hunter.com/en/) | JPSearch redirected to its landing page with example Fril links. FleaHunter displayed a service description. No guest search verified. |
| [docobuy](https://apps.apple.com/jp/app/id6449451764), [Elf Mall](https://apps.apple.com/us/app/id6480458136) | App listings located. No public browser search found. Mobile apps were not tested. |

### Rakuma timing on Foundry

On November 21, 2026, the last scheduled batch before the provider switch took 6m 19s from the first of 86 watch completions to the last. A scheduled batch after the switch took 8m 10s over the same number of watches. Rakuma was the largest regression because empty searches typically ran all four providers, including the blocked DEJapan route.

After the Rakuma fix, a paired replay on Foundry across five queries took a median of 0.52s per query, down from 2.81s. Both versions returned the same listing IDs in that sample. A live test with the first two providers forced unavailable returned 11 active listings from native Rakuma in 2.51s. These replay timings cover Rakuma alone.

GKWatch writes a `[Batch] Rakuma search health` summary after scheduled and manual batches. It records whole-batch elapsed time, Rakuma median and 95th-percentile search latency, empty results, provider fallbacks, and failures. It writes a warning for an exhausted search. Batches with at least ten Rakuma searches also warn at 2s median, 5s 95th percentile, or a 20% fallback rate. Empty searches are counted separately from failures.
