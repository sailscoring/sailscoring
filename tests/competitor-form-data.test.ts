/**
 * The competitor form's values and the competitor they save as: a competitor
 * edited without change comes back as it was, a blank field is removed, and
 * a new one takes the first fleet a boat can be put in by hand.
 */
import { describe, expect, it } from 'vitest';
import {
  competitorFormValues,
  emptyCompetitorForm,
  newCompetitorFromForm,
  updatedCompetitorFromForm,
} from '@/lib/competitor-form-data';
import type { Fleet } from '@/lib/types';
import { fullSeries } from './support/full-series';

const fleet = (id: string): Fleet => ({ id, seriesId: 's', name: id, displayOrder: 0, scoringSystem: 'scratch' });

describe('updatedCompetitorFromForm', () => {
  it('saves a competitor edited without change as it was', () => {
    const { full } = fullSeries();
    // The form shows one name per role row and no certificates; a boat with
    // more than one primary name carries no gender or age.
    const c = { ...full.competitor };
    const saved = updatedCompetitorFromForm(c, competitorFormValues(c), {
      assignableFleets: [fleet('x')],
      perRaceCertificates: true,
    });
    expect(saved).toEqual(c);
  });

  it('removes a field left blank, and the secondary certificate with its rating', () => {
    const { full } = fullSeries();
    const c = { ...full.competitor };
    const form = { ...competitorFormValues(c), boatName: ' ', crewNames: [''], ircSecondaryTcc: '' };
    const saved = updatedCompetitorFromForm(c, form, { assignableFleets: [], perRaceCertificates: true });
    expect(saved).not.toHaveProperty('boatName');
    expect(saved).not.toHaveProperty('crewNames');
    expect(saved).not.toHaveProperty('ircSecondaryTcc');
    expect(saved).not.toHaveProperty('ircSecondaryCert');
  });

  it('keeps the secondary rating when the form doesn\'t show it', () => {
    const { full } = fullSeries();
    const c = { ...full.competitor };
    const form = { ...competitorFormValues(c), ircSecondaryTcc: '' };
    const saved = updatedCompetitorFromForm(c, form, { assignableFleets: [], perRaceCertificates: false });
    expect(saved.ircSecondaryTcc).toBe(c.ircSecondaryTcc);
    expect(saved.ircSecondaryCert).toEqual(c.ircSecondaryCert);
  });
});

describe('newCompetitorFromForm', () => {
  it('puts a boat saved with no fleet in the first assignable fleet, and leaves blanks out', () => {
    const c = newCompetitorFromForm(
      { ...emptyCompetitorForm, sailNumber: 'IRL 7', names: ['  A. Sailor  '], ircTcc: '0.972', age: '41' },
      { seriesId: 's', assignableFleets: [fleet('a'), fleet('b')], id: 'c1', now: 5 },
    );
    expect(c).toEqual({
      id: 'c1', seriesId: 's', fleetIds: ['a'], sailNumber: 'IRL 7', names: ['A. Sailor'], clubs: [],
      gender: '', age: 41, createdAt: 5, ircTcc: 0.972,
    });
  });

  it('leaves a boat fleetless when no fleet is assignable', () => {
    const c = newCompetitorFromForm({ ...emptyCompetitorForm, sailNumber: '1' }, { seriesId: 's', assignableFleets: [] });
    expect(c.fleetIds).toEqual([]);
  });
});
