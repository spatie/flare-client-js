import { createRequire } from 'node:module';
import { join } from 'node:path';

function readNextVersion(from: string): string | null {
    try {
        return createRequire(from)('next/package.json').version;
    } catch {
        return null;
    }
}

// `next build <dir>` keeps the working directory, so the entry script comes first: it is in the Next that runs.
// The Next next to this package comes last: in a monorepo, it can be another version.
export function resolveNextVersion(
    from: ReadonlyArray<string | undefined> = [process.argv[1], join(process.cwd(), 'package.json')],
): string | null {
    for (const path of [...from, import.meta.url]) {
        const version = path ? readNextVersion(path) : null;

        if (version) {
            return version;
        }
    }

    return null;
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
