import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { choosePrompt, PromptCategory } from '@shared/prompts';
import type { WidgetConfig } from '../config.js';
import { attachPrompts } from '../lib/prompt-api.js';

export function usePrompts(
  config: WidgetConfig,
  categories: PromptCategory[] | undefined,
  busy: boolean,
  submitting: boolean
) {
  const [selection, setSelection] = useState<ReturnType<typeof choosePrompt>>();
  const session = useRef<ReturnType<typeof attachPrompts>>();
  useLayoutEffect(() => {
    const { prompts, projectId, serverUrl, apiKey, userId } = config;
    if (!prompts?.prompts.length || !categories || !projectId) return;
    const current = attachPrompts(
      { prompts, projectId, categories, serverUrl, apiKey, userId },
      setSelection,
      busy
    );
    session.current = current;
    return () => {
      current.dispose();
      session.current = undefined;
      setSelection(undefined);
    };
  }, [config, categories]);
  useLayoutEffect(() => {
    session.current?.setBusy(busy || submitting, submitting);
  }, [busy, submitting]);
  return {
    interact: () => session.current?.interact(),
    selection: busy ? undefined : selection,
    dismiss: (type: 'close' | 'later' | 'never') => session.current?.dismiss(type),
  };
}
