import { readFile } from 'node:fs/promises';
import { deflateRawSync } from 'node:zlib';

import { settleWithConcurrency } from './settleWithConcurrency';
import type { LocalSourcemap, Sourcemap } from './types';

export const DEFAULT_SOURCEMAP_ENDPOINT = 'https://flareapp.io/api/sourcemaps';

class FlareApiError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'FlareApiError';
    }
}

// Cloudflare's 520-525 errors (origin down, timeout, TLS failure) can be transient.
const RETRIABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 525]);

// Flare accepts a limited number of connections, so uploads run in a small pool.
const MAX_CONCURRENT_UPLOADS = 10;

// A broken API fails every upload, so stop early instead of retrying the whole list.
const MAX_FAILED_UPLOADS = 20;

function describeNetworkError(error: unknown): string {
    if (!(error instanceof Error)) {
        return String(error);
    }
    const cause = error.cause;
    if (!(cause instanceof Error)) {
        return error.message;
    }
    const code = (cause as { code?: unknown }).code;
    const detail = typeof code === 'string' ? `${code}: ${cause.message}` : cause.message;
    return detail ? `${error.message} (${detail})` : error.message;
}

type PrepareContent = (content: string) => string;

export class FlareApi {
    constructor(
        private readonly endpoint: string,
        private readonly key: string,
        private readonly version: string,
    ) {}

    // Async, so a compression error rejects and does not throw into the upload pool.
    async uploadSourcemap(sourcemap: Sourcemap): Promise<void> {
        const base64GzipSourcemap = deflateRawSync(sourcemap.content).toString('base64');

        return this.postWithRetry({
            key: this.key,
            version_id: this.version,
            relative_filename: sourcemap.originalFile,
            sourcemap: base64GzipSourcemap,
        });
    }

    async uploadLocalSourcemap(
        { originalFile, mapPath }: LocalSourcemap,
        prepare: PrepareContent = (content) => content,
    ): Promise<void> {
        return this.uploadSourcemap({ originalFile, content: prepare(await readFile(mapPath, 'utf8')) });
    }

    uploadSourcemaps(sourcemaps: readonly Sourcemap[]): Promise<PromiseSettledResult<void>[]> {
        return settleWithConcurrency(
            sourcemaps,
            MAX_CONCURRENT_UPLOADS,
            (sourcemap) => this.uploadSourcemap(sourcemap),
            MAX_FAILED_UPLOADS,
        );
    }

    // Each map is read when its upload starts, so a large build does not fill the memory.
    uploadLocalSourcemaps(
        sourcemaps: readonly LocalSourcemap[],
        prepare?: PrepareContent,
    ): Promise<PromiseSettledResult<void>[]> {
        return settleWithConcurrency(
            sourcemaps,
            MAX_CONCURRENT_UPLOADS,
            (sourcemap) => this.uploadLocalSourcemap(sourcemap, prepare),
            MAX_FAILED_UPLOADS,
        );
    }

    private async postWithRetry(data: Record<string, string>, maxRetries = 3): Promise<void> {
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                const response = await fetch(this.endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(data),
                });

                if (response.ok) {
                    return;
                }

                if (!RETRIABLE_STATUS_CODES.has(response.status)) {
                    const body = await response.text();
                    throw new FlareApiError(`Flare API returned ${response.status}: ${body}`);
                }

                if (attempt === maxRetries) {
                    throw new FlareApiError(`Flare API returned ${response.status} after ${maxRetries} attempts`);
                }
            } catch (error: unknown) {
                if (error instanceof FlareApiError) {
                    throw error;
                }

                if (attempt === maxRetries) {
                    throw new Error(`Network error after ${maxRetries} attempts: ${describeNetworkError(error)}`, {
                        cause: error,
                    });
                }
            }

            await this.delay(Math.pow(2, attempt - 1) * 1000);
        }
    }

    private delay(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }
}
