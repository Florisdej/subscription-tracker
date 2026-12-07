# Abonnementen

Een kleine, persoonlijke app om al je lopende abonnementen bij te houden: wat je
per maand en per jaar kwijt bent, wat er binnenkort wordt afgeschreven en wanneer
een proefperiode afloopt.

Alles draait lokaal op je eigen computer. Er is geen account, er gaat niets naar
internet, en je gegevens staan in één JSON-bestand dat buiten git blijft.

## Starten

Je hebt [Node.js](https://nodejs.org) 20 of nieuwer nodig. Er zijn geen andere
pakketten, dus `npm install` is niet nodig.

```bash
npm start
```

De app opent dan in je browser op <http://localhost:4747>. Stoppen doe je met `Ctrl+C`.

Op een Mac kun je ook dubbelklikken op **Abonnementen.command** in Finder. Er opent
dan een Terminal-venster met de server; sluit dat venster om de app te stoppen.

## Wat kan het

- Abonnementen toevoegen, bewerken, pauzeren, opzeggen en verwijderen
- Elke frequentie: per week, elke 4 weken, per maand, per kwartaal, per jaar of
  iets eigens, zoals elke 2 maanden
- Kosten per maand en per jaar, ook als abonnementen verschillende frequenties hebben
- De betalingen van de komende 30 dagen
- Een waarschuwing als een gratis proefperiode bijna afloopt
- Kosten per categorie (klik op een categorie om de lijst te filteren)
- Wat er de komende 12 maanden per kalendermaand wordt afgeschreven
- Exporteren en importeren als JSON

Sneltoetsen: **N** voor een nieuw abonnement, **/** om te zoeken.

## Waar staan mijn gegevens?

In `data/subscriptions.json`. De map `data/` staat in `.gitignore`, dus je
persoonlijke gegevens komen niet in git terecht.

- Bij de eerste wijziging van elke dag wordt de vorige stand bewaard in
  `data/backups/` (de laatste 14 dagen blijven staan).
- Voordat een import alles vervangt, wordt er ook een back-up gemaakt.
- Met **Exporteren** (onderaan de pagina) maak je zelf een kopie, bijvoorbeeld
  om naar een andere computer over te zetten.

## Opties

```bash
node server.js --help
```

| Optie          | Standaard                 | Omgevingsvariabele |
| -------------- | ------------------------- | ------------------ |
| `--port <nr>`  | `4747`                    | `PORT`             |
| `--data <pad>` | `data/subscriptions.json` | `DATA_FILE`        |
| `--open`       | uit (bij `npm start` aan) |                    |

## Ontwikkelen

```bash
npm run dev   # start de server en herstart hem bij wijzigingen
npm test      # tests voor de datumberekeningen, de invoercontrole en de server
```

- `server.js` start de app. `src/server.js` is de HTTP-server met de API,
  `src/store.js` de opslag in het JSON-bestand.
- `public/` is de interface: HTML, CSS en JavaScript, zonder build-stap.
- `public/lib/` bevat de rekenlogica die de browser, de server en de tests delen.

### Hoe de datums werken

Je vult de datum van de eerste betaling in, of van een recente betaling als je de
eerste niet meer weet. Alle volgende betalingen worden vanaf die datum berekend.
Wie op 31 januari begint, betaalt daarna op 28 februari en weer op 31 maart.

## Privacy

De server luistert alleen op `127.0.0.1`, dus andere apparaten op je netwerk kunnen
er niet bij. Verzoeken vanaf andere websites worden geweigerd, en de pagina laadt
niets van buitenaf.
