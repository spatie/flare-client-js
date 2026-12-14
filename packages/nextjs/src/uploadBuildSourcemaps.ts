import { join, relative, sep } from 'node:path';

import {
    createLogger,
    describeUploadFailures,
    FlareApi,
    findMapFiles,
    findSourcemapFiles,
    type LocalSourcemap,
    pickUploaded,
    removeSourcemapFiles,
} from '@flareapp/flare-api';

export type UploadBuildSourcemapsOptions = {
    distDir: string;
    apiKey: string;
    apiEndpoint: string;
    version: string;
    clientPublicPath: string;
    removeSourcemaps: boolean;
};

const CLIENT_FOLDER = 'static';
const SERVER_FOLDER = 'server';

const logger = createLogger('@flareapp/nextjs');

function findBuildSourcemaps(distDir: string, folder: string, filePrefix: string): LocalSourcemap[] {
    return findSourcemapFiles(join(distDir, folder)).map(({ sourcePath, mapPath }) => ({
        originalFile: `${filePrefix}${relative(distDir, sourcePath).split(sep).join('/')}`,
        path: mapPath,
    }));
}

// Only client maps are served to browsers. Failed uploads keep their map, so a retry still has it.
function removeClientSourcemaps(distDir: string, client: LocalSourcemap[], uploaded: LocalSourcemap[]): void {
    const clientPaths = new Set(client.map(({ path }) => path));
    const uploadedPaths = uploaded.map(({ path }) => path).filter((path) => clientPaths.has(path));

    // Next names no bundle for some maps (CSS, polyfills). They can never upload.
    const unlinkedPaths = findMapFiles(join(distDir, CLIENT_FOLDER)).filter((path) => !clientPaths.has(path));

    const removed = removeSourcemapFiles(new Set([...uploadedPaths, ...unlinkedPaths]), logger.warn);

    logger.info(`Removed ${removed} client sourcemap file(s) from the build output.`);
}

// Never throws: a failed upload must not fail the build.
export async function uploadBuildSourcemaps(options: UploadBuildSourcemapsOptions): Promise<void> {
    const { distDir, apiKey, apiEndpoint, version, clientPublicPath, removeSourcemaps } = options;

    if (!apiKey) {
        logger.warn('No Flare API key provided, not uploading sourcemaps.');
        return;
    }

    try {
        // Browser frames are URLs. Server frames are paths in the build output.
        const client = findBuildSourcemaps(distDir, CLIENT_FOLDER, clientPublicPath);
        const server = findBuildSourcemaps(distDir, SERVER_FOLDER, '');
        const sourcemaps = [...client, ...server];

        if (sourcemaps.length === 0) {
            logger.warn(`No sourcemap files found in ${distDir}.`);
            return;
        }

        logger.info(`Uploading ${sourcemaps.length} sourcemap(s) to Flare.`);

        const results = await new FlareApi(apiEndpoint, apiKey, version).uploadLocalSourcemaps(sourcemaps);

        const failures = describeUploadFailures(results);
        if (failures.length > 0) {
            failures.forEach(logger.warn);
        } else {
            logger.info('Successfully uploaded all sourcemaps to Flare.');
        }

        if (removeSourcemaps) {
            removeClientSourcemaps(distDir, client, pickUploaded(sourcemaps, results));
        }
    } catch (error) {
        logger.warn(`Sourcemap upload failed: ${error}`);
    }
}
