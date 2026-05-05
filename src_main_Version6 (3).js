// Apify SDK - toolkit for building Apify Actors (https://docs.apify.com/sdk/js/)
import { Actor } from 'apify';
import { CheerioCrawler, Dataset } from 'crawlee';

// Initialize Actor runtime
await Actor.init();

// Input structure defined in .actor/input_schema.json
const {
    startUrls = ['https://www.yelp.com/search?find_desc=new+businesses&find_loc=San+Francisco%2C+CA'],
    cities = ['San Francisco, CA'],
    categories = [],
    maxRequestsPerCrawl = 200
} = (await Actor.getInput()) ?? {};

// Proxy configuration (recommended for production)
const proxyConfiguration = await Actor.createProxyConfiguration();

// CheerioCrawler is used for static HTML scraping. Yelp often renders content dynamically or blocks scrapers.
// If you get incomplete data or frequent blocking, migrate to PlaywrightCrawler (browser-based).
const crawler = new CheerioCrawler({
    proxyConfiguration,
    maxRequestsPerCrawl,
    async requestHandler({ enqueueLinks, request, $, log }) {
        log.info('Processing', { url: request.loadedUrl });

        // Enqueue internal search/listing and business detail pages
        try {
            // Enqueue links found on search/listing pages. Adjust globs to match Yelp's routing.
            await enqueueLinks({
                globs: [
                    '**/search?**',
                    '**/biz/**'
                ]
            });
        } catch (err) {
            log.warning('enqueueLinks failed', { error: err.message });
        }

        // 1) If this is a search/listing page, extract business links and some preview info
        const results = [];
        // Generic listing item selector fallback — update to concrete selectors if you reverse-engineer Yelp's structure
        $('.container, .lemon--div__373c0__1mboc, .biz-listing, .biz-listing-large, .businessName').each((i, el) => {
            try {
                const $el = $(el);
                // Candidate selectors: anchor that leads to business page
                const anchor = $el.find('a[href*="/biz/"]').first();
                const href = anchor.attr('href') || '';
                const url = href.startsWith('http') ? href : (href ? new URL(href, request.loadedUrl).toString() : null);
                const name = anchor.text().trim() || $el.find('h3, h4').first().text().trim();
                const snippet = $el.find('.snippet, .lemon--p__373c0__3Qnnj').first().text().trim() || null;
                const phone = $el.find('.phone, .biz-phone').first().text().trim() || null;
                const address = $el.find('.addr, .business-address').first().text().trim() || null;

                if (name && url) {
                    results.push({
                        name,
                        url,
                        snippet,
                        phone: phone || null,
                        address: address || null,
                        source: 'Yelp',
                        cityTags: cities,
                        categories,
                        discoveredAt: new Date().toISOString()
                    });
                }
            } catch (e) {
                // continue on errors for individual listing nodes
            }
        });

        // 2) If no listing items found, try to extract from a business detail page
        if (results.length === 0) {
            const name = $('h1, .biz-page-title, .businessName').first().text().trim();
            const url = request.loadedUrl;
            if (name) {
                const phone = $('.phone, .biz-phone').first().text().trim() || null;
                const address = $('.address, .biz-address, .street-address').first().text().trim() || null;
                const snippet = $('.from-this-business, .short-description').first().text().trim() || null;

                results.push({
                    name,
                    url,
                    snippet,
                    phone,
                    address,
                    source: 'Yelp',
                    cityTags: cities,
                    categories,
                    discoveredAt: new Date().toISOString()
                });
            }
        }

        // Save items to Dataset
        for (const item of results) {
            log.info('Saving lead', { name: item.name, url: item.url });
            await Dataset.pushData(item);
        }
    },
    // Basic error handling: you can add failedRequestHandler and retry/backoff settings here
});

await crawler.run(startUrls);

await Actor.exit();