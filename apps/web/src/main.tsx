import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { installEscClear } from '@cmx/core';

// Escape leert Felder mit Vorschlagsliste (15.12.2026)
installEscClear();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
