import sharp from 'sharp';
import { writeFile } from 'fs/promises';
import { join } from 'path';
import {
  ColorLegendUtils,
  STATUS_TO_COLOR_MAP,
} from '../data/color-legend-mapping.js';
import {
  FRENCH_DEPARTMENTS,
  FrenchDepartment,
} from '../data/french-departments.js';
import {
  mergeConfig,
  type DefaultConfig,
  type DeepPartial,
} from './config/defaultConfig.js';
import { detectMapBox, remapCoord, type MapBox } from './utils/mapAlignment.js';

// === Nouveaux ajouts pour injection et personnalisation ===
export interface IRawImageData {
  data: Buffer;
  width: number;
  height: number;
}
export interface IImageLoader {
  loadRaw(imagePath: string): Promise<IRawImageData>;
}
export class SharpImageLoader implements IImageLoader {
  async loadRaw(imagePath: string): Promise<IRawImageData> {
    const image = sharp(imagePath);
    const { data, info } = await image
      .raw()
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width!, height: info.height! };
  }
}
export interface SmartExtractorOptions {
  imageLoader?: IImageLoader;
  sampleRadius?: number; // override local
  minPixelThreshold?: number; // override local
  config?: DeepPartial<DefaultConfig>; // configuration globale (optionnel)
}

interface DepartmentColorMapping {
  department: FrenchDepartment;
  dominantColor: { r: number; g: number; b: number; hex: string } | null;
  distributionStatus: string;
  pixelCount: number;
}

export class SmartDepartmentExtractor {
  private readonly imagePath: string;
  private readonly speciesName: string;
  private readonly imageLoader: IImageLoader;
  private readonly sampleRadius: number;
  private readonly minPixelThreshold: number;
  private readonly config: DefaultConfig;
  private readonly outputDir: string;

  // Liste des départements français externalisée
  private departments: FrenchDepartment[] = FRENCH_DEPARTMENTS;

  constructor(
    imagePath?: string,
    speciesName?: string,
    options?: SmartExtractorOptions
  ) {
    this.config = mergeConfig(options?.config);
    this.imagePath =
      imagePath ||
      join(
        process.cwd(),
        this.config.paths.imagesDir,
        'plan-actions-chiropteres.fr-barbastelle-deurope-carte-barbastelle-deurope-2048x1271.png'
      );
    this.speciesName = speciesName || "Barbastelle d'Europe";
    this.imageLoader = options?.imageLoader || new SharpImageLoader();
    this.sampleRadius =
      options?.sampleRadius ?? this.config.extraction.sampleRadius;
    this.minPixelThreshold =
      options?.minPixelThreshold ?? this.config.extraction.minPixelThreshold;
    this.outputDir = join(process.cwd(), this.config.paths.outputDir);
  }

  async extractDepartmentDistribution(): Promise<DepartmentColorMapping[]> {
    console.log(
      `🗺️  Extraction intelligente des départements avec distribution`
    );
    console.log(`🦇 Espèce: ${this.speciesName}`);
    console.log('==========================================================');

    console.log('📊 Analyse de la carte de distribution...');
    const { data, width, height } = await this.imageLoader.loadRaw(
      this.imagePath
    );

    console.log(`📐 Dimensions: ${width}x${height}px`);

    // Détecter la position réelle de la carte dans cette image (recalage par image).
    const mapBox = detectMapBox(data, width, height);
    console.log(
      `🧭 Carte détectée: gauche=${mapBox.left.toFixed(3)} haut=${mapBox.top.toFixed(3)} bas=${mapBox.bottom.toFixed(3)}`
    );

    const departmentMappings: DepartmentColorMapping[] = [];

    // Pour chaque département, échantillonner les couleurs dans sa région approximative
    for (const department of this.departments) {
      console.log(`🔍 Analyse ${department.name} (${department.code})...`);

      const mapping = await this.analyzeDepartmentRegion(
        data,
        width,
        height,
        department,
        mapBox
      );

      departmentMappings.push(mapping);

      if (mapping.dominantColor) {
        console.log(
          `  ✅ ${department.name}: ${mapping.dominantColor.hex} - ${mapping.distributionStatus}`
        );
      } else {
        console.log(
          `  ⚠️  ${department.name}: Aucune couleur significative détectée`
        );
      }
    }

    // Sauvegarder les résultats
    await this.saveDetailedResults(departmentMappings);

    console.log("\n🎯 RÉSUMÉ DE L'EXTRACTION:");
    console.log('===========================');
    const withColor = departmentMappings.filter(d => d.dominantColor);
    console.log(
      `✅ Départements avec couleur détectée: ${withColor.length}/101`
    );
    console.log(
      `⚠️  Départements sans couleur: ${departmentMappings.length - withColor.length}/101`
    );

    // Statistiques par statut de distribution
    const statusStats = new Map<string, number>();
    withColor.forEach(d => {
      statusStats.set(
        d.distributionStatus,
        (statusStats.get(d.distributionStatus) || 0) + 1
      );
    });

    console.log('\n📊 Répartition par statut de distribution:');
    for (const [status, count] of Array.from(statusStats.entries())) {
      console.log(`  ${status}: ${count} départements`);
    }

    return departmentMappings;
  }

  /** Nouvelle méthode retournant aussi un résumé structuré */
  async extractWithSummary(): Promise<{
    mappings: DepartmentColorMapping[];
    summary: {
      detectedCount: number;
      total: number;
      byStatus: Record<string, number>;
    };
  }> {
    const mappings = await this.extractDepartmentDistribution();
    const detectedCount = mappings.filter(m => m.dominantColor).length;
    const byStatus: Record<string, number> = {};
    mappings.forEach(m => {
      byStatus[m.distributionStatus] =
        (byStatus[m.distributionStatus] || 0) + 1;
    });
    return {
      mappings,
      summary: { detectedCount, total: mappings.length, byStatus },
    };
  }

  private async analyzeDepartmentRegion(
    imageData: Buffer,
    width: number,
    height: number,
    department: FrenchDepartment,
    mapBox: MapBox
  ): Promise<DepartmentColorMapping> {
    // Recaler la coordonnée (repère carte de référence -> carte de cette image)
    const aligned = remapCoord(department.approximateCoords, mapBox);
    const centerX = Math.floor(aligned.x * width);
    const centerY = Math.floor(aligned.y * height);

    // Échantillonnage par vote majoritaire : chaque pixel est rattaché à la couleur
    // de légende la plus proche (robuste à l'anti-aliasing/compression). On élargit le
    // rayon et on réessaie si rien n'est détecté (maxDepartmentRetries).
    const baseRadius = this.sampleRadius;
    const nearBlack = this.config.extraction.nearBlackThreshold;
    const maxDist = this.config.extraction.maxColorDistance;
    const maxRetries = this.config.extraction.maxDepartmentRetries;

    let votes = new Map<string, number>();
    let total = 0;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const radius = baseRadius * (attempt + 1);
      votes = new Map<string, number>();
      total = 0;
      for (
        let y = Math.max(0, centerY - radius);
        y < Math.min(height, centerY + radius);
        y++
      ) {
        for (
          let x = Math.max(0, centerX - radius);
          x < Math.min(width, centerX + radius);
          x++
        ) {
          const pixelIndex = (y * width + x) * 3;
          const r = imageData[pixelIndex];
          const g = imageData[pixelIndex + 1];
          const b = imageData[pixelIndex + 2];

          // Ignorer traits de frontière / texte (quasi-noir)
          if (r < nearBlack && g < nearBlack && b < nearBlack) continue;
          // Ignorer le blanc pur = fond hors-carte (l'« absente » est crème #fffdea,
          // donc b≈234 : il survit et sera bien classé). Évite que les départements de
          // coin (06, 66, 67…) votent « absente » à cause du fond.
          if (r > 250 && g > 250 && b > 250) continue;

          const entry = ColorLegendUtils.classifyNearest(r, g, b, maxDist);
          if (!entry) continue;
          votes.set(
            entry.extractionStatus,
            (votes.get(entry.extractionStatus) || 0) + 1
          );
          total++;
        }
      }
      if (total > 0) break;
    }

    // Statut gagnant = vote majoritaire
    let distributionStatus = 'non détecté';
    let winning = 0;
    for (const [status, count] of votes) {
      if (count > winning) {
        winning = count;
        distributionStatus = status;
      }
    }

    let dominantColor: { r: number; g: number; b: number; hex: string } | null =
      null;
    if (distributionStatus !== 'non détecté') {
      const hex = STATUS_TO_COLOR_MAP[distributionStatus];
      if (hex) {
        const rgb = ColorLegendUtils.hexToRgb(hex);
        dominantColor = { r: rgb.r, g: rgb.g, b: rgb.b, hex };
      }
    }

    return {
      department,
      dominantColor,
      distributionStatus,
      pixelCount: winning,
    };
  }

  private async saveDetailedResults(
    mappings: DepartmentColorMapping[]
  ): Promise<void> {
    const results = {
      metadata: {
        extractionDate: new Date().toISOString(),
        totalDepartments: mappings.length,
        detectedDepartments: mappings.filter(m => m.dominantColor).length,
        sourceMap: `${this.speciesName} - Distribution Atlas`,
        sampleRadius: this.sampleRadius,
        minPixelThreshold: this.minPixelThreshold,
      },
      departments: mappings.map(mapping => ({
        code: mapping.department.code,
        name: mapping.department.name,
        region: mapping.department.region,
        coordinates: mapping.department.approximateCoords,
        color: mapping.dominantColor,
        distributionStatus: mapping.distributionStatus,
        pixelCount: mapping.pixelCount,
        confidence:
          mapping.pixelCount > 50
            ? 'high'
            : mapping.pixelCount > 20
              ? 'medium'
              : 'low',
      })),
      summary: {
        byStatus: this.groupByStatus(mappings),
        byRegion: this.groupByRegion(mappings),
      },
      config: {
        sampleRadius: this.sampleRadius,
        minPixelThreshold: this.minPixelThreshold,
      },
    };

    const outputFilename = join(
      this.outputDir,
      `${this.speciesName
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9-]/g, '')}-department-extraction.json`
    );

    await writeFile(outputFilename, JSON.stringify(results, null, 2));
    console.log(`💾 Résultats détaillés sauvegardés dans: ${outputFilename}`);
  }

  private groupByStatus(
    mappings: DepartmentColorMapping[]
  ): Record<string, number> {
    const statusCount: Record<string, number> = {};
    mappings.forEach(mapping => {
      statusCount[mapping.distributionStatus] =
        (statusCount[mapping.distributionStatus] || 0) + 1;
    });
    return statusCount;
  }

  private groupByRegion(
    mappings: DepartmentColorMapping[]
  ): Record<string, number> {
    const regionCount: Record<string, number> = {};
    mappings
      .filter(m => m.dominantColor)
      .forEach(mapping => {
        regionCount[mapping.department.region] =
          (regionCount[mapping.department.region] || 0) + 1;
      });
    return regionCount;
  }

  async cleanup(): Promise<void> {
    // Nettoyage si nécessaire
  }
}
