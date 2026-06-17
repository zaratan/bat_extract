#!/usr/bin/env tsx

/**
 * Génère l'overlay « résultat » (pastille = statut extrait, posée sur la vraie carte)
 * pour TOUTES les espèces ayant un fichier {slug}-distribution.json. Revue visuelle de masse.
 *
 * Usage : pnpm tsx scripts/extractionOverlayAll.ts
 */

import sharp from 'sharp';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { FRENCH_DEPARTMENTS } from '../data/french-departments.js';
import { STATUS_TO_COLOR_MAP } from '../data/color-legend-mapping.js';
import { mergeConfig } from '../src/config/defaultConfig.js';
import { detectMapBox, remapCoord } from '../src/utils/mapAlignment.js';

async function overlayFor(
  slug: string,
  imagesDir: string,
  outputDir: string
): Promise<string | null> {
  const imgName = readdirSync(join(process.cwd(), imagesDir)).find(
    n => n.includes(slug) && /\.png$/i.test(n)
  );
  if (!imgName) return null;
  const imagePath = join(process.cwd(), imagesDir, imgName);

  const dist = JSON.parse(
    readFileSync(
      join(process.cwd(), outputDir, `${slug}-distribution.json`),
      'utf-8'
    )
  );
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
  const out = join(process.cwd(), outputDir, `extraction-overlay-${slug}.png`);
  await base
    .composite([{ input: svg, top: 0, left: 0 }])
    .png()
    .toFile(out);
  return out;
}

async function main(): Promise<void> {
  const config = mergeConfig();
  const outputDir = config.paths.outputDir;
  const slugs = readdirSync(join(process.cwd(), outputDir))
    .filter(
      f => f.endsWith('-distribution.json') && !f.includes('consolidated')
    )
    .map(f => f.replace('-distribution.json', ''))
    .sort();

  console.log(`🖼️  Génération de ${slugs.length} overlays...`);
  let ok = 0;
  for (const slug of slugs) {
    const out = await overlayFor(slug, config.paths.imagesDir, outputDir);
    if (out) {
      ok++;
      console.log(`  ✅ ${slug}`);
    } else {
      console.log(`  ⚠️  ${slug} : image introuvable`);
    }
  }
  console.log(`\n${ok}/${slugs.length} overlays générés dans ${outputDir}/`);
}

main().catch(e => {
  console.error('❌', e);
  process.exit(1);
});
