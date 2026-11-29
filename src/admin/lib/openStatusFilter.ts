/**
 * The status picker's value for "All open", which the URL carries as `statusCategory=open`.
 * Status IDs cannot start with an underscore, so no status can take this value.
 */
export const OPEN_STATUSES_OPTION = '__open__';

/**
 * Whether the URL asks for every open report. A status list of exactly the open statuses means
 * the same, which keeps links that spell them out working.
 */
export function isOpenStatusesFilter(
  params: URLSearchParams,
  openStatusIds: readonly string[]
): boolean {
  if (params.get('statusCategory') === 'open') return true;
  const picked = new Set((params.get('status') ?? '').split(',').filter(Boolean));
  return (
    openStatusIds.length > 1 &&
    picked.size === openStatusIds.length &&
    openStatusIds.every((id) => picked.has(id))
  );
}
