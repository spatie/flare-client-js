import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';

import { describeUploadFailures, FlareApi } from '@flareapp/flare-api';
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
    apiEndpoint = 'https://flareapp.io/api/sourcemaps',
    runInDevelopment = false,
    version = randomUUID(),
    removeSourcemaps = false,
}: FlareVitePluginOptions): Plugin {
    let logger: ResolvedConfig['logger'] | null = null;
    let resolvedBase = base ?? '/';
    let enableUpload = false;
    let isSsrBuild = false;

    // writeBundle runs once per output. A key in this set is already on Flare under the same version.
    const uploadedKeys = new Set<string>();

    const flare = new FlareApi(apiEndpoint, apiKey, version);

    function log(message: string, level: 'info' | 'warn' | 'error' = 'info') {
        const formatted = `@flareapp/vite: ${message}`;
        if (logger) {
            logger[level](formatted);
        } else {
            console[level](formatted);
        }
    }

    if (!apiKey) {
        console.warn('@flareapp/vite: No Flare API key provided, sourcemap upload disabled.');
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
            logger = config.logger;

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
                    log(
                        `flareSourcemaps() is in the Vite plugins ${instances.length} times. Is this deliberate? If not, make sure you are only adding the Flare plugin once. The last registered plugin will be the one that uploads sourcemaps.`,
                        'warn',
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
                    log(`No corresponding source found for "${fileName}"`, 'error');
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
                    log(`Error reading sourcemap ${sourcemapPath}: ${error}`, 'error');
                }
            }

            if (!sourcemaps.length) {
                return;
            }

            const entries = sourcemaps.map((sourcemap) => ({ sourcemap, key: sourcemapKey(sourcemap) }));
            const pending = entries.filter(({ key }) => !uploadedKeys.has(key));
            const skipped = entries.length - pending.length;

            if (skipped > 0) {
                log(`Skipped ${skipped} sourcemap(s) that this build already uploaded.`);
            }

            if (pending.length > 0) {
                log(`Uploading ${pending.length} sourcemap(s) to Flare.`);

                const results = await flare.uploadSourcemaps(pending.map(({ sourcemap }) => sourcemap));

                const failed: PromiseRejectedResult[] = [];
                results.forEach((result, i) => {
                    if (result.status === 'fulfilled') {
                        uploadedKeys.add(pending[i].key);
                    } else {
                        failed.push(result);
                    }
                });

                if (failed.length > 0) {
                    for (const message of describeUploadFailures(results)) {
                        log(message, 'error');
                    }
                    log(`${failed.length}/${pending.length} sourcemap upload(s) failed.`, 'error');
                } else {
                    log('Successfully uploaded all sourcemaps to Flare.');
                }
            }

            if (removeSourcemaps) {
                for (const { sourcemap, key } of entries) {
                    if (!uploadedKeys.has(key)) {
                        continue;
                    }
                    try {
                        unlinkSync(sourcemap.sourcemapPath);
                    } catch (error) {
                        log(`Error removing ${sourcemap.sourcemapPath}: ${error}`, 'error');
                    }
                }
                log('Removed sourcemap files from build output.');
            }
        },
    };

    return plugin;
}
