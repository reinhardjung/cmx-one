#!/usr/bin/env bash
# Neue Version veröffentlichen: npm run release <X.Y.Z>
# Prüft Stand und Nummer, setzt die Version in package.json/package-lock.json, committet, taggt vX.Y.Z und
# pusht. Der Tag startet auf GitHub Tests und Bau der Abbilder (.github/workflows/release.yml); Server werden nicht automatisch aktualisiert.
set -euo pipefail
cd "$(dirname "$0")/.."

die() { echo "✗ $*" >&2; exit 1; }

new="${1:-}"; new="${new#v}"
[[ -n "$new" ]] || die "Version angeben, z. B.: npm run release 0.2.0"
[[ "$new" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Ungültige Version '$new' – Format X.Y.Z, z. B. 0.2.0"

cur="$(node -p "require('./package.json').version")"
[[ "$new" != "$cur" ]] || die "Version $new ist bereits gesetzt."
[[ "$(printf '%s\n%s\n' "$cur" "$new" | sort -V | tail -1)" == "$new" ]] || die "Version $new ist kleiner als die aktuelle ($cur)."

branch="$(git rev-parse --abbrev-ref HEAD)"
[[ "$branch" == "main" ]] || die "Releases nur von main (aktuell: $branch)."
[[ -z "$(git status --porcelain)" ]] || die "Es gibt nicht committete Änderungen – zuerst committen oder verwerfen (git status)."

git fetch --quiet --tags origin || die "GitHub nicht erreichbar (git fetch)."
git rev-parse -q --verify "refs/tags/v$new" >/dev/null && die "Tag v$new existiert bereits."
[[ "$(git rev-list --count HEAD..origin/main)" == "0" ]] || die "GitHub hat neuere Commits – zuerst: git pull"

echo "Version $cur → $new"
echo "Hinweis: vor einem Release die volle Testsuite laufen lassen (siehe AGENTS.md)."
read -rp "Version $new jetzt veröffentlichen (Commit, Tag v$new, Push)? (ja/nein) " ok
[[ "$ok" == "ja" ]] || die "Abgebrochen, nichts verändert."

V="$new" node -e '
const fs = require("fs");
for (const f of ["package.json", "package-lock.json"]) {
  if (!fs.existsSync(f)) continue;
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  j.version = process.env.V;
  if (j.packages && j.packages[""]) j.packages[""].version = process.env.V;
  fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n");
}'
git add package.json package-lock.json
git commit -q -m "Version $new"
git tag "v$new"
git push --quiet origin main "v$new"

url="$(git remote get-url origin | sed -E 's#^git@([^:]+):#https://\1/#; s#\.git$##')"
echo "✓ Version $new veröffentlicht. Bau der Abbilder: $url/-/pipelines"
