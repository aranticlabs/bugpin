import {
  Lightbulb,
  Star,
  CircleHelp,
  Heart,
  Flag,
  Tag,
  Bug,
  MessageSquare,
  AlertCircle,
  type LucideIcon,
} from 'lucide-preact';

interface IconProps {
  name: string;
  class?: string;
  size?: number | string;
  strokeWidth?: number;
}

const ICON_MAP: Record<string, LucideIcon> = {
  bug: Bug,
  star: Star,
  lightbulb: Lightbulb,
  question: CircleHelp,
  message: MessageSquare,
  heart: Heart,
  flag: Flag,
  tag: Tag,
  'message-square': MessageSquare,
  'alert-circle': AlertCircle,
};

export const Icon = ({ name, class: className, size = 18, strokeWidth = 2 }: IconProps) => {
  const IconComponent = ICON_MAP[name];

  if (!IconComponent) {
    return null;
  }

  return <IconComponent class={className} size={size} strokeWidth={strokeWidth} />;
};
