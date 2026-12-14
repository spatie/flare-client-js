import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { findMapFiles, findSourcemapFiles } from '../src/findSourcemapFiles';
import { createTempDir } from './helpers/tempFiles';

describe('findSourcemapFiles', () => {
    let dir: ReturnType<typeof createTempDir>;

    beforeEach(() => {
        dir = createTempDir();
    });

    afterEach(() => {
        dir.remove();
    });

    test('pairs a bundle with the map that its sourceMappingURL comment names', () => {
        dir.write({
            'chunks/069-abc.js': 'code\n//# sourceMappingURL=0bt-def.js.map\n',
            'chunks/0bt-def.js.map': '{}',
        });

        expect(findSourcemapFiles(dir.root)).toEqual([
            { sourcePath: join(dir.root, 'chunks/069-abc.js'), mapPath: join(dir.root, 'chunks/0bt-def.js.map') },
        ]);
    });

    test('decodes an encoded map name', () => {
        dir.write({
            'ssr/[root]__a._.js': 'code\n//# sourceMappingURL=%5Broot%5D__a._.js.map',
            'ssr/[root]__a._.js.map': '{}',
        });

        expect(findSourcemapFiles(dir.root)).toEqual([
            { sourcePath: join(dir.root, 'ssr/[root]__a._.js'), mapPath: join(dir.root, 'ssr/[root]__a._.js.map') },
        ]);
    });

    test('uses the map next to the bundle when there is no comment', () => {
        dir.write({ 'app/page.js': 'code', 'app/page.js.map': '{}', 'app/page.mjs': 'code', 'app/page.mjs.map': '{}' });

        expect(findSourcemapFiles(dir.root).map(({ mapPath }) => mapPath)).toEqual([
            join(dir.root, 'app/page.js.map'),
            join(dir.root, 'app/page.mjs.map'),
        ]);
    });

    test('skips bundles without a map file, with an inline map, and files that are not bundles', () => {
        dir.write({
            'a.js': 'code',
            'b.js': 'code\n//# sourceMappingURL=missing.js.map',
            'c.js': 'code\n//# sourceMappingURL=data:application/json;base64,e30=',
            'c.js.map': '{}',
            'style.css': 'body{}',
            'style.css.map': '{}',
            'orphan.js.map': '{}',
        });

        expect(findSourcemapFiles(dir.root)).toEqual([]);
    });

    test('returns nothing for a folder that does not exist', () => {
        expect(findSourcemapFiles(join(dir.root, 'missing'))).toEqual([]);
    });
});

describe('findMapFiles', () => {
    let dir: ReturnType<typeof createTempDir>;

    beforeEach(() => {
        dir = createTempDir();
    });

    afterEach(() => {
        dir.remove();
    });

    test('lists every map, also a map that no bundle names', () => {
        dir.write({ 'chunks/a.js': 'code', 'chunks/a.js.map': '{}', 'chunks/style.css.map': '{}' });

        expect(findMapFiles(dir.root).sort()).toEqual([
            join(dir.root, 'chunks/a.js.map'),
            join(dir.root, 'chunks/style.css.map'),
        ]);
    });

    test('returns nothing for a folder that does not exist', () => {
        expect(findMapFiles(join(dir.root, 'missing'))).toEqual([]);
    });
});
