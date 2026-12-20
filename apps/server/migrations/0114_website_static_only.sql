-- Astro-Websites sind immer statisch (Entscheid Reiny 20.12.2026): Die Art „mit Server“ (rootless Podman, Port,
-- Laufzeit-Variablen und -Geheimnisse) ist gestrichen. Auf dem Testserver gab es keine solche Website.
DROP TABLE website_env;
DROP TABLE website_secret;
ALTER TABLE website DROP COLUMN site_type, DROP COLUMN port;
