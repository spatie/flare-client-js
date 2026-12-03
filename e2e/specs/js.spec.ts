import { testIds } from '../../playgrounds/shared/src';
import { expect, test } from '../fixtures/fake-flare';
import {
    eventsOf,
    expectOrderedByTime,
    ofType,
    reportWith,
    runRouteChangeScenario,
    throwFrom,
    throwWithoutReload,
} from './breadcrumbShared';
import { logScenariosFor, runLogScenario, waitForLogMessage } from './logShared';
import {
    attr,
    attributeKeys,
    expectSdkVersion,
    hasSpanType,
    spansOf,
    stringAttr,
    urlOf,
    waitForSpan,
    waitForSpanType,
} from './otlp';
import { messageOf, runScenario, scenariosFor } from './shared';

test.describe('js playground', () => {
    test('renders product grid', async ({ page }) => {
        await page.goto('/');
        await expect(page.getByTestId(testIds.productGrid)).toBeVisible();
    });

    test('checkout happy path reports no errors', async ({ page, fakeFlare }) => {
        await page.goto('/');
        await page.getByTestId(testIds.addToCart('1')).click();
        await page.goto('/cart');
        await expect(page.getByTestId(testIds.cartItem('1'))).toBeVisible();
        await page.getByRole('link', { name: 'Checkout' }).click();
        await page.getByTestId(testIds.checkoutSubmit).click();
        await expect(page.getByTestId(testIds.confirmation)).toBeVisible();
        await fakeFlare.assertNoReports();
    });

    test.describe('error scenarios', () => {
        for (const scenario of scenariosFor('js')) {
            test(scenario.id, async ({ page, fakeFlare }) => {
                await page.goto('/broken');
                await runScenario(page, fakeFlare, scenario);
            });
        }
    });

    test('traced fetch produces a browser_fetch span', async ({ page, fakeFlare }) => {
        await page.goto('/broken');
        await page.waitForLoadState('networkidle');

        let outgoingTraceparent: string | null = null;
        page.on('request', (req) => {
            if (req.resourceType() === 'fetch') {
                const tp = req.headers()['traceparent'];
                if (tp) {
                    outgoingTraceparent = tp;
                }
            }
        });

        await page.getByTestId('trace-fetch').click();

        const fetchSpan = await waitForSpanType(fakeFlare, 'browser_fetch');

        expect(stringAttr(fetchSpan, 'http.request.method')).toBe('GET');
        expect(attr(fetchSpan, 'http.response.status_code')).toEqual({ intValue: 200 });

        expect(outgoingTraceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/);
    });

    test('an XHR carries a traceparent whose ids are the span it opened', async ({ page, fakeFlare }) => {
        await page.goto('/');
        await page.waitForLoadState('networkidle');

        const traceparents: string[] = [];
        page.on('request', (req) => {
            if (req.resourceType() === 'xhr') {
                const header = req.headers()['traceparent'];
                if (header) {
                    traceparents.push(header);
                }
            }
        });

        // Navigate first, so the XHR lands inside a fresh root instead of racing the pageload idle window.
        await page.getByRole('link', { name: 'Broken' }).click();
        await page.getByTestId('trace-xhr').click();

        const trace = await fakeFlare.waitForTrace({
            timeout: 9000,
            predicate: (r) => spansOf(r.bodyJson).some((s) => hasSpanType(s, 'browser_xhr')),
        });
        const xhrSpan = spansOf(trace.bodyJson).find((s) => hasSpanType(s, 'browser_xhr'));
        expect(xhrSpan).toBeTruthy();

        expect(traceparents).toHaveLength(1);
        const [version, traceId, spanId, flags] = traceparents[0].split('-');
        expect(version).toBe('00');
        expect(flags).toMatch(/^0[01]$/);
        // Stronger than the fetch assertion above: the header must identify the span we opened, not just be well formed.
        expect(traceId).toBe(xhrSpan!.traceId);
        expect(spanId).toBe(xhrSpan!.spanId);
    });

    test('tracesSampleRate 0 stops new roots from reaching the ingest', async ({ page, fakeFlare }) => {
        await page.goto('/');
        await page.waitForLoadState('networkidle');

        // Positive control first: prove a navigation produces a root with sampling on, so the
        // negative check below can't pass just because tracing never worked.
        await page.getByTestId(testIds.cartCount).click(); // pushState to /cart
        await fakeFlare.waitForTrace({
            timeout: 9000,
            predicate: (r) =>
                spansOf(r.bodyJson).some((s) => hasSpanType(s, 'browser_navigation') && urlOf(s).includes('/cart')),
        });

        // Clears the positive control's envelope plus any keepalive flush still in flight from a prior
        // test's open root, so a late-arriving envelope can't land before the negative check below.
        await fakeFlare.reset();

        // configure() merges and clamps the rate without restarting tracing, so patches and listeners
        // stay installed and only the sampler decision changes.
        await page.evaluate(() => (globalThis as { __flare?: any }).__flare.configure({ tracesSampleRate: 0 }));

        await page.getByRole('link', { name: 'Broken' }).click();
        // idleTimeout (2000) + flush timer (500) + margin, the same budget svelte.spec.ts:130 uses.
        await page.waitForTimeout(3000);

        const all = (await fakeFlare.traces()).flatMap((t) => spansOf(t.bodyJson));
        expect(all.filter((s) => hasSpanType(s, 'browser_navigation') && urlOf(s).includes('/broken'))).toHaveLength(0);
    });

    test('emits a browser_pageload root on load', async ({ page, fakeFlare }) => {
        await page.goto('/broken');
        await page.waitForLoadState('networkidle');

        const pageload = await waitForSpanType(fakeFlare, 'browser_pageload');
        await expectSdkVersion(fakeFlare, pageload);
        expect(attr(pageload, 'flare.entry_point.type')).toEqual({ stringValue: 'web' });
    });

    test('fetch span nests under the active navigation root', async ({ page, fakeFlare }) => {
        await page.goto('/');
        await page.waitForLoadState('networkidle');

        // Don't race the pageload root's idle window — goto + networkidle can eat all of it on a slow
        // CI load. Start a fresh browser_navigation root instead: the pushState patch opens it
        // synchronously on the nav click, leaving only one click's gap before the fetch.
        await page.getByRole('link', { name: 'Broken' }).click();
        await page.getByTestId('trace-fetch').click();

        // Match on the URL, not just the type: the products page loads its own catalog over the mock
        // API, so a bare browser_fetch match could land on one of those requests instead.
        const fetchSpan = await waitForSpan(
            fakeFlare,
            (span) => hasSpanType(span, 'browser_fetch') && urlOf(span).includes('/broken'),
        );
        // The key assertion: the fetch nests under the active root rather than being its own root.
        // Root spans serialize parentSpanId as null; a nested span carries the parent's spanId.
        expect(fetchSpan.parentSpanId).toBeTruthy();

        // The parent must be the browser_navigation root of the same trace. It only ends after its
        // idle window, so it arrives in a later envelope than the eagerly-flushed fetch span.
        const rootTrace = await fakeFlare.waitForTrace({
            timeout: 9000,
            predicate: (r) =>
                spansOf(r.bodyJson).some(
                    (s) => hasSpanType(s, 'browser_navigation') && s.spanId === fetchSpan.parentSpanId,
                ),
        });
        const root = spansOf(rootTrace.bodyJson).find((s) => s.spanId === fetchSpan.parentSpanId);
        expect(root).toBeTruthy();
        expect(root?.traceId).toBe(fetchSpan.traceId);
        expect(root?.parentSpanId ?? null).toBeNull();
    });

    test('an error thrown during a navigation links to the navigation root', async ({ page, fakeFlare }) => {
        await page.goto('/');
        await page.waitForLoadState('networkidle');

        const reportPromise = fakeFlare.waitForReport({ predicate: (record) => messageOf(record) === 'sync-throw' });

        // A fresh navigation root, so the throw does not race the pageload idle window.
        await page.getByRole('link', { name: 'Broken' }).click();
        await page.getByTestId(testIds.brokenTrigger('sync-throw')).click();

        const report = (await reportPromise).bodyJson as { traceId?: string; spanId?: string; traceSampled?: boolean };
        expect(report.traceSampled).toBe(true);

        const trace = await fakeFlare.waitForTrace({
            timeout: 9000,
            predicate: (record) =>
                spansOf(record.bodyJson).some(
                    (span) => hasSpanType(span, 'browser_navigation') && span.spanId === report.spanId,
                ),
        });
        const root = spansOf(trace.bodyJson).find((span) => span.spanId === report.spanId);
        expect(root?.traceId).toBe(report.traceId);
    });

    test('emits a browser_navigation root on in-app navigation', async ({ page, fakeFlare }) => {
        await page.goto('/');
        await page.waitForLoadState('networkidle');
        // Triggers history.pushState.
        await page.getByTestId('cart-count').click();

        await waitForSpanType(fakeFlare, 'browser_navigation');
    });

    test('navigation root url reflects the page it represents (no drift)', async ({ page, fakeFlare }) => {
        await page.goto('/');
        await page.waitForLoadState('networkidle');
        await page.getByTestId('cart-count').click(); // pushState to /cart

        // The /cart navigation root must carry /cart, not whatever page is current when it idles out.
        const trace = await fakeFlare.waitForTrace({
            timeout: 9000,
            predicate: (record) => {
                const nav = spansOf(record.bodyJson).find((span) => hasSpanType(span, 'browser_navigation'));
                return !!nav && (stringAttr(nav, 'url.full') ?? '').includes('/cart');
            },
        });
        const nav = spansOf(trace.bodyJson).find((s) => hasSpanType(s, 'browser_navigation'));
        expect(nav && attr(nav, 'flare.entry_point.handler.identifier')).toEqual({ stringValue: '/cart' });
        // no manual context.* leakage
        for (const leaked of ['context.route', 'context.url', 'context.user_agent', 'context.viewport']) {
            expect(attributeKeys(nav).some((key) => key.includes(leaked))).toBe(false);
        }
    });

    test('fetch child is lean (no cookies, no page context) and resource has host.name', async ({
        page,
        fakeFlare,
    }) => {
        await page.goto('/');
        await page.waitForLoadState('networkidle');
        // Same navigation-first pattern as the nesting spec: guarantees the fetch is a child, since
        // roots carry entry-point context that would defeat the lean assertions below.
        await page.getByRole('link', { name: 'Broken' }).click();
        await page.getByTestId('trace-fetch').click();

        const fetchSpan = await waitForSpan(
            fakeFlare,
            (span) => hasSpanType(span, 'browser_fetch') && urlOf(span).includes('/broken'),
        );
        expect(fetchSpan.parentSpanId).toBeTruthy(); // a child, not its own root
        // lean: carries its own http.* but not cookies or referrer/ready_state page context
        expect(attr(fetchSpan, 'http.request.method')).toBeTruthy();
        for (const leaked of ['http.request.cookies', 'document.ready_state']) {
            expect(attributeKeys(fetchSpan).some((key) => key.includes(leaked))).toBe(false);
        }

        // resource has host.name even though children are lean. Find the envelope that carried
        // fetchSpan rather than re-waiting: it's already in fakeFlare's history.
        const trace = (await fakeFlare.traces()).find((t) =>
            spansOf(t.bodyJson).some((s) => s.spanId === fetchSpan.spanId),
        )!;
        const resourceAttrs =
            (
                trace.bodyJson as {
                    resourceSpans?: Array<{ resource?: { attributes?: Array<{ key: string }> } }>;
                }
            ).resourceSpans?.[0]?.resource?.attributes ?? [];
        expect(resourceAttrs.some((attribute) => attribute.key === 'host.name')).toBe(true);
    });
});

test.describe('js logging', () => {
    for (const scenario of logScenariosFor('js').filter((s) => s.flushOnTrigger)) {
        test(scenario.id, async ({ page, fakeFlare }) => {
            await page.goto('/broken');
            await page.waitForLoadState('networkidle');
            await runLogScenario(page, fakeFlare, scenario);
        });
    }

    test('ships a buffered log on page unload (cross-origin keepalive)', async ({ page, fakeFlare }) => {
        await fakeFlare.reset();

        await page.goto('/broken');
        await page.waitForLoadState('networkidle');

        // log-unload is flushOnTrigger:false — buffered, not sent on click.
        await page.getByTestId(testIds.logTrigger('log-unload')).click();

        await page.waitForTimeout(300);
        expect(await fakeFlare.logs()).toHaveLength(0);

        await page.goto('about:blank');

        const log = await waitForLogMessage(fakeFlare, 'e2e-unload-log');

        expect(log.endpoint).toBe('logs');
        expect(log.headers['x-api-token']).toBeTruthy();
    });

    test('a log too big for the keepalive budget still ships when the tab is hidden', async ({ page, fakeFlare }) => {
        await fakeFlare.reset();

        // Buffer a record bigger than the keepalive budget, so the hide flush can pack nothing and
        // must send it as a plain request instead of stranding it behind a timer.
        const oversized = 'e2e-over-budget-' + 'x'.repeat(5000);

        await page.goto('/broken');
        await page.waitForLoadState('networkidle');

        await page.evaluate((message) => {
            const flare = (globalThis as { __flare?: any }).__flare;
            flare.configure({ keepaliveMaxBytes: 2000, logFlushIntervalMs: 999_999 });
            flare.logger.info(message);
        }, oversized);

        // Simulate the tab being backgrounded (not unloaded).
        await page.evaluate(() => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
            document.dispatchEvent(new Event('visibilitychange'));
        });

        const log = await waitForLogMessage(fakeFlare, 'e2e-over-budget-');
        expect(log.endpoint).toBe('logs');

        // Drained, not retained: coming back to the tab has nothing left to send.
        await page.evaluate(() => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
            return (globalThis as { __flare?: any }).__flare.flush();
        });
        expect(await fakeFlare.logs()).toHaveLength(1);
    });

    // Plain DOM listeners with nothing framework-specific, so covered once here rather than five times.
    test.describe('breadcrumbs', () => {
        test('a click is recorded by name, never by its text', async ({ page, fakeFlare }) => {
            await throwFrom(page, testIds.brokenTrigger('sync-throw'));
            const report = await reportWith(fakeFlare, 'browser_click');

            const clicks = ofType(report, 'browser_click');
            expect(clicks).toHaveLength(1);
            expect(clicks[0].attributes['browser.element.selector']).toContain('button');
            expect(clicks[0].attributes['browser.element.test_id']).toBe(testIds.brokenTrigger('sync-throw'));
            expect(clicks[0].endTimeUnixNano).toBeNull();

            // The label on that button must never reach the wire.
            expect(JSON.stringify(clicks[0])).not.toContain('Throw');
        });

        test('a form change is recorded without the value the shopper typed', async ({ page, fakeFlare }) => {
            await page.goto('/checkout');
            await page.waitForLoadState('networkidle');

            const email = page.locator('input[name="email"]');
            await email.fill('someone.private@example.com');
            await email.blur();

            await throwWithoutReload(page, testIds.brokenTrigger('sync-throw'));
            const report = await reportWith(fakeFlare, 'browser_input');

            const changes = ofType(report, 'browser_input');
            expect(changes.length).toBeGreaterThan(0);
            expect(changes[0].attributes['browser.element.selector']).toContain('input');
            expect(JSON.stringify(report.bodyJson)).not.toContain('someone.private@example.com');
        });

        test('a fetch is recorded with its method, url and status', async ({ page, fakeFlare }) => {
            await page.goto('/');
            await page.waitForLoadState('networkidle');

            await throwWithoutReload(page, testIds.brokenTrigger('sync-throw'));
            const report = await reportWith(fakeFlare, 'browser_fetch');

            const fetches = ofType(report, 'browser_fetch');
            expect(fetches.length).toBeGreaterThan(0);

            // The catalog loads with GET and the cart prices with POST, so assert the shape, not one method.
            for (const request of fetches) {
                expect(['GET', 'POST']).toContain(request.attributes['http.request.method']);
                expect(request.attributes['http.response.status_code']).toBe(200);
                expect(request.endTimeUnixNano).toBeNull();
            }
            expect(fetches.some((request) => String(request.attributes['url.full']).includes('/api/'))).toBe(true);
        });

        test('never records our own posts to the fake flare server', async ({ page, fakeFlare }) => {
            await throwFrom(page, testIds.brokenTrigger('sync-throw'));
            const report = await reportWith(fakeFlare, 'browser_click');

            const requestUrls = [...ofType(report, 'browser_fetch'), ...ofType(report, 'browser_xhr')].map((event) =>
                String(event.attributes['url.full']),
            );
            expect(requestUrls.filter((url) => url.includes('/v1/'))).toEqual([]);
        });

        test('glows and breadcrumbs arrive as one list in time order', async ({ page, fakeFlare }) => {
            await throwFrom(page, testIds.brokenTrigger('glow-then-throw'));
            const report = await reportWith(fakeFlare, 'browser_click');

            const events = eventsOf(report);
            expect(events.some((event) => event.type === 'php_glow')).toBe(true);
            expect(events.some((event) => event.type === 'browser_click')).toBe(true);
            expectOrderedByTime(events);
        });

        test('records a route change per framework', async ({ page, fakeFlare }) => {
            await runRouteChangeScenario(page, fakeFlare);
        });
    });
});
