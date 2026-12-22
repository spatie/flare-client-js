import { useTempDir } from '@flareapp/test-helpers/node';
import { describe, expect, test } from 'vitest';

import { findMapFiles, findSourcemapFiles } from '../src/findSourcemapFiles';

describe('findSourcemapFiles', () => {
    const dir = useTempDir();

    test('pairs a bundle with the map that its sourceMappingURL comment names', () => {
        dir.write({
            'chunks/069-abc.js': 'code\n//# sourceMappingURL=0bt-def.js.map\n',
            'chunks/0bt-def.js.map': '{}',
        });

        expect(findSourcemapFiles(dir.root)).toEqual([
            { sourcePath: dir.path('chunks/069-abc.js'), mapPath: dir.path('chunks/0bt-def.js.map') },
        ]);
    });

    test('decodes an encoded map name', () => {
        dir.write({
            'ssr/[root]__a._.js': 'code\n//# sourceMappingURL=%5Broot%5D__a._.js.map',
            'ssr/[root]__a._.js.map': '{}',
        });

        expect(findSourcemapFiles(dir.root)).toEqual([
            { sourcePath: dir.path('ssr/[root]__a._.js'), mapPath: dir.path('ssr/[root]__a._.js.map') },
        ]);
    });

    test.each(['https://cdn.test/_next/static/chunks/a.js.map', '/_next/static/chunks/a.js.map?v=1'])(
        'uses the map next to the bundle when the comment is %s',
        (url) => {
            dir.write({ 'chunks/a.js': `code\n//# sourceMappingURL=${url}`, 'chunks/a.js.map': '{}' });

            expect(findSourcemapFiles(dir.root)).toEqual([
                { sourcePath: dir.path('chunks/a.js'), mapPath: dir.path('chunks/a.js.map') },
            ]);
        },
    );

    test('skips a map outside the searched folder', () => {
        dir.write({ 'build/chunks/a.js': 'code\n//# sourceMappingURL=../../secret.js.map', 'secret.js.map': '{}' });

        expect(findSourcemapFiles(dir.path('build'))).toEqual([]);
    });

    test('ignores a comment that is not at the end of the bundle', () => {
        dir.write({ 'a.js': '//# sourceMappingURL=other.js.map\ncode();\n', 'a.js.map': '{}', 'other.js.map': '{}' });

        expect(findSourcemapFiles(dir.root).map(({ mapPath }) => mapPath)).toEqual([dir.path('a.js.map')]);
    });

    test('uses the map next to the bundle when there is no comment', () => {
        dir.write({ 'app/page.js': 'code', 'app/page.js.map': '{}', 'app/page.mjs': 'code', 'app/page.mjs.map': '{}' });

        expect(findSourcemapFiles(dir.root).map(({ mapPath }) => mapPath)).toEqual([
            dir.path('app/page.js.map'),
            dir.path('app/page.mjs.map'),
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
        expect(findSourcemapFiles(dir.path('missing'))).toEqual([]);
    });
});

describe('findMapFiles', () => {
    const dir = useTempDir();

    test('lists every map, also a map that no bundle names', () => {
        dir.write({ 'chunks/a.js': 'code', 'chunks/a.js.map': '{}', 'chunks/style.css.map': '{}' });

        expect(findMapFiles(dir.root).sort()).toEqual([dir.path('chunks/a.js.map'), dir.path('chunks/style.css.map')]);
    });

    test('returns nothing for a folder that does not exist', () => {
        expect(findMapFiles(dir.path('missing'))).toEqual([]);
    });
});
