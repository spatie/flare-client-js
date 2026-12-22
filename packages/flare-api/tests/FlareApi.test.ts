import { useTempDir } from '@flareapp/test-helpers/node';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { describeUploadFailures } from '../src/describeUploadFailures';
import { FlareApi } from '../src/FlareApi';
import { createConcurrencyProbe } from './helpers/concurrencyProbe';

describe('FlareApi', () => {
    beforeEach(() => {
        vi.spyOn(globalThis, 'fetch');
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('uploadSourcemap', () => {
        test('sends compressed sourcemap content to endpoint', async () => {
            vi.mocked(fetch).mockResolvedValue(new Response('{}', { status: 200 }));

            const api = new FlareApi('https://flare.test/api/sourcemaps', 'test-key', 'v1');
            await api.uploadSourcemap({
                originalFile: '/assets/app.js',
                content: '{"version":3}',
            });

            expect(fetch).toHaveBeenCalledWith(
                'https://flare.test/api/sourcemaps',
                expect.objectContaining({
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                }),
            );

            const body = JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);
            expect(body.key).toBe('test-key');
            expect(body.version_id).toBe('v1');
            expect(body.relative_filename).toBe('/assets/app.js');
            expect(body.sourcemap).toEqual(expect.any(String));
        });
    });

    describe('uploadSourcemaps', () => {
        test('uploads at most 10 sourcemaps at the same time', async () => {
            const probe = createConcurrencyProbe();
            vi.mocked(fetch).mockImplementation(() => probe.start().then(() => new Response('{}', { status: 200 })));

            const api = new FlareApi('https://flare.test/api', 'key', 'v1');
            const sourcemaps = Array.from({ length: 30 }, (_, i) => ({
                originalFile: `/chunk-${i}.js`,
                content: '{}',
            }));

            const upload = api.uploadSourcemaps(sourcemaps);

            await vi.waitFor(() => expect(probe.running).toBe(10));
            await probe.drain();
            const results = await upload;

            expect(probe.peak).toBe(10);
            expect(results).toHaveLength(30);
            expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
        });

        test('keeps a failed upload at its index and finishes the others', async () => {
            vi.mocked(fetch)
                .mockResolvedValueOnce(new Response('{}', { status: 200 }))
                .mockResolvedValueOnce(new Response('bad request', { status: 400 }))
                .mockResolvedValueOnce(new Response('{}', { status: 200 }));

            const api = new FlareApi('https://flare.test/api', 'key', 'v1');
            const results = await api.uploadSourcemaps([
                { originalFile: '/a.js', content: '{}' },
                { originalFile: '/b.js', content: '{}' },
                { originalFile: '/c.js', content: '{}' },
            ]);

            expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
        });

        test('starts no new uploads after 20 failed uploads', async () => {
            vi.mocked(fetch).mockImplementation(async () => new Response('bad request', { status: 400 }));

            const api = new FlareApi('https://flare.test/api', 'key', 'v1');
            const sourcemaps = Array.from({ length: 50 }, (_, i) => ({
                originalFile: `/chunk-${i}.js`,
                content: '{}',
            }));

            const results = await api.uploadSourcemaps(sourcemaps);

            // The uploads that already run when the 20th one fails still finish.
            expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThanOrEqual(20);
            expect(vi.mocked(fetch).mock.calls.length).toBeLessThan(30);
            expect(results.every((result) => result.status === 'rejected')).toBe(true);
            expect(describeUploadFailures(results).at(-1)).toMatch(
                /^Stopped after 20 failed uploads\. Did not upload the other \d+ sourcemap\(s\)\.$/,
            );
        });
    });

    describe('uploadLocalSourcemaps', () => {
        const dir = useTempDir();

        test('uploads at most 10 maps at the same time and reads a map only when its upload starts', async () => {
            const probe = createConcurrencyProbe();
            vi.mocked(fetch).mockImplementation(() => probe.start().then(() => new Response('{}', { status: 200 })));
            const names = Array.from({ length: 11 }, (_, i) => `chunk-${i}.js.map`);
            dir.write(Object.fromEntries(names.slice(0, 10).map((name) => [name, '{}'])));

            const api = new FlareApi('https://flare.test/api', 'key', 'v1');
            const upload = api.uploadLocalSourcemaps(
                names.map((name) => ({ originalFile: `/${name}`, mapPath: dir.path(name) })),
            );

            await vi.waitFor(() => expect(probe.running).toBe(10));
            dir.write({ [names[10]]: '{}' });
            probe.releaseOne();
            await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(11));
            await probe.drain();
            const results = await upload;

            expect(probe.peak).toBe(10);
            expect(results.map((result) => result.status)).toEqual(names.map(() => 'fulfilled'));
        });

        test('reads each map from disk and rejects only the one that is missing', async () => {
            vi.mocked(fetch).mockImplementation(async () => new Response('{}', { status: 200 }));
            dir.write({ 'a.js.map': '{"version":3}' });

            const api = new FlareApi('https://flare.test/api', 'key', 'v1');
            const results = await api.uploadLocalSourcemaps([
                { originalFile: '/a.js', mapPath: dir.path('a.js.map') },
                { originalFile: '/b.js', mapPath: dir.path('b.js.map') },
            ]);

            expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
            expect(fetch).toHaveBeenCalledTimes(1);
            const body = JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);
            expect(body.relative_filename).toBe('/a.js');
        });
    });

    describe('retry logic', () => {
        beforeEach(() => {
            vi.useFakeTimers();
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        test('retries on 429 with exponential backoff', async () => {
            vi.mocked(fetch)
                .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
                .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
                .mockResolvedValueOnce(new Response('{}', { status: 200 }));

            const api = new FlareApi('https://flare.test/api', 'key', 'v1');
            const promise = api.uploadSourcemap({
                originalFile: '/app.js',
                content: '{}',
            });

            await vi.advanceTimersByTimeAsync(1000);
            await vi.advanceTimersByTimeAsync(2000);

            await promise;

            expect(fetch).toHaveBeenCalledTimes(3);
        });

        const retriableStatusCodes = [500, 502, 503, 504, 520, 521, 522, 523, 524, 525];

        test.each(retriableStatusCodes)('retries on %i', async (status) => {
            vi.mocked(fetch)
                .mockResolvedValueOnce(new Response('', { status }))
                .mockResolvedValueOnce(new Response('{}', { status: 200 }));

            const api = new FlareApi('https://flare.test/api', 'key', 'v1');
            const promise = api.uploadSourcemap({
                originalFile: '/app.js',
                content: '{}',
            });

            await Promise.all([vi.advanceTimersByTimeAsync(1000), expect(promise).resolves.toBeUndefined()]);

            expect(fetch).toHaveBeenCalledTimes(2);
        });

        test('does NOT retry on 400/401/403/404', async () => {
            vi.mocked(fetch).mockResolvedValue(new Response('bad request', { status: 400 }));

            const api = new FlareApi('https://flare.test/api', 'key', 'v1');

            await expect(api.uploadSourcemap({ originalFile: '/app.js', content: '{}' })).rejects.toThrow(
                'Flare API returned 400',
            );

            expect(fetch).toHaveBeenCalledTimes(1);
        });

        test('retries on network error', async () => {
            vi.mocked(fetch)
                .mockRejectedValueOnce(new TypeError('fetch failed'))
                .mockResolvedValueOnce(new Response('{}', { status: 200 }));

            const api = new FlareApi('https://flare.test/api', 'key', 'v1');
            const promise = api.uploadSourcemap({
                originalFile: '/app.js',
                content: '{}',
            });

            await vi.advanceTimersByTimeAsync(1000);
            await promise;

            expect(fetch).toHaveBeenCalledTimes(2);
        });

        test('surfaces the cause of a network error, not just "fetch failed"', async () => {
            // What an untrusted local certificate looks like: Node hides the reason on `cause`.
            const cause = Object.assign(new Error('unable to verify the first certificate'), {
                code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
            });
            vi.mocked(fetch).mockRejectedValue(new TypeError('fetch failed', { cause }));

            const api = new FlareApi('https://flare.test/api', 'key', 'v1');
            const promise = api.uploadSourcemap({ originalFile: '/app.js', content: '{}' });
            const assertion = expect(promise).rejects.toThrow(
                'Network error after 3 attempts: fetch failed (UNABLE_TO_VERIFY_LEAF_SIGNATURE: unable to verify the first certificate)',
            );

            await vi.advanceTimersByTimeAsync(3000);
            await assertion;
        });

        test('falls back to the plain message when there is no cause', async () => {
            vi.mocked(fetch).mockRejectedValue(new TypeError('boom'));

            const api = new FlareApi('https://flare.test/api', 'key', 'v1');
            const promise = api.uploadSourcemap({ originalFile: '/app.js', content: '{}' });
            const assertion = expect(promise).rejects.toThrow('Network error after 3 attempts: boom');

            await vi.advanceTimersByTimeAsync(3000);
            await assertion;
        });

        test.each(retriableStatusCodes)('throws after max retries exhausted for %i', async (status) => {
            vi.mocked(fetch).mockResolvedValue(new Response('', { status }));

            const api = new FlareApi('https://flare.test/api', 'key', 'v1');
            const promise = api.uploadSourcemap({
                originalFile: '/app.js',
                content: '{}',
            });

            await Promise.all([
                vi.advanceTimersByTimeAsync(3000),
                expect(promise).rejects.toThrow(`Flare API returned ${status} after 3 attempts`),
            ]);
            expect(fetch).toHaveBeenCalledTimes(3);
        });
    });
});
