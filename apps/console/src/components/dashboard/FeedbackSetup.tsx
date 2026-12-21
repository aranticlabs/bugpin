import { Link } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import type { FeedbackCollection } from '@shared/feedback';
import { useAuth } from '../../contexts/AuthContext';
import { feedbackSettingsPath } from '../../lib/feedbackSettings';
import { Button } from '../ui/button';

export function FeedbackSetup({
  collection,
  projectId,
  overview = false,
}: {
  collection: FeedbackCollection;
  projectId?: string;
  overview?: boolean;
}) {
  const { user } = useAuth();
  const admin = user?.role === 'admin';
  const readyProject =
    collection.feedbackProjectId ?? (overview ? collection.ratingsProjectId : undefined);
  const subject = 'feedback';
  const title = !collection.hasProjects
    ? 'Create a project to collect feedback'
    : readyProject
      ? `Ready to receive ${subject}`
      : `Start collecting ${subject}`;
  const message = !collection.hasProjects
    ? 'Each project has its own widget installation.'
    : readyProject
      ? overview
        ? 'No responses in this period. The widget is configured.'
        : `The widget is configured. Visitor ${subject} will appear here.`
      : 'Enable Feedback & Ratings and choose forms in the widget profile.';
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <Inbox className="size-8 text-muted-foreground" aria-hidden />
      <h2 className="font-medium">{admin || readyProject ? title : `No ${subject} yet`}</h2>
      <p className="max-w-md text-sm text-muted-foreground">
        {admin || readyProject ? message : `An administrator can set up ${subject} for the widget.`}
      </p>
      {admin && (
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {!collection.hasProjects ? (
            <Button asChild size="sm">
              <Link to="/projects">Open projects</Link>
            </Button>
          ) : readyProject ? (
            <>
              <Button asChild size="sm">
                <Link to={feedbackSettingsPath(readyProject) + '#widget-preview'}>
                  Test the launcher
                </Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <a
                  href="https://docs.bugpin.io/widget/installation"
                  target="_blank"
                  rel="noreferrer"
                >
                  Installation guide
                </a>
              </Button>
            </>
          ) : (
            <Button asChild size="sm">
              <Link to={feedbackSettingsPath(projectId)}>Set up Feedback &amp; Ratings</Link>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
