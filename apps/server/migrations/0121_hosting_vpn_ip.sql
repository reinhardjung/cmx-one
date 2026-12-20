-- NetBird (VPN, Reiny 20.12.2026, Regel 96): Hosting-Server treten beim Vorbereiten dem NetBird-Netz von CMX bei. CMX
-- (Termix) verbindet sich danach über die NetBird-IP, öffentliches SSH ist zu. Nur Adressen aus 100.64.0.0/10.
ALTER TABLE server_hosting ADD COLUMN vpn_ip inet CHECK (vpn_ip IS NULL OR (family(vpn_ip) = 4 AND vpn_ip << '100.64.0.0/10'::inet));
