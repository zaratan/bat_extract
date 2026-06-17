import { join } from 'path';
import { readJson } from './fsUtils.js';

interface SpeciesEntry {
  slug?: string;
  name?: string;
}
interface SpeciesDataFile {
  species?: SpeciesEntry[];
}

/**
 * Construit la table slug -> nom officiel à partir de `generated-species-data.json`.
 * C'est la source faisant autorité pour les noms (accents, casse, « à/de/d' »).
 * Retourne une Map vide si le fichier est absent/illisible.
 */
export async function loadSpeciesNameMap(
  outputDir: string
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  // Best-effort : si la source est absente/illisible, on retombe sur humanizeSlug.
  try {
    const data = await readJson<SpeciesDataFile>(
      join(outputDir, 'generated-species-data.json'),
      { optional: true }
    );
    data?.species?.forEach(s => {
      if (s.slug && s.name) map.set(s.slug, s.name);
    });
  } catch {
    // ignore : noms officiels indisponibles
  }
  return map;
}

/**
 * Met en forme un slug en libellé lisible — utilisé UNIQUEMENT en repli quand le
 * slug est absent de la source faisant autorité.
 */
export function humanizeSlug(slug: string): string {
  return slug
    .split('-')
    .map(w => (w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}
