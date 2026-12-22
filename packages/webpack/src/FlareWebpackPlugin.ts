import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import {
    createLogger,
    DEFAULT_SOURCEMAP_ENDPOINT,
    FlareApi,
    type LocalSourcemap,
    pickUploaded,
    removeSourcemapFiles,
    reportUploadResults,
} from '@flareapp/flare-api';
import webpack, { type Compiler, type Compilation } from 'webpack';

import type { FlareWebpackPluginOptions } from './types';

const LOG_PREFIX = '@flareapp/webpack';

const logger = createLogger(LOG_PREFIX);

function pushWarning(compilation: Compilation, message: string): void {
    compilation.warnings.push(new webpack.WebpackError(`${LOG_PREFIX}: ${message}`));
}

export class FlareWebpackPlugin {
    private readonly apiKey: string;
    private readonly apiEndpoint: string;
    private readonly runInDevelopment: boolean;
    private readonly version: string;
    private readonly removeSourcemaps: boolean;
    private readonly publicPathOverride: string | undefined;

    constructor({
        apiKey,
        apiEndpoint = DEFAULT_SOURCEMAP_ENDPOINT,
        runInDevelopment = false,
        version = randomUUID(),
        removeSourcemaps = false,
        publicPath,
    }: FlareWebpackPluginOptions) {
        this.apiKey = apiKey;
        this.apiEndpoint = apiEndpoint;
        this.runInDevelopment = runInDevelopment;
        this.version = version;
        this.removeSourcemaps = removeSourcemaps;
        this.publicPathOverride = publicPath;
    }

    apply(compiler: Compiler) {
        const { DefinePlugin } = webpack;

        new DefinePlugin({
            FLARE_JS_KEY: JSON.stringify(this.apiKey),
            FLARE_SOURCEMAP_VERSION: JSON.stringify(this.version),
        }).apply(compiler);

        const flare = new FlareApi(this.apiEndpoint, this.apiKey, this.version);

        compiler.hooks.afterEmit.tapPromise('FlareWebpackPlugin', async (compilation) => {
            if (!this.shouldUpload(compiler, compilation)) {
                return;
            }
            const resolvedPublicPath = this.resolvePublicPath(compiler);
            const isServer = this.isServerBuild(compiler);
            const sourcemaps = this.getSourcemaps(compilation, resolvedPublicPath, isServer);

            if (!sourcemaps.length) {
                pushWarning(
                    compilation,
                    'No sourcemap files found. Make sure sourcemaps are enabled in your webpack config.',
                );
                return;
            }

            logger.info(`Uploading ${sourcemaps.length} sourcemap(s) to Flare.`);

            const results = await flare.uploadLocalSourcemaps(sourcemaps);

            reportUploadResults(results, (message) => pushWarning(compilation, message), logger.info);

            if (this.removeSourcemaps) {
                removeSourcemapFiles(
                    pickUploaded(sourcemaps, results).map(({ mapPath }) => mapPath),
                    logger.error,
                );
                logger.info('Removed sourcemap files from build output.');
            }
        });
    }

    private shouldUpload(compiler: Compiler, compilation: Compilation): boolean {
        if (!this.apiKey) {
            pushWarning(compilation, 'No Flare API key provided, not uploading sourcemaps.');
            return false;
        }

        if (!this.runInDevelopment && compiler.options.mode === 'development') {
            logger.info('Running webpack in development mode, not uploading sourcemaps.');
            return false;
        }

        if (compiler.options.watch) {
            logger.info('Running webpack in watch mode, not uploading sourcemaps.');
            return false;
        }

        return true;
    }

    private isServerBuild(compiler: Compiler): boolean {
        // Next.js names its server compilers 'server' and 'edge-server'.
        if (compiler.name === 'server' || compiler.name === 'edge-server') {
            return true;
        }

        const target = compiler.options.target;
        if (!target) {
            return false;
        }

        const targets = Array.isArray(target) ? target : [target];
        const serverTargets = ['node', 'async-node', 'node-webkit', 'electron-main', 'electron-preload'];

        return targets.some((t) => serverTargets.includes(t) || t.startsWith('node'));
    }

    private resolvePublicPath(compiler: Compiler): string {
        if (this.publicPathOverride != null) {
            return this.publicPathOverride.endsWith('/') ? this.publicPathOverride : `${this.publicPathOverride}/`;
        }

        const configPublicPath = compiler.options.output?.publicPath;
        if (typeof configPublicPath === 'string' && configPublicPath && configPublicPath !== 'auto') {
            return configPublicPath.endsWith('/') ? configPublicPath : `${configPublicPath}/`;
        }

        return '/';
    }

    private getSourcemaps(compilation: Compilation, publicPath: string, isServer: boolean): LocalSourcemap[] {
        const outputPath = compilation.getPath(compilation.compiler.outputPath);
        const sourcemaps: LocalSourcemap[] = [];

        for (const chunk of compilation.chunks) {
            const jsFile = [...chunk.files].find((file) => file.endsWith('.js'));
            const mapFile = [...chunk.auxiliaryFiles].find((file) => file.endsWith('.js.map'));

            if (!jsFile || !mapFile) {
                continue;
            }

            // Server runtime frames are file:// paths, not URLs, so the public-path prefix breaks
            // backend suffix matching. Upload the bundle-relative path for server builds.
            sourcemaps.push({
                originalFile: isServer ? jsFile : `${publicPath}${jsFile}`,
                mapPath: join(outputPath, mapFile),
            });
        }

        return sourcemaps;
    }
}
