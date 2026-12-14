import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createTempDir } from '../../flare-api/tests/helpers/tempFiles';
import { resolveNextVersion, supportsBuildHook } from '../src/nextVersion';

describe('supportsBuildHook', () => {
    test.each([
        ['13.5.11', false],
        ['14.2.35', false],
        ['15.3.9', false],
        ['15.4.0-canary.12', false],
        ['15.4.0', true],
        ['15.4.1-canary.2', true],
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
    let project: ReturnType<typeof createTempDir>;

    beforeEach(() => {
        project = createTempDir();
    });

    afterEach(() => {
        project.remove();
    });

    test('reads the version of the Next in the project', () => {
        project.write({ 'node_modules/next/package.json': '{"name":"next","version":"13.5.11"}' });

        expect(resolveNextVersion(project.root)).toBe('13.5.11');
    });

    test('uses the Next next to this package when the project has none', () => {
        expect(resolveNextVersion(project.root)).toMatch(/^\d+\.\d+\.\d+/);
    });
});
