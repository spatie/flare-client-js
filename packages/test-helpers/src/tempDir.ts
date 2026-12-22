import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach } from 'vitest';

export type TempDir = {
    readonly root: string;
    path: (file: string) => string;
    write: (files: Record<string, string>) => void;
    exists: (file: string) => boolean;
};

// Gives each test of the current suite a new, empty folder.
export function useTempDir(): TempDir {
    let root = '';

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'flare-'));
    });

    afterEach(() => {
        rmSync(root, { recursive: true, force: true });
    });

    const path = (file: string) => join(root, file);

    return {
        get root() {
            return root;
        },
        path,
        write(files) {
            for (const [file, content] of Object.entries(files)) {
                mkdirSync(dirname(path(file)), { recursive: true });
                writeFileSync(path(file), content);
            }
        },
        exists: (file) => existsSync(path(file)),
    };
}
