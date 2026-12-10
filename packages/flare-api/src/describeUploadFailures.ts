import { TooManyFailuresError } from './settleWithConcurrency';

export function describeUploadFailures(results: readonly PromiseSettledResult<unknown>[]): string[] {
    const reasons = results.filter((result) => result.status === 'rejected').map((result) => result.reason);
    const notStarted = reasons.filter((reason) => reason instanceof TooManyFailuresError);

    const messages = reasons
        .filter((reason) => !(reason instanceof TooManyFailuresError))
        .map((reason) => `Upload failed: ${reason}`);

    if (notStarted.length > 0) {
        messages.push(
            `Stopped after ${notStarted[0].maxFailures} failed uploads. Did not upload the other ${notStarted.length} sourcemap(s).`,
        );
    }

    return messages;
}
