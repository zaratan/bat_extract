#!/usr/bin/env tsx

/**
 * Mesure l'exactitude de l'extraction par rapport à une vérité terrain construite
 * manuellement (lecture visuelle des cartes officielles).
 *
 * Vérités terrain : tests/fixtures/ground-truth/{slug}.json
 *   Format : { "metadata"?: {...}, "departments": { "<code>": "<statut attendu>", ... } }
 *   (le statut doit correspondre à un `extractionStatus` de color-legend-mapping, ou "non détecté")
 *
 * Extraction comparée : {output}/{slug}-distribution.json
 *   Accepte le format tableau (DepartmentColorMapping[]) OU l'objet { departments: [...] }.
 *
 * Usage : pnpm tsx scripts/accuracyReport.ts
 */

import { readdirSync, readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { mergeConfig } from '../src/config/defaultConfig.js';

interface GroundTruth {
  departments: Record<string, string>;
}

const GT_DIR = join(process.cwd(), 'tests', 'fixtures', 'ground-truth');

function loadGroundTruths(): Array<{ slug: string; gt: GroundTruth }> {
  if (!existsSync(GT_DIR)) return [];
  return readdirSync(GT_DIR)
    .filter(f => f.endsWith('.json'))
    .map(f => ({
      slug: f.replace(/\.json$/, ''),
      gt: JSON.parse(readFileSync(join(GT_DIR, f), 'utf-8')) as GroundTruth,
    }));
}

/** Lit l'extraction et renvoie une map code -> statut, quel que soit le format. */
function loadExtraction(
  outputDir: string,
  slug: string
): Record<string, string> | null {
  const path = join(outputDir, `${slug}-distribution.json`);
  if (!existsSync(path)) return null;
  const data = JSON.parse(readFileSync(path, 'utf-8'));
  const map: Record<string, string> = {};
  const rows: unknown[] = Array.isArray(data)
    ? data
    : Array.isArray(data?.departments)
      ? data.departments
      : [];
  for (const row of rows as Array<Record<string, unknown>>) {
    const code =
      (row.department as { code?: string })?.code ??
      (row.code as string | undefined);
    const status = row.distributionStatus as string | undefined;
    if (code && status) map[code] = status;
  }
  return map;
}

function main(): void {
  const config = mergeConfig();
  const outputDir = join(process.cwd(), config.paths.outputDir);
  const truths = loadGroundTruths();

  if (truths.length === 0) {
    console.log(`ℹ️  Aucune vérité terrain dans ${GT_DIR}`);
    console.log(
      '   Crée des fichiers {slug}.json : { "departments": { "88": "assez commune à très commune", ... } }'
    );
    return;
  }

  console.log("🎯 RAPPORT D'EXACTITUDE");
  console.log('========================');

  let globalCorrect = 0;
  let globalTotal = 0;
  const globalConfusion = new Map<string, number>(); // "attendu → obtenu" -> count

  for (const { slug, gt } of truths) {
    const extraction = loadExtraction(outputDir, slug);
    if (!extraction) {
      console.log(
        `\n❌ ${slug} : extraction absente (${slug}-distribution.json)`
      );
      continue;
    }

    const codes = Object.keys(gt.departments);
    let correct = 0;
    const wrong: Array<{ code: string; expected: string; got: string }> = [];

    for (const code of codes) {
      const expected = gt.departments[code];
      const got = extraction[code] ?? 'absent du fichier';
      if (got === expected) {
        correct++;
      } else {
        wrong.push({ code, expected, got });
        const key = `${expected} → ${got}`;
        globalConfusion.set(key, (globalConfusion.get(key) || 0) + 1);
      }
    }

    const rate =
      codes.length > 0 ? Math.round((correct / codes.length) * 100) : 0;
    globalCorrect += correct;
    globalTotal += codes.length;

    console.log(
      `\n🦇 ${slug} : ${correct}/${codes.length} corrects (${rate}%)`
    );
    if (wrong.length > 0) {
      console.log('   Départements faux :');
      wrong
        .sort((a, b) => a.code.localeCompare(b.code))
        .forEach(w =>
          console.log(
            `     ${w.code} : attendu « ${w.expected} » | obtenu « ${w.got} »`
          )
        );
    }
  }

  const globalRate =
    globalTotal > 0 ? Math.round((globalCorrect / globalTotal) * 100) : 0;
  console.log('\n========================');
  console.log(
    `📊 GLOBAL : ${globalCorrect}/${globalTotal} corrects (${globalRate}%)`
  );

  if (globalConfusion.size > 0) {
    console.log('\n🔀 Confusions les plus fréquentes (attendu → obtenu) :');
    Array.from(globalConfusion.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .forEach(([k, n]) => console.log(`   ${n}×  ${k}`));
  }
}

main();
