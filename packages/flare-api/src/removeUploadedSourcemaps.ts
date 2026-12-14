import { unlinkSync } from 'node:fs';

// Keeps the maps that failed to upload, so a retry still has them.
export function removeUploadedSourcemaps(
    paths: readonly string[],
    results: readonly PromiseSettledResult<unknown>[],
    onError: (message: string) => void,
): number {
    let removed = 0;

    paths.forEach((path, i) => {
        if (results[i]?.status !== 'fulfilled') {
            return;
        }

        try {
            unlinkSync(path);
            removed++;
        } catch (error) {
            onError(`Error removing ${path}: ${error}`);
        }
    });

    return removed;
}
