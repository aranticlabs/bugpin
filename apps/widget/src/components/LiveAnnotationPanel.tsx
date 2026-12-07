import { FunctionComponent } from 'preact';
import { MousePointerClick } from 'lucide-preact';
import { Button } from './ui';
import { useLocale } from '../hooks/use-locale.js';
import { t } from '../i18n/index.js';

interface LiveAnnotationPanelProps {
  onStart: () => void;
  disabled?: boolean;
}

/** The Live annotation tab. Pass cards are added on top of the start button. */
export const LiveAnnotationPanel: FunctionComponent<LiveAnnotationPanelProps> = ({
  onStart,
  disabled = false,
}) => {
  useLocale();
  return (
    <div class="flex-auto min-h-0 overflow-y-auto p-6 flex flex-col gap-4">
      <Button class="self-start gap-2" disabled={disabled} onClick={onStart}>
        <MousePointerClick class="w-4 h-4" aria-hidden="true" />
        {t('liveAnnotation.start')}
      </Button>
      <p class="text-sm text-muted-foreground">{t('liveAnnotation.description')}</p>
    </div>
  );
};
