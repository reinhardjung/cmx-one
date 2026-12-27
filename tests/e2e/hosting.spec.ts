import { expect, test } from '@playwright/test';
import { BACKEND, boot, selectOption } from './helpers';

/**
 * Hosting-Server (Entscheid 16.12.2026): Server vorbereiten mit Erstanmeldung, Host-Schlüssel bestätigen und
 * Live-Fortschritt (LED je Schritt); Instanzen nur auf Servern mit Status „Bereit“ und passendem Typ.
 */
const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl inhaber@mac';

test('Server: Server vorbereiten – Eingaben, Fingerabdruck, Live-Fortschritt bis „Bereit“', async ({ page }) => {
  // Testserver ohne Termix: die Karte erscheint nur mit eingerichtetem CMX-Zugang
  test.skip(BACKEND, 'Hosting braucht Termix');
  test.slow();
  await boot(page, 'servers/new?module=server');
  await page.getByTestId('field-name').fill('test.example.ch · Hosting');
  await page.getByLabel('Öffentliche IP').fill('203.0.113.10');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/#\/servers\/[0-9a-f-]+/);
  const card = page.getByTestId('server-hosting');
  await expect(card).toHaveAttribute('data-state', 'none');
  await card.getByTestId('hosting-prepare').click();
  const dlg = page.getByTestId('hosting-prepare-dialog');
  await expect(dlg.getByTestId('hosting-username')).toHaveValue('root');
  // Schlüssel werden geprüft, Kennwort ist Pflicht
  await dlg.getByTestId('hosting-keys').fill('kein schlüssel');
  await dlg.getByTestId('hosting-prepare-run').click();
  await expect(dlg).toContainText('Zeile 1: kein gültiger öffentlicher SSH-Schlüssel.');
  await expect(dlg).toContainText('Kennwort für die Erstanmeldung eingeben.');
  await dlg.getByTestId('hosting-keys').fill(KEY);
  await dlg.getByTestId('hosting-password').fill('Erst-Kennwort-123');
  await dlg.getByTestId('hosting-prepare-run').click();
  const confirm = page.getByTestId('hosting-confirm');
  await expect(confirm.getByTestId('hosting-fingerprint')).toContainText('SHA256:');
  await expect(confirm.getByTestId('hosting-check-unix')).toContainText(/^ssh-keyscan -t ed25519 .+ 2>\/dev\/null \| ssh-keygen -lf -$/);
  await expect(confirm.getByTestId('hosting-check-windows')).toContainText('2>nul | ssh-keygen -lf -"');
  await confirm.getByTestId('hosting-confirm-run').click();
  await expect(page.getByText('Vorbereitung gestartet').last()).toBeVisible();
  // Live: ein Schritt läuft (Spinner), danach alle grün
  await expect(card.getByTestId('hosting-step-connect')).toHaveAttribute('data-state', 'ok');
  await expect(card.locator('[data-state="running"]').first()).toBeVisible();
  await expect(card).toHaveAttribute('data-state', 'ready', { timeout: 40_000 });
  await expect(card.getByTestId('hosting-step-lockout_test')).toHaveAttribute('data-state', 'ok');
  await expect(card.getByTestId('hosting-step-ssh_harden')).toHaveAttribute('data-state', 'ok');
  await expect(card.getByTestId('hosting-capabilities')).toHaveText('astro, wordpress');
  await expect(card).toContainText('Bereit');
  await expect(card.getByTestId('hosting-step-network')).toHaveAttribute('data-state', 'ok');
  // fertig eingerichtet: Status des Servers geht von selbst auf „Aktiv“, ohne neu zu laden
  await expect(page.getByLabel('Status', { exact: true })).toHaveAccessibleDescription('Aktiv');
  // Kennwort taucht nirgends auf
  await expect(page.locator('body')).not.toContainText('Erst-Kennwort-123');
  // Erneut vorbereiten: Root- und Kennwort-Login sind jetzt aus – kein Benutzer, kein Kennwort, keine Schlüssel, Anmeldung mit dem CMX-Schlüssel
  await card.getByTestId('hosting-prepare').click();
  const again = page.getByTestId('hosting-prepare-dialog');
  await expect(again.getByTestId('hosting-key-login')).toContainText('mit dem Schlüssel von CMX.');
  await expect(again.getByTestId('hosting-username')).toHaveCount(0);
  await expect(again.getByTestId('hosting-password')).toHaveCount(0);
  await expect(again.getByTestId('hosting-keys')).toHaveCount(0);
  await again.getByTestId('hosting-prepare-run').click();
  await expect(page.getByTestId('hosting-confirm')).toHaveCount(0);
  await expect(card.getByTestId('hosting-step-keys')).toContainText('Schlüssel bereits eingetragen');
  await expect(card).toHaveAttribute('data-state', 'ready', { timeout: 40_000 });
});

test('Instanzen: Server-Auswahl nur „Bereit“ mit passendem Typ, Anlegen mit Live-Fortschritt, Entfernen mit Bestätigung', async ({ page }) => {
  test.slow();
  await boot(page, 'instances/new?module=server');
  await page.getByTestId('field-name').fill('Blog Kunde');
  await selectOption(page, 'field-application', 'WordPress');
  // nur der vorbereitete Server „Bergwerk Apps“ steht zur Wahl
  await page.getByTestId('field-server').getByRole('combobox').first().click();
  await expect(page.getByRole('option')).toHaveCount(1);
  await expect(page.getByRole('option', { name: 'Bergwerk Apps', exact: true })).toBeVisible();
  await page.getByRole('option', { name: 'Bergwerk Apps', exact: true }).click();
  await page.getByTestId('field-domain').fill('blog.kunde.example.ch');
  // Vorschlag aus der Domain (17.12.2026): Verzeichnis und URL folgen der Domain
  await expect(page.getByTestId('field-installPath')).toHaveValue('/srv/cmx/wordpress/blog.kunde.example.ch');
  await expect(page.getByTestId('field-url')).toHaveValue('https://blog.kunde.example.ch');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/#\/instances\/[0-9a-f-]+/);
  if (BACKEND) return; // Testserver ohne Termix: Anlegen auf dem Server nur im Mock
  const card = page.getByTestId('instance-hosting');
  // DNS beim zuständigen Nameserver: LED grün, Details mit Nameservern und öffentlichen Resolvern, Hinweis bei hoher TTL
  await card.getByTestId('instance-dns-check').click();
  await expect(card.getByTestId('instance-dns')).toHaveAttribute('data-status', 'ok');
  await expect(card.getByTestId('instance-dns-ttl')).toContainText('Deine TTL ist hoch');
  await card.getByTestId('instance-dns-details').click();
  await expect(card.getByTestId('instance-dns-table')).toContainText('9.9.9.9');
  // WordPress-Vorlage (20.12.2026): Plugins und Grundeinstellungen getrennt wählbar, ohne Häkchen nackt
  await expect(card.getByTestId('instance-wp-template')).toBeVisible();
  await card.getByTestId('instance-wp-settings').click();
  await card.getByTestId('instance-provision').click();
  await expect(card.getByTestId('hosting-step-dns')).toBeVisible();
  await expect(card.getByTestId('hosting-step-db')).toHaveAttribute('data-state', 'ok', { timeout: 20_000 });
  // fertig eingerichtet, bevor die Website online geht (23.12.2026)
  await expect(card.getByTestId('hosting-step-install')).toHaveAttribute('data-state', 'ok', { timeout: 20_000 });
  await expect(card.getByTestId('hosting-step-proxy')).toHaveCount(0);
  await expect(card.getByTestId('hosting-step-admin')).toHaveAttribute('data-state', 'ok', { timeout: 20_000 });
  await expect(card.getByTestId('hosting-step-settings')).toHaveAttribute('data-state', 'ok', { timeout: 20_000 });
  await expect(card.getByTestId('hosting-step-plugins')).toHaveCount(0);
  await expect(card.getByTestId('hosting-step-login')).toHaveAttribute('data-state', 'ok', { timeout: 20_000 });
  await expect(card.getByTestId('hosting-step-proxy')).toHaveAttribute('data-state', 'ok', { timeout: 20_000 });
  await expect(card.getByTestId('instance-wp-template')).toHaveCount(0);
  await card.getByTestId('instance-remove').click();
  const dlg = page.getByTestId('instance-remove-dialog');
  await expect(dlg.getByTestId('instance-remove-run')).toBeDisabled();
  await dlg.getByTestId('instance-remove-confirm').fill('blog.kunde.example.ch');
  await dlg.getByTestId('instance-remove-run').click();
  await expect(card.getByTestId('hosting-step-backup')).toHaveAttribute('data-state', 'ok', { timeout: 20_000 });
});

test('Instanz: Installationsverzeichnis und URL aus der Domain, von Hand überschrieben bleibt stehen', async ({ page }) => {
  await boot(page, 'instances/new?module=server');
  const path = page.getByTestId('field-installPath');
  const url = page.getByTestId('field-url');
  await page.getByTestId('field-domain').fill('kunde.example.ch');
  await expect(path).toHaveValue('/srv/www/kunde.example.ch');
  await expect(url).toHaveValue('https://kunde.example.ch');
  await path.fill('/home/kunde/web');
  await page.getByTestId('field-domain').fill('neu.example.ch');
  await expect(path).toHaveValue('/home/kunde/web');
  await expect(url).toHaveValue('https://neu.example.ch');
});

test('Website-Sicherungen: Karte im Server-Editor des Hosting-Servers und Monitor-Detail', async ({ page }) => {
  test.skip(BACKEND, 'Stand kommt nur von Hosting-Servern über Termix');
  await boot(page, 'servers/00000000-0007-4000-8000-000000000002?module=server');
  const card = page.getByTestId('server-site-backups');
  await expect(card).toBeVisible();
  await expect(card.getByText(/Gesichert vor 8 h|Keine Websites auf diesem Server\./).first()).toBeVisible();
  // Server ohne Hosting: keine Karte
  await boot(page, 'servers/00000000-0007-4000-8000-000000000001?module=server');
  await expect(page.getByTestId('server-instances').or(page.getByTestId('server-monitoring')).first()).toBeVisible();
  await expect(page.getByTestId('server-site-backups')).toHaveCount(0);
  await boot(page, 'monitoring/site-backups?module=monitoring');
  await expect(page.getByText('praxis-muster.ch')).toBeVisible();
});

test('Einstellungen Server → WordPress-Vorlage: Plugins aus wordpress.org, Grundeinstellungen speichern', async ({ page }) => {
  if (BACKEND) return; // Testserver ohne Zugang zu wordpress.org; Ablauf im Servertest abgedeckt
  await boot(page, 'instances?module=server');
  await page.getByTestId('open-settings').click();
  const dlg = page.getByTestId('settings-dialog');
  await dlg.getByRole('tab', { name: 'WordPress-Vorlage' }).click();
  const box = dlg.getByTestId('wp-template');
  await box.getByTestId('wp-plugin-search').fill('elementor');
  await box.getByTestId('wp-plugin-hits').getByRole('button', { name: /Elementor/ }).click();
  await expect(box.getByTestId('wp-template-plugin')).toHaveCount(1);
  await box.getByTestId('wp-plugin-search').fill('seopress');
  await expect(box.getByTestId('wp-plugin-hits')).toContainText('SEOPress');
  await box.getByTestId('wp-plugin-search').press('Enter');
  await expect(box.getByTestId('wp-template-plugin')).toHaveCount(2);
  await expect(box.getByTestId('wp-template-save')).toBeDisabled();
  await expect(box.getByTestId('wp-template-date')).toHaveValue('d.m.Y');
  await box.getByTestId('wp-template-time').fill('H:i:s');
  await box.getByTestId('wp-template-save').click();
  await expect(box.getByTestId('wp-template-save')).toBeDisabled();
});
