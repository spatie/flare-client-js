import { createRequire } from 'node:module';
import { join } from 'node:path';

function readNextVersion(from: string): string | null {
    try {
        return createRequire(from)('next/package.json').version;
    } catch {
        return null;
    }
}

// The project's Next comes first: in a monorepo, the Next next to this package can be another version.
export function resolveNextVersion(projectDir = process.cwd()): string | null {
    return readNextVersion(join(projectDir, 'package.json')) ?? readNextVersion(import.meta.url);
}

// `compiler.runAfterProductionCompile` exists since 15.4.0-canary.19, so 15.4.0 canaries do not count.
// An unknown version gets the build hook, because the webpack fallback fails Turbopack builds.
export function supportsBuildHook(version: string | null): boolean {
    const match = version?.match(/^(\d+)\.(\d+)\.(\d+)(-)?/);

    if (!match) {
        return true;
    }

    const [major, minor, patch] = match.slice(1, 4).map(Number);
    const isPrerelease = match[4] !== undefined;

    if (major === 15 && minor === 4 && patch === 0 && isPrerelease) {
        return false;
    }

    return major > 15 || (major === 15 && minor >= 4);
}
