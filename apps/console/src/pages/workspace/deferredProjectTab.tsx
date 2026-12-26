import { lazy, Suspense, useState, type ComponentType } from 'react';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { Button } from '../../components/ui/button';
import { Spinner } from '../../components/ui/spinner';

type TabProps = { projectId: string };

// A browser can cache a rejected module URL for the lifetime of the page.
// Only retry this tab's hashed entry in the same asset directory as this module.
export function projectTabRetryUrl(name: string, attempt: number) {
  const file = `./${name}-`;
  const prefix = new URL(file, import.meta.url).href;
  const preloads = document.head.querySelectorAll<HTMLLinkElement>(
    'link[rel="modulepreload"], link[rel="preload"][as="script"]'
  );
  for (const link of preloads) {
    if (link.href.startsWith(prefix) && /^[\w-]+\.js$/.test(link.href.slice(prefix.length))) {
      return `${link.href}?retry=${attempt}`;
    }
  }
  return undefined;
}

export function deferredProjectTab<Name extends string>(
  name: Name,
  load: () => Promise<Record<Name, ComponentType<TabProps>>>
) {
  function createAttempt(attempt: number) {
    const Panel = lazy<ComponentType<TabProps>>(async () => {
      // Avoid caching failures for the whole dependency graph while offline. Let
      // an explicit retry through even if a local network is reported as offline.
      if (attempt === 0 && navigator.onLine === false) throw new TypeError('Offline');
      const url = attempt > 0 && projectTabRetryUrl(name, attempt);
      const module: Record<Name, ComponentType<TabProps>> = url
        ? await import(/* @vite-ignore */ url)
        : await load();
      return { default: module[name] };
    });
    return { attempt, Panel };
  }

  // React.lazy also caches rejections. Replace just this tab when the user retries,
  // and reuse the recovered component if the tab is closed and reopened.
  let current = createAttempt(0);
  return function DeferredTab(props: TabProps) {
    const [{ attempt, Panel }, setTab] = useState(current);
    const [canRetry, setCanRetry] = useState(false);
    function retry() {
      current = createAttempt(current.attempt + 1);
      setCanRetry(false);
      setTab(current);
    }

    return (
      <ErrorBoundary
        key={attempt}
        // Module fetch failures are TypeErrors. Bypassing Vite after a CSS preload
        // error would mount the editor without its styles, so keep the reload fallback.
        onError={(error) => setCanRetry(error instanceof TypeError)}
        fallback={
          <div role="alert" className="space-y-3 py-12 text-center">
            <p>Could not load this tab. Save any changes before reloading the page.</p>
            <div className="flex justify-center gap-2">
              {canRetry && <Button onClick={retry}>Try again</Button>}
              <Button variant="outline" onClick={() => window.location.reload()}>
                Reload page
              </Button>
            </div>
          </div>
        }
      >
        <Suspense
          fallback={<Spinner label="Loading project tab" className="mx-auto my-12 text-primary" />}
        >
          <Panel {...props} />
        </Suspense>
      </ErrorBoundary>
    );
  };
}
