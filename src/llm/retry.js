// Utilitaires partagés : temporisation, tentatives avec recul exponentiel.

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Exécute `fn` jusqu'à `retries` fois supplémentaires tant que l'erreur est
 * "retryable" (429, 5xx, coupure réseau). Le délai double à chaque tentative,
 * avec un léger aléa pour éviter que des appelants resynchronisés se percutent.
 */
export async function callWithRetry(fn, {
  retries = 3,
  baseDelayMs = 1000,
  maxDelayMs = 15000,
  isRetryable = () => false,
  onRetry = null,
  sleepFn = sleep,
} = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      if (attempt === retries || !isRetryable(error)) throw error;
      const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt) * (0.8 + Math.random() * 0.4);
      if (onRetry) onRetry(error, attempt + 1, Math.round(delay));
      await sleepFn(delay);
    }
  }
  throw lastError;
}
