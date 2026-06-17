/**
 * Utilitaire de fetch avec timeout et retry automatique.
 * Retente en cas d'erreur réseau/abort OU de réponse 5xx.
 * Ne retente PAS sur les réponses 4xx (erreur client).
 */

type FetchInit = Parameters<typeof globalThis.fetch>[1];
type FetchResponse = Awaited<ReturnType<typeof globalThis.fetch>>;

export interface FetchWithRetryOptions {
  /** Délai avant abort (ms). Défaut : 15000 */
  timeoutMs?: number;
  /** Nombre de re-tentatives après le 1er essai. Défaut : 2 */
  retryCount?: number;
  /** Délai de base entre tentatives (ms), multiplié par le numéro de tentative. Défaut : 500 */
  retryDelayMs?: number;
  /** Options fetch supplémentaires */
  init?: FetchInit;
}

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_RETRY_COUNT = 2;
const DEFAULT_RETRY_DELAY_MS = 500;

/**
 * Attend un délai via globalThis.setTimeout (mockable dans les tests).
 */
function waitMs(ms: number): Promise<void> {
  return new Promise(resolve => {
    globalThis.setTimeout(resolve, ms);
  });
}

/**
 * Effectue un fetch avec timeout par tentative et retry automatique.
 *
 * Retente si : exception levée (réseau/abort) OU response.status >= 500.
 * Ne retente PAS sur 4xx — le caller vérifie response.ok lui-même.
 *
 * À l'épuisement des tentatives :
 * - Si la dernière tentative a retourné une Response (même 5xx) → la retourner
 * - Sinon (toutes les tentatives ont levé une exception) → relancer la dernière
 *
 * NOTE : un éventuel `init.signal` est ignoré au profit du signal de timeout
 * interne (le spread place `signal` après `...init`). Les callers actuels ne
 * passent pas de signal ; le préciser évite le piège d'un signal externe
 * silencieusement écrasé.
 */
export async function fetchWithRetry(
  url: string,
  options?: FetchWithRetryOptions
): Promise<FetchResponse> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryCount = options?.retryCount ?? DEFAULT_RETRY_COUNT;
  const retryDelayMs = options?.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const init = options?.init;

  const totalAttempts = 1 + retryCount;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < totalAttempts; attempt++) {
    if (attempt > 0) {
      await waitMs(retryDelayMs * attempt);
    }

    const controller = new globalThis.AbortController();
    const timeoutId = globalThis.setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      const response = await globalThis.fetch(url, {
        ...init,
        signal: controller.signal,
      });

      const isLastAttempt = attempt === totalAttempts - 1;
      // 5xx : erreur serveur transitoire → retenter, sauf à la dernière
      // tentative où on retourne la réponse telle quelle (le caller gère .ok).
      if (response.status >= 500 && !isLastAttempt) {
        lastError = new Error(
          `HTTP ${response.status}: ${response.statusText}`
        );
        continue;
      }

      // 2xx/3xx/4xx, ou 5xx à la dernière tentative
      return response;
    } catch (error) {
      lastError = error;
      // Retenter si pas la dernière tentative
    } finally {
      globalThis.clearTimeout(timeoutId);
    }
  }

  // Épuisement : toutes les tentatives ont levé une exception.
  throw lastError;
}
