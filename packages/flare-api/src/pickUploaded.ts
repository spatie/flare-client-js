// The upload results keep the order of the items.
export function pickUploaded<TItem>(
    items: readonly TItem[],
    results: readonly PromiseSettledResult<unknown>[],
): TItem[] {
    return items.filter((_, index) => results[index]?.status === 'fulfilled');
}
