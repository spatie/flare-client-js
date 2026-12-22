import { encodedMap, FlattenMap } from '@jridgewell/trace-mapping';

// Turbopack writes index maps (`sections`). Flare accepts only maps with `mappings`.
export function flattenSourcemap(content: string): string {
    if (!content.includes('"sections"')) {
        return content;
    }

    const map = JSON.parse(content);

    return Array.isArray(map.sections) ? JSON.stringify(encodedMap(new FlattenMap(map))) : content;
}
