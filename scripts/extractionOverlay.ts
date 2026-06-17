#!/usr/bin/env tsx

/**
 * Overlay de contrôle des RÉSULTATS d'extraction : pose sur la vraie carte une
 * pastille de la couleur du statut EXTRAIT pour chaque département (au point recalé).
 * Si la pastille se fond dans le département, l'extraction est correcte ; si elle
 * contraste, c'est une erreur. Permet une certification visuelle des couleurs.
 *
 * Usage : pnpm tsx scripts/extractionOverlay.ts <slug>
 *   ex : pnpm tsx scripts/extractionOverlay.ts molosse-de-cestoni
 */

import sharp from 'sharp';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { FRENCH_DEPARTMENTS } from '../data/french-departments.js';
import { STATUS_TO_COLOR_MAP } from '../data/color-legend-mapping.js';
import { mergeConfig } from '../src/config/defaultConfig.js';
import { detectMapBox, remapCoord } from '../src/utils/mapAlignment.js';

function findImage(slug: string, imagesDir: string): string {
  const dir = join(process.cwd(), imagesDir);
  const f = readdirSync(dir).find(n => n.includes(slug) && /\.png$/i.test(n));
  if (!f)
    throw new Error(`Image introuvable pour le slug « ${slug} » dans ${dir}`);
  return join(dir, f);
}

async function main(): Promise<void> {
  const slug = process.argv[2] || 'molosse-de-cestoni';
  const config = mergeConfig();
  const imagePath = findImage(slug, config.paths.imagesDir);
  const distPath = join(
    process.cwd(),
    config.paths.outputDir,
    `${slug}-distribution.json`
  );

  const dist = JSON.parse(readFileSync(distPath, 'utf-8'));
  const rows: Array<{
    department?: { code: string };
    code?: string;
    distributionStatus: string;
  }> = Array.isArray(dist) ? dist : dist.departments || [];
  const statusByCode = new Map<string, string>();
  rows.forEach(r => {
    const code = r.department?.code ?? r.code;
    if (code) statusByCode.set(code, r.distributionStatus);
  });

  const base = sharp(imagePath);
  const { data, info } = await base
    .clone()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const W = info.width!;
  const H = info.height!;
  const box = detectMapBox(data, W, H);

  let markers = '';
  for (const dep of FRENCH_DEPARTMENTS) {
    const status = statusByCode.get(dep.code) ?? 'non détecté';
    const hex = STATUS_TO_COLOR_MAP[status] || '#cccccc';
    const a = remapCoord(dep.approximateCoords, box);
    const x = Math.round(a.x * W);
    const y = Math.round(a.y * H);
    markers +=
      `<circle cx="${x}" cy="${y}" r="5" fill="${hex}" stroke="#000" stroke-width="0.8"/>` +
      `<text x="${x + 5}" y="${y + 3}" font-family="monospace" font-size="7" fill="#000" stroke="#fff" stroke-width="0.4" paint-order="stroke">${dep.code}</text>`;
  }
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${markers}</svg>`
  );
  const out = join(
    process.cwd(),
    config.paths.outputDir,
    `extraction-overlay-${slug}.png`
  );
  await base
    .composite([{ input: svg, top: 0, left: 0 }])
    .png()
    .toFile(out);
  console.log(`✅ Overlay résultat : ${out}`);
}

main().catch(e => {
  console.error('❌', e);
  process.exit(1);
});
