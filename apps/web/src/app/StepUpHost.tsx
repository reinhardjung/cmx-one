import { Button, Dialog, KeyRound } from '@cmx/core';
import { useState, useSyncExternalStore } from 'react';
import { stepUpStore } from './step-up';

/** Dialog „Mit Passkey bestätigen“ (Regel 182), einmal für die ganze App */
export function StepUpHost() {
  const request = useSyncExternalStore(stepUpStore.subscribe, stepUpStore.get);
  const [blocked, setBlocked] = useState(false);
  if (!request) return null;
  const cancel = () => {
    setBlocked(false);
    request.cancel();
  };
  return (
    <Dialog
      open
      onClose={cancel}
      title="Mit Passkey bestätigen"
      size="sm"
      testId="step-up"
      footer={
        <>
          <Button variant="ghost" onPress={cancel} data-testid="step-up-cancel">
            Abbrechen
          </Button>
          <Button variant="primary" icon={KeyRound} onPress={() => setBlocked(!request.open())} data-testid="step-up-confirm">
            Bestätigen
          </Button>
        </>
      }
    >
      <p className="text-sm">Diese Aktion ist besonders geschützt. Danach geht es hier automatisch weiter, deine Eingaben bleiben erhalten. Die Bestätigung gilt 10 Minuten.</p>
      {blocked ? (
        <p role="alert" className="mt-3 text-sm text-[var(--danger)]">
          Der Browser hat das Fenster blockiert. Bitte Pop-ups für CMX One erlauben und nochmals bestätigen.
        </p>
      ) : null}
    </Dialog>
  );
}
