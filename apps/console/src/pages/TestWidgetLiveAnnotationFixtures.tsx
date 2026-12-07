import { useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Label } from '../components/ui/label';

const IFRAME_DOC =
  '<!doctype html><body style="margin:0;font:14px sans-serif;background:#eef2ff;padding:12px">' +
  '<p>Embedded frame</p><button>Button inside the iframe</button></body>';

const SHADOW_STYLE = 'button{padding:4px 10px;border:1px solid #888;border-radius:6px}';

function useSearchToggle(key: string, value: string) {
  const active = new URLSearchParams(window.location.search).get(key) === value;
  const toggle = () => {
    const url = new URL(window.location.href);
    if (active) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
    window.location.assign(url);
  };
  return [active, toggle] as const;
}

function ShadowFixture() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || host.shadowRoot) return;
    const outer = host.attachShadow({ mode: 'open' });
    outer.innerHTML =
      `<style>${SHADOW_STYLE}</style>` +
      '<div class="outer-card"><span>Outer shadow root</span> ' +
      '<button data-testid="qa-shadow-outer">Outer shadow button</button> ' +
      '<div class="inner-host"></div></div>';
    const innerHost = outer.querySelector('.inner-host');
    if (!innerHost) return;
    const inner = innerHost.attachShadow({ mode: 'open' });
    inner.innerHTML =
      `<style>${SHADOW_STYLE}</style>` +
      '<p>Nested shadow root</p><button data-testid="qa-shadow-inner">Nested shadow button</button>';
  }, []);

  return <div ref={hostRef} id="qa-shadow-host" className="rounded-md border p-3" />;
}

function HoverMenuFixture() {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  return (
    <div className="flex flex-wrap gap-6">
      <div className="group relative inline-block" data-testid="qa-hover-menu">
        <Button size="sm" variant="outline">
          Hover menu
        </Button>
        <div className="absolute left-0 top-full z-10 hidden min-w-40 rounded-md border bg-background p-1 shadow-md group-hover:block">
          <a href="#qa-hover-1" className="block rounded px-3 py-1.5 text-sm hover:bg-muted">
            Hover item one
          </a>
          <a href="#qa-hover-2" className="block rounded px-3 py-1.5 text-sm hover:bg-muted">
            Hover item two
          </a>
        </div>
      </div>
      <div className="relative inline-block" ref={menuRef}>
        <Button size="sm" variant="outline" onClick={() => setOpen((value) => !value)}>
          Click menu (closes on outside click)
        </Button>
        {open && (
          <div className="absolute left-0 top-full z-10 min-w-40 rounded-md border bg-background p-1 shadow-md">
            <button className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-muted">
              Click item one
            </button>
            <button className="block w-full rounded px-3 py-1.5 text-left text-sm hover:bg-muted">
              Click item two
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function NativeDialogFixture() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [count, setCount] = useState(0);
  const [backdropCloses, setBackdropCloses] = useState(false);

  const open = (closeOnBackdrop: boolean) => {
    setBackdropCloses(closeOnBackdrop);
    dialogRef.current?.showModal();
  };

  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" onClick={() => open(false)}>
        Open native dialog
      </Button>
      <Button size="sm" variant="outline" onClick={() => open(true)}>
        Open native dialog (backdrop click closes)
      </Button>
      <Button
        size="sm"
        variant="outline"
        onClick={() => window.setTimeout(() => open(false), 3000)}
      >
        Open native dialog in 3s
      </Button>
      <dialog
        ref={dialogRef}
        data-testid="qa-native-dialog"
        className="m-auto w-96 rounded-lg border p-5 shadow-xl backdrop:bg-black/40"
        onClick={(event) => {
          if (backdropCloses && event.target === dialogRef.current) dialogRef.current?.close();
        }}
      >
        <h3 className="mb-2 font-semibold">Host modal dialog</h3>
        <p className="mb-3 text-sm">Opened with showModal().</p>
        <input
          className="mb-3 w-full rounded border px-2 py-1 text-sm"
          placeholder="Host dialog field"
          data-testid="qa-dialog-input"
        />
        <div className="flex gap-2">
          <Button size="sm" data-testid="qa-dialog-count" onClick={() => setCount((n) => n + 1)}>
            Clicked {count} times
          </Button>
          <Button size="sm" variant="secondary" onClick={() => dialogRef.current?.close()}>
            Close dialog
          </Button>
        </div>
      </dialog>
    </div>
  );
}

function PrivacyFixture() {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div data-bugpin-private className="rounded-md border p-3" data-testid="qa-private">
        <p className="text-sm">Private customer: Jane Roe, card 4111 1111 1111 1111</p>
        <button className="mt-2 rounded border px-2 py-1 text-sm" title="Private button title">
          Private button
        </button>
      </div>
      <section className="rounded-md border p-3" data-testid="qa-container">
        <p className="text-sm">Public order summary</p>
        <p className="text-sm" data-bugpin-private>
          SECRET-TOKEN-123
        </p>
        <p className="text-sm">Total 42.00</p>
      </section>
      <form className="space-y-2 rounded-md border p-3" data-testid="qa-form">
        <input className="w-full rounded border px-2 py-1 text-sm" name="qa_email" type="email" />
        <textarea className="w-full rounded border px-2 py-1 text-sm" name="qa_comment" />
        <select className="rounded border px-2 py-1 text-sm" name="qa_plan" defaultValue="pro">
          <option value="basic">Basic plan</option>
          <option value="pro">Pro plan</option>
        </select>
      </form>
      <div
        contentEditable
        suppressContentEditableWarning
        className="min-h-16 rounded-md border p-3 text-sm"
        data-testid="qa-editable"
      >
        Editable note:{' '}
      </div>
    </div>
  );
}

function HostScriptFixture() {
  const [frames, setFrames] = useState<number[]>([]);
  const [shift, setShift] = useState(false);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            window.setTimeout(() => {
              window.scrollBy(0, 200);
              document
                .querySelector('[data-qa-scroll-container] [data-radix-scroll-area-viewport]')
                ?.scrollBy(0, 200);
            }, 3000)
          }
        >
          Scroll by script in 3s
        </Button>
        <div
          tabIndex={0}
          className="rounded border px-3 py-1.5 text-sm"
          data-testid="qa-space-stopper"
          onKeyDown={(event) => {
            if (event.key !== ' ') return;
            event.stopPropagation();
            window.scrollBy(0, 120);
            document
              .querySelector('[data-qa-scroll-container] [data-radix-scroll-area-viewport]')
              ?.scrollBy(0, 120);
          }}
        >
          Focus me and press Space (stopPropagation, scrolls by script)
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => window.setTimeout(() => setFrames((list) => [...list, Date.now()]), 3000)}
        >
          Add iframe in 3s
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => window.setTimeout(() => setShift((value) => !value), 1500)}
        >
          Shift layout in 1.5s
        </Button>
      </div>
      {shift && (
        <div className="h-40 rounded-md bg-muted" data-testid="qa-late-image">
          Late image placeholder
        </div>
      )}
      {frames.map((id) => (
        <iframe
          key={id}
          title={`Late iframe ${id}`}
          srcDoc={IFRAME_DOC}
          className="h-24 w-80 rounded border"
        />
      ))}
    </div>
  );
}

function withView(view: string): string {
  const params = new URLSearchParams(window.location.search);
  params.set('view', view);
  return `?${params}`;
}

export function LiveAnnotationFixtures() {
  const [windowLayout, toggleWindowLayout] = useSearchToggle('layout', 'window');
  const [zoomed, toggleZoom] = useSearchToggle('zoom', '1.25');

  return (
    <Card className="mb-5 border-dashed border-2 border-slate-200 dark:border-slate-700">
      <CardHeader>
        <CardTitle className="text-slate-700 dark:text-slate-300">
          Live annotation fixtures
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div>
          <Label className="text-xs uppercase text-muted-foreground mb-2 block">Page setup</Label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={toggleWindowLayout}>
              {windowLayout ? 'Use inner scroll container' : 'Scroll the window'}
            </Button>
            <Button size="sm" variant="outline" onClick={toggleZoom}>
              {zoomed ? 'Remove root CSS zoom' : 'Set root CSS zoom 1.25'}
            </Button>
          </div>
        </div>

        <div>
          <Label className="text-xs uppercase text-muted-foreground mb-2 block">
            Open Shadow DOM
          </Label>
          <ShadowFixture />
        </div>

        <div>
          <Label className="text-xs uppercase text-muted-foreground mb-2 block">Iframe</Label>
          <iframe
            title="Live annotation iframe"
            srcDoc={IFRAME_DOC}
            className="h-24 w-80 rounded border"
            data-testid="qa-iframe"
          />
        </div>

        <div>
          <Label className="text-xs uppercase text-muted-foreground mb-2 block">Menus</Label>
          <HoverMenuFixture />
        </div>

        <div>
          <Label className="text-xs uppercase text-muted-foreground mb-2 block">
            Native modal dialog
          </Label>
          <NativeDialogFixture />
        </div>

        <div>
          <Label className="text-xs uppercase text-muted-foreground mb-2 block">
            Private content and form fields
          </Label>
          <PrivacyFixture />
        </div>

        <div>
          <Label className="text-xs uppercase text-muted-foreground mb-2 block">Navigation</Label>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <a
              href={`/console/test-widget${withView('linked')}`}
              className="text-primary hover:underline"
            >
              Link to another URL
            </a>
            <a href="#qa-fragment" className="text-primary hover:underline">
              Link to a fragment
            </a>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                // Same-document navigation as router code does it; the router follows popstate.
                window.history.pushState(null, '', withView('router'));
                window.dispatchEvent(new PopStateEvent('popstate'));
              }}
            >
              Navigate with pushState
            </Button>
            <Button size="sm" variant="outline" onClick={() => window.history.back()}>
              history.back()
            </Button>
          </div>
        </div>

        <div>
          <Label className="text-xs uppercase text-muted-foreground mb-2 block">Host scripts</Label>
          <HostScriptFixture />
        </div>
        <div id="qa-fragment" className="text-xs text-muted-foreground">
          Fragment target
        </div>
      </CardContent>
    </Card>
  );
}
