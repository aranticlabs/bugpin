import { normalizeWorkflowSettings } from '../../../../packages/shared/src/workflow';

/** The default statuses with a transition from any status to each, for tests about other things */
export const openWorkflow = normalizeWorkflowSettings({});
