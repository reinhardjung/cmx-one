-- Altversion: Artikelbeschreibung als formatierter Text (bereinigtes HTML); bisheriger Klartext wird übernommen
UPDATE article
SET description = '<p>' || replace(replace(replace(replace(description, '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), E'\n', '<br>') || '</p>'
WHERE description <> '' AND description !~* '<(p|br|strong|em|ul|ol|li|a|blockquote|pre|code)[ >/]';
