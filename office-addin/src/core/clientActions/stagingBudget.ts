/** Staged files of all pending changes together, so a few large ones cannot pile up in the pane. */
export const MAX_STAGED_BYTES = 64 * 1024 * 1024;

/**
 * Puts `value` under `key` as the newest entry, then drops the oldest while there are more than
 * `maxEntries` or their bytes exceed {@link MAX_STAGED_BYTES}; the newest always stays.
 */
export function stageWithinBudget<V>(
  map: Map<string, V>,
  key: string,
  value: V,
  maxEntries: number,
  bytesOf: (value: V) => number,
): void {
  map.delete(key);
  map.set(key, value);
  let total = 0;
  for (const entry of map.values()) total += bytesOf(entry);
  while (map.size > maxEntries || (map.size > 1 && total > MAX_STAGED_BYTES)) {
    const [oldest, entry] = map.entries().next().value!;
    total -= bytesOf(entry);
    map.delete(oldest);
  }
}
