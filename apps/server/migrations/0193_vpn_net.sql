-- Regel 181 (31.12.2026): In welchem VPN gilt server_hosting.vpn_ip? NULL = eigenes NetBird dieser Installation, sonst die
-- Adresse des gemeinsamen VPN-Servers. Nach einem Wechsel verbindet sich CMX One bis zum Aufnehmen wieder öffentlich.
ALTER TABLE server_hosting ADD COLUMN vpn_net text CHECK (vpn_net IS NULL OR vpn_net ~ '^https://[a-z0-9.-]{4,253}$');
