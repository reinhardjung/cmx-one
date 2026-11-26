# Technologie und Machbarkeit

Verbindlich vorgegeben: React 19, HeroUI 3, Vite 7, PostgreSQL, Ubuntu 24.04 LTS, SSH-Bootstrap, Ollama und Qwen. Docker, Compose, Caddy und NetBird sind Infrastruktur-/Integrationsanforderungen späterer Phasen.

**Lokal belegter Kompatibilitätsindikator, keine vollständige Abnahme:** bisheriges UI-Manifest enthält React 19.2.0 und HeroUI 3.0.0; die Portalvorschau enthält React 19.2.0, HeroUI 3.0.0 und Vite ^7. Das Core-Manifest akzeptiert React >=18 <20 und HeroUI >=2 <4 als Peer-Bereiche. Die Vorschau nennt Node ^20.19.0 oder >=22.12.0. Daraus folgt keine vollständige Browser-, Betriebs-, Sicherheits- oder Lizenzkompatibilität.

Phase 0 muss Peerauflösung, Lockfiles, unterstützte Node-Version, Browser, HeroUI-Komponenten, Lizenz und ein isoliertes Minimalbeispiel tatsächlich prüfen. Bei Konflikten nichts eigenmächtig austauschen, sondern Entscheidung dokumentieren.
