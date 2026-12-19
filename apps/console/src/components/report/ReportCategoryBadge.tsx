import { Bug, CircleHelp, Flag, Heart, Lightbulb, MessageSquare, Star, Tag } from 'lucide-react';
import { WORKFLOW_COLOR_TEXT } from '@shared-ui/lib/status';
import {
  displayCategory,
  useReportCategories,
  type CategoryReference,
} from '../../hooks/useReportCategories';
import { Badge } from '../ui/badge';

const icons = new Map(
  Object.entries({
    bug: Bug,
    lightbulb: Lightbulb,
    message: MessageSquare,
    star: Star,
    question: CircleHelp,
    heart: Heart,
    flag: Flag,
    tag: Tag,
  })
);

export function ReportCategoryBadge(props: CategoryReference) {
  const { item, label } = displayCategory(useReportCategories(), props);
  const Icon = icons.get(item?.icon ?? '') ?? Tag;
  return (
    <Badge variant="outline" className="max-w-full gap-1">
      <Icon
        aria-hidden
        className={item ? WORKFLOW_COLOR_TEXT[item.color] : 'text-muted-foreground'}
      />
      <span className="truncate">{label}</span>
    </Badge>
  );
}
