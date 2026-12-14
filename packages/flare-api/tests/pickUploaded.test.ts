import { expect, test } from 'vitest';

import { pickUploaded } from '../src/pickUploaded';

test('keeps the items with a fulfilled result', () => {
    const results: PromiseSettledResult<void>[] = [
        { status: 'fulfilled', value: undefined },
        { status: 'rejected', reason: new Error('upload failed') },
        { status: 'fulfilled', value: undefined },
    ];

    expect(pickUploaded(['a', 'b', 'c'], results)).toEqual(['a', 'c']);
});

test('drops an item that has no result', () => {
    expect(pickUploaded(['a', 'b'], [{ status: 'fulfilled', value: undefined }])).toEqual(['a']);
});
