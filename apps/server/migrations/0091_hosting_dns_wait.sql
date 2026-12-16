-- DNS-Prüfung vor Zertifikat und Instanz: Lauf endete mit „Wartet auf DNS“ (CMX zeigt „Erneut prüfen“)
ALTER TABLE hosting_run ADD COLUMN waiting_dns boolean NOT NULL DEFAULT false;
