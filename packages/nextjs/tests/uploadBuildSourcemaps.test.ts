import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { FlareApi } from '@flareapp/flare-api';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createTempDir } from '../../flare-api/tests/helpers/tempFiles';
import { uploadBuildSourcemaps, type UploadBuildSourcemapsOptions } from '../src/uploadBuildSourcemaps';

describe('uploadBuildSourcemaps', () => {
    let dist: ReturnType<typeof createTempDir>;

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
        dist = createTempDir();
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
        dist.remove();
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

        expect(existsSync(join(dist.root, 'static/chunks/0bt-def.js.map'))).toBe(false);
        expect(existsSync(join(dist.root, 'server/app/page.js.map'))).toBe(true);
    });

    test('keeps a client map when its upload failed', async () => {
        vi.mocked(FlareApi.prototype.uploadSourcemap).mockRejectedValue(new Error('Flare API returned 500'));

        await expect(upload()).resolves.toBeUndefined();

        expect(existsSync(join(dist.root, 'static/chunks/0bt-def.js.map'))).toBe(true);
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('Flare API returned 500'));
    });

    test('removes the client maps that no bundle names, also when the uploads failed', async () => {
        dist.write({ 'static/chunks/style.css.map': '{}', 'static/chunks/polyfill.js.map': '{}' });
        vi.mocked(FlareApi.prototype.uploadSourcemap).mockRejectedValue(new Error('Flare API returned 500'));

        await upload();

        expect(existsSync(join(dist.root, 'static/chunks/style.css.map'))).toBe(false);
        expect(existsSync(join(dist.root, 'static/chunks/polyfill.js.map'))).toBe(false);
        expect(existsSync(join(dist.root, 'static/chunks/0bt-def.js.map'))).toBe(true);
    });

    test('keeps every map when removal is off', async () => {
        await upload({ removeSourcemaps: false });

        expect(existsSync(join(dist.root, 'static/chunks/0bt-def.js.map'))).toBe(true);
    });

    test('uploads nothing without an API key', async () => {
        await upload({ apiKey: '' });

        expect(FlareApi.prototype.uploadSourcemap).not.toHaveBeenCalled();
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('No Flare API key'));
    });

    test('warns when the build has no maps', async () => {
        await upload({ distDir: join(dist.root, 'empty') });

        expect(FlareApi.prototype.uploadSourcemap).not.toHaveBeenCalled();
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('No sourcemap files found'));
    });
});
