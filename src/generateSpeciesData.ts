/**
 * Générateur automatique des données d'espèces de chauves-souris
 * Scrape le site https://plan-actions-chiropteres.fr pour extraire toutes les espèces
 */

import { writeFile } from 'fs/promises';
import { join } from 'path';
import {
  mergeConfig,
  type DefaultConfig,
  type DeepPartial,
} from './config/defaultConfig.js';
import { fetchWithRetry } from './utils/fetchWithRetry.js';

interface BatSpecies {
  /** Nom français de l'espèce */
  name: string;
  /** URL de la page de l'espèce */
  pageUrl: string;
  /** Slug pour identifier l'espèce (dernière partie de l'URL) */
  slug: string;
  /** Indique si l'espèce est prioritaire pour la conservation */
  isPriority: boolean;
}

interface SpeciesDataOutput {
  metadata: {
    generatedAt: string;
    source: string;
    totalSpecies: number;
    prioritySpecies: number;
  };
  species: BatSpecies[];
}

export class SpeciesDataGenerator {
  private readonly baseUrl: string;
  private readonly speciesListUrl: string;
  private readonly config: DefaultConfig;

  constructor(cfg?: DeepPartial<DefaultConfig>) {
    this.config = mergeConfig(cfg);
    this.baseUrl = this.config.sources.baseUrl;
    this.speciesListUrl = `${this.baseUrl}${this.config.sources.speciesListPath}`;
  }

  /**
   * Génère le fichier JSON des espèces depuis le site web
   */
  async generateSpeciesData(): Promise<void> {
    console.log("🦇 Génération des données d'espèces depuis le site web...");
    console.log(`🌐 Source: ${this.speciesListUrl}`);

    try {
      const speciesWithPriority = await this.scrapeSpeciesList();
      const output: SpeciesDataOutput = {
        metadata: {
          generatedAt: new Date().toISOString(),
          source: this.speciesListUrl,
          totalSpecies: speciesWithPriority.length,
          prioritySpecies: speciesWithPriority.filter(s => s.isPriority).length,
        },
        species: speciesWithPriority,
      };
      const outputPath = join(
        process.cwd(),
        this.config.paths.outputDir,
        'generated-species-data.json'
      );
      await writeFile(outputPath, JSON.stringify(output, null, 2), 'utf-8');
      console.log(`✅ Données générées: ${outputPath}`);
      console.log(`📊 Total: ${output.metadata.totalSpecies} espèces`);
      console.log(
        `🎯 Prioritaires: ${output.metadata.prioritySpecies} espèces`
      );
    } catch (error) {
      console.error('❌ Erreur lors de la génération des données:', error);
      throw error;
    }
  }

  /**
   * Scrape la page principale pour extraire toutes les espèces
   */
  private async scrapeSpeciesList(): Promise<BatSpecies[]> {
    console.log('🔍 Analyse de la page des espèces...');

    try {
      const response = await fetchWithRetry(this.speciesListUrl, {
        timeoutMs: this.config.network.timeoutMs,
        retryCount: this.config.network.retryCount,
      });
      if (!response.ok) {
        throw new Error(
          `Erreur HTTP: ${response.status} - ${response.statusText}`
        );
      }

      const html = await response.text();
      const species = this.extractSpeciesFromHtml(html);

      console.log(`📋 ${species.length} espèces trouvées`);
      return species;
    } catch (error) {
      throw new Error(`Impossible de récupérer la liste des espèces: ${error}`);
    }
  }

  /**
   * Extrait les espèces depuis le HTML de la page
   */
  private extractSpeciesFromHtml(html: string): BatSpecies[] {
    const species: BatSpecies[] = [];
    const linkPattern = new RegExp(
      `<a[^>]+href="([^"']*${this.config.sources.speciesPathSegment}([^/]+)/)["'][^>]*>([^<]+)</a>`,
      'gi'
    );
    let match: RegExpExecArray | null;
    const seenSlugs = new Set<string>();
    while ((match = linkPattern.exec(html)) !== null) {
      const matchIndex = match.index;
      const [, fullUrl, slug, rawName] = match;
      const name = this.cleanSpeciesName(rawName);
      if (seenSlugs.has(slug) || !name || name.length < 3) continue;
      const pageUrl = fullUrl.startsWith('http')
        ? fullUrl
        : `${this.baseUrl}${fullUrl}`;
      const isPriority = this.detectPriorityNear(html, matchIndex, slug);
      species.push({ name, slug, pageUrl, isPriority });
      seenSlugs.add(slug);
    }
    return species.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }

  /**
   * Détecte la priorité à partir du lien :
   * 1. Cherche le dernier tag ouvrant <article ...> ou <div ...> avant le lien dans une fenêtre limitée.
   * 2. Inspecte ses classes.
   * 3. Cherche juste après le lien (fenêtre courte) un badge ou span prioritaire.
   */
  private detectPriorityNear(
    html: string,
    linkStart: number,
    _slug: string
  ): boolean {
    const cfg = this.config.priorityDetection;
    const windowStart = Math.max(0, linkStart - cfg.searchWindowChars);
    const before = html.slice(windowStart, linkStart);
    // Heading avec classes ET éventuellement style inline
    const headingRegex = /<h[2-6][^>]*>/gi;
    let m: RegExpExecArray | null;
    let lastHeading: string | null = null;
    while ((m = headingRegex.exec(before)) !== null) {
      lastHeading = m[0];
    }
    if (!lastHeading) return false;
    const classMatch = /class=["']([^"']+)["']/i.exec(lastHeading);
    const styleMatch = /style=["']([^"']+)["']/i.exec(lastHeading);
    const classes = classMatch ? classMatch[1].toLowerCase().split(/\s+/) : [];
    // Critère principal : classe listée dans la config
    for (const c of classes) {
      if (cfg.headingClassNames.includes(c)) return true;
    }
    // Fallback optionnel : style inline contenant une couleur cible
    if (cfg.enableInlineStyleFallback && styleMatch) {
      const style = styleMatch[1].toLowerCase();
      for (const hex of cfg.fallbackInlineStyleColors) {
        if (style.includes(hex.toLowerCase())) return true;
      }
      if (
        cfg.fallbackStyleColorKeyword &&
        style.includes(cfg.fallbackStyleColorKeyword.toLowerCase())
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Nettoie le nom de l'espèce extrait du HTML
   */
  private cleanSpeciesName(rawName: string): string {
    return rawName
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#8217;/g, "'");
  }
}
