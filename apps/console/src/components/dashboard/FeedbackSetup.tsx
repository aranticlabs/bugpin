import { Link } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import type { FeedbackCollection } from '@shared/feedback';
import { useAuth } from '../../contexts/AuthContext';
import { categorySettingsPath, feedbackSettingsPath } from '../../lib/feedbackSettings';
import { Button } from '../ui/button';

export function FeedbackSetup({
  collection,
  projectId,
  ratings = false,
  overview = false,
}: {
  collection: FeedbackCollection;
  projectId?: string;
  ratings?: boolean;
  overview?: boolean;
}) {
  const { user } = useAuth();
  const admin = user?.role === 'admin';
  const readyProject = ratings
    ? collection.ratingsProjectId
    : (collection.feedbackProjectId ?? (overview ? collection.ratingsProjectId : undefined));
  const routed = !readyProject && !ratings && collection.routedToReports;
  const subject = ratings ? 'ratings' : 'feedback';
  const title = !collection.hasProjects
    ? 'Create a project to collect feedback'
    : readyProject
      ? `Ready to receive ${subject}`
      : routed
        ? 'Feedback goes to Reports'
        : `Start collecting ${subject}`;
  const message = !collection.hasProjects
    ? 'Each project has its own widget installation.'
    : readyProject
      ? overview
        ? 'No responses in this period. Visitors can use the launcher on your site.'
        : `Visitors can use the launcher on your site. Their ${subject} will appear here.`
      : routed
        ? 'Choose Feedback as the destination for a public category to see submissions here.'
        : ratings
          ? 'Turn on Product Rating or add a rating field to a public form.'
          : 'Turn on General Feedback or Product Rating to add a form to the launcher.';
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <Inbox className="size-8 text-muted-foreground" aria-hidden />
      <h2 className="font-medium">
        {admin || readyProject || routed ? title : `No ${subject} yet`}
      </h2>
      <p className="max-w-md text-sm text-muted-foreground">
        {admin || readyProject
          ? message
          : routed
            ? 'Public feedback forms currently send responses to Reports.'
            : `An administrator can set up ${subject} for the widget.`}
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
                <Link to={feedbackSettingsPath(readyProject) + '#feedback-preview'}>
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
              <Link to={routed ? categorySettingsPath(projectId) : feedbackSettingsPath(projectId)}>
                {routed ? 'Manage destinations' : 'Set up Feedback & Ratings'}
              </Link>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
