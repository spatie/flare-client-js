import { createRequire } from 'node:module';

export function resolveNextVersion(): string | null {
    try {
        return createRequire(import.meta.url)('next/package.json').version;
    } catch {
        return null;
    }
}

// `compiler.runAfterProductionCompile` exists since Next 15.4.0. An unknown version gets the build hook,
// because the webpack fallback fails Turbopack builds.
export function supportsBuildHook(version: string | null): boolean {
    if (version === null) {
        return true;
    }

    const [major, minor] = version.split('.').map((part) => Number.parseInt(part, 10));

    if (Number.isNaN(major) || Number.isNaN(minor)) {
        return true;
    }

    return major > 15 || (major === 15 && minor >= 4);
}
