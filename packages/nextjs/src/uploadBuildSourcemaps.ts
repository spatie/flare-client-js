import { join, relative, sep } from 'node:path';

import {
    describeUploadFailures,
    FlareApi,
    findSourcemapFiles,
    type LocalSourcemap,
    removeUploadedSourcemaps,
} from '@flareapp/flare-api';

export type UploadBuildSourcemapsOptions = {
    distDir: string;
    apiKey: string;
    apiEndpoint: string;
    version: string;
    clientPublicPath: string;
    removeClientSourcemaps: boolean;
};

function log(message: string): void {
    console.log(`@flareapp/nextjs: ${message}`);
}

function warn(message: string): void {
    console.warn(`@flareapp/nextjs: ${message}`);
}

function collect(distDir: string, folder: string, prefix: string): LocalSourcemap[] {
    return findSourcemapFiles(join(distDir, folder)).map(({ sourcePath, mapPath }) => ({
        originalFile: `${prefix}${relative(distDir, sourcePath).split(sep).join('/')}`,
        path: mapPath,
    }));
}

// Never throws: a failed upload must not fail the build.
export async function uploadBuildSourcemaps(options: UploadBuildSourcemapsOptions): Promise<void> {
    const { distDir, apiKey, apiEndpoint, version, clientPublicPath, removeClientSourcemaps } = options;

    if (!apiKey) {
        warn('No Flare API key provided, not uploading sourcemaps.');
        return;
    }

    try {
        // Browser frames are URLs, so client files get the public path. Server frames are disk paths,
        // so server files keep a path relative to the build output.
        const client = collect(distDir, 'static', clientPublicPath);
        const server = collect(distDir, 'server', '');
        const sourcemaps = [...client, ...server];

        if (sourcemaps.length === 0) {
            warn(`No sourcemap files found in ${distDir}.`);
            return;
        }

        log(`Uploading ${sourcemaps.length} sourcemap(s) to Flare.`);

        const results = await new FlareApi(apiEndpoint, apiKey, version).uploadLocalSourcemaps(sourcemaps);

        const failures = describeUploadFailures(results);
        if (failures.length > 0) {
            failures.forEach(warn);
        } else {
            log('Successfully uploaded all sourcemaps to Flare.');
        }

        if (removeClientSourcemaps) {
            const removed = removeUploadedSourcemaps(
                client.map(({ path }) => path),
                results.slice(0, client.length),
                warn,
            );
            log(`Removed ${removed} client sourcemap file(s) from the build output.`);
        }
    } catch (error) {
        warn(`Sourcemap upload failed: ${error}`);
    }
}
