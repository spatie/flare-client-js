import { describeUploadFailures } from './describeUploadFailures';

type Report = (message: string) => void;

export function reportUploadResults(
    results: readonly PromiseSettledResult<unknown>[],
    onFailure: Report,
    onSuccess: Report,
): void {
    const failures = describeUploadFailures(results);

    if (failures.length > 0) {
        failures.forEach((message) => onFailure(message));
        return;
    }

    onSuccess('Successfully uploaded all sourcemaps to Flare.');
}
