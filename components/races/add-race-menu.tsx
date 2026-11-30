'use client';

import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

/** Split "Add race" button: the primary segment adds one race; the chevron
 *  opens a menu with the multiple-race generator and, where it's on, the
 *  schedule import. */
export function AddRaceMenu({
  onAddRace,
  onGenerate,
  onImportSchedule,
  disabled,
}: {
  onAddRace: () => void;
  onGenerate: () => void;
  onImportSchedule?: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="inline-flex">
      <Button onClick={onAddRace} disabled={disabled} className="rounded-r-none">
        Add race
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            disabled={disabled}
            aria-label="More add-race options"
            className="rounded-l-none border-l border-primary-foreground/20 px-2"
          >
            <ChevronDown className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={onGenerate}>
            Add multiple races…
          </DropdownMenuItem>
          {onImportSchedule && (
            <DropdownMenuItem onClick={onImportSchedule}>
              Import schedule…
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
