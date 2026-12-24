import { signedInTest as test, expect } from './fixtures';
import {
  addMemberByEmail,
  createOrgWorkspace,
  createSeriesQuick,
  setActiveWorkspace,
} from './helpers';

/**
 * Where the racing is (#801): a club sets its position once in Workspace
 * settings, a new series starts with it, and any series, whatever it scores,
 * can be given one of its own — typed, chosen on the map, taken from the
 * device, or picked from the places used before.
 */
test('a club sets its position once, and its series start with it', async ({
  page,
  signedInEmail,
}) => {
  const org = await createOrgWorkspace(`Position Club ${Date.now()}`);
  await addMemberByEmail(org.id, signedInEmail, 'owner');
  await setActiveWorkspace(page, org.id);

  await page.goto('/workspace');
  const club = page.getByTestId('workspace-position');
  await expect(club).toContainText('Not set');
  await club.getByTestId('workspace-position-edit').click();

  // A dropped minus sign is still a position, so the map shows where it is
  // before it is saved.
  await club.getByLabel('Venue position').fill('53.392');
  await expect(club.getByTestId('position-map')).toHaveCount(0);
  await club.getByTestId('workspace-position-save').click();
  await expect(club).toContainText('Enter a position as latitude and longitude');
  await club.getByLabel('Venue position').fill('53.392, -6.066');
  await expect(club.getByTestId('position-map-pin')).toBeVisible();
  await club.getByTestId('workspace-position-save').click();
  await expect(club).toContainText('53° 23.520′ N 006° 03.960′ W');

  // A scratch series offers it, and starts with the club's.
  await createSeriesQuick(page, { name: 'Autumn League', date: '2026-09-06' });
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const venue = page.getByTestId('venue-position');
  await expect(venue).toContainText('53° 23.520′ N 006° 03.960′ W');
  await expect(venue.getByTestId('position-map-pin')).toBeVisible();

  // This one is sailed somewhere else: choose it on the map.
  await venue.getByTestId('venue-position-edit').click();
  await venue.getByRole('button', { name: 'Choose on the map…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Choose on the map' });
  const map = dialog.getByTestId('position-picker');
  await dialog.getByRole('button', { name: 'Zoom out' }).click();
  const before = await dialog.getByTestId('position-picked').textContent();
  await map.click({ position: { x: 40, y: 60 } });
  await expect(dialog.getByTestId('position-picked')).not.toHaveText(before!);
  const picked = (await dialog.getByTestId('position-picked').textContent())!;
  await dialog.getByRole('button', { name: 'Use this position' }).click();
  await expect(dialog).toBeHidden();
  await expect(venue).toContainText(picked);

  // Back to the club's own in one click.
  await venue.getByTestId('venue-position-edit').click();
  await venue.getByRole('button', { name: 'This workspace’s position' }).click();
  await expect(venue).toContainText('53° 23.520′ N 006° 03.960′ W');
});

test('the device’s location fills the position in, to check before saving', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 51.8, longitude: -8.3 });
  await createSeriesQuick(page, { name: 'Frostbites', date: '2026-11-01' });
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const venue = page.getByTestId('venue-position');
  await expect(venue).toContainText('Not set');
  await venue.getByTestId('venue-position-edit').click();
  await venue.getByRole('button', { name: 'Use my location' }).click();
  await expect(venue.getByLabel('Venue position')).toHaveValue('51° 48.000′ N 008° 18.000′ W');
  await venue.getByTestId('venue-position-save').click();
  await expect(venue).toContainText('51° 48.000′ N 008° 18.000′ W');
});
