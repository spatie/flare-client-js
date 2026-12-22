import { randomUUID } from 'node:crypto';

import { DEFAULT_SOURCEMAP_ENDPOINT } from '@flareapp/flare-api';
import { FlareWebpackPlugin } from '@flareapp/webpack';

import { resolveNextVersion, supportsBuildHook } from './nextVersion';
import type { FlareNextjsPluginOptions } from './types';
import { uploadBuildSourcemaps } from './uploadBuildSourcemaps';

type NextConfig = Record<string, unknown>;

type BuildMetadata = { distDir: string; projectDir: string };
type CompilerConfig = {
    define?: Record<string, string>;
    runAfterProductionCompile?: (metadata: BuildMetadata) => Promise<void> | void;
} & Record<string, unknown>;

type WebpackConfig = { plugins: unknown[]; devtool?: string | false } & Record<string, unknown>;
type WebpackContext = { isServer: boolean; dev?: boolean } & Record<string, unknown>;

type ResolvedOptions = FlareNextjsPluginOptions & { apiEndpoint: string; version: string; removeSourcemaps: boolean };

// Next loads this config again in its build workers. The env gives every worker the same version.
export const VERSION_ENV = '__FLARE_NEXTJS_SOURCEMAP_VERSION';

// A value from any other process is from an earlier build, for example from a task runner that loaded the config.
function isFromThisBuild(ownerPid: string): boolean {
    return (
        ownerPid === String(process.pid) || ownerPid === String(process.ppid) || process.env.IS_NEXT_WORKER === 'true'
    );
}

function resolveSharedVersion(version: string | undefined): string {
    if (version) {
        return version;
    }

    const [ownerPid, inherited] = process.env[VERSION_ENV]?.split(':') ?? [];
    if (inherited && isFromThisBuild(ownerPid)) {
        return inherited;
    }

    const generated = randomUUID();
    process.env[VERSION_ENV] = `${process.pid}:${generated}`;

    return generated;
}

function withTrailingSlash(path: string): string {
    return path.endsWith('/') ? path : `${path}/`;
}

// Mirrors the webpack `output.publicPath` that Next derives: assetPrefix, which defaults to basePath.
function resolveClientPublicPath(nextConfig: NextConfig, override: string | undefined): string {
    if (override != null) {
        return withTrailingSlash(override);
    }

    const prefix = (nextConfig.assetPrefix as string | undefined) || (nextConfig.basePath as string | undefined) || '';

    return `${prefix.replace(/\/$/, '')}/_next/`;
}

export function withFlareSourcemaps(nextConfig: NextConfig, options: FlareNextjsPluginOptions): NextConfig {
    const resolved: ResolvedOptions = {
        ...options,
        apiEndpoint: options.apiEndpoint ?? DEFAULT_SOURCEMAP_ENDPOINT,
        version: resolveSharedVersion(options.version),
        // On by default because this wrapper force-enables productionBrowserSourceMaps below, so client .map
        // files would otherwise sit in the served output for anyone to download. Client maps only — server
        // maps are never served to a browser, and deleting them costs local stack debugging.
        removeSourcemaps: options.removeSourcemaps ?? true,
    };

    const existingExperimental = (nextConfig.experimental as Record<string, unknown> | undefined) ?? {};

    const config: NextConfig = {
        ...nextConfig,
        // Without a key nothing uploads, so nothing removes the public client maps.
        productionBrowserSourceMaps:
            (nextConfig.productionBrowserSourceMaps as boolean | undefined) ?? Boolean(options.apiKey),
        experimental: {
            ...existingExperimental,
            // Next.js does not emit server sourcemaps by default. Supported since Next 15.
            serverSourceMaps: (existingExperimental.serverSourceMaps as boolean | undefined) ?? true,
        },
    };

    return supportsBuildHook(resolveNextVersion())
        ? withBuildHook(config, resolved)
        : withWebpackPlugin(config, resolved);
}

// Works for Turbopack and webpack builds. A `webpack` key fails every Turbopack build on Next 16.
function withBuildHook(config: NextConfig, options: ResolvedOptions): NextConfig {
    const compiler = (config.compiler as CompilerConfig | undefined) ?? {};
    const userHook = compiler.runAfterProductionCompile;

    return {
        ...config,
        compiler: {
            ...compiler,
            // Next JSON-encodes these values itself.
            define: {
                ...compiler.define,
                FLARE_SOURCEMAP_VERSION: options.version,
                ...(options.apiKey ? { FLARE_JS_KEY: options.apiKey } : {}),
            },
            async runAfterProductionCompile(metadata: BuildMetadata) {
                try {
                    await userHook?.(metadata);

                    await uploadBuildSourcemaps({
                        ...options,
                        distDir: metadata.distDir,
                        clientPublicPath: resolveClientPublicPath(config, options.publicPath),
                    });
                } finally {
                    // The next build in this process must get its own version.
                    delete process.env[VERSION_ENV];
                }
            },
        },
    };
}

function withWebpackPlugin(config: NextConfig, options: ResolvedOptions): NextConfig {
    const userWebpack = config.webpack as ((c: WebpackConfig, ctx: WebpackContext) => WebpackConfig) | undefined;

    return {
        ...config,
        webpack(webpackConfig: WebpackConfig, context: WebpackContext) {
            if (typeof userWebpack === 'function') {
                webpackConfig = userWebpack(webpackConfig, context);
            }

            // The webpack plugin auto-detects the server compiler and emits base-free paths, so registering it for every build is safe.
            webpackConfig.plugins.push(
                new FlareWebpackPlugin({ ...options, removeSourcemaps: options.removeSourcemaps && !context.isServer }),
            );

            // Emit .js.map for production server builds so the plugin has something to upload.
            // Never override a devtool the user already configured.
            if (context.isServer && !context.dev && webpackConfig.devtool == null) {
                webpackConfig.devtool = 'source-map';
            }

            return webpackConfig;
        },
    };
}
