interface CanvasState {
  backgroundImage?: unknown;
  objects?: { data?: { type?: string }; src?: string }[];
}

export interface HistoryEntry {
  json: string;
  redactions: [index: number, src: string][];
}

/**
 * Keep immutable redaction PNGs by reference so unrelated edits don't copy them into every
 * undo step. Each index belongs to this snapshot alone, even if later edits reorder objects.
 */
export function captureHistoryEntry({ backgroundImage, ...state }: CanvasState): HistoryEntry {
  const redactions: HistoryEntry['redactions'] = [];
  state.objects = state.objects?.map((object, index) => {
    if (object.data?.type !== 'pixelate' || typeof object.src !== 'string') return object;
    redactions.push([index, object.src]);
    return { ...object, src: '' };
  });
  return { json: JSON.stringify(state), redactions };
}

export function readHistoryEntry({ json, redactions }: HistoryEntry): CanvasState {
  const state = JSON.parse(json);
  for (const [index, src] of redactions) state.objects[index].src = src;
  return state;
}
