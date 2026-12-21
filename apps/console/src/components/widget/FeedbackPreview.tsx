import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { MessageSquare, RotateCcw } from 'lucide-react';
import type { CategoryItem } from '@shared/categories';
import { fieldRule } from '@shared/category-submission';
import type { Rating } from '@shared/ratings';
import type { Invitation } from '@shared/widget-invitations';
import { StarRating } from '@shared-ui/components/StarRating';
import { CategoryIcon } from '../categories/CategoryDialog';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { SettingsCard } from '../ui/settings-card';
import { Textarea } from '../ui/textarea';

function TestForm({
  item,
  onComplete,
}: {
  item: CategoryItem;
  onComplete: (rated: boolean) => void;
}) {
  const [rating, setRating] = useState<Rating>();
  const [message, setMessage] = useState('');
  const stars = fieldRule(item, 'rating');
  const description = fieldRule(item, 'description');
  const title = fieldRule(item, 'title');
  const required = (rule: string) => (rule === 'required' ? ' *' : ' (optional)');
  return (
    <form
      className="space-y-3 text-sm"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        onComplete(!!rating);
      }}
    >
      {stars !== 'hidden' && (
        <StarRating
          value={rating}
          onChange={setRating}
          label={'Rating' + required(stars)}
          starLabel={(value) => `${value} stars`}
          required={stars === 'required'}
          clearLabel="Clear"
        />
      )}
      {title !== 'hidden' && (
        <label className="grid gap-1">
          Title{required(title)}
          <Input minLength={4} required={title === 'required'} />
        </label>
      )}
      {description !== 'hidden' && (
        <label className="grid gap-1">
          {item.preset === 'rating'
            ? 'Comment'
            : item.preset === 'feedback'
              ? 'Message'
              : 'Description'}
          {required(description)}
          <Textarea
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            required={description === 'required'}
          />
        </label>
      )}
      {(['name', 'email'] as const).map(
        (field) =>
          item.fields[field] !== 'hidden' && (
            <label key={field} className="grid gap-1">
              {field === 'name' ? 'Name' : 'Email'}
              {required(item.fields[field])}
              <Input
                type={field === 'email' ? 'email' : 'text'}
                required={item.fields[field] === 'required'}
              />
            </label>
          )
      )}
      {item.fields.priority !== 'hidden' && (
        <p className="text-xs text-muted-foreground">Sample priority · Medium</p>
      )}
      {item.fields.media !== 'hidden' && (
        <p className="text-xs text-muted-foreground">
          {item.fields.media === 'required'
            ? 'A sample attachment is assumed.'
            : 'Attachments are skipped in this test.'}
        </p>
      )}
      <Button
        type="submit"
        className="w-full"
        disabled={
          (stars === 'required' && !rating) || (description === 'required' && !message.trim())
        }
      >
        Test submission
      </Button>
    </form>
  );
}

export function FeedbackPreview({
  categories,
  invitation,
}: {
  categories: CategoryItem[];
  invitation?: Invitation;
}) {
  const ref = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  useEffect(() => {
    if (hash === '#feedback-preview' || invitation) ref.current?.focus();
  }, [hash, invitation]);
  const [selected, setSelected] = useState(invitation?.categoryId);
  const [asking, setAsking] = useState(!!invitation);
  const [expanded, setExpanded] = useState(true);
  const [sent, setSent] = useState<boolean>();
  const item = categories.find((c) => c.id === selected);
  function open(id?: string) {
    setExpanded(true);
    setAsking(false);
    setSelected(id);
    setSent(undefined);
  }
  return (
    <section
      ref={ref}
      tabIndex={-1}
      id="feedback-preview"
      aria-label="Launcher preview"
      className="rounded-xl focus-visible:ring-2 focus-visible:ring-ring"
    >
      <SettingsCard
        title="Launcher preview"
        badge={<Badge variant="outline">Test only</Badge>}
        description="Try your changes here. Nothing is sent or saved."
        contentClassName="space-y-3"
      >
        <div className="space-y-3 rounded-lg bg-muted/50 p-3">
          {expanded && (
            <div className="space-y-3 rounded-lg border bg-background p-3 shadow-sm">
              {asking && invitation && !item ? (
                <p className="text-sm">
                  The invitation form is unavailable in this preview catalog.
                </p>
              ) : item && sent !== undefined ? (
                <div role="status" className="space-y-2 text-sm">
                  <h4 className="font-medium">Test complete</h4>
                  <p>
                    A real submission would go to{' '}
                    {item.destination === 'reports' ? 'Reports' : 'Feedback'}.
                    {sent && ' The score would also appear in Feedback → Ratings.'}
                  </p>
                </div>
              ) : item ? (
                <>
                  <h4 className="wrap-anywhere text-sm font-medium">
                    {asking && invitation ? invitation.question.en : item.label}
                  </h4>
                  {asking && item.preset === 'feedback' ? (
                    <Button onClick={() => open(item.id)}>Give feedback</Button>
                  ) : (
                    <TestForm key={item.id} item={item} onComplete={setSent} />
                  )}
                  {asking && invitation && (
                    <div className="flex flex-wrap gap-2 text-xs">
                      {invitation.maybeLater && (
                        <button className="underline" onClick={() => open()}>
                          Maybe later
                        </button>
                      )}
                      {invitation.neverAsk && (
                        <button className="underline" onClick={() => open()}>
                          Don’t ask again
                        </button>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <p className="text-sm font-medium">
                    {categories.length === 1
                      ? 'The launcher opens this form directly.'
                      : 'What would you like to send?'}
                  </p>
                  {categories.map((c) => (
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 rounded-md border p-3 text-left text-sm hover:bg-muted"
                      key={c.id}
                      onClick={() => open(c.id)}
                    >
                      <CategoryIcon item={c} />
                      <span className="wrap-anywhere">{c.label}</span>
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            {item ? (
              <Button size="sm" variant="ghost" onClick={() => open()}>
                <RotateCcw />
                Start over
              </Button>
            ) : (
              <span className="text-xs text-muted-foreground">Try the launcher</span>
            )}
            <Button
              size="icon"
              className="rounded-full"
              aria-expanded={expanded}
              aria-label="Toggle launcher preview"
              onClick={() => {
                if (expanded && !item && categories.length > 1) setExpanded(false);
                else open(categories.length === 1 ? categories[0].id : undefined);
              }}
            >
              <MessageSquare />
            </Button>
          </div>
        </div>
      </SettingsCard>
    </section>
  );
}
