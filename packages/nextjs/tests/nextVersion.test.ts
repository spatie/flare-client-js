import { describe, expect, test } from 'vitest';

import { resolveNextVersion, supportsBuildHook } from '../src/nextVersion';

describe('supportsBuildHook', () => {
    test.each([
        ['13.5.11', false],
        ['14.2.35', false],
        ['15.3.9', false],
        ['15.4.0', true],
        ['15.5.19', true],
        ['16.5.1', true],
        ['16.6.0-canary.18', true],
    ])('Next %s: %s', (version, expected) => {
        expect(supportsBuildHook(version)).toBe(expected);
    });

    test('uses the build hook when the version is unknown', () => {
        expect(supportsBuildHook(null)).toBe(true);
        expect(supportsBuildHook('not-a-version')).toBe(true);
    });
});

describe('resolveNextVersion', () => {
    test('reads the version of the installed Next', () => {
        expect(resolveNextVersion()).toMatch(/^\d+\.\d+\.\d+/);
    });
});
