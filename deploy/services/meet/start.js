'use strict';
// Start von MiroTalk für CMX: Aufnahmen (Meeting-Transkript) darf nur der Gastgeber starten und stoppen.
// HOST_ONLY_RECORDING blendet bei MiroTalk nur den Schalter dafür ein; ob die Regel gilt, bestimmt sonst der Browser
// des Gastgebers (Standard: aus) – dann könnte jeder Gast aufnehmen. Hier gilt sie auf dem Server für jeden Raum immer.
// Prüfung am echten MiroTalk: scripts/check-meet-protection.mjs
const Room = require('/src/app/src/Room');

Object.defineProperty(Room.prototype, '_hostOnlyRecording', { get: () => true, set: () => undefined });
// „aus“ vom Browser des Gastgebers nicht an die Gäste weitergeben (sonst erscheint dort der Knopf wieder)
const { broadCast } = Room.prototype;
Room.prototype.broadCast = function (socketId, action, data) {
  if (action === 'roomAction' && data === 'hostOnlyRecordingOff') return undefined;
  return broadCast.call(this, socketId, action, data);
};

require('/src/app/src/Server.js');
