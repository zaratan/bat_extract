/**
 * Espèces dont la détection automatique est peu fiable et qui nécessitent
 * une vérification manuelle des résultats.
 *
 * Critères d'inclusion : la carte de distribution présente des artefacts
 * visuels (texte superposé, bande grise « zone de contact », dégradés)
 * qui faussent la classification couleur et produisent des statuts erronés.
 */
export const UNRELIABLE_SPECIES_SLUGS = new Set<string>([
  /**
   * murin-de-natterer : la carte contient du texte parasite ET une bande grise
   * «zone de contact» qui se superpose aux départements. Ces artefacts sont
   * classés à tort comme «disparue ou non retrouvée» (gris #b0b1b3). Le statut
   * réel doit être validé manuellement à partir de la carte officielle.
   */
  'murin-de-natterer',
]);

/**
 * Raison lisible affichée dans les commentaires Excel pour les espèces
 * dont la détection est peu fiable.
 */
export const UNRELIABLE_SPECIES_REASON =
  'Détection peu fiable (texte + bande grise « zone de contact » sur la carte) — à vérifier manuellement.';
