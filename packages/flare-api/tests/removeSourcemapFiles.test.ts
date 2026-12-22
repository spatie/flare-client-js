import { useTempDir } from '@flareapp/test-helpers/node';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { removeSourcemapFiles } from '../src/removeSourcemapFiles';

describe('removeSourcemapFiles', () => {
    const dir = useTempDir();

    beforeEach(() => {
        dir.write({ 'a.js.map': '{}', 'b.js.map': '{}' });
    });

    test('removes the given files and leaves the others', () => {
        const removed = removeSourcemapFiles([dir.path('a.js.map')], vi.fn());

        expect(removed).toBe(1);
        expect(dir.exists('a.js.map')).toBe(false);
        expect(dir.exists('b.js.map')).toBe(true);
    });

    test('reports a file that cannot be removed and goes on', () => {
        const onError = vi.fn();

        const removed = removeSourcemapFiles([dir.path('gone.js.map'), dir.path('a.js.map')], onError);

        expect(removed).toBe(1);
        expect(onError).toHaveBeenCalledWith(expect.stringContaining('gone.js.map'));
    });
});
