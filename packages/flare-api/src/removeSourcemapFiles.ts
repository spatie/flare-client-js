import { unlinkSync } from 'node:fs';

export function removeSourcemapFiles(paths: Iterable<string>, onError: (message: string) => void): number {
    let removed = 0;

    for (const path of paths) {
        try {
            unlinkSync(path);
            removed++;
        } catch (error) {
            onError(`Error removing ${path}: ${error}`);
        }
    }

    return removed;
}
