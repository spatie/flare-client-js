import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

import { createLogger, DEFAULT_SOURCEMAP_ENDPOINT, FlareApi } from '@flareapp/flare-api';

import { LOG_PREFIX } from './constants';
import { resolveVersion } from './version';

const logger = createLogger(LOG_PREFIX);

export type UploadSourcemapsOptions = {
    /** Flare project API key. */
    apiKey: string;
    /** Path to the composed `.map` file to upload. */
    sourcemap: string;
    /** The `relative_filename` the backend matches against runtime stack frames. Defaults to the map's
     *  basename minus `.map` (e.g. `index.android.bundle`). */
    bundleFilename?: string;
    /** Explicit version; otherwise resolved from env/package.json. */
    version?: string;
    /** Override the Flare sourcemaps endpoint. */
    apiEndpoint?: string;
};

export async function uploadSourcemaps(options: UploadSourcemapsOptions): Promise<void> {
    const { apiKey, sourcemap, apiEndpoint = DEFAULT_SOURCEMAP_ENDPOINT } = options;

    if (!apiKey) {
        logger.warn('No Flare API key provided, not uploading sourcemaps.');
        return;
    }

    const version = resolveVersion({ version: options.version });
    const bundleFilename = options.bundleFilename ?? defaultBundleFilename(sourcemap);
    const content = readFileSync(sourcemap, 'utf8');

    const flare = new FlareApi(apiEndpoint, apiKey, version);

    logger.info(`Uploading sourcemap "${bundleFilename}" (version ${version}) to Flare.`);
    await flare.uploadSourcemap({ originalFile: bundleFilename, content });
    logger.info('Successfully uploaded sourcemap to Flare.');
}

function defaultBundleFilename(sourcemapPath: string): string {
    return basename(sourcemapPath).replace(/\.map$/, '');
}
