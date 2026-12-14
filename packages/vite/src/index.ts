import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
    createLogger,
    DEFAULT_SOURCEMAP_ENDPOINT,
    describeUploadFailures,
    FlareApi,
    pickUploaded,
    removeSourcemapFiles,
} from '@flareapp/flare-api';
import { type Plugin, type ResolvedConfig } from 'vite';

import type { FlareVitePluginOptions, Sourcemap } from './types';

export type { FlareVitePluginOptions, Sourcemap } from './types';

const PLUGIN_NAME = 'flare-vite-plugin';

// The content is part of the key, so outputs that differ still upload.
function sourcemapKey({ originalFile, content }: Sourcemap): string {
    return `${originalFile}:${createHash('sha256').update(content).digest('hex')}`;
}

export default function flareSourcemaps({
    apiKey,
    base,
    apiEndpoint = DEFAULT_SOURCEMAP_ENDPOINT,
    runInDevelopment = false,
    version = randomUUID(),
    removeSourcemaps = false,
}: FlareVitePluginOptions): Plugin {
    let viteLogger: ResolvedConfig['logger'] | null = null;
    let resolvedBase = base ?? '/';
    let enableUpload = false;
    let isSsrBuild = false;

    // writeBundle runs once per output. A key in this set is already on Flare under the same version.
    const uploadedKeys = new Set<string>();

    const flare = new FlareApi(apiEndpoint, apiKey, version);

    const logger = createLogger('@flareapp/vite', () => viteLogger ?? console);

    if (!apiKey) {
        logger.warn('No Flare API key provided, sourcemap upload disabled.');
    }

    const plugin: Plugin = {
        name: PLUGIN_NAME,
        apply: 'build',
        enforce: 'post',

        config(_userConfig, { mode }) {
            enableUpload =
                !!apiKey && (mode !== 'development' || runInDevelopment) && process.env.SKIP_SOURCEMAPS !== 'true';

            return {
                define: {
                    FLARE_SOURCEMAP_VERSION: JSON.stringify(version),
                    FLARE_JS_KEY: JSON.stringify(apiKey),
                },
                build: {
                    sourcemap: enableUpload ? 'hidden' : undefined,
                },
            };
        },

        configResolved(config) {
            viteLogger = config.logger;

            isSsrBuild = !!config.build?.ssr;

            if (!base) {
                resolvedBase = config.base;
            }
            if (!resolvedBase.endsWith('/')) {
                resolvedBase += '/';
            }

            const instances = config.plugins.filter(({ name }) => name === PLUGIN_NAME);
            if (instances.length > 1) {
                // A later config hook overrides an earlier define, so the bundle has the version of the last instance.
                if (instances.at(-1) === plugin) {
                    logger.warn(
                        `flareSourcemaps() is in the Vite plugins ${instances.length} times. Is this deliberate? If not, make sure you are only adding the Flare plugin once. The last registered plugin will be the one that uploads sourcemaps.`,
                    );
                } else {
                    enableUpload = false;
                }
            }
        },

        async writeBundle(outputOptions, bundle) {
            if (!enableUpload) {
                return;
            }

            const outputDir = outputOptions.dir || '';

            const sourcemaps: Sourcemap[] = [];

            for (const fileName of Object.keys(bundle)) {
                if (!fileName.endsWith('.map')) {
                    continue;
                }

                const sourceFileName = fileName.replace(/\.map$/, '');
                const sourceFilePath = resolve(outputDir, sourceFileName);

                if (!existsSync(sourceFilePath)) {
                    logger.error(`No corresponding source found for "${fileName}"`);
                    continue;
                }

                const sourcemapPath = resolve(outputDir, fileName);

                try {
                    // SSR runtime frames are file:// paths, not web URLs, so the base prefix is meaningless.
                    // Use the bundle-relative path for backend suffix-matching.
                    const originalFile = isSsrBuild ? sourceFileName : `${resolvedBase}${sourceFileName}`;

                    sourcemaps.push({
                        content: readFileSync(sourcemapPath, 'utf8'),
                        sourcemapPath,
                        originalFile,
                    });
                } catch (error) {
                    logger.error(`Error reading sourcemap ${sourcemapPath}: ${error}`);
                }
            }

            if (!sourcemaps.length) {
                return;
            }

            const entries = sourcemaps.map((sourcemap) => ({ sourcemap, key: sourcemapKey(sourcemap) }));
            const pending = entries.filter(({ key }) => !uploadedKeys.has(key));
            const skipped = entries.length - pending.length;

            if (skipped > 0) {
                logger.info(`Skipped ${skipped} sourcemap(s) that this build already uploaded.`);
            }

            if (pending.length > 0) {
                logger.info(`Uploading ${pending.length} sourcemap(s) to Flare.`);

                const results = await flare.uploadSourcemaps(pending.map(({ sourcemap }) => sourcemap));

                const uploaded = pickUploaded(pending, results);
                uploaded.forEach(({ key }) => uploadedKeys.add(key));

                const failedCount = pending.length - uploaded.length;

                if (failedCount > 0) {
                    describeUploadFailures(results).forEach(logger.error);
                    logger.error(`${failedCount}/${pending.length} sourcemap upload(s) failed.`);
                } else {
                    logger.info('Successfully uploaded all sourcemaps to Flare.');
                }
            }

            if (removeSourcemaps) {
                removeSourcemapFiles(
                    entries.filter(({ key }) => uploadedKeys.has(key)).map(({ sourcemap }) => sourcemap.sourcemapPath),
                    logger.error,
                );
                logger.info('Removed sourcemap files from build output.');
            }
        },
    };

    return plugin;
}
