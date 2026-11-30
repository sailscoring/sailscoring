'use client';

import { CompetitorAuditLine, CompetitorForm } from '@/components/competitor-form';
import { CompetitorRaceFleets } from '@/components/competitor-race-fleets';
import { useConfirm } from '@/components/confirm-dialog';
import { useFeatures } from '@/components/features-provider';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useDeleteCompetitor, useSaveCompetitor } from '@/hooks/use-competitors';
import {
  defaultEnabledCompetitorFields,
  DEFAULT_PRIMARY_PERSON_LABEL,
  formatPrimaryNames,
  sameFleetIdSet,
  subdivisionAxes,
} from '@/lib/competitor-fields';
import {
  competitorFormValues,
  updatedCompetitorFromForm,
  type CompetitorFormData,
} from '@/lib/competitor-form-data';
import { log } from '@/lib/debug';
import type { Competitor, Fleet, Race, RaceRatingOverride, Series } from '@/lib/types';

/**
 * Edit competitor: the competitor form over one row, with its audit line,
 * and the one place a competitor is deleted from.
 */
export function EditCompetitorDialog({
  competitor,
  onClose,
  onDeleted,
  seriesId,
  series,
  competitors,
  assignableFleets,
  races,
  ratingOverrides,
}: {
  /** The competitor being edited; null while the dialog is closed. */
  competitor: Competitor | null;
  onClose: () => void;
  /** After a delete, in place of onClose: the row it was opened from is gone. */
  onDeleted: () => void;
  seriesId: string;
  series: Series | null | undefined;
  competitors: Competitor[] | undefined;
  assignableFleets: Fleet[];
  races: Race[] | undefined;
  /** The series' per-race rating overrides, for the races a boat is declared
   *  on its secondary certificate for. */
  ratingOverrides: RaceRatingOverride[] | undefined;
}) {
  const confirm = useConfirm();
  const features = useFeatures();
  const saveCompetitor = useSaveCompetitor();
  const deleteCompetitor = useDeleteCompetitor();
  const enabledFields = series?.enabledCompetitorFields ?? defaultEnabledCompetitorFields();
  const primaryLabel = series?.primaryPersonLabel ?? DEFAULT_PRIMARY_PERSON_LABEL;
  const axes = series ? subdivisionAxes(series) : [];
  const multiPersonFields = series?.multiPersonFields ?? [];

  // The sail-number clash check, against every other entry.
  const existingCompetitors = (competitors ?? []).map((c) => ({ sailNumber: c.sailNumber.toUpperCase(), fleetIds: c.fleetIds }));
  const others = competitor
    ? existingCompetitors.filter((c) => c.sailNumber !== competitor.sailNumber.toUpperCase() || !sameFleetIdSet(c.fleetIds, competitor.fleetIds))
    : existingCompetitors;

  async function handleEdit(data: CompetitorFormData) {
    if (!competitor) return;
    const updated = updatedCompetitorFromForm(competitor, data, {
      assignableFleets,
      perRaceCertificates: features.has('per-race-certificates'),
    });
    log('competitors', 'updating', updated);
    await saveCompetitor.mutateAsync(updated);
    onClose();
  }

  async function handleDelete(c: Competitor) {
    const ok = await confirm({
      title: `Delete ${formatPrimaryNames(c.names)} (${c.sailNumber})?`,
      description:
        'This removes the competitor from the series; any recorded race results go with it.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    log('competitors', 'deleting', c.id);
    await deleteCompetitor.mutateAsync({ id: c.id, seriesId });
    onDeleted();
  }

  return (
    <Dialog open={competitor !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      {/* The form grows with the series config, so its body scrolls; the
          form's own Save/Cancel row rides at its end, which is enough to
          reach it. */}
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Edit competitor</DialogTitle>
          {competitor && (
            <CompetitorAuditLine competitorId={competitor.id} />
          )}
        </DialogHeader>
        {competitor && (
        <DialogBody>
          <CompetitorForm
            orcCert={competitor.orcCert}
            initial={competitorFormValues(competitor)}
            onSave={handleEdit}
            onCancel={onClose}
            onDelete={() => handleDelete(competitor)}
            existingCompetitors={others}
            availableFleets={assignableFleets}
            enabledFields={enabledFields}
            primaryLabel={primaryLabel}
            subdivisionAxes={axes}
            multiPersonFields={multiPersonFields}
            secondaryCertificate={
              features.has('per-race-certificates')
                ? {
                    declaredRaces: (ratingOverrides ?? [])
                      .filter((o) => o.competitorId === competitor.id && o.certificate === 'secondary')
                      .map((o) => races?.find((r) => r.id === o.raceId))
                      .filter((r): r is NonNullable<typeof r> => r != null)
                      .sort((a, b) => a.raceNumber - b.raceNumber)
                      .map((r) => `R${r.raceNumber}`),
                  }
                : undefined
            }
            fleetsByRace={
              features.has('race-fleet-membership') && (races?.length ?? 0) > 0 && assignableFleets.length > 1 ? (
                <CompetitorRaceFleets
                  competitor={competitor}
                  races={races ?? []}
                  fleets={assignableFleets}
                />
              ) : undefined
            }
          />
        </DialogBody>
        )}
      </DialogContent>
    </Dialog>
  );
}
