import { existsSync, readFileSync, unlinkSync } from 'node:fs';

import { FlareApi } from '@flareapp/flare-api';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import flareSourcemaps, { type FlareVitePluginOptions } from '../src/index';

vi.mock('node:fs', () => ({
    existsSync: vi.fn(),
    readFileSync: vi.fn(),
    unlinkSync: vi.fn(),
}));

function createLogger() {
    return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function createUnresolvedPlugin(options: Partial<FlareVitePluginOptions> = {}) {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const plugin = flareSourcemaps({ apiKey: 'test-key', ...options }) as any;
    warnSpy.mockRestore();

    plugin.config({}, { mode: 'production' });

    return plugin;
}

function createPlugin(options: Partial<FlareVitePluginOptions> = {}, resolvedConfig: Record<string, unknown> = {}) {
    const plugin = createUnresolvedPlugin(options);
    plugin.configResolved({ logger: createLogger(), base: '/', plugins: [plugin], ...resolvedConfig });

    return plugin;
}

function mockSourcemapFiles(content = '{"mappings":""}') {
    vi.mocked(existsSync).mockReturnValue(true);
    vi.mocked(readFileSync).mockReturnValue(content);
}

beforeEach(() => {
    vi.spyOn(FlareApi.prototype, 'uploadSourcemap').mockResolvedValue();
});

afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
});

describe('flareSourcemaps plugin', () => {
    describe('config hook', () => {
        test('uses JSON.stringify for define values (prevents injection)', () => {
            const plugin = flareSourcemaps({
                apiKey: "key-with-'quote",
                version: "ver-with-'quote",
            }) as any;

            const result = plugin.config({ build: {} }, { mode: 'production' });

            expect(result.define.FLARE_JS_KEY).toBe(JSON.stringify("key-with-'quote"));
            expect(result.define.FLARE_SOURCEMAP_VERSION).toBe(JSON.stringify("ver-with-'quote"));
        });

        test('sets sourcemap to hidden when upload is enabled', () => {
            const plugin = flareSourcemaps({ apiKey: 'test-key' }) as any;

            const result = plugin.config({ build: {} }, { mode: 'production' });

            expect(result.build.sourcemap).toBe('hidden');
        });

        test('disables upload in development mode unless runInDevelopment is true', () => {
            const plugin = flareSourcemaps({ apiKey: 'test-key' }) as any;

            const result = plugin.config({ build: {} }, { mode: 'development' });
            expect(result.build.sourcemap).toBeUndefined();
        });

        test('enables upload in development when runInDevelopment is true', () => {
            const plugin = flareSourcemaps({ apiKey: 'test-key', runInDevelopment: true }) as any;

            const result = plugin.config({ build: {} }, { mode: 'development' });
            expect(result.build.sourcemap).toBe('hidden');
        });
    });

    describe('plugin metadata', () => {
        test('has correct name', () => {
            const plugin = flareSourcemaps({ apiKey: 'test' }) as any;
            expect(plugin.name).toBe('flare-vite-plugin');
        });

        test('applies only to build', () => {
            const plugin = flareSourcemaps({ apiKey: 'test' }) as any;
            expect(plugin.apply).toBe('build');
        });

        test('enforces post order', () => {
            const plugin = flareSourcemaps({ apiKey: 'test' }) as any;
            expect(plugin.enforce).toBe('post');
        });
    });

    describe('missing API key', () => {
        test('warns when no API key provided', () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

            flareSourcemaps({ apiKey: '' });

            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('No Flare API key'));
            warnSpy.mockRestore();
        });
    });

    describe('writeBundle — sourcemap discovery from bundle parameter', () => {
        test('discovers .map files from bundle keys, not from the filesystem', async () => {
            const plugin = createPlugin();
            const uploadSpy = vi.mocked(FlareApi.prototype.uploadSourcemap).mockResolvedValue();
            mockSourcemapFiles('{"mappings":"AAAA"}');

            await plugin.writeBundle(
                { dir: '/dist' },
                {
                    'assets/app.js': {},
                    'assets/app.js.map': {},
                    'assets/vendor.js': {},
                    'assets/vendor.js.map': {},
                },
            );

            expect(uploadSpy).toHaveBeenCalledTimes(2);
            expect(uploadSpy).toHaveBeenCalledWith(expect.objectContaining({ originalFile: '/assets/app.js' }));
            expect(uploadSpy).toHaveBeenCalledWith(expect.objectContaining({ originalFile: '/assets/vendor.js' }));
        });

        test('ignores non-.map entries in the bundle', async () => {
            const plugin = createPlugin();
            const uploadSpy = vi.mocked(FlareApi.prototype.uploadSourcemap).mockResolvedValue();
            mockSourcemapFiles('{"mappings":"AAAA"}');

            await plugin.writeBundle(
                { dir: '/dist' },
                {
                    'assets/app.js': {},
                    'assets/app.css': {},
                    'assets/index.html': {},
                },
            );

            expect(uploadSpy).not.toHaveBeenCalled();
        });

        test('skips .map files when corresponding source file does not exist on disk', async () => {
            const plugin = createPlugin();
            const uploadSpy = vi.mocked(FlareApi.prototype.uploadSourcemap).mockResolvedValue();
            vi.mocked(existsSync).mockReturnValue(false);

            await plugin.writeBundle({ dir: '/dist' }, { 'assets/app.js.map': {} });

            expect(uploadSpy).not.toHaveBeenCalled();
            expect(existsSync).toHaveBeenCalledWith(expect.stringContaining('assets/app.js'));
        });

        test('reads sourcemap content from disk for each bundle .map entry', async () => {
            const plugin = createPlugin();
            vi.mocked(FlareApi.prototype.uploadSourcemap).mockResolvedValue();
            mockSourcemapFiles('{"version":3,"mappings":"AAAA"}');

            await plugin.writeBundle({ dir: '/dist' }, { 'assets/app.js.map': {} });

            expect(readFileSync).toHaveBeenCalledWith(expect.stringContaining('assets/app.js.map'), 'utf8');
        });

        test('prefixes originalFile with resolved base path', async () => {
            const plugin = createPlugin({ base: '/my-app/' });

            const uploadSpy = vi.mocked(FlareApi.prototype.uploadSourcemap).mockResolvedValue();
            mockSourcemapFiles();

            await plugin.writeBundle({ dir: '/dist' }, { 'assets/app.js.map': {} });

            expect(uploadSpy).toHaveBeenCalledWith(expect.objectContaining({ originalFile: '/my-app/assets/app.js' }));
        });

        test('uses bundle-relative path without base prefix for SSR builds', async () => {
            const plugin = createPlugin({ base: '/my-app/' }, { build: { ssr: true } });

            const uploadSpy = vi.mocked(FlareApi.prototype.uploadSourcemap).mockResolvedValue();
            mockSourcemapFiles();

            await plugin.writeBundle({ dir: '/build/server' }, { 'chunks/0.js.map': {} });

            expect(uploadSpy).toHaveBeenCalledWith(expect.objectContaining({ originalFile: 'chunks/0.js' }));
        });

        test('does not upload when upload is disabled', async () => {
            const plugin = createPlugin({ apiKey: '' });
            const uploadSpy = vi.mocked(FlareApi.prototype.uploadSourcemap).mockResolvedValue();

            await plugin.writeBundle({ dir: '/dist' }, { 'assets/app.js.map': {} });

            expect(uploadSpy).not.toHaveBeenCalled();
        });

        test('continues uploading remaining sourcemaps when one fails', async () => {
            const plugin = createPlugin();
            mockSourcemapFiles();

            const uploadSpy = vi.mocked(FlareApi.prototype.uploadSourcemap);
            uploadSpy.mockRejectedValueOnce(new Error('upload failed')).mockResolvedValueOnce();

            await plugin.writeBundle(
                { dir: '/dist' },
                {
                    'assets/app.js.map': {},
                    'assets/vendor.js.map': {},
                },
            );

            expect(uploadSpy).toHaveBeenCalledTimes(2);
        });

        test('only deletes sourcemaps that uploaded successfully', async () => {
            const plugin = createPlugin({ removeSourcemaps: true });
            mockSourcemapFiles();

            const uploadSpy = vi.mocked(FlareApi.prototype.uploadSourcemap);
            uploadSpy.mockRejectedValueOnce(new Error('upload failed')).mockResolvedValueOnce();

            await plugin.writeBundle(
                { dir: '/dist' },
                {
                    'assets/fail.js.map': {},
                    'assets/ok.js.map': {},
                },
            );

            expect(unlinkSync).toHaveBeenCalledTimes(1);
            expect(unlinkSync).toHaveBeenCalledWith(expect.stringContaining('ok.js.map'));
        });

        test('logs one line for the uploads that it did not start after too many failures', async () => {
            const logger = createLogger();
            const plugin = createPlugin({ removeSourcemaps: true }, { logger });
            mockSourcemapFiles();
            const uploadSpy = vi.mocked(FlareApi.prototype.uploadSourcemap).mockRejectedValue(new Error('500'));
            const bundle = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`assets/chunk-${i}.js.map`, {}]));

            await plugin.writeBundle({ dir: '/dist' }, bundle);

            expect(uploadSpy.mock.calls.length).toBeLessThan(30);
            expect(logger.error).toHaveBeenCalledWith(
                expect.stringMatching(
                    /Stopped after 20 failed uploads\. Did not upload the other \d+ sourcemap\(s\)\./,
                ),
            );
            expect(logger.error).toHaveBeenCalledWith('@flareapp/vite: 50/50 sourcemap upload(s) failed.');
            expect(unlinkSync).not.toHaveBeenCalled();
        });

        test('hands every sourcemap to one pooled upload', async () => {
            const plugin = createPlugin();
            const pooledUpload = vi.spyOn(FlareApi.prototype, 'uploadSourcemaps');
            mockSourcemapFiles();

            await plugin.writeBundle({ dir: '/dist' }, { 'assets/app.js.map': {}, 'assets/vendor.js.map': {} });

            expect(pooledUpload).toHaveBeenCalledTimes(1);
            expect(pooledUpload).toHaveBeenCalledWith([
                expect.objectContaining({ originalFile: '/assets/app.js' }),
                expect.objectContaining({ originalFile: '/assets/vendor.js' }),
            ]);
        });
    });

    describe('plugin added more than once', () => {
        test('logs no warning when the plugin is added once', () => {
            const logger = createLogger();

            createPlugin({}, { logger });

            expect(logger.warn).not.toHaveBeenCalled();
        });

        test('only the last instance uploads, with the version that ends up in the bundle', async () => {
            const first = createUnresolvedPlugin({ version: 'first' });
            const last = createUnresolvedPlugin({ version: 'last' });
            const logger = createLogger();
            for (const plugin of [first, last]) {
                plugin.configResolved({ logger, base: '/', plugins: [first, last] });
            }
            const uploadSpy = vi.mocked(FlareApi.prototype.uploadSourcemap);
            mockSourcemapFiles();

            await first.writeBundle({ dir: '/dist' }, { 'assets/app.js.map': {} });
            await last.writeBundle({ dir: '/dist' }, { 'assets/app.js.map': {} });

            expect(uploadSpy).toHaveBeenCalledTimes(1);
            expect(uploadSpy.mock.contexts[0]).toMatchObject({ version: 'last' });
            expect(logger.warn).toHaveBeenCalledTimes(1);
            expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('is in the Vite plugins 2 times'));
        });
    });

    describe('several outputs in one build', () => {
        const bundle = { 'assets/app.js.map': {} };

        test('uploads a sourcemap only once', async () => {
            const plugin = createPlugin();
            const uploadSpy = vi.mocked(FlareApi.prototype.uploadSourcemap);
            mockSourcemapFiles();

            await plugin.writeBundle({ dir: '/dist' }, bundle);
            await plugin.writeBundle({ dir: '/dist' }, bundle);

            expect(uploadSpy).toHaveBeenCalledTimes(1);
        });

        test('uploads again when the sourcemap content is different', async () => {
            const plugin = createPlugin();
            const uploadSpy = vi.mocked(FlareApi.prototype.uploadSourcemap);
            mockSourcemapFiles();

            await plugin.writeBundle({ dir: '/dist' }, bundle);
            vi.mocked(readFileSync).mockReturnValue('{"mappings":"AAAA"}');
            await plugin.writeBundle({ dir: '/dist' }, bundle);

            expect(uploadSpy).toHaveBeenCalledTimes(2);
        });

        test('tries a failed upload again in the next output', async () => {
            const plugin = createPlugin();
            const uploadSpy = vi.mocked(FlareApi.prototype.uploadSourcemap).mockRejectedValueOnce(new Error('520'));
            mockSourcemapFiles();

            await plugin.writeBundle({ dir: '/dist' }, bundle);
            await plugin.writeBundle({ dir: '/dist' }, bundle);

            expect(uploadSpy).toHaveBeenCalledTimes(2);
        });

        test('also removes the sourcemaps that it did not upload again', async () => {
            const plugin = createPlugin({ removeSourcemaps: true });
            mockSourcemapFiles();

            await plugin.writeBundle({ dir: '/dist' }, bundle);
            await plugin.writeBundle({ dir: '/dist' }, bundle);

            expect(unlinkSync).toHaveBeenCalledTimes(2);
        });
    });
});
