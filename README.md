<p align="center">
  <img src="build/icon.png" width="96" alt="Scarazis">
</p>

<h1 align="center">Scarazis</h1>

<p align="center">Lecteur de BD, mangas et documents pour Windows, avec une bibliothèque qui suit votre progression.</p>

![Bibliothèque](docs/screenshots/bibliotheque.png)

## Fonctionnalités

**Bibliothèque**
- Affiche les dossiers et documents de votre dossier principal, avec les couvertures.
- Progression de chaque livre (jaune en cours de lecture, vert une fois lu) et de chaque dossier.
- « Continuer la lecture », recherche, filtres et tri.
- **Posters** : fiches indépendantes (couverture + nom) qui gardent la trace d'un document, même après sa suppression. Clic droit → « Créer un poster dans… » pour en placer un dans n'importe quel dossier.
- Dossier **Historique** à la racine : un poster pour chaque document déjà ouvert, sans doublon.
- Lancée seule, l'app ouvre la bibliothèque ; ouverte depuis un fichier, elle l'affiche directement.

**Lecteur**
- Formats : CBZ, CBR (RAR5 et archives protégées), CB7, CBT, PDF, EPUB, dossiers d'images, GIF/WebP animés, TIFF.
- Page simple ou double page : planches doubles détectées, couverture seule, ombre de reliure, décalage d'une page.
- Mode manga (lecture de droite à gauche).
- Ajustement écran / largeur / hauteur, zoom à la molette, rotation.
- Document chargé entièrement à l'ouverture : aucune attente entre les pages.
- Redimensionnement Lanczos, correction automatique des couleurs, gamma, vibrance.
- Passage automatique au fichier suivant, reprise à la dernière page lue, plein écran, miniatures, diaporama.
- Menu clic droit par catégories, raccourcis clavier et souris entièrement personnalisables (F1 pour la liste).

| Lecture | Double page |
|---|---|
| ![Lecteur](docs/screenshots/lecteur.png) | ![Double page](docs/screenshots/double-page.png) |

![Dossier](docs/screenshots/dossier.jpg)

## Installation

Téléchargez l'installeur ou la version portable depuis la page [Releases](../../releases).

Avec la version portable, créez un dossier `data` à côté de l'exécutable pour y garder réglages et progression.

## Compiler

Prérequis : Windows, Node.js 20+.

```bash
npm install
npm start          # lancer en développement
npm run dist       # installeur + version portable dans dist/
```

## Technologies

Electron · pdf.js · pica (Lanczos) · yauzl · node-unrar-js · 7-Zip
