import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { removeUploadedSourcemaps } from '../src/removeUploadedSourcemaps';
import { createTempDir } from './helpers/tempFiles';

const fulfilled: PromiseSettledResult<void> = { status: 'fulfilled', value: undefined };
const rejected: PromiseSettledResult<void> = { status: 'rejected', reason: new Error('upload failed') };

describe('removeUploadedSourcemaps', () => {
    let dir: ReturnType<typeof createTempDir>;

    beforeEach(() => {
        dir = createTempDir();
        dir.write({ 'ok.js.map': '{}', 'failed.js.map': '{}' });
    });

    afterEach(() => {
        dir.remove();
    });

    test('removes only the maps that uploaded', () => {
        const paths = [join(dir.root, 'ok.js.map'), join(dir.root, 'failed.js.map')];

        const removed = removeUploadedSourcemaps(paths, [fulfilled, rejected], vi.fn());

        expect(removed).toBe(1);
        expect(existsSync(paths[0])).toBe(false);
        expect(existsSync(paths[1])).toBe(true);
    });

    test('reports a file that cannot be removed and goes on', () => {
        const onError = vi.fn();
        const paths = [join(dir.root, 'gone.js.map'), join(dir.root, 'ok.js.map')];

        const removed = removeUploadedSourcemaps(paths, [fulfilled, fulfilled], onError);

        expect(removed).toBe(1);
        expect(onError).toHaveBeenCalledWith(expect.stringContaining('gone.js.map'));
    });
});
