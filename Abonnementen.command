#!/bin/zsh
# Dubbelklik dit bestand in Finder om de app te starten.
# Sluit het Terminal-venster om de app weer te stoppen.
cd "${0:A:h}" || exit 1

# Zoek Node ook op de gebruikelijke installatieplekken, voor het geval je shell
# die niet in PATH heeft staan.
export PATH="/usr/local/bin:/opt/homebrew/bin:$HOME/.volta/bin:$PATH"
if ! command -v node >/dev/null 2>&1 && [[ -s "$HOME/.nvm/nvm.sh" ]]; then
  source "$HOME/.nvm/nvm.sh"
fi
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is niet gevonden. Installeer het via https://nodejs.org en probeer het opnieuw."
  read -k 1 "?Druk op een toets om dit venster te sluiten."
  exit 1
fi

exec node server.js --open
