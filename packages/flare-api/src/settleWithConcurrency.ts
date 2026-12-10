export class TooManyFailuresError extends Error {
    constructor(readonly maxFailures: number) {
        super(`Not started, because ${maxFailures} other tasks failed`);
        this.name = 'TooManyFailuresError';
    }
}

export async function settleWithConcurrency<TItem, TResult>(
    items: readonly TItem[],
    concurrency: number,
    task: (item: TItem) => Promise<TResult>,
    maxFailures = Infinity,
): Promise<PromiseSettledResult<TResult>[]> {
    const results: PromiseSettledResult<TResult>[] = Array.from({ length: items.length });
    let nextIndex = 0;
    let failures = 0;

    async function worker(): Promise<void> {
        while (nextIndex < items.length && failures < maxFailures) {
            const index = nextIndex++;

            try {
                results[index] = { status: 'fulfilled', value: await task(items[index]) };
            } catch (reason) {
                failures++;
                results[index] = { status: 'rejected', reason };
            }
        }
    }

    const workerCount = Math.min(concurrency, items.length);

    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    for (let index = nextIndex; index < items.length; index++) {
        results[index] = { status: 'rejected', reason: new TooManyFailuresError(maxFailures) };
    }

    return results;
}
