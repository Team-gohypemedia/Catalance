// The filters above the Home list: search (waits 300 ms after the last key), client, expert,
// project manager (only for the lead PM), managed by (AI or a project manager; round 7) and status.
// The page keeps them in the URL query.
import { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import Search from "lucide-react/dist/esm/icons/search";
import X from "lucide-react/dist/esm/icons/x";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HOME_STATUS_OPTIONS, SEARCH_DEBOUNCE_MS } from "@/modules/project-manager/lib/pm-home-filters";

export const FilterSelect = ({ id, label, value, options, onChange }) => (
  <div className="flex min-w-0 flex-col gap-1">
    <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
      {label}
    </label>
    <div className="relative">
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 w-full min-w-0 cursor-pointer appearance-none truncate rounded-full border border-border bg-card pl-4 pr-9 text-sm text-foreground outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring lg:w-48"
      >
        {options.map((option) => (
          <option key={option.value || "any"} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
    </div>
  </div>
);

FilterSelect.propTypes = {
  id: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  value: PropTypes.string.isRequired,
  options: PropTypes.arrayOf(PropTypes.shape({ value: PropTypes.string, label: PropTypes.string })).isRequired,
  onChange: PropTypes.func.isRequired,
};

// Keeps the typed text local and sends it 300 ms after the last key. A change from outside
// (Clear filters, the back button) replaces the text.
const useDebouncedSearch = (value, onSearch) => {
  const [text, setText] = useState(value);
  const sentRef = useRef(value);

  useEffect(() => {
    if (value === sentRef.current) return;
    sentRef.current = value;
    setText(value);
  }, [value]);

  useEffect(() => {
    const next = text.trim();
    if (next === sentRef.current) return undefined;
    const timer = setTimeout(() => {
      sentRef.current = next;
      onSearch(next);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, onSearch]);

  return [text, setText];
};

export const HomeFilters = ({
  filters,
  clientOptions,
  expertOptions,
  managerOptions,
  managedByOptions = [],
  showManager,
  showClear,
  onSearch,
  onChange,
  onClear,
}) => {
  const [text, setText] = useDebouncedSearch(filters.q, onSearch);

  return (
    <section aria-label="Filter projects" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-end">
      <div className="flex min-w-0 flex-col gap-1 sm:col-span-2 lg:w-72">
        <label htmlFor="home-search" className="text-xs font-medium text-muted-foreground">
          Search
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            id="home-search"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Project, client or expert"
            className="h-10 rounded-full border-border bg-card pl-10 pr-10 text-sm"
          />
          {text ? (
            <button
              type="button"
              onClick={() => setText("")}
              className="absolute right-2 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Clear search"
              title="Clear search"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      <FilterSelect
        id="home-client-filter"
        label="Client"
        value={filters.clientId}
        options={clientOptions}
        onChange={(value) => onChange({ clientId: value })}
      />
      <FilterSelect
        id="home-expert-filter"
        label="Expert"
        value={filters.expertId}
        options={expertOptions}
        onChange={(value) => onChange({ expertId: value })}
      />
      {showManager ? (
        <FilterSelect
          id="home-manager-filter"
          label="Project manager"
          value={filters.managerId}
          options={managerOptions}
          onChange={(value) => onChange({ managerId: value })}
        />
      ) : null}
      {managedByOptions.length ? (
        <FilterSelect
          id="home-managed-by-filter"
          label="Managed by"
          value={filters.managedBy || ""}
          options={managedByOptions}
          onChange={(value) => onChange({ managedBy: value })}
        />
      ) : null}
      <FilterSelect
        id="home-status-filter"
        label="Status"
        value={filters.status}
        options={HOME_STATUS_OPTIONS}
        onChange={(value) => onChange({ status: value })}
      />
      {showClear ? (
        <Button type="button" variant="ghost" className="h-10 self-end rounded-full" onClick={onClear}>
          <X className="size-4" aria-hidden="true" />
          Clear filters
        </Button>
      ) : null}
    </section>
  );
};

HomeFilters.propTypes = {
  filters: PropTypes.shape({
    status: PropTypes.string,
    clientId: PropTypes.string,
    expertId: PropTypes.string,
    managerId: PropTypes.string,
    managedBy: PropTypes.string,
    q: PropTypes.string,
  }).isRequired,
  clientOptions: PropTypes.array.isRequired,
  expertOptions: PropTypes.array.isRequired,
  managerOptions: PropTypes.array.isRequired,
  managedByOptions: PropTypes.array,
  showManager: PropTypes.bool,
  showClear: PropTypes.bool,
  onSearch: PropTypes.func.isRequired,
  onChange: PropTypes.func.isRequired,
  onClear: PropTypes.func.isRequired,
};

export default HomeFilters;
