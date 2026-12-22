import { FlareApi } from '@flareapp/flare-api';
import { useTempDir } from '@flareapp/test-helpers/node';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { uploadBuildSourcemaps, type UploadBuildSourcemapsOptions } from '../src/uploadBuildSourcemaps';

describe('uploadBuildSourcemaps', () => {
    const dist = useTempDir();

    function upload(overrides: Partial<UploadBuildSourcemapsOptions> = {}) {
        return uploadBuildSourcemaps({
            distDir: dist.root,
            apiKey: 'test-key',
            apiEndpoint: 'https://flare.test/api/sourcemaps',
            version: 'v1',
            clientPublicPath: '/_next/',
            removeSourcemaps: true,
            ...overrides,
        });
    }

    function uploadedFiles(): string[] {
        return vi
            .mocked(FlareApi.prototype.uploadSourcemap)
            .mock.calls.map(([sourcemap]) => sourcemap.originalFile)
            .sort();
    }

    beforeEach(() => {
        dist.write({
            'static/chunks/069-abc.js': 'code\n//# sourceMappingURL=0bt-def.js.map',
            'static/chunks/0bt-def.js.map': '{"version":3}',
            'server/app/page.js': 'code\n//# sourceMappingURL=page.js.map',
            'server/app/page.js.map': '{"version":3}',
            'server/chunks/ssr/[root]__a._.js': 'code\n//# sourceMappingURL=%5Broot%5D__a._.js.map',
            'server/chunks/ssr/[root]__a._.js.map': '{"version":3}',
            'build/chunks/tool.js': 'code\n//# sourceMappingURL=tool.js.map',
            'build/chunks/tool.js.map': '{"version":3}',
        });

        vi.spyOn(FlareApi.prototype, 'uploadSourcemap').mockResolvedValue();
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('uploads client maps under the public path and server maps under their build path', async () => {
        await upload();

        expect(uploadedFiles()).toEqual([
            '/_next/static/chunks/069-abc.js',
            'server/app/page.js',
            'server/chunks/ssr/[root]__a._.js',
        ]);
    });

    test('removes the uploaded client maps and keeps the server maps', async () => {
        await upload();

        expect(dist.exists('static/chunks/0bt-def.js.map')).toBe(false);
        expect(dist.exists('server/app/page.js.map')).toBe(true);
    });

    test('keeps a client map when its upload failed', async () => {
        vi.mocked(FlareApi.prototype.uploadSourcemap).mockRejectedValue(new Error('Flare API returned 500'));

        await expect(upload()).resolves.toBeUndefined();

        expect(dist.exists('static/chunks/0bt-def.js.map')).toBe(true);
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('Flare API returned 500'));
    });

    test('removes the client maps that no bundle names, also when the uploads failed', async () => {
        dist.write({ 'static/chunks/style.css.map': '{}', 'static/chunks/polyfill.js.map': '{}' });
        vi.mocked(FlareApi.prototype.uploadSourcemap).mockRejectedValue(new Error('Flare API returned 500'));

        await upload();

        expect(dist.exists('static/chunks/style.css.map')).toBe(false);
        expect(dist.exists('static/chunks/polyfill.js.map')).toBe(false);
        expect(dist.exists('static/chunks/0bt-def.js.map')).toBe(true);
    });

    test('uploads a client map that its bundle names with a full URL', async () => {
        dist.write({
            'static/chunks/cdn.js': 'code\n//# sourceMappingURL=https://cdn.test/_next/static/chunks/cdn.js.map',
            'static/chunks/cdn.js.map': '{"version":3}',
        });

        await upload();

        expect(uploadedFiles()).toContain('/_next/static/chunks/cdn.js');
    });

    test('uploads an index map from Turbopack as one map with mappings', async () => {
        const indexMap = {
            version: 3,
            sources: [],
            sections: [
                { offset: { line: 0, column: 0 }, map: { version: 3, sources: ['a.ts'], names: [], mappings: 'AAAA' } },
            ],
        };
        dist.write({ 'static/chunks/0bt-def.js.map': JSON.stringify(indexMap) });

        await upload();

        const uploaded = vi
            .mocked(FlareApi.prototype.uploadSourcemap)
            .mock.calls.map(([sourcemap]) => sourcemap)
            .find(({ originalFile }) => originalFile === '/_next/static/chunks/069-abc.js');
        expect(JSON.parse(uploaded!.content)).toMatchObject({ sources: ['a.ts'], mappings: 'AAAA' });
    });

    test('keeps every map when removal is off', async () => {
        await upload({ removeSourcemaps: false });

        expect(dist.exists('static/chunks/0bt-def.js.map')).toBe(true);
    });

    test('uploads nothing without an API key', async () => {
        await upload({ apiKey: '' });

        expect(FlareApi.prototype.uploadSourcemap).not.toHaveBeenCalled();
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('No Flare API key'));
    });

    test('warns when the build has no maps', async () => {
        await upload({ distDir: dist.path('empty') });

        expect(FlareApi.prototype.uploadSourcemap).not.toHaveBeenCalled();
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('No sourcemap files found'));
    });
});
