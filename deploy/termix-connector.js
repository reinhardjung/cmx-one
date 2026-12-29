// CMX One – Termix einrichten (läuft im Termix-Container über deploy/cmx.sh termix-setup; Geheimnisse nur über stdin).
// Abgeleitet von termix_connector.js der Altversion. Modi: „probe“ (Notfall-Administrator vorhanden?) und „setup“
// (Administrator bei Bedarf anlegen, Connector-Benutzer ohne Adminrechte, Plugin-Bindung, Freigaben, Aktivierung).
let input = '';
process.stdin.on('data', (part) => (input += part));
process.stdin.on('end', async () => {
  let cookie = '';
  let phase = 'start';
  const base = 'http://localhost:8080';
  async function call(path, method = 'GET', data, timeout = 15000) {
    return fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      signal: AbortSignal.timeout(timeout),
    });
  }
  async function api(path, method = 'GET', data, timeout) {
    const response = await call(path, method, data, timeout);
    if (!response.ok) throw Error(phase + ': HTTP ' + response.status);
    const cookies = response.headers.getSetCookie();
    if (cookies.length) cookie = cookies.map((value) => value.split(';')[0]).join('; ');
    return response.json();
  }
  const login = async (username, password) => {
    const r = await call('/users/auth/password/verify', 'POST', { username, password });
    const cookies = r.headers.getSetCookie();
    if (r.ok && cookies.length) cookie = cookies.map((value) => value.split(';')[0]).join('; ');
    return r.ok && cookies.length > 0;
  };
  // Termix fragt den ersten Administrator einmal, welche Plugins er will, und wählt das CMX-Plugin dabei nicht vor
  // (29.12.2026, cloudmeister.one: nach „Bestätigen“ war es aus). CMX One beantwortet die Frage selbst, ohne etwas zu
  // ändern: Jedes Plugin bleibt, wie es ist. true = die Frage stand noch offen.
  const settlePicker = async () => {
    const r = await call('/plugins/onboarding');
    if (r.status === 404) return false; // ältere Termix-Version ohne diese Frage
    if (!r.ok) throw Error('Plugin-Auswahl: HTTP ' + r.status);
    if ((await r.json()).pending !== true) return false;
    await api('/plugins/onboarding/apply', 'POST', { choices: {} });
    return true;
  };
  try {
    const config = JSON.parse(input);
    if (config.mode === 'probe') {
      process.stdout.write(JSON.stringify({ admin: await login('cmx-admin', config.admin_password) }));
      return;
    }
    if (config.mode === 'verify') {
      // nach dem letzten Neustart: Plugin wirklich aktiv (Abhängigkeiten erfüllt)?
      phase = 'verify';
      if (!(await login('cmx-admin', config.admin_password))) throw Error('administrator login');
      // Termix meldet sich gesund, bevor es die Plugins gestartet hat (ab 26.12 je eigener Prozess, „loaded“ →
      // „activating“ → „active“): bis 2 Minuten warten, nur bei failed/blocked sofort abbrechen
      let plugins = [];
      const state = (id) => plugins.find((x) => x.id === id)?.state;
      for (let i = 0; i < 60; i++) {
        plugins = await api('/plugins');
        const pending = ['cmx-one', ...(config.sso === true ? ['sso'] : [])].filter((id) => ['loaded', 'activating'].includes(state(id)));
        if (!pending.length) break;
        await new Promise((r) => setTimeout(r, 2000));
      }
      const p = plugins.filter((x) => x.id === 'cmx-one');
      if (p.length !== 1 || p[0].state !== 'active') throw Error('CMX-Plugin nach dem Neustart nicht aktiv: ' + String(p[0]?.lastError || p[0]?.state || 'fehlt').slice(0, 160));
      if (config.sso === true && state('sso') !== 'active') throw Error('SSO-Plugin nach dem Neustart nicht aktiv');
      // Standard-Theme aller Benutzer: „CMX Blau“ aus dem CMX-Plugin (jeder kann es in den Einstellungen ändern)
      try { await api('/user-preferences/look/defaults', 'PUT', { theme: 'cmx-blau' }); } catch { /* ältere Termix-Version ohne Themes */ }
      process.stdout.write(JSON.stringify({ active: true }));
      return;
    }
    if (config.mode === 'ensure') {
      // cmx.sh termix_plugin_ensure (nach up/Update und alle 5 Minuten bei Bedarf): Plugin-Auswahl erledigen und das
      // CMX-Plugin wieder einschalten, wenn es aus ist. Version, Rechte und Konten bleiben unberührt.
      phase = 'ensure';
      if (!(await login('cmx-admin', config.admin_password))) throw Error('administrator login');
      const settled = await settlePicker();
      const read = async () => (await api('/plugins')).find((x) => x.id === 'cmx-one');
      // startet Termix gerade, läuft das Plugin von selbst an: bis 1 Minute warten statt einzugreifen
      const wait = async () => {
        let p = await read();
        for (let i = 0; i < 30 && ['loaded', 'activating'].includes(p?.state); i++) {
          await new Promise((r) => setTimeout(r, 2000));
          p = await read();
        }
        return p;
      };
      let p = await wait();
      if (!p) throw Error('CMX-Plugin fehlt in Termix (deploy/cmx.sh termix-setup)');
      const enabled = p.state !== 'active';
      if (enabled) {
        phase = 'ensure_activation';
        await api('/plugins/cmx-one/state', 'PATCH', { enabled: true }, 60000);
        p = await wait();
        if (p?.state !== 'active') throw Error('CMX-Plugin lässt sich nicht einschalten: ' + String(p?.lastError || p?.state || 'fehlt').slice(0, 160));
      }
      process.stdout.write(JSON.stringify({ settled, enabled }));
      return;
    }
    if (config.mode === 'plugin') {
      // nach einem CMX-Update mit neuer Plugin-Version (cmx.sh termix_plugin_sync): mitgelieferte Version übernehmen,
      // neue Rechte freigeben, aktivieren. Konten, Bindung und Schlüssel bleiben unberührt.
      phase = 'plugin_update';
      if (!(await login('cmx-admin', config.admin_password))) throw Error('administrator login');
      const reviewed = config.plugin_manifest;
      if (reviewed?.id !== 'cmx-one' || typeof reviewed.version !== 'string' || !Array.isArray(reviewed.capabilities)) throw Error('Plugin-Manifest fehlt');
      let p = (await api('/plugins')).filter((x) => x.id === 'cmx-one');
      if (p.length !== 1 || p[0].source !== 'bundled') throw Error('CMX-Plugin fehlt in Termix (deploy/cmx.sh termix-setup)');
      if (p[0].version !== reviewed.version) {
        await api('/plugins/cmx-one/restore-bundled', 'POST', {});
        p = (await api('/plugins')).filter((x) => x.id === 'cmx-one');
      }
      if (p.length !== 1 || p[0].version !== reviewed.version || JSON.stringify([...p[0].capabilities].sort()) !== JSON.stringify([...reviewed.capabilities].sort()))
        throw Error('CMX-Plugin in Termix weicht ab (Termix hat ' + String(p[0]?.version) + ')');
      for (const capability of reviewed.capabilities) if (!p[0].grantedCapabilities.includes(capability)) await api('/plugins/cmx-one/grants', 'POST', { capability });
      if (p[0].state !== 'active') await api('/plugins/cmx-one/state', 'PATCH', { enabled: true });
      process.stdout.write(JSON.stringify({ version: reviewed.version }));
      return;
    }
    phase = 'administrator';
    if (!(await login('cmx-admin', config.admin_password))) {
      // nur während der Ersteinrichtung möglich (ALLOW_REGISTRATION kurzzeitig an); der erste Benutzer wird Administrator
      const created = await call('/users/create', 'POST', { username: 'cmx-admin', password: config.admin_password });
      if (!created.ok) throw Error('administrator: HTTP ' + created.status);
      if (!(await login('cmx-admin', config.admin_password))) throw Error('administrator login');
    }
    const admins = (await api('/users/list')).users.filter((u) => u.username === 'cmx-admin');
    if (admins.length !== 1 || admins[0].is_admin !== true) throw Error('cmx-admin ist kein Termix-Administrator');
    phase = 'roles';
    const roles = (await api('/rbac/roles')).roles.filter((role) => role.name === 'admin' && role.isSystem);
    if (roles.length !== 1) throw Error('Termix-Administratorrolle nicht eindeutig');
    phase = 'connector';
    let users = (await api('/users/list')).users.filter((u) => u.username === 'cmx-connector');
    if (!users.length) {
      if (config.user_id) throw Error('bestehender Connector-Benutzer fehlt');
      await api('/users/admin-create', 'POST', { username: 'cmx-connector', password: config.password });
      users = (await api('/users/list')).users.filter((u) => u.username === 'cmx-connector');
    }
    if (users.length !== 1 || users[0].is_admin || !users[0].userId || (config.user_id && users[0].userId !== config.user_id)) throw Error('Connector-Benutzer weicht ab; unverändert belassen');
    phase = 'plugin_binding';
    const fs = require('node:fs');
    const path = require('node:path');
    const data = process.env.DATA_DIR || '/app/data';
    const owner = fs.statSync(path.join(data, 'db.sqlite.encrypted'));
    const parent = path.join(data, 'plugin-data');
    if (!fs.existsSync(parent)) {
      fs.mkdirSync(parent, { mode: 0o755 });
      fs.chownSync(parent, owner.uid, owner.gid);
    }
    if (fs.lstatSync(parent).isSymbolicLink()) throw Error('Plugin-Datenpfad ist ein Link');
    const directory = path.join(parent, 'cmx-one');
    // Ab Termix 26.12 (Plugin-API 2) läuft das Plugin als eigener Benutzer (uid 61000–61999): Termix übergibt ihm den
    // Ordner (Gruppe = Termix, Modus 2770) und die Dateien darin. Vorher gehört alles Termix selbst (Modus 700).
    const pluginUser = (uid) => uid >= 61000 && uid <= 61999;
    const fileOwner = { uid: owner.uid, gid: owner.gid };
    if (fs.existsSync(directory)) {
      const stat = fs.lstatSync(directory);
      const legacy = stat.uid === owner.uid && !(stat.mode & 0o077);
      const sandboxed = pluginUser(stat.uid) && stat.gid === owner.gid && !(stat.mode & 0o007);
      if (stat.isSymbolicLink() || !stat.isDirectory() || !(legacy || sandboxed)) throw Error('Plugin-Datenordner unerwartet');
      if (sandboxed) Object.assign(fileOwner, { uid: stat.uid, gid: stat.gid });
    } else {
      fs.mkdirSync(directory, { mode: 0o700 });
      fs.chownSync(directory, owner.uid, owner.gid);
    }
    const file = path.join(directory, 'connector.json');
    const binding = { user_id: users[0].userId, installation: config.installation, dashboard: config.dashboard };
    if (typeof binding.installation !== 'string' || !binding.installation || !/^https:\/\//.test(binding.dashboard || '')) throw Error('Plugin-Bindung ungültig');
    if (fs.existsSync(file)) {
      const stat = fs.lstatSync(file);
      // von Termix übergeben: Eigentümer Plugin-Benutzer, Termix-Gruppe darf lesen/schreiben (660)
      const mode = stat.mode & 0o777;
      if (stat.isSymbolicLink() || !((stat.uid === owner.uid && mode === 0o600) || (pluginUser(stat.uid) && stat.uid === fileOwner.uid && (mode === 0o600 || mode === 0o660)))) throw Error('Plugin-Bindung unerwartet');
      const previous = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (previous.user_id !== binding.user_id || previous.installation !== binding.installation) throw Error('Plugin-Bindung gehört zu einer anderen Installation');
    }
    const tmp = file + '.tmp';
    fs.rmSync(tmp, { force: true });
    fs.writeFileSync(tmp, JSON.stringify(binding) + '\n', { flag: 'wx', mode: 0o600 });
    fs.chownSync(tmp, fileOwner.uid, fileOwner.gid);
    fs.renameSync(tmp, file);
    phase = 'plugin';
    const reviewed = config.plugin_manifest;
    if (reviewed?.id !== 'cmx-one' || typeof reviewed.version !== 'string' || !Array.isArray(reviewed.capabilities)) throw Error('Plugin-Manifest fehlt');
    let plugins = (await api('/plugins')).filter((p) => p.id === 'cmx-one');
    if (plugins.length === 1 && plugins[0].source === 'bundled' && plugins[0].version !== reviewed.version) {
      await api('/plugins/cmx-one/restore-bundled', 'POST', {});
      plugins = (await api('/plugins')).filter((p) => p.id === 'cmx-one');
    }
    if (plugins.length !== 1 || plugins[0].source !== 'bundled' || plugins[0].version !== reviewed.version || JSON.stringify([...plugins[0].capabilities].sort()) !== JSON.stringify([...reviewed.capabilities].sort()))
      throw Error('CMX-Plugin in Termix weicht ab');
    phase = 'plugin_grants';
    for (const capability of reviewed.capabilities) if (!plugins[0].grantedCapabilities.includes(capability)) await api('/plugins/cmx-one/grants', 'POST', { capability });
    phase = 'plugin_activation';
    if (plugins[0].state !== 'active') await api('/plugins/cmx-one/state', 'PATCH', { enabled: true });
    plugins = (await api('/plugins')).filter((p) => p.id === 'cmx-one');
    if (plugins.length !== 1 || plugins[0].state !== 'active') throw Error('CMX-Plugin nicht aktiv: ' + String(plugins[0]?.lastError || plugins[0]?.state || 'fehlt').slice(0, 160));
    // nicht entscheidend für die Einrichtung: termix_plugin_ensure holt es sonst nach
    await settlePicker().catch(() => undefined);
    // Anmeldung über Pocket ID: Termix schaltet „sso“ nur bei der Erstinbetriebnahme mit OIDC ein – hier nachholen
    if (config.sso === true) {
      phase = 'sso';
      let sso = (await api('/plugins')).filter((p) => p.id === 'sso');
      if (sso.length !== 1 || sso[0].source !== 'bundled') throw Error('SSO-Plugin fehlt');
      for (const capability of sso[0].capabilities) if (!sso[0].grantedCapabilities.includes(capability)) await api('/plugins/sso/grants', 'POST', { capability });
      if (sso[0].state !== 'active') await api('/plugins/sso/state', 'PATCH', { enabled: true });
      sso = (await api('/plugins')).filter((p) => p.id === 'sso');
      if (sso[0]?.state !== 'active') throw Error('SSO-Plugin nicht aktiv: ' + String(sso[0]?.lastError || sso[0]?.state).slice(0, 160));
    }
    phase = 'connector_login';
    await api('/users/logout', 'POST', {});
    cookie = '';
    // Anmeldung beweist das Passwort und entsperrt die Daten des Connectors nach einem Neustart
    if (!(await login('cmx-connector', config.password))) throw Error('Connector-Anmeldung fehlgeschlagen');
    if (!Array.isArray(await api('/host/db/host'))) throw Error('Connector kann keine Server verwalten');
    // 7.3 CMX-Zugang: eigener SSH-Schlüssel des Connectors (privater Teil nur in Termix, verschlüsselt)
    phase = 'credential';
    const NAME = 'CMX One (Server-Zugang)';
    // Termix liefert eigene (zuerst) und geteilte Zugänge ohne Besitzerfeld: Erkennung über den festen Namen
    let creds = (await api('/credentials')).filter((c) => c.name === NAME);
    if (creds.length > 1) throw Error('CMX-Zugang in Termix nicht eindeutig: überzählige Einträge „' + NAME + '“ des Connectors löschen');
    let created = false;
    if (!creds.length) {
      if (typeof config.ssh_private_key !== 'string' || !config.ssh_private_key.includes('PRIVATE KEY')) throw Error('CMX-Schlüssel fehlt');
      creds = [await api('/credentials', 'POST', { name: NAME, description: 'Von deploy/cmx.sh termix-setup angelegt – nur für CMX One (Serveraufträge, Prüfungen).', authType: 'key', username: 'cmx', key: config.ssh_private_key })];
      created = true;
    }
    if (!Number.isSafeInteger(creds[0]?.id)) throw Error('CMX-Zugang ohne ID');
    // öffentlicher Schlüssel immer aus Termix (Quelle der Wahrheit), nie aus einer lokalen Kopie
    const publicKey = String(creds[0].publicKey || '').trim().split(/\s+/).slice(0, 2).join(' ');
    if (!/^ssh-ed25519 [A-Za-z0-9+/]+={0,2}$/.test(publicKey)) throw Error('CMX-Zugang ohne öffentlichen ed25519-Schlüssel');
    process.stdout.write(JSON.stringify({ user_id: users[0].userId, share_role_id: roles[0].id, credential_id: creds[0].id, credential_created: created, public_key: publicKey }));
  } catch (error) {
    process.stderr.write('Termix-Einrichtung fehlgeschlagen (' + String(error?.message || phase).slice(0, 200) + '); bestehende Konten bleiben erhalten.\n');
    process.exitCode = 1;
  } finally {
    if (cookie) await call('/users/logout', 'POST', {}).catch(() => undefined);
  }
});
