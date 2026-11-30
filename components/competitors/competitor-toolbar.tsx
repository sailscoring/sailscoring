'use client';

import type { Ref } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * The bar over the Competitors table: the text filter, Hide excluded, Find
 * duplicates, and — once rows are selected — what can be done to them, with
 * the result line the bulk actions report on.
 */
export function CompetitorToolbar({
  filterInputRef,
  filter,
  onFilter,
  excludedCount,
  hideExcluded,
  onHideExcluded,
  canFindDuplicates,
  onFindDuplicates,
  selectedCount,
  canSetField,
  onSetField,
  onDeleteSelected,
  onClearSelection,
  statusMessage,
}: {
  filterInputRef: Ref<HTMLInputElement>;
  filter: string;
  onFilter: (filter: string) => void;
  excludedCount: number;
  hideExcluded: boolean;
  onHideExcluded: (hide: boolean) => void;
  canFindDuplicates: boolean;
  onFindDuplicates: () => void;
  selectedCount: number;
  canSetField: boolean;
  onSetField: () => void;
  onDeleteSelected: () => void;
  onClearSelection: () => void;
  statusMessage: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Input
        ref={filterInputRef}
        value={filter}
        onChange={(e) => onFilter(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            onFilter('');
            e.currentTarget.blur();
          }
        }}
        placeholder="Filter competitors…"
        aria-label="Filter competitors"
        className="max-w-sm"
      />
      {excludedCount > 0 && (
        <label className="flex items-center gap-1.5 text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={hideExcluded}
            onChange={(e) => onHideExcluded(e.target.checked)}
          />
          Hide excluded
        </label>
      )}
      {canFindDuplicates && (
        <Button variant="outline" size="sm" onClick={onFindDuplicates}>
          Find duplicates
        </Button>
      )}
      {selectedCount > 0 && (
        <>
          <p className="text-sm text-muted-foreground">
            {selectedCount} selected
          </p>
          {canSetField && (
            <Button
              variant="outline"
              size="sm"
              onClick={onSetField}
            >
              Set field…
            </Button>
          )}
          <Button
            variant="destructive"
            size="sm"
            onClick={onDeleteSelected}
          >
            Delete selected
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={onClearSelection}
          >
            Clear selection
          </Button>
        </>
      )}
      {statusMessage && (
        <p className="text-sm text-muted-foreground" role="status">
          {statusMessage}
        </p>
      )}
    </div>
  );
}
