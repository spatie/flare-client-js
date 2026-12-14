import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export function createTempDir(): { root: string; write: (files: Record<string, string>) => void; remove: () => void } {
    const root = mkdtempSync(join(tmpdir(), 'flare-nextjs-'));

    return {
        root,
        write(files) {
            for (const [path, content] of Object.entries(files)) {
                mkdirSync(dirname(join(root, path)), { recursive: true });
                writeFileSync(join(root, path), content);
            }
        },
        remove() {
            rmSync(root, { recursive: true, force: true });
        },
    };
}
