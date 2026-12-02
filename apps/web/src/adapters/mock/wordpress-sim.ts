/**
 * Simulierte WordPress-Messwerte (nur Frontend Edition): deterministisch je Instanz, damit alle Zustände
 * (aktuell, Updates, PHP-Fehler, veraltetes PHP, Zertifikat, keine Messwerte) reproduzierbar sichtbar sind.
 */
import type { WpComponent, WpSiteStatus } from '@cmx/contracts';

const P = (slug: string, name: string, version: string, active = true, updateVersion: string | null = null): WpComponent => ({ slug, name, version, active, updateVersion });

const BASE_PLUGINS = [
  P('akismet', 'Akismet Anti-spam', '5.3.5'),
  P('wordpress-seo', 'Yoast SEO', '24.1'),
  P('contact-form-7', 'Contact Form 7', '6.0.1'),
  P('wp-mail-smtp', 'WP Mail SMTP', '4.2.0'),
  P('wordfence', 'Wordfence Security', '8.0.1'),
  P('updraftplus', 'UpdraftPlus', '1.24.11'),
];
const THEMES = [P('astra', 'Astra', '4.8.7'), P('twentytwentyfive', 'Twenty Twenty-Five', '1.0', false), P('twentytwentyfour', 'Twenty Twenty-Four', '1.3', false)];

const iso = (now: Date, hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3600_000).toISOString();
const day = (now: Date, days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);

/** Profil je Instanzname; unbekannte Namen erhalten ein ruhiges Standardprofil. null = noch nie abgefragt. */
export function simulatedWpStatus(name: string, now: Date): WpSiteStatus | null {
  const base: WpSiteStatus = {
    checkedAt: iso(now, 0.4),
    wpVersion: '6.9',
    wpUpdate: null,
    phpVersion: '8.3.14',
    dbVersion: 'MariaDB 10.11.10',
    plugins: BASE_PLUGINS,
    themes: THEMES,
    phpErrors24h: 0,
    phpFatal24h: 0,
    recentErrors: [],
    sslValidUntil: day(now, 71),
    httpStatus: 200,
    responseMs: 182,
    lastBackupAt: iso(now, 9),
    debugDisplay: false,
    autoUpdates: true,
    adminUsers: 2,
    diskBytes: 1_240_000_000,
  };
  switch (name) {
    case 'Bergwerk Shop':
      return {
        ...base,
        wpVersion: '6.8.3',
        wpUpdate: '6.9',
        phpVersion: '8.2.27',
        plugins: [
          ...BASE_PLUGINS.map((p) => (p.slug === 'wordpress-seo' ? { ...p, version: '23.9', updateVersion: '24.1' } : p)),
          P('woocommerce', 'WooCommerce', '9.4.3', true, '9.5.1'),
          P('woocommerce-payments', 'WooPayments', '8.6.1', true, '8.7.0'),
          P('mailchimp-for-wp', 'MC4WP', '4.9.19', false),
          P('hello-dolly', 'Hello Dolly', '1.7.2', false),
          P('classic-editor', 'Classic Editor', '1.6.5', false),
        ],
        themes: [P('storefront', 'Storefront', '4.6.0', true, '4.6.1'), ...THEMES.map((t) => ({ ...t, active: false }))],
        phpErrors24h: 37,
        phpFatal24h: 0,
        recentErrors: [
          { at: iso(now, 0.8), level: 'warning', message: 'Undefined array key "billing_country"', source: 'wp-content/plugins/woocommerce-payments/includes/class-wc-payments.php:1182' },
          { at: iso(now, 2.5), level: 'deprecated', message: 'Creation of dynamic property WC_Gateway::$supports is deprecated', source: 'wp-content/plugins/woocommerce/includes/abstracts/abstract-wc-payment-gateway.php:47' },
          { at: iso(now, 6), level: 'notice', message: 'Function _load_textdomain_just_in_time was called incorrectly', source: 'wp-includes/functions.php:6114' },
        ],
        responseMs: 640,
        adminUsers: 4,
        diskBytes: 6_820_000_000,
      };
    case 'Website Staging':
      return {
        ...base,
        wpVersion: '6.6.2',
        wpUpdate: '6.9',
        phpVersion: '7.4.33',
        dbVersion: 'MySQL 5.7.44',
        plugins: BASE_PLUGINS.map((p, i) => ({ ...p, updateVersion: i % 2 ? `${p.version.split('.')[0]}.9` : null })),
        phpErrors24h: 214,
        phpFatal24h: 3,
        recentErrors: [
          { at: iso(now, 0.2), level: 'fatal', message: 'Uncaught Error: Call to undefined function str_contains()', source: 'wp-content/themes/astra/inc/core/class-astra-theme-options.php:312' },
          { at: iso(now, 1.1), level: 'fatal', message: 'Allowed memory size of 134217728 bytes exhausted', source: 'wp-includes/class-wpdb.php:2351' },
          { at: iso(now, 4), level: 'warning', message: 'Cannot modify header information - headers already sent', source: 'wp-includes/pluggable.php:1450' },
        ],
        sslValidUntil: day(now, 9),
        httpStatus: 500,
        responseMs: 2410,
        lastBackupAt: iso(now, 24 * 6),
        debugDisplay: true,
        autoUpdates: false,
        adminUsers: 5,
        diskBytes: 2_310_000_000,
      };
    case 'Projektseite':
      return null;
    case 'Kundenbereich':
      return { ...base, plugins: [...BASE_PLUGINS, P('members', 'Members', '3.2.10', true, '3.2.11')], phpErrors24h: 2, recentErrors: [{ at: iso(now, 5), level: 'notice', message: 'Undefined index: redirect_to', source: 'wp-content/plugins/members/inc/functions-content-permissions.php:88' }], diskBytes: 860_000_000 };
    default:
      return base;
  }
}
