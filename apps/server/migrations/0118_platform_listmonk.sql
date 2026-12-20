-- Newsletter (Listmonk) als verbundener Dienst: Schlüssel fehlte in der erlaubten Liste, der Dienste-Abgleich brach mit platform_service_key_check ab.
ALTER TABLE platform_service DROP CONSTRAINT IF EXISTS platform_service_key_check;
ALTER TABLE platform_service ADD CONSTRAINT platform_service_key_check CHECK (key IN ('cmx-one','pocket-id','termix','ollama','rustdesk','backup','mirotalk','beszel','uptime-kuma','frigate','screentinker','listmonk'));
