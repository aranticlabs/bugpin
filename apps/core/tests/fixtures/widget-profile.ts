import {
  defaultWidgetProfileConfig,
  type WidgetProfile,
  type WidgetProfileConfig,
} from '@shared/widget-profiles';
import { widgetProfilesRepo } from '../../src/database/repositories/widget-profiles.repo';

export function configureWidget(edit: (config: WidgetProfileConfig) => void) {
  const { id, name, config, updatedAt } = widgetProfilesRepo.findDefault();
  edit(config);
  const updated = widgetProfilesRepo.update(id, { name, config, expectedUpdatedAt: updatedAt });
  if (!updated) throw new Error('Stale profile');
  return updated;
}

export function testWidgetProfile(): WidgetProfile {
  return {
    id: 'default',
    name: 'Default',
    isDefault: true,
    config: defaultWidgetProfileConfig(),
    createdFromProjectId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}
