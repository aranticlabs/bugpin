import type { PortalPageMarkNotes } from '@shared/portal-types';
import type { MediaItem } from '@shared-ui/components/MediaThumbnails';
import { useI18n } from '../../i18n/I18nProvider';

/** Numbered notes the reporter added to the marks of a screenshot, keyed by file id */
export function useMarkNotes(pageMarkNotes: PortalPageMarkNotes[] | undefined) {
  const { t } = useI18n();
  const notes = new Map<string, PortalPageMarkNotes['marks']>();
  for (const group of pageMarkNotes ?? []) {
    const marks = group.marks
      .filter((mark) => mark.note.trim().length > 0)
      .sort((a, b) => a.number - b.number);
    if (marks.length > 0) notes.set(group.fileId, marks);
  }

  return function renderMarkNotes(item: MediaItem) {
    const marks = notes.get(item.id);
    if (!marks) return null;
    return (
      <ol
        aria-label={t('markNotes', { label: item.label })}
        className="space-y-1 border-t px-3 py-2 text-left text-sm"
      >
        {marks.map((mark) => (
          <li key={mark.number} className="flex gap-2">
            <span className="shrink-0 font-semibold">
              {t('markNumber', { number: mark.number })}
            </span>
            <span className="min-w-0 whitespace-pre-wrap break-words">{mark.note}</span>
          </li>
        ))}
      </ol>
    );
  };
}
