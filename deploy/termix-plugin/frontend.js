// CMX One – Termix-Plugin (Frontend). Abgeleitet vom CMX-Server-Plugin der Altversion (AGPL-3.0-only).
// Nur aktiv bei Aufrufen aus CMX One (#cmx-server). „Schliessen“ führt zurück zu CMX One; Snippets laufen nur mit dem
// einmaligen Token aus CMX in der hier neu verbundenen Sitzung.
import { createElement, useEffect, useRef, useState } from 'react';
import { FullScreenAppWrapper, ConnectionScreen, PluginComponent } from '@termix-ssh/plugin-sdk/ui';

let dashboard = null;
const back = () => {
  if (window.parent !== window) return;
  if (dashboard) window.location.assign(dashboard);
  else window.close();
};
const LABELS = {
  prepared: 'Freigabe wird übernommen …',
  running: 'Snippet läuft. Das Terminal bleibt interaktiv.',
  succeeded: 'Snippet erfolgreich beendet. Du kannst weiterarbeiten.',
  failed: 'Snippet mit Fehler beendet. Details stehen im Terminal.',
  unknown: 'Ergebnis nicht bestätigt (Verbindung getrennt). Kein automatischer Neustart.',
  expired: 'Freigabe abgelaufen. Bitte in CMX One erneut starten.',
};

function ExecutionTerminal({ hostId, params, app }) {
  const [sessionId, setSessionId] = useState(null);
  const [status, setStatus] = useState('Verbindung wird aufgebaut …');
  const claim = useRef(null);
  const executionId = params.get('execution');
  const token = params.get('launch');
  useEffect(() => {
    if (!sessionId) return;
    let disposed = false;
    let timer;
    const request = async (operation, body) => (await app.api.post('/executions/' + operation, body)).data;
    const poll = async () => {
      try {
        const result = await request('progress', { id: executionId });
        if (disposed) return;
        setStatus(LABELS[result.state] || 'Ausführung wird vorbereitet …');
        if (!['succeeded', 'failed', 'unknown', 'expired'].includes(result.state)) timer = setTimeout(poll, 700);
      } catch {
        if (!disposed) {
          setStatus('Verbindung zum Ausführungsdienst unterbrochen. Status wird erneut geprüft …');
          timer = setTimeout(poll, 2000);
        }
      }
    };
    // Token nur einmal einlösen und sofort aus der Adresse entfernen
    if (!claim.current) claim.current = request('claim', { id: executionId, token, session_id: sessionId });
    void claim.current
      .then(() => {
        const clean = new URL(window.location.href);
        clean.hash = 'cmx-server';
        window.history.replaceState(null, '', clean.href);
        if (!disposed) void poll();
      })
      .catch(() => {
        if (!disposed) setStatus('Freigabe konnte nicht übernommen werden. Bitte in CMX One erneut starten.');
      });
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [sessionId]);
  return createElement(
    'div',
    { style: { height: '100%', display: 'flex', flexDirection: 'column' } },
    createElement('p', { role: 'status', 'data-cmx-execution': executionId, style: { padding: '8px 16px', flex: '0 0 auto' } }, status),
    createElement(
      'div',
      { style: { flex: '1 1 auto', minHeight: 0 } },
      createElement(FullScreenAppWrapper, { hostId }, (hostConfig, phase) => {
        if (phase === 'loading') return createElement(ConnectionScreen, { status: 'connecting', message: 'Server wird geladen …' });
        if (!hostConfig) return createElement(ConnectionScreen, { status: 'error', unavailable: { title: 'Server nicht verfügbar' } });
        return createElement(PluginComponent, {
          id: 'terminal.view',
          hostConfig,
          onSessionReady: setSessionId,
          isVisible: true,
          title: hostConfig.name || hostConfig.ip,
          showTitle: false,
          splitScreen: false,
          onClose: back,
        });
      }),
    ),
  );
}

export function activate(app) {
  const url = new URL(window.location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  if (!fragment.has('cmx-server') || !/^[1-9]\d*$/.test(url.searchParams.get('hostId') || '')) return;
  // Rücksprungadresse aus der Plugin-Bindung (deploy/cmx.sh termix-setup)
  void app.api.get('/config').then((r) => {
    if (typeof r?.data?.dashboard === 'string' && /^https:\/\//.test(r.data.dashboard)) dashboard = r.data.dashboard;
  }, () => undefined);
  if (url.searchParams.get('view') === 'cmx-server-terminal') {
    if (/^[a-f0-9]{32}$/.test(fragment.get('execution') || '') && /^[a-f0-9]{64}$/.test(fragment.get('launch') || ''))
      app.registerTab('cmx-server-terminal', () => null, { standalone: ({ hostId }) => createElement(ExecutionTerminal, { hostId, params: fragment, app }), inLayouts: false });
    return;
  }
  if (url.searchParams.get('view') !== 'terminal') return;
  // „Schliessen“ im Verbindungsbildschirm von Termix (sprachunabhängig) führt zurück zu CMX One
  const close = (event) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (!button || button.disabled || !button.querySelector('svg.lucide-x') || !button.closest('[role="status"][data-status="disconnected"], [role="status"][data-status="error"], [role="status"][data-status="unavailable"]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    back();
  };
  document.addEventListener('click', close, true);
  app.onDispose(() => document.removeEventListener('click', close, true));
}
