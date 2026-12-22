import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';

export type SourcemapFile = {
    sourcePath: string;
    mapPath: string;
};

const JS_FILE = /\.[cm]?js$/;
const SOURCE_MAPPING_URL = /\/\/[#@] sourceMappingURL=(\S+)\s*$/;
const TAIL_BYTES = 4096;

function listFiles(dir: string): string[] {
    if (!existsSync(dir)) {
        return [];
    }

    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);

        if (entry.isDirectory()) {
            return listFiles(path);
        }

        return entry.isFile() ? [path] : [];
    });
}

// The comment is always at the end, so a large bundle does not need a full read.
function readTail(path: string): string {
    const fd = openSync(path, 'r');

    try {
        const size = fstatSync(fd).size;
        const length = Math.min(size, TAIL_BYTES);
        const buffer = Buffer.alloc(length);
        readSync(fd, buffer, 0, length, size - length);

        return buffer.toString('utf8');
    } finally {
        closeSync(fd);
    }
}

function decodeUriSafely(url: string): string {
    try {
        return decodeURIComponent(url);
    } catch {
        return url;
    }
}

// Turbopack gives a client map another hash than its bundle, so the comment is the only link.
function findMapPath(sourcePath: string, root: string): string | null {
    const url = readTail(sourcePath).match(SOURCE_MAPPING_URL)?.[1];

    if (url?.startsWith('data:')) {
        return null;
    }

    if (!url) {
        return existsSync(`${sourcePath}.map`) ? `${sourcePath}.map` : null;
    }

    const mapUrl = decodeUriSafely(url.split(/[?#]/)[0]);
    const folder = dirname(sourcePath);

    // A full URL or a public path is not a file path. The map is then next to its bundle.
    // A map outside the searched folder is not from this build.
    return (
        [resolve(folder, mapUrl), join(folder, basename(mapUrl))].find(
            (path) => path.startsWith(`${root}${sep}`) && existsSync(path),
        ) ?? null
    );
}

export function findSourcemapFiles(dir: string): SourcemapFile[] {
    const root = resolve(dir);

    return listFiles(root).flatMap((sourcePath) => {
        if (!JS_FILE.test(sourcePath)) {
            return [];
        }

        const mapPath = findMapPath(sourcePath, root);

        return mapPath ? [{ sourcePath, mapPath }] : [];
    });
}

export function findMapFiles(dir: string): string[] {
    return listFiles(resolve(dir)).filter((path) => path.endsWith('.map'));
}
