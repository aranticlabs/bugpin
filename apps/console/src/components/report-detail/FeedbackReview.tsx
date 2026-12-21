import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { useFeedbackReview } from '../../hooks/useFeedbackReview';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';

interface FeedbackReviewProps {
  id: string;
  reviewedAt?: string;
  rating?: number;
  canEdit: boolean;
}

export function FeedbackReview({ id, reviewedAt, rating, canEdit }: FeedbackReviewProps) {
  const review = useFeedbackReview();
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Feedback</span>
        <Badge variant={reviewedAt ? 'secondary' : 'default'}>
          {reviewedAt ? 'Reviewed' : 'New'}
        </Badge>
      </div>
      {rating != null && (
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Rating</span>
          <span>{rating} / 5</span>
        </div>
      )}
      {canEdit && (
        <Button
          className="w-full"
          variant="outline"
          disabled={review.isPending}
          onClick={() =>
            review.mutate(
              { ids: [id], reviewed: !reviewedAt },
              {
                onError: (error) =>
                  toast.error(getApiErrorMessage(error, 'Could not update feedback')),
              }
            )
          }
        >
          {reviewedAt ? 'Return to New' : 'Mark reviewed'}
        </Button>
      )}
    </div>
  );
}
