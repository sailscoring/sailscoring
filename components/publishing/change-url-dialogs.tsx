'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { BreakingUrl } from './address-box';
import { sanitizeSlug } from './publish-format';
import type { Publication, PublicationRow } from './use-publication';

/** Where a first publish goes (ADR-011): the season, and the event's folder
 *  within it. Fixed once published. */
export function ChangeLocationDialog({ pub, onClose }: { pub: Publication; onClose: () => void }) {
  const [season, setSeason] = useState(pub.season);
  // Null while the folder follows the season's suggestion.
  const [typed, setTyped] = useState<string | null>(
    pub.folder === pub.suggestedFolderFor(pub.season) ? null : pub.folder,
  );
  const folder = typed ?? pub.suggestedFolderFor(season);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            if (!folder) return;
            pub.changeLocation(season, folder);
            onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>Change URL</DialogTitle>
          </DialogHeader>
          <div className="flex gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="publish-season">Season</Label>
              <select
                id="publish-season"
                value={season}
                onChange={(e) => setSeason(e.target.value)}
                className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
              >
                {pub.seasons.map((s) => (
                  <option key={s.label} value={s.label}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label htmlFor="publish-folder">Folder</Label>
              <Input
                id="publish-folder"
                value={folder}
                onChange={(e) => setTyped(sanitizeSlug(e.target.value))}
                placeholder="e.g. spring-regatta"
              />
            </div>
          </div>
          <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid="new-url">
            <BreakingUrl url={pub.previewEventUrl(season, folder || '…')} />
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!folder}>
              Change URL
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One page's URL: its last segment. A live page moves at once, and its old
 *  URL stops working. */
export function ChangePageUrlDialog({
  pub,
  row,
  onClose,
}: {
  pub: Publication;
  row: PublicationRow;
  onClose: () => void;
}) {
  const [path, setPath] = useState(row.path);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const base = row.url ? row.url.split('/').slice(0, -1).join('/') : pub.eventUrl;
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            const problem = await pub.changePageUrl(row, path);
            setSaving(false);
            if (problem) setError(problem);
            else onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>Change {row.label} URL</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="page-url">Page</Label>
            <Input
              id="page-url"
              value={path}
              onChange={(e) => {
                setPath(sanitizeSlug(e.target.value));
                setError(null);
              }}
              autoComplete="off"
            />
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid="new-url">
            <BreakingUrl url={`${base}/${path || '…'}`} />
          </p>
          {row.live && <p className="text-sm">The old link will stop working.</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || path === row.path}>
              {saving ? 'Changing…' : 'Change URL'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
