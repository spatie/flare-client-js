import { FlareWebpackPlugin } from '@flareapp/webpack';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { resolveNextVersion } from '../src/nextVersion';
import { uploadBuildSourcemaps } from '../src/uploadBuildSourcemaps';
import { VERSION_ENV, withFlareSourcemaps } from '../src/withFlareSourcemaps';

vi.mock('@flareapp/webpack', () => ({
    FlareWebpackPlugin: vi.fn(),
}));

vi.mock('../src/uploadBuildSourcemaps', () => ({
    uploadBuildSourcemaps: vi.fn(),
}));

vi.mock('../src/nextVersion', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../src/nextVersion')>()),
    resolveNextVersion: vi.fn(),
}));

type Compiler = {
    define: Record<string, string>;
    runAfterProductionCompile: (metadata: { distDir: string; projectDir: string }) => Promise<void>;
} & Record<string, unknown>;

function compilerOf(config: Record<string, unknown>): Compiler {
    return config.compiler as Compiler;
}

const buildMetadata = { distDir: '/app/.next', projectDir: '/app' };

beforeEach(() => {
    delete process.env[VERSION_ENV];
    vi.mocked(resolveNextVersion).mockReturnValue('16.5.1');
});

afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
});

describe('withFlareSourcemaps', () => {
    test('enables productionBrowserSourceMaps', () => {
        const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

        expect(config).toHaveProperty('productionBrowserSourceMaps', true);
    });

    test('does not enable productionBrowserSourceMaps without an API key', () => {
        const config = withFlareSourcemaps({}, { apiKey: '' });

        expect(config).toHaveProperty('productionBrowserSourceMaps', false);
    });

    test('preserves existing Next.js config properties', () => {
        const config = withFlareSourcemaps(
            { reactStrictMode: true, images: { domains: ['example.com'] } },
            { apiKey: 'test-key' },
        );

        expect(config.reactStrictMode).toBe(true);
        expect(config.images).toEqual({ domains: ['example.com'] });
    });

    test('does not override productionBrowserSourceMaps if explicitly set to false', () => {
        const config = withFlareSourcemaps({ productionBrowserSourceMaps: false }, { apiKey: 'test-key' });

        expect(config.productionBrowserSourceMaps).toBe(false);
    });

    test('enables experimental.serverSourceMaps by default', () => {
        const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

        expect(config.experimental).toMatchObject({ serverSourceMaps: true });
    });

    test('preserves existing experimental config and explicit serverSourceMaps', () => {
        const config = withFlareSourcemaps(
            { experimental: { serverSourceMaps: false, typedRoutes: true } },
            { apiKey: 'test-key' },
        );

        expect(config.experimental).toMatchObject({ serverSourceMaps: false, typedRoutes: true });
    });

    test('gives a config that Next loads again the same generated version', () => {
        const first = withFlareSourcemaps({}, { apiKey: 'test-key' });
        const second = withFlareSourcemaps({}, { apiKey: 'test-key' });

        expect(compilerOf(first).define.FLARE_SOURCEMAP_VERSION).toBeDefined();
        expect(compilerOf(second).define.FLARE_SOURCEMAP_VERSION).toBe(
            compilerOf(first).define.FLARE_SOURCEMAP_VERSION,
        );
    });

    test.each([
        ['a Next worker', '1', 'true'],
        ['a child of the build process', String(process.ppid), ''],
    ])('uses the inherited version in %s', (_, ownerPid, isWorker) => {
        vi.stubEnv(VERSION_ENV, `${ownerPid}:inherited`);
        vi.stubEnv('IS_NEXT_WORKER', isWorker);

        const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

        expect(compilerOf(config).define.FLARE_SOURCEMAP_VERSION).toBe('inherited');
    });

    test('replaces a version that an unrelated process left in the env', () => {
        vi.stubEnv(VERSION_ENV, '1:stale');
        vi.stubEnv('IS_NEXT_WORKER', '');

        const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

        expect(compilerOf(config).define.FLARE_SOURCEMAP_VERSION).not.toBe('stale');
        expect(process.env[VERSION_ENV]).toMatch(new RegExp(`^${process.pid}:`));
    });

    describe('on Next 15.4 and later', () => {
        test('does not add a webpack function, so Turbopack builds do not fail', () => {
            const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

            expect(config).not.toHaveProperty('webpack');
        });

        test('defines the sourcemap version and the key for the bundles', () => {
            const config = withFlareSourcemaps({}, { apiKey: 'test-key', version: 'v42' });

            expect(compilerOf(config).define).toEqual({ FLARE_SOURCEMAP_VERSION: 'v42', FLARE_JS_KEY: 'test-key' });
        });

        test('does not define an empty key', () => {
            const config = withFlareSourcemaps({}, { apiKey: '', version: 'v42' });

            expect(compilerOf(config).define).toEqual({ FLARE_SOURCEMAP_VERSION: 'v42' });
        });

        test('preserves existing compiler options and defines', () => {
            const config = withFlareSourcemaps(
                { compiler: { removeConsole: true, define: { MY_FLAG: 'on' } } },
                { apiKey: 'test-key', version: 'v42' },
            );

            expect(compilerOf(config).removeConsole).toBe(true);
            expect(compilerOf(config).define).toMatchObject({ MY_FLAG: 'on', FLARE_SOURCEMAP_VERSION: 'v42' });
        });

        test('uploads the build output after the production compile', async () => {
            const config = withFlareSourcemaps({}, { apiKey: 'test-key', version: 'v42' });

            await compilerOf(config).runAfterProductionCompile(buildMetadata);

            expect(uploadBuildSourcemaps).toHaveBeenCalledWith({
                distDir: '/app/.next',
                apiKey: 'test-key',
                apiEndpoint: 'https://flareapp.io/api/sourcemaps',
                version: 'v42',
                clientPublicPath: '/_next/',
                removeSourcemaps: true,
            });
        });

        test('runs an existing runAfterProductionCompile hook first', async () => {
            const calls: string[] = [];
            const userHook = vi.fn(async () => {
                calls.push('user');
            });
            vi.mocked(uploadBuildSourcemaps).mockImplementation(async () => {
                calls.push('flare');
            });

            const config = withFlareSourcemaps(
                { compiler: { runAfterProductionCompile: userHook } },
                { apiKey: 'test-key' },
            );
            await compilerOf(config).runAfterProductionCompile(buildMetadata);

            expect(userHook).toHaveBeenCalledWith(buildMetadata);
            expect(calls).toEqual(['user', 'flare']);
        });

        test('fails the build and skips the upload when the existing hook throws', async () => {
            const config = withFlareSourcemaps(
                { compiler: { runAfterProductionCompile: vi.fn().mockRejectedValue(new Error('user hook failed')) } },
                { apiKey: 'test-key' },
            );

            await expect(compilerOf(config).runAfterProductionCompile(buildMetadata)).rejects.toThrow(
                'user hook failed',
            );
            expect(uploadBuildSourcemaps).not.toHaveBeenCalled();
        });

        test('gives the next build in the same process a new version', async () => {
            const first = withFlareSourcemaps({}, { apiKey: 'test-key' });
            await compilerOf(first).runAfterProductionCompile(buildMetadata);

            const second = withFlareSourcemaps({}, { apiKey: 'test-key' });

            expect(compilerOf(second).define.FLARE_SOURCEMAP_VERSION).not.toBe(
                compilerOf(first).define.FLARE_SOURCEMAP_VERSION,
            );
        });

        test.each([
            [{ basePath: '/docs' }, undefined, '/docs/_next/'],
            [
                { basePath: '/docs', assetPrefix: 'https://cdn.example.com/' },
                undefined,
                'https://cdn.example.com/_next/',
            ],
            [{}, 'https://cdn.example.com/static', 'https://cdn.example.com/static/'],
        ])('derives the client public path from %o and override %s', async (nextConfig, publicPath, expected) => {
            const config = withFlareSourcemaps(nextConfig, { apiKey: 'test-key', publicPath });

            await compilerOf(config).runAfterProductionCompile(buildMetadata);

            expect(uploadBuildSourcemaps).toHaveBeenCalledWith(expect.objectContaining({ clientPublicPath: expected }));
        });

        test('forwards apiEndpoint and removeSourcemaps', async () => {
            const config = withFlareSourcemaps(
                {},
                { apiKey: 'test-key', apiEndpoint: 'https://custom.flare.test/api', removeSourcemaps: false },
            );

            await compilerOf(config).runAfterProductionCompile(buildMetadata);

            expect(uploadBuildSourcemaps).toHaveBeenCalledWith(
                expect.objectContaining({
                    apiEndpoint: 'https://custom.flare.test/api',
                    removeSourcemaps: false,
                }),
            );
        });
    });

    describe('on Next before 15.4', () => {
        beforeEach(() => {
            vi.mocked(resolveNextVersion).mockReturnValue('15.3.9');
        });

        test('does not add a build hook', () => {
            const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

            expect(config).not.toHaveProperty('compiler');
        });

        describe('webpack function', () => {
            test('adds FlareWebpackPlugin to config plugins for client builds', () => {
                const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

                const webpackConfig = { plugins: [] as unknown[] };
                const result = config.webpack!(webpackConfig as any, { isServer: false } as any);

                expect(FlareWebpackPlugin).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'test-key' }));
                expect(result.plugins).toHaveLength(1);
            });

            test('adds FlareWebpackPlugin for server builds', () => {
                const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

                const webpackConfig = { plugins: [] as unknown[] };
                const result = config.webpack!(webpackConfig as any, { isServer: true } as any);

                expect(FlareWebpackPlugin).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'test-key' }));
                expect(result.plugins).toHaveLength(1);
            });

            test('sets devtool to source-map for production server builds', () => {
                const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

                const webpackConfig = { plugins: [] as unknown[] };
                const result = config.webpack!(webpackConfig as any, { isServer: true, dev: false } as any);

                expect(result.devtool).toBe('source-map');
            });

            test('does not set devtool for client builds', () => {
                const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

                const webpackConfig = { plugins: [] as unknown[] };
                const result = config.webpack!(webpackConfig as any, { isServer: false, dev: false } as any);

                expect(result.devtool).toBeUndefined();
            });

            test('does not set devtool for server builds in dev mode', () => {
                const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

                const webpackConfig = { plugins: [] as unknown[] };
                const result = config.webpack!(webpackConfig as any, { isServer: true, dev: true } as any);

                expect(result.devtool).toBeUndefined();
            });

            test('does not override an existing devtool on the server build', () => {
                const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

                const webpackConfig = { plugins: [] as unknown[], devtool: 'eval' };
                const result = config.webpack!(webpackConfig as any, { isServer: true, dev: false } as any);

                expect(result.devtool).toBe('eval');
            });

            test('does not override devtool: false on the server build', () => {
                const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

                const webpackConfig = { plugins: [] as unknown[], devtool: false };
                const result = config.webpack!(webpackConfig as any, { isServer: true, dev: false } as any);

                expect(result.devtool).toBe(false);
            });

            test('chains with existing webpack function', () => {
                const existingWebpack = vi.fn((config: any) => {
                    config.resolve = { alias: { '@': '/src' } };
                    return config;
                });

                const config = withFlareSourcemaps({ webpack: existingWebpack }, { apiKey: 'test-key' });

                const webpackConfig = { plugins: [] as unknown[] };
                const result = config.webpack!(webpackConfig as any, { isServer: false } as any);

                expect(existingWebpack).toHaveBeenCalled();
                expect(result.resolve).toEqual({ alias: { '@': '/src' } });
                expect(result.plugins).toHaveLength(1);
            });

            test('passes removeSourcemaps: true by default', () => {
                const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

                const webpackConfig = { plugins: [] as unknown[] };
                config.webpack!(webpackConfig as any, { isServer: false } as any);

                expect(FlareWebpackPlugin).toHaveBeenCalledWith(expect.objectContaining({ removeSourcemaps: true }));
            });

            test('respects explicit removeSourcemaps: false', () => {
                const config = withFlareSourcemaps({}, { apiKey: 'test-key', removeSourcemaps: false });

                const webpackConfig = { plugins: [] as unknown[] };
                config.webpack!(webpackConfig as any, { isServer: false } as any);

                expect(FlareWebpackPlugin).toHaveBeenCalledWith(expect.objectContaining({ removeSourcemaps: false }));
            });

            test('does not remove sourcemaps on the server build', () => {
                const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

                config.webpack!({ plugins: [] } as any, { isServer: true, dev: false } as any);

                expect(FlareWebpackPlugin).toHaveBeenCalledWith(expect.objectContaining({ removeSourcemaps: false }));
            });

            test('uses the same generated version for client and server builds', () => {
                const config = withFlareSourcemaps({}, { apiKey: 'test-key' });

                config.webpack!({ plugins: [] } as any, { isServer: false } as any);
                const clientVersion = vi.mocked(FlareWebpackPlugin).mock.calls.at(-1)![0].version;

                config.webpack!({ plugins: [] } as any, { isServer: true } as any);
                const serverVersion = vi.mocked(FlareWebpackPlugin).mock.calls.at(-1)![0].version;

                expect(clientVersion).toBe(serverVersion);
                expect(clientVersion).toBeDefined();
            });

            test('forwards apiEndpoint and version options', () => {
                const config = withFlareSourcemaps(
                    {},
                    {
                        apiKey: 'test-key',
                        apiEndpoint: 'https://custom.flare.test/api',
                        version: 'v42',
                    },
                );

                const webpackConfig = { plugins: [] as unknown[] };
                config.webpack!(webpackConfig as any, { isServer: false } as any);

                expect(FlareWebpackPlugin).toHaveBeenCalledWith(
                    expect.objectContaining({
                        apiEndpoint: 'https://custom.flare.test/api',
                        version: 'v42',
                    }),
                );
            });
        });
    });
});
