/**
 * Alignement de la carte de France par image.
 *
 * Les cartes officielles ne sont pas toutes positionnées/dimensionnées de la même
 * façon (tailles 1024×636 et 1024×563, hauteur de carte variant ~9 %). Les
 * coordonnées de `FRENCH_DEPARTMENTS` ont été calibrées sur UNE carte de référence
 * (le Grand Rhinolophe). Pour appliquer ces coordonnées à n'importe quelle carte, on
 * détecte la bounding box de la France dans l'image cible et on recale.
 *
 * Détection robuste (validée visuellement sur de nombreuses cartes) :
 *  - haut/bas  = le plus long bloc continu de lignes « pleines » (le titre, le
 *    soulignement, la source sur 2 lignes et la Corse sont des bandes plus courtes) ;
 *  - gauche    = le plus long bloc continu de colonnes « pleines » (ignore un éventuel
 *    bloc de texte explicatif à gauche, ex. carte du Murin de Natterer) ;
 *  - le bord DROIT n'est jamais utilisé (pollué par la légende).
 * Recalage = translation (ancrage haut-gauche) + échelle uniforme déduite de la hauteur.
 */

export interface MapBox {
  /** Bord gauche de la carte (fraction 0..1 de la largeur) */
  readonly left: number;
  /** Bord haut de la carte (fraction 0..1 de la hauteur) */
  readonly top: number;
  /** Bord bas de la carte (fraction 0..1 de la hauteur) */
  readonly bottom: number;
}

/**
 * Bounding box de la carte de référence (Grand Rhinolophe), mesurée par `detectMapBox`.
 * Les coordonnées de `FRENCH_DEPARTMENTS` sont exprimées dans le repère de cette carte.
 */
export const REFERENCE_MAP_BOX: MapBox = {
  left: 0.0185546875,
  top: 0.15251572327044025,
  bottom: 0.85062893081761,
};

const isWhite = (r: number, g: number, b: number): boolean =>
  r > 238 && g > 238 && b > 238;

interface Run {
  len: number;
  start: number;
  end: number;
}

/** Plus long bloc d'indices « actifs », en tolérant des trous <= maxGap. */
function longestRun(active: boolean[], maxGap: number): Run {
  let best: Run = { len: 0, start: 0, end: 0 };
  let runStart = -1;
  let gap = 0;
  for (let i = 0; i < active.length; i++) {
    if (active[i]) {
      if (runStart < 0) runStart = i;
      gap = 0;
    } else if (runStart >= 0) {
      gap++;
      if (gap > maxGap) {
        const end = i - gap;
        const len = end - runStart;
        if (len > best.len) best = { len, start: runStart, end };
        runStart = -1;
        gap = 0;
      }
    }
  }
  if (runStart >= 0) {
    const end = active.length - 1;
    const len = end - runStart;
    if (len > best.len) best = { len, start: runStart, end };
  }
  return best;
}

/**
 * Détecte la bounding box de la carte de France dans une image brute RGB.
 * @param data Buffer brut (3 canaux par pixel, R,G,B)
 */
export function detectMapBox(
  data: Buffer | Uint8Array,
  width: number,
  height: number,
  channels = 3
): MapBox {
  const idx = (x: number, y: number): number => (y * width + x) * channels;
  const ROW_THR = 4;
  const GAP = 4;
  const xBand = Math.floor(0.43 * width); // zone carte horizontale (exclut la légende)

  // Lignes « pleines »
  const rowActive: boolean[] = new Array(height);
  for (let y = 0; y < height; y++) {
    let n = 0;
    for (let x = 0; x < xBand; x++) {
      const i = idx(x, y);
      if (!isWhite(data[i], data[i + 1], data[i + 2])) n++;
    }
    rowActive[y] = n >= ROW_THR;
  }
  const rowRun = longestRun(rowActive, GAP);
  const top = rowRun.start;
  const bottom = rowRun.end;

  // Bord gauche : 1ʳᵉ colonne contenant une vraie « terre », c.-à-d. un segment
  // vertical CONTINU de non-blanc suffisamment long. On utilise la longueur du plus
  // long segment (et non le simple comptage) pour :
  //  - inclure la Bretagne (terre continue, même fine), que la masse principale soit
  //    séparée d'elle par un détroit ou non ;
  //  - exclure un bloc de texte à gauche (lignes brisées => segments courts).
  const xCap = Math.floor(0.5 * width);
  const minRun = Math.max(8, Math.floor(0.06 * (bottom - top)));
  const isLand = (x: number): boolean => {
    let run = 0;
    let maxRun = 0;
    for (let y = top; y <= bottom; y++) {
      const i = idx(x, y);
      if (!isWhite(data[i], data[i + 1], data[i + 2])) {
        run++;
        if (run > maxRun) maxRun = run;
      } else {
        run = 0;
      }
    }
    return maxRun >= minRun;
  };
  let left = 0;
  for (let x = 0; x < xCap - 2; x++) {
    // 3 colonnes consécutives « terre » pour éviter le bruit isolé
    if (isLand(x) && isLand(x + 1) && isLand(x + 2)) {
      left = x;
      break;
    }
  }

  return {
    left: left / width,
    top: top / height,
    bottom: bottom / height,
  };
}

/**
 * Recale une coordonnée normalisée (repère de la carte de référence) vers l'image
 * cible décrite par `box`. Échelle uniforme depuis la hauteur, ancrage haut-gauche.
 */
export function remapCoord(
  coord: { x: number; y: number },
  box: MapBox,
  reference: MapBox = REFERENCE_MAP_BOX
): { x: number; y: number } {
  const refH = reference.bottom - reference.top;
  const scale = refH > 0 ? (box.bottom - box.top) / refH : 1;
  return {
    x: box.left + (coord.x - reference.left) * scale,
    y: box.top + (coord.y - reference.top) * scale,
  };
}
