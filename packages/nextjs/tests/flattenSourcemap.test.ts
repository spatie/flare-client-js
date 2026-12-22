import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { expect, test } from 'vitest';

import { flattenSourcemap } from '../src/flattenSourcemap';

const section = (source: string) => ({ version: 3, sources: [source], names: [], mappings: 'AAAA' });

test('turns an index map into one map with mappings', () => {
    const indexMap = {
        version: 3,
        sources: [],
        sections: [
            { offset: { line: 0, column: 0 }, map: section('a.ts') },
            { offset: { line: 5, column: 0 }, map: section('b.ts') },
        ],
    };

    const flat = JSON.parse(flattenSourcemap(JSON.stringify(indexMap)));

    expect(flat).not.toHaveProperty('sections');
    expect(flat.sources).toEqual(['a.ts', 'b.ts']);
    expect(originalPositionFor(new TraceMap(flat), { line: 6, column: 0 })).toMatchObject({ source: 'b.ts', line: 1 });
});

test.each([
    JSON.stringify(section('a.ts')),
    JSON.stringify({ ...section('a.ts'), sourcesContent: ['const text = "sections";'] }),
])('does not change a map that has no sections', (content) => {
    expect(flattenSourcemap(content)).toBe(content);
});
