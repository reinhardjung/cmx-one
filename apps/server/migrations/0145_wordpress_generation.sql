-- WordPress-Websites mit Claude (Reiny 23.12.2026): eigenes Repo mit Theme und Seiten, wie bei Astro in „website“.
ALTER TABLE website ADD COLUMN kind text NOT NULL DEFAULT 'astro' CHECK (kind IN ('astro', 'wordpress'));
-- in WP-Admin geänderte Seiten nur auf ausdrücklichen Wunsch ersetzen
ALTER TABLE website_deploy ADD COLUMN overwrite_pages boolean NOT NULL DEFAULT false;
ALTER TABLE site_generation ADD COLUMN overwrite_pages boolean NOT NULL DEFAULT false;
