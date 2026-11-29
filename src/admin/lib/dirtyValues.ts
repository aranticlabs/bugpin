/** Only the fields the user changed, so a save never overwrites settings edited elsewhere. */
export function dirtyValues<T extends object>(
  data: T,
  dirtyFields: Partial<Record<keyof T, unknown>>
): Partial<T> {
  const changes: Partial<T> = {};
  for (const key of Object.keys(data) as (keyof T)[]) {
    if (dirtyFields[key]) changes[key] = data[key];
  }
  return changes;
}
