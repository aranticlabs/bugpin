import type { Database } from 'bun:sqlite';
import {
  matchesPresetDestination,
  type CategoryDestinationLock,
  type CategoryItem,
} from '@shared/categories';

type Identity = CategoryDestinationLock & Partial<Pick<CategoryItem, 'preset'>>;

export function reserveDestinations(db: Database, items: readonly Identity[], scope: string): void {
  if (!db.inTransaction) throw new Error('Category reservations require a transaction');
  const reserve = db.query(
    'INSERT INTO category_destination_locks (id, destination) VALUES (?, ?) ON CONFLICT(id) DO NOTHING'
  );
  const lookup = db.query<CategoryDestinationLock, [string]>(
    'SELECT destination FROM category_destination_locks WHERE id = ?'
  );
  const preset = db.query<{ preset: string }, [string]>(
    'SELECT preset FROM category_preset_locks WHERE id = ?'
  );
  for (const { id, destination, preset: proposed } of items) {
    if (!id || (destination !== 'reports' && destination !== 'feedback')) {
      throw new Error(`${scope}: invalid category ID or destination for "${id}"`);
    }
    const locked = preset.get(id)?.preset;
    if (proposed && locked && proposed !== locked) {
      throw new Error(`${scope}: category "${id}" is locked to preset "${locked}"`);
    }
    if (proposed && !matchesPresetDestination({ preset: proposed, destination })) {
      throw new Error(
        `${scope}: category "${id}" preset "${proposed}" cannot target ${destination}`
      );
    }
    if (!reserve.run(id, destination).changes) {
      const expected = lookup.get(id)?.destination;
      if (expected !== destination) {
        throw new Error(
          `${scope}: category "${id}" is locked to ${expected}, cannot target ${destination}`
        );
      }
    }
  }
}
