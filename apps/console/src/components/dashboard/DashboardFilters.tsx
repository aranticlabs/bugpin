import type { ReportSource } from '@shared/types';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';

export const SOURCE_LABELS: Record<ReportSource, string> = {
  widget: 'Widget',
  portal: 'Reporter Portal',
  manual: 'Manual',
};

const SOURCE_CHOICES: [string, string][] = [
  ['all', 'All sources'],
  ...Object.entries(SOURCE_LABELS),
];

export interface DashboardFilterState {
  category: string;
  source: string;
}

export const DEFAULT_DASHBOARD_FILTERS: DashboardFilterState = { category: '*', source: 'all' };

export function filterParams(filters: DashboardFilterState) {
  return {
    categoryId: filters.category === '*' ? undefined : filters.category,
    source: filters.source === 'all' ? undefined : filters.source,
  };
}

export function isFiltered(filters: DashboardFilterState) {
  return (
    filters.category !== DEFAULT_DASHBOARD_FILTERS.category ||
    filters.source !== DEFAULT_DASHBOARD_FILTERS.source
  );
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
  className: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className={`min-w-0 ${className}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([id, text]) => (
          <SelectItem key={id} value={id}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Category and source selects for the dashboard header; both views render the same pair. */
export function DashboardFilters({
  categoryLabel,
  categories,
  filters,
  onChange,
}: {
  categoryLabel: string;
  categories: [string, string][];
  filters: DashboardFilterState;
  onChange: (filters: DashboardFilterState) => void;
}) {
  return (
    <>
      <FilterSelect
        label={categoryLabel}
        value={filters.category}
        onChange={(category) => onChange({ ...filters, category })}
        className="sm:w-44"
        options={[['*', 'All categories'], ...categories]}
      />
      <FilterSelect
        label="Submission source"
        value={filters.source}
        onChange={(source) => onChange({ ...filters, source })}
        className="sm:w-40"
        options={SOURCE_CHOICES}
      />
    </>
  );
}
