import { expect, test, vi } from 'vitest';

import { reportUploadResults } from '../src/reportUploadResults';

test('reports each failure and no success', () => {
    const onFailure = vi.fn();
    const onSuccess = vi.fn();

    reportUploadResults(
        [
            { status: 'fulfilled', value: undefined },
            { status: 'rejected', reason: new Error('Flare API returned 500') },
        ],
        onFailure,
        onSuccess,
    );

    expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Flare API returned 500'));
    expect(onSuccess).not.toHaveBeenCalled();
});

test('reports success when every upload passed', () => {
    const onFailure = vi.fn();
    const onSuccess = vi.fn();

    reportUploadResults([{ status: 'fulfilled', value: undefined }], onFailure, onSuccess);

    expect(onFailure).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledExactlyOnceWith('Successfully uploaded all sourcemaps to Flare.');
});
