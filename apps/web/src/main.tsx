import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { showSiteLogoInTab } from './shell/favicon';
import { installEscClear, installNumberSelect } from '@cmx/core';

// Escape leert Felder mit Vorschlagsliste (15.12.2026)
installEscClear();
installNumberSelect();

const root = createRoot(document.getElementById('root')!);
// Anzeige-Seite der Bildschirme (Pi/TV, ohne Anmeldung): eigener, schlanker Teil statt der App
if (/^\/display\/?$/.test(window.location.pathname)) {
  void import('./display/DisplayApp').then(({ DisplayApp }) =>
    root.render(
      <StrictMode>
        <DisplayApp />
      </StrictMode>,
    ),
  );
} else if (/^shop\./.test(window.location.hostname) || /^\/shop\/?$/.test(window.location.pathname)) {
  // Online-Shop (20.12.2026): shop.<Domain> zeigt das Schaufenster (lokal unter /shop), ohne CMX-Anmeldung
  void import('./shop/ShopApp').then(({ ShopApp }) =>
    root.render(
      <StrictMode>
        <ShopApp />
      </StrictMode>,
    ),
  );
} else if (/^help\./.test(window.location.hostname) || /^\/help(?:\/[0-9a-f-]{36})?\/?$/i.test(window.location.pathname)) {
  // Hilfeseite (20.12.2026): help.<Domain> zeigt die Anleitungen aus „Wissen“ (lokal unter /help), ohne Anmeldung
  void import('./help/HelpApp').then(({ HelpApp }) =>
    root.render(
      <StrictMode>
        <HelpApp />
      </StrictMode>,
    ),
  );
} else {
  showSiteLogoInTab();
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
