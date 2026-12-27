/**
 * WordPress nie uninstalliert im Netz (Reiny 23.12.2026): Früher ging die Caddy-Site nach dem Anlegen online, bevor
 * WordPress installiert war; wer die Installationsseite zuerst aufrief, konnte die Website übernehmen. Hier laufen die
 * echten Skripte cmx-instance und cmx-wp gegen ein nachgestelltes Docker. Bei jedem „caddy reload“ prüft es, ob eine
 * Site auf ein noch nicht installiertes WordPress zeigt, und schreibt jeden Programmaufruf mit (Kennwort darf dort nie stehen).
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const PW = 'Vorab-Kennwort_0123456789abcdef';
const STAGE = 'kunde-ch.test.ch';
const STAGE_CT = 'cmx-wp-kunde_ch_test_ch';
const LIVE_CT = 'cmx-wp-kunde_ch';

const DOCKER = `#!/usr/bin/env bash
S=@S@
printf '%s\\n' "docker $*" >>"$S/argv"
case "$1" in
compose)
  shift; while [ $# -gt 0 ]; do case "$1" in -f) f=$2; shift 2 ;; -p) p=$2; shift 2 ;; *) break ;; esac; done
  [ "$1" = up ] && { d=$(dirname "$f"); mkdir -p "$d/html"; : >"$d/html/wp-config.php"; : >"$S/ct-$p"; }
  exit 0 ;;
inspect) for a; do ct=$a; done; [ -e "$S/ct-$ct" ] && { echo image; exit 0; }; exit 1 ;;
exec)
  shift; while [ $# -gt 0 ]; do case "$1" in -i) shift ;; -u | -w | -e) shift 2 ;; *) break ;; esac; done
  ct=$1; shift
  case "$ct:$*" in
  cmx-caddy:caddy\\ reload*)
    for s in "@R@"/proxy/sites/*.caddy; do
      [ -e "$s" ] || continue
      w=$(sed -n 's/.*php_fastcgi \\(cmx-wp-[a-z0-9_]*\\):9000.*/\\1/p' "$s"); [ -n "$w" ] || continue
      echo "online $w" >>"$S/events"; [ -e "$S/installed-$w" ] || echo "OFFEN $w" >>"$S/events"
    done; exit 0 ;;
  cmx-mariadb:mariadb-dump*) for a; do db=$a; done; [ -e "$S/installed-cmx-wp-\${db#w?_}" ] && echo TABELLEN; exit 0 ;;
  cmx-mariadb:*information_schema*)
    [ -e "$S/dbdown" ] && exit 1
    db=$(sed -n 's/.* \\(w[ps]_[a-z0-9_]*\\).*/\\1/p' <<<"$*"); if [ -e "$S/installed-cmx-wp-\${db#w?_}" ]; then echo 1; else echo 0; fi; exit 0 ;;
  cmx-mariadb:mariadb\\ -uroot*) cat >/dev/null; exit 0 ;;
  cmx-mariadb:*) for a; do db=$a; done; grep -q TABELLEN && : >"$S/installed-cmx-wp-\${db#w?_}"; exit 0 ;;
  cmx-wp-*:wp\\ core\\ is-installed*) [ -e "$S/blip" ] && { rm "$S/blip"; exit 1; }; [ -e "$S/installed-$ct" ]; exit ;;
  cmx-wp-*:wp\\ core\\ install*)
    read -r pw || true
    [ -e "$S/installed-$ct" ] && { echo "WordPress is already installed."; exit 0; }
    [ -e "$S/failinstall" ] && { echo "Error: kaputt $pw"; exit 1; }
    u=$(sed -n 's/.*--admin_user=\\([^ ]*\\).*/\\1/p' <<<"$*")
    printf '%s\\n%s\\n' "$u" "$pw" >"$S/installed-$ct"; echo "install $ct" >>"$S/events"; exit 0 ;;
  cmx-wp-*:wp\\ eval*wp_check_password*) in=$(cat); [ "$in" = "$(cat "$S/installed-$ct" 2>/dev/null)" ] && echo CMX_LOGIN_OK; exit 0 ;;
  cmx-wp-*:wp\\ option\\ get*) exit 1 ;;
  esac
  exit 0 ;;
esac
exit 0
`;

function server() {
  const root = mkdtempSync(join(tmpdir(), 'wp-guard-'));
  const R = join(root, 'cmx');
  const S = join(root, 'state');
  const P = join(root, 'path');
  for (const d of [R, join(R, 'bin'), join(R, 'db'), join(R, 'proxy/sites'), join(R, 'wordpress'), join(R, 'astro'), S, P]) mkdirSync(d, { recursive: true });
  const put = (f: string, c: string) => {
    writeFileSync(f, c);
    chmodSync(f, 0o755);
  };
  put(join(P, 'docker'), DOCKER.replaceAll('@S@', S).replaceAll('@R@', R));
  put(join(P, 'id'), '#!/bin/sh\necho 0\n');
  put(join(P, 'chown'), '#!/bin/sh\nexit 0\n');
  // Besitzer setzen darf nur root; Tests laufen auch ohne
  put(join(P, 'install'), '#!/usr/bin/env bash\na=(); while [ $# -gt 0 ]; do case "$1" in -o|-g) shift 2 ;; *) a+=("$1"); shift ;; esac; done\nexec /usr/bin/install "${a[@]}"\n');
  put(join(P, 'openssl'), "#!/bin/sh\ncat >/dev/null\necho \"issuer=C=US, O=Let's Encrypt, CN=R1\"\n");
  put(join(P, 'curl'), '#!/bin/sh\necho 000\n');
  put(join(P, 'sleep'), '#!/bin/sh\nexit 0\n');
  for (const f of ['cmx-instance', 'cmx-wp']) put(join(R, 'bin', f), readFileSync(join('deploy/hosting', f), 'utf8').replaceAll('/srv/cmx', R));
  put(join(R, 'bin/cmx-backup'), '#!/bin/sh\necho sicherung\n');
  writeFileSync(join(R, 'db/.env'), 'MARIADB_ROOT_PASSWORD=root\n');
  const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
  const run = (bin: 'cmx-instance' | 'cmx-wp', ...args: string[]) => {
    const r = spawnSync('bash', [join(R, 'bin', bin), ...args], { encoding: 'utf8', env: { ...process.env, PATH: `${P}:${process.env.PATH}`, CMX_SERVER_IPV4: '203.0.113.1' } });
    const last = r.stdout.trim().split('\n').at(-1) ?? '';
    return { out: r.stdout + r.stderr, result: JSON.parse(last) as Record<string, unknown> };
  };
  const setup = (extra = '') => {
    const f = join(root, `setup-${Math.random()}`);
    writeFileSync(f, `TITLE_B64=S3VuZGU=\nADMIN_EMAIL=info@test.ch\nADMIN_USER=cmx-1a2b3c4d\nADMIN_PASSWORD=${PW}\nPUBLIC=0\n${extra}`);
    return f;
  };
  return {
    R,
    run,
    setup,
    site: (n: string) => read(join(R, 'proxy/sites', `${n}.caddy`)),
    writeSite: (n: string, c: string) => writeFileSync(join(R, 'proxy/sites', `${n}.caddy`), c),
    events: () => read(join(S, 'events')).trim().split('\n').filter(Boolean),
    argv: () => read(join(S, 'argv')),
    flag: (n: string, c = '') => writeFileSync(join(S, n), c),
    flagOf: (n: string) => read(join(S, n)),
    /** WordPress-Ordner samt Container wie von einer früheren CMX-Version (ohne Installation) */
    old(host: string, stage: boolean) {
      const d = join(R, 'wordpress/kunde.ch', stage ? 'stage' : '');
      mkdirSync(join(d, 'html'), { recursive: true });
      if (stage) writeFileSync(join(R, 'wordpress/kunde.ch/.stage'), `${STAGE}\n`);
      const s = host.replace(/[.-]/g, '_');
      writeFileSync(join(d, '.env'), `WORDPRESS_DB_HOST=cmx-mariadb\nWORDPRESS_DB_NAME=${stage ? 'ws' : 'wp'}_${s}\nWORDPRESS_DB_USER=x\nWORDPRESS_DB_PASSWORD=y\n`);
      writeFileSync(join(d, 'html/wp-config.php'), '');
      writeFileSync(join(S, `ct-cmx-wp-${s}`), '');
      this.writeSite(host, OLD_SITE(host, `cmx-wp-${s}`));
    },
  };
}
const OLD_SITE = (host: string, ct: string) => `${host} {
	tls {
		ca https://acme-v02.api.letsencrypt.org/directory
	}
	import cmx_headers
	root * /srv/wordpress/x/html
	encode zstd gzip
	@blocked path /xmlrpc.php /wp-config.php /.env /wp-content/uploads/*.php
	respond @blocked 403
	php_fastcgi ${ct}:9000 {
		root /var/www/html
	}
}
`;
const create = (s: ReturnType<typeof server>, ...x: string[]) => s.run('cmx-instance', 'create', 'wordpress', 'kunde.ch', '--skip-dns', '--stage', STAGE, ...x);

describe('cmx-instance create wordpress – installieren, bevor die Website online geht', () => {
  it('Temp-Domain: erst installiert, dann veröffentlicht; Benutzer und Kennwort wie vorab hinterlegt, Kennwort in keiner Ausgabe und keinem Aufruf', () => {
    const s = server();
    const r = create(s, '--setup', s.setup());
    expect(r.result).toMatchObject({ ok: true, live: false });
    expect(s.events()).toEqual([`install ${STAGE_CT}`, `online ${STAGE_CT}`]);
    expect(s.flagOf(`installed-${STAGE_CT}`)).toBe(`cmx-1a2b3c4d\n${PW}\n`);
    expect(r.out).toContain('"step":"admin","state":"ok"');
    expect(r.out + s.argv()).not.toContain(PW);
    // Beispielbeitrag und -seite von WordPress sind weg (Regel 143)
    expect(s.argv()).toContain('wp post delete 1 2 --force');
  });
  it('Installation scheitert: keine Site, klarer Fehler ohne Kennwort; Wiederholen klappt', () => {
    const s = server();
    s.flag('failinstall');
    const r = create(s, '--setup', s.setup());
    expect(r.result.ok).toBe(false);
    expect(r.out).not.toContain(PW);
    expect(s.site(STAGE)).toBe('');
    expect(s.events()).toEqual([]);
    spawnSync('rm', [join(s.R, '../state/failinstall')]);
    expect(create(s, '--setup', s.setup()).result.ok).toBe(true);
    expect(s.events()).toEqual([`install ${STAGE_CT}`, `online ${STAGE_CT}`]);
  });
  it('ohne Angaben zur Installation: Abbruch statt offener Installationsseite', () => {
    const s = server();
    expect(create(s).result.ok).toBe(false);
    expect(s.site(STAGE)).toBe('');
    expect(s.events()).toEqual([]);
  });
  it('Wiederholung ändert eine bestehende Installation nicht', () => {
    const s = server();
    create(s, '--setup', s.setup());
    s.flag(`installed-${STAGE_CT}`, 'chefin\nanderes-kennwort\n');
    const r = create(s, '--setup', s.setup());
    expect(r.result).toMatchObject({ ok: true, existing: true });
    expect(s.flagOf(`installed-${STAGE_CT}`)).toBe('chefin\nanderes-kennwort\n');
    expect(s.events().filter((x) => x.startsWith('install'))).toHaveLength(1);
    expect(s.argv().match(/wp post delete/g)).toHaveLength(1); // nie an einer bestehenden Website
    expect(r.out).toContain('"step":"admin","state":"warn"');
    expect(r.out + s.argv()).not.toContain(PW);
  });
  it('Datenbank bei der Prüfung kurz weg: an der bestehenden Website wird nichts gelöscht', () => {
    const s = server();
    create(s, '--setup', s.setup());
    s.flag('blip');
    const r = create(s, '--setup', s.setup());
    expect(r.result.ok).toBe(true);
    expect(s.flagOf('blip')).toBe('');
    expect(s.events().filter((x) => x.startsWith('install'))).toHaveLength(1);
    expect(s.argv().match(/wp core install/g)).toHaveLength(2);
    expect(s.argv().match(/wp post delete/g)).toHaveLength(1);
    expect(r.out).toContain('"step":"admin","state":"warn"');
  });
  it('schon live, Temp-Domain kommt neu dazu: auch sie geht erst installiert online', () => {
    const s = server();
    s.old('kunde.ch', false);
    s.flag(`installed-${LIVE_CT}`, 'chefin\nx\n');
    expect(create(s, '--setup', s.setup()).result).toMatchObject({ ok: true, live: true });
    expect(s.events().filter((x) => x.startsWith('OFFEN'))).toEqual([]);
    expect(s.flagOf(`installed-${LIVE_CT}`)).toBe('chefin\nx\n');
  });
  it('Caddy sperrt Installationsseite und Einrichtung in jeder neuen Site', () => {
    const s = server();
    create(s, '--setup', s.setup());
    expect(s.site(STAGE)).toMatch(/@blocked path .*\/wp-admin\/install\.php\* .*\/wp-admin\/setup-config\.php\*/);
  });
  // ohne file_server antwortet Caddy auf Bilder und Stile mit 200 und leerem Inhalt (24.12.2026)
  it('Caddy liefert Bilder, Stile und Skripte aus (file_server) in jeder neuen Site', () => {
    const s = server();
    create(s, '--setup', s.setup());
    expect(s.site(STAGE)).toMatch(/\n\tfile_server\n\}/);
  });
});

describe('cmx-instance promote wordpress', () => {
  it('erster Livegang: Live geht erst mit übernommener Datenbank online', () => {
    const s = server();
    create(s, '--setup', s.setup());
    const r = s.run('cmx-instance', 'promote', 'wordpress', 'kunde.ch');
    // DNS-Prüfung ist hier nicht nachgestellt
    expect(r.result.ok).toBe(false);
    writeFileSync(join(s.R, 'bin/cmx-dns-check'), '#!/bin/sh\necho \'{"status":"ok"}\'\n');
    chmodSync(join(s.R, 'bin/cmx-dns-check'), 0o755);
    expect(s.run('cmx-instance', 'promote', 'wordpress', 'kunde.ch').result).toMatchObject({ ok: true, first: true });
    expect(s.events().filter((x) => x.startsWith('OFFEN'))).toEqual([]);
    expect(s.site('kunde.ch')).toContain('/wp-admin/install.php*');
  });
  it('Stage nicht installiert: nichts wird live', () => {
    const s = server();
    s.old(STAGE, true);
    const r = s.run('cmx-instance', 'promote', 'wordpress', 'kunde.ch');
    expect(r.result).toMatchObject({ ok: false });
    expect(String(r.result.error)).toContain('nicht installiert');
    expect(s.site('kunde.ch')).toBe('');
  });
});

describe('cmx-wp status – bestehende Instanzen', () => {
  it('uninstalliert und offen: Website geschlossen, Zustand meldet es; danach richtet „Auf Server anlegen“ sie ein', () => {
    const s = server();
    s.old(STAGE, true);
    const r = s.run('cmx-wp', 'status', 'kunde.ch');
    expect(r.result.ok).toBe(false);
    expect(String(r.result.error)).toContain('nicht installiert');
    expect(s.site(STAGE)).not.toContain('php_fastcgi');
    expect(s.site(STAGE)).toMatch(new RegExp(`^${STAGE} \\{`));
    expect(s.site(STAGE)).toContain('503');
    expect(s.site(STAGE)).toContain('ca https://acme-v02');
    expect(s.events()).toEqual([]);
    expect(create(s, '--setup', s.setup()).result.ok).toBe(true);
    expect(s.site(STAGE)).toContain('php_fastcgi');
    expect(s.events().filter((x) => x.startsWith('OFFEN'))).toEqual([]);
  });
  it('installiert: Site bleibt, Installationsseite wird nachträglich gesperrt und file_server ergänzt (nur einmal)', () => {
    const s = server();
    s.old(STAGE, true);
    s.flag(`installed-${STAGE_CT}`, 'a\nb\n');
    s.run('cmx-wp', 'status', 'kunde.ch');
    const site = s.site(STAGE);
    expect(site).toBe(
      OLD_SITE(STAGE, STAGE_CT)
        .replace('@blocked path ', '@blocked path /wp-admin/install.php* /wp-admin/setup-config.php* ')
        .replace(/\}\n$/, '\tfile_server\n}\n'),
    );
    s.run('cmx-wp', 'status', 'kunde.ch');
    expect(s.site(STAGE)).toBe(site);
    expect(s.events()).toEqual([`online ${STAGE_CT}`]);
  });
  it('Installationsseite schon gesperrt, file_server fehlt: wird ergänzt (nur einmal)', () => {
    const s = server();
    s.old(STAGE, true);
    s.flag(`installed-${STAGE_CT}`, 'a\nb\n');
    const before = OLD_SITE(STAGE, STAGE_CT).replace('@blocked path ', '@blocked path /wp-admin/install.php* /wp-admin/setup-config.php* ');
    s.writeSite(STAGE, before);
    s.run('cmx-wp', 'status', 'kunde.ch');
    s.run('cmx-wp', 'status', 'kunde.ch');
    expect(s.site(STAGE)).toBe(before.replace(/\}\n$/, '\tfile_server\n}\n'));
    expect(s.events()).toEqual([`online ${STAGE_CT}`]);
  });
  it('Datenbank antwortet nicht: keine laufende Website schliessen', () => {
    const s = server();
    s.old(STAGE, true);
    s.flag('dbdown');
    s.run('cmx-wp', 'status', 'kunde.ch');
    expect(s.site(STAGE)).toContain('php_fastcgi');
    expect(s.site(STAGE)).toContain('/wp-admin/install.php*');
  });
});
