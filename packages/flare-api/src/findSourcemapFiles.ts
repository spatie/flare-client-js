import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export type SourcemapFile = {
    sourcePath: string;
    mapPath: string;
};

const JS_FILE = /\.[cm]?js$/;
const SOURCE_MAPPING_URL = /\/\/[#@] sourceMappingURL=(\S+)\s*$/;
const TAIL_BYTES = 4096;

function listFiles(dir: string): string[] {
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
function findMapPath(sourcePath: string): string | null {
    const url = readTail(sourcePath).match(SOURCE_MAPPING_URL)?.[1];

    if (url?.startsWith('data:')) {
        return null;
    }

    const mapPath = url ? resolve(dirname(sourcePath), decodeUriSafely(url.split(/[?#]/)[0])) : `${sourcePath}.map`;

    return existsSync(mapPath) ? mapPath : null;
}

export function findSourcemapFiles(dir: string): SourcemapFile[] {
    if (!existsSync(dir)) {
        return [];
    }

    return listFiles(resolve(dir)).flatMap((sourcePath) => {
        if (!JS_FILE.test(sourcePath)) {
            return [];
        }

        const mapPath = findMapPath(sourcePath);

        return mapPath ? [{ sourcePath, mapPath }] : [];
    });
}

export function findMapFiles(dir: string): string[] {
    if (!existsSync(dir)) {
        return [];
    }

    return listFiles(resolve(dir)).filter((path) => path.endsWith('.map'));
}
