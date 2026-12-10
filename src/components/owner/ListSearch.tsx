import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  NO_SEARCH,
  SEARCH_PLACEHOLDER,
  MAX_QUERY,
  cleanQuery,
  isSearching,
  noMatchWords,
  searchStatus,
  showAllLabel,
  type ListSearch as ListSearchState,
} from "@/lib/owner/search";
import { BigButton, Chip } from "./OwnerShell";

export type SearchFilter = { id: string; label: string; count: number };

/**
 * The search a screen is showing. When the route keeps it in the address it is
 * passed in and reported back; otherwise the screen keeps it itself. What he
 * typed is held here either way, so the box never lags behind his thumb.
 */
export function useListSearch(
  external?: ListSearchState,
  onChange?: (next: ListSearchState) => void,
): [ListSearchState, (next: ListSearchState) => void] {
  const [local, setLocal] = useState<ListSearchState>(external ?? NO_SEARCH);
  const last = useRef<ListSearchState>(external ?? NO_SEARCH);
  const q = external?.q;
  const show = external?.show;
  useEffect(() => {
    if (q === undefined || show === undefined) return;
    // The address changed for a reason other than his typing (Back, a tab's remembered search).
    if (q !== cleanQuery(last.current.q) || show !== last.current.show) {
      last.current = { q, show };
      setLocal({ q, show });
    }
  }, [q, show]);
  const set = (next: ListSearchState) => {
    last.current = next;
    setLocal(next);
    onChange?.({ q: cleanQuery(next.q), show: next.show });
  };
  return [local, set];
}

/** The filter he picked, if this screen still has it; a stale one counts as none. */
export function activeFilter(
  search: ListSearchState,
  filters: SearchFilter[],
): SearchFilter | null {
  return filters.find((f) => f.id === search.show) ?? null;
}

/**
 * One search-and-filter control, the same on every list screen and always
 * directly under the screen's title. The box is always there; the filter
 * buttons appear when he taps into it or while something is narrowing the list. It only narrows what is listed: it has no
 * action of its own, and nothing can be done to several customers at once.
 */
export function ListSearch({
  screen,
  search,
  onChange,
  filters,
  shown,
  total,
  elsewhere = 0,
  one,
  many,
}: {
  /** The screen's name, for the search box's label: "Requests". */
  screen: string;
  search: ListSearchState;
  onChange: (next: ListSearchState) => void;
  /** The states this screen already names, with their real totals. */
  filters: SearchFilter[];
  /** How many are listed right now. */
  shown: number;
  /** The screen's real total. A search never changes it. */
  total: number;
  /** With a filter on: how many more match the words outside it. */
  elsewhere?: number;
  one: string;
  many: string;
}) {
  const filter = activeFilter(search, filters);
  const state: ListSearchState = { q: search.q, show: filter?.id ?? null };
  const active = isSearching(state);
  // The filter buttons stay out of the way until he taps Filter, so an
  // ordinary visit spends its height on cards and the keyboard never comes up
  // just to reach them. They never hide while a filter is on: what is
  // narrowing the list is always in view.
  const [opened, setOpened] = useState(false);
  // Nothing to look through: no control, even if the address still holds an
  // old search. The screen's own empty state is the true thing to say.
  if (total === 0) return null;
  const chips = filters.filter((f) => f.count > 0 || f.id === filter?.id);
  const empty = active && shown === 0;
  const words = empty
    ? noMatchWords({ q: state.q, filter: filter?.label ?? null, elsewhere })
    : null;
  return (
    <div role="search" aria-label={`Search ${screen}`} data-list-search className="mt-3">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2 text-section-dark-fg/60"
            aria-hidden
          />
          <input
            type="text"
            role="searchbox"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={MAX_QUERY}
            aria-label={`Search ${screen}`}
            placeholder={SEARCH_PLACEHOLDER}
            value={search.q}
            onChange={(e) => onChange({ q: e.target.value, show: state.show })}
            // Room for the clear button only once there is something to clear,
            // so the hint is not cut short beside the Filter button.
            className={`${search.q !== "" ? "pr-14" : "pr-2"} min-h-14 w-full min-w-0 rounded-xl border-2 border-border-dark bg-owner-field pl-11 text-lg text-section-dark-fg placeholder:text-base placeholder:text-section-dark-fg/50`}
          />
          {search.q !== "" && (
            <button
              type="button"
              aria-label="Clear the search box"
              onClick={() => onChange({ q: "", show: state.show })}
              className="absolute top-0 right-0 flex h-14 w-14 items-center justify-center"
            >
              <X className="h-6 w-6" aria-hidden />
            </button>
          )}
        </div>
        {chips.length > 1 && (
          <button
            type="button"
            aria-expanded={opened || !!filter}
            aria-label={`Filter ${screen}`}
            onClick={() => setOpened((o) => !o)}
            className={`flex min-h-14 shrink-0 items-center rounded-xl border-2 px-3 text-base font-bold ${
              filter ? "border-star-gold" : "border-border-dark"
            }`}
          >
            Filter
          </button>
        )}
      </div>
      {chips.length > 1 && (opened || filter) && (
        <div role="group" aria-label="Show only" className="mt-2 flex flex-wrap gap-2">
          <Chip selected={!filter} onClick={() => onChange({ q: search.q, show: null })}>
            All
          </Chip>
          {chips.map((f) => (
            <Chip
              key={f.id}
              selected={f.id === filter?.id}
              onClick={() => onChange({ q: search.q, show: f.id === filter?.id ? null : f.id })}
            >
              {f.label} <span className="font-normal tabular-nums opacity-80">{f.count}</span>
            </Chip>
          ))}
        </div>
      )}
      {active && (
        <div
          data-search-result={empty ? "none" : "some"}
          className="mt-3 rounded-xl border-2 border-star-gold p-3"
        >
          <div role="status" aria-live="polite">
            {words ? (
              <>
                <h2 className="text-xl font-bold break-words">{words.title}</h2>
                <p className="mt-1 text-base break-words text-section-dark-fg/80">{words.detail}</p>
              </>
            ) : (
              <p className="text-base font-semibold break-words">
                {searchStatus({
                  shown,
                  total,
                  one,
                  many,
                  q: state.q,
                  filter: filter?.label ?? null,
                })}
              </p>
            )}
          </div>
          {empty && filter && elsewhere > 0 && (
            <BigButton className="mt-3" onClick={() => onChange({ q: search.q, show: null })}>
              Search outside {filter.label}
            </BigButton>
          )}
          <BigButton
            variant="ghost"
            className="mt-3"
            onClick={() => {
              setOpened(false);
              onChange(NO_SEARCH);
            }}
          >
            {showAllLabel(total, one, many)}
          </BigButton>
        </div>
      )}
    </div>
  );
}
