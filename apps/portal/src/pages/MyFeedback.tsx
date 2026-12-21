import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, Star } from 'lucide-react';
import { Badge } from '@shared-ui/components/ui/badge';
import { Button } from '@shared-ui/components/ui/button';
import { Card } from '@shared-ui/components/ui/card';
import { portalApi } from '../api/reports';
import { QueryState } from '../components/QueryState';
import { useI18n } from '../i18n/I18nProvider';
import { absoluteTime } from '../lib/time';

export function MyFeedback() {
  const { t, locale } = useI18n();
  const query = useInfiniteQuery({
    queryKey: ['portal', 'feedback'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => portalApi.feedback(pageParam, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  if (query.isPending) return <QueryState loading />;
  if (query.isError) return <QueryState retry={() => void query.refetch()} />;
  const items = query.data.pages.flatMap((page) => page.items);
  return (
    <div className="mx-auto w-full max-w-4xl space-y-5">
      <h1 className="text-2xl font-bold">{t('myFeedback')}</h1>
      <Card className="gap-0 overflow-hidden py-0">
        {!items.length && (
          <p className="p-8 text-center text-muted-foreground">{t('noFeedback')}</p>
        )}
        <ul className="divide-y">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                className="block space-y-2 px-5 py-4 hover:bg-primary-tint focus-visible:ring-inset"
                to={`/reports/${encodeURIComponent(item.id)}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{item.projectName}</span>
                  {!item.promoted && <Badge variant="secondary">{t('received')}</Badge>}
                  {item.unread && <Badge>{t('newReply')}</Badge>}
                  <time className="ml-auto text-xs text-muted-foreground" dateTime={item.createdAt}>
                    {absoluteTime(item.createdAt, locale)}
                  </time>
                </div>
                {item.rating !== null && (
                  <span
                    className="flex gap-1"
                    role="img"
                    aria-label={t('scoreLabel', { score: item.rating })}
                  >
                    {[1, 2, 3, 4, 5].map((n) => (
                      <Star
                        aria-hidden
                        key={n}
                        className={
                          n <= item.rating!
                            ? 'size-4 fill-current text-amber-500'
                            : 'size-4 text-muted-foreground'
                        }
                      />
                    ))}
                  </span>
                )}
                {item.message && (
                  <p className="line-clamp-4 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
                    {item.message}
                  </p>
                )}
                {item.promoted && (
                  <span className="inline-flex items-center gap-1 text-sm font-medium underline">
                    {t('viewPromoted')} <ArrowRight className="size-4" aria-hidden />
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </Card>
      {query.hasNextPage && (
        <Button
          variant="outline"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {t('loadMore')}
        </Button>
      )}
    </div>
  );
}
