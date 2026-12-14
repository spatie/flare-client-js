import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { removeSourcemapFiles } from '../src/removeSourcemapFiles';
import { createTempDir } from './helpers/tempFiles';

describe('removeSourcemapFiles', () => {
    let dir: ReturnType<typeof createTempDir>;

    beforeEach(() => {
        dir = createTempDir();
        dir.write({ 'a.js.map': '{}', 'b.js.map': '{}' });
    });

    afterEach(() => {
        dir.remove();
    });

    test('removes the given files and leaves the others', () => {
        const removed = removeSourcemapFiles([join(dir.root, 'a.js.map')], vi.fn());

        expect(removed).toBe(1);
        expect(existsSync(join(dir.root, 'a.js.map'))).toBe(false);
        expect(existsSync(join(dir.root, 'b.js.map'))).toBe(true);
    });

    test('reports a file that cannot be removed and goes on', () => {
        const onError = vi.fn();

        const removed = removeSourcemapFiles([join(dir.root, 'gone.js.map'), join(dir.root, 'a.js.map')], onError);

        expect(removed).toBe(1);
        expect(onError).toHaveBeenCalledWith(expect.stringContaining('gone.js.map'));
    });
});
