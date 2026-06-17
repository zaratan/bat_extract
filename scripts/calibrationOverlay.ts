#!/usr/bin/env tsx

/**
 * Outil de diagnostic : superpose sur une carte de référence un marqueur + le code
 * à chaque coordonnée de `FRENCH_DEPARTMENTS`. Permet de repérer d'un coup d'œil les
 * points mal placés (ex : 21, 92, 93, 94 qui tombent dans la légende / zone vide).
 *
 * Sert AUSSI de vérification après recalibration (Phase 2A) : tous les marqueurs
 * doivent tomber dans le bon département.
 *
 * Usage :
 *   pnpm tsx scripts/calibrationOverlay.ts [chemin-image] [-o sortie.png]
 *   (par défaut : première carte trouvée dans le dossier images/)
 */

import sharp from 'sharp';
import { readdirSync } from 'fs';
import { join } from 'path';
import { FRENCH_DEPARTMENTS } from '../data/french-departments.js';
import { mergeConfig } from '../src/config/defaultConfig.js';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolveImagePath(
  cliArg: string | undefined,
  imagesDir: string
): string {
  if (cliArg) {
    return cliArg.startsWith('/') ? cliArg : join(process.cwd(), cliArg);
  }
  const dir = join(process.cwd(), imagesDir);
  const png = readdirSync(dir).find(
    f => /\.png$/i.test(f) && f !== 'README.md'
  );
  if (!png) {
    throw new Error(`Aucune image PNG trouvée dans ${dir}`);
  }
  return join(dir, png);
}

function buildOverlaySvg(width: number, height: number): Buffer {
  const radius = Math.max(3, Math.round(width / 300));
  const fontSize = Math.max(8, Math.round(width / 160));

  const markers = FRENCH_DEPARTMENTS.map(dep => {
    const cx = Math.round(dep.approximateCoords.x * width);
    const cy = Math.round(dep.approximateCoords.y * height);
    const label = escapeXml(dep.code);
    return [
      `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="#ff0000" fill-opacity="0.75" stroke="#660000" stroke-width="1"/>`,
      `<text x="${cx + radius + 1}" y="${cy + fontSize / 3}" font-family="monospace" font-size="${fontSize}" fill="#0000cc" stroke="#ffffff" stroke-width="0.5" paint-order="stroke">${label}</text>`,
    ].join('');
  }).join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${markers}</svg>`;
  return Buffer.from(svg);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('-o');
  const outArg = outIdx !== -1 ? args[outIdx + 1] : undefined;
  const imageArg = args.find(
    (a, i) => !a.startsWith('-') && args[i - 1] !== '-o'
  );

  const config = mergeConfig();
  const imagePath = resolveImagePath(imageArg, config.paths.imagesDir);
  const outputPath = outArg
    ? outArg.startsWith('/')
      ? outArg
      : join(process.cwd(), outArg)
    : join(process.cwd(), config.paths.outputDir, 'calibration-overlay.png');

  console.log(`🗺️  Carte de référence : ${imagePath}`);

  const base = sharp(imagePath);
  const meta = await base.metadata();
  const width = meta.width;
  const height = meta.height;
  if (!width || !height) {
    throw new Error("Impossible de lire les dimensions de l'image");
  }
  console.log(`📐 Dimensions : ${width}x${height}px`);
  console.log(`📍 ${FRENCH_DEPARTMENTS.length} départements à marquer`);

  const overlay = buildOverlaySvg(width, height);
  await base
    .composite([{ input: overlay, top: 0, left: 0 }])
    .png()
    .toFile(outputPath);

  console.log(`✅ Overlay généré : ${outputPath}`);
  console.log(
    '👉 Ouvre le PNG : tout marqueur hors de son département (ex. en bas-à-droite / dans la légende) signale une coordonnée à corriger.'
  );
}

main().catch(error => {
  console.error('❌ Erreur:', error);
  process.exit(1);
});
