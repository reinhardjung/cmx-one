-- Phase 6 (G08): ScreenTinker (Display) erscheint unter Sicherheit → Verbundene Dienste.
ALTER TABLE platform_service DROP CONSTRAINT IF EXISTS platform_service_key_check;
ALTER TABLE platform_service ADD CONSTRAINT platform_service_key_check CHECK (key IN ('cmx-one','pocket-id','termix','ollama','rustdesk','backup','mirotalk','beszel','uptime-kuma','frigate','screentinker'));
