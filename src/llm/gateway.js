// Passerelle LLM : un seul point d'appel pour tous les modèles, quel que soit le fournisseur.
import { callWithRetry, sleep } from './retry.js';

const SDK_GLOBAL_CANDIDATES = [
  'z-ai-web-dev-sdk',
  `${process.env.HOME}/.bun/install/global/node_modules/z-ai-web-dev-sdk/dist/index.js`,
  `${process.env.HOME}/.npm-global/lib/node_modules/z-ai-web-dev-sdk/dist/index.js`,
];

let sdkPromise = null;
/** Charge le SDK z-ai : package installé d'abord, sinon emplacements globaux connus. */
export function loadZaiSdk() {
  if (!sdkPromise) {
    sdkPromise = (async () => {
      let lastError;
      for (const spec of SDK_GLOBAL_CANDIDATES) {
        try {
          const mod = await import(spec);
          return mod.default ?? mod.ZAI ?? mod;
        } catch (error) {
          lastError = error;
        }
      }
      throw new Error(`z-ai-web-dev-sdk introuvable (${lastError?.message}). Faites "npm install".`);
    })();
  }
  return sdkPromise;
}

/** Code HTTP d'une erreur, quel que soit le format du SDK ou de fetch. */
export function statusOf(error) {
  if (!error) return 0;
  if (error.status) return Number(error.status);
  if (error.statusCode) return Number(error.statusCode);
  const match = String(error.message ?? '').match(/status(?: code)?[:\s]+(\d{3})|\b(4\d\d|5\d\d)\b/);
  return match ? Number(match[1] ?? match[2]) : 0;
}

export function isRetryable(error) {
  const status = statusOf(error);
  if (status === 429 || status === 408 || status >= 500) return true;
  const message = String(error?.message ?? '');
  return /ECONNRESET|ECONNREFUSED|ETIMEDOUT|fetch failed|network|Too many requests/i.test(message);
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * File sérialisée : un seul appel à la fois dans le processus, avec un délai
 * minimal entre deux appels ET une fenêtre glissante (au plus `maxPerMinute`
 * appels sur 60 s), car les quotas des fournisseurs se comptent souvent à la minute.
 * Après un 429, un temps de refroidissement s'ajoute et double à chaque nouveau 429.
 */
export class RateLimitedQueue {
  constructor(minIntervalMs = 1200, { maxPerMinute = 14, cooldownMs = 20000 } = {}) {
    this.minIntervalMs = minIntervalMs;
    this.maxPerMinute = maxPerMinute;
    this.cooldownMs = cooldownMs;
    this.cooldownUntil = 0;
    this.strikes = 0;
    this.chain = Promise.resolve();
    this.lastEnd = 0;
    this.window = [];
    this.calls = 0;
  }

  note429() {
    this.strikes += 1;
    this.cooldownUntil = Math.max(this.cooldownUntil, Date.now() + this.cooldownMs * 2 ** (this.strikes - 1));
  }

  async waitForSlot() {
    const now = Date.now();
    this.window = this.window.filter((t) => now - t < 60_000);
    const delay = computeSlotDelay({ now, window: this.window, maxPerMinute: this.maxPerMinute, lastEnd: this.lastEnd, minIntervalMs: this.minIntervalMs, cooldownUntil: this.cooldownUntil });
    if (delay > 0) await sleep(delay);
    this.window.push(Date.now());
  }

  schedule(fn) {
    const run = this.chain.then(async () => {
      await this.waitForSlot();
      try {
        this.calls += 1;
        const result = await fn();
        this.strikes = 0;
        this.cooldownUntil = 0;
        return result;
      } catch (error) {
        if (statusOf(error) === 429) this.note429();
        throw error;
      } finally {
        this.lastEnd = Date.now();
      }
    });
    this.chain = run.catch(() => {});
    return run;
  }
}

/** Délai (ms) à attendre avant le prochain appel — pur, testable sans dormir. */
export function computeSlotDelay({ now, window = [], maxPerMinute, lastEnd, minIntervalMs, cooldownUntil = 0 }) {
  let wait = Math.max(0, lastEnd + minIntervalMs - now, cooldownUntil - now);
  if (window.length >= maxPerMinute) wait = Math.max(wait, 60_000 - (now - window[0]) + 250);
  return wait;
}

/** Fournisseur basé sur le SDK z-ai (utilisable côté serveur uniquement). */
export class ZaiProvider {
  constructor({ id = 'zai', physicalModel = undefined, timeoutMs = 90000 } = {}) {
    this.id = id;
    this.physicalModel = physicalModel;
    this.timeoutMs = timeoutMs;
    this.clientPromise = null;
  }

  client() {
    if (!this.clientPromise) this.clientPromise = loadZaiSdk().then((ZAI) => ZAI.create());
    return this.clientPromise;
  }

  async complete({ model, messages, temperature = 0.5, maxTokens, json = false }) {
    const client = await this.client();
    const params = {
      model: this.physicalModel ?? model,
      messages,
      stream: false,
      thinking: { type: 'disabled' },
      temperature: clamp(Number(temperature) || 0, 0, 1),
    };
    if (maxTokens) params.max_tokens = Number(maxTokens);
    if (json) params.response_format = { type: 'json_object' };
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('timeout du modèle'), { status: 504 })), this.timeoutMs);
    });
    let completion;
    try {
      completion = await Promise.race([client.chat.completions.create(params), timeout]);
    } finally {
      clearTimeout(timer);
    }
    const text = completion?.choices?.[0]?.message?.content;
    if (text === undefined || text === null) throw new Error('réponse vide du modèle');
    return { text: String(text), usage: completion.usage ?? null, model: completion.model ?? params.model };
  }
}

/**
 * Fournisseur générique compatible OpenAI (`/chat/completions`) pour rattacher
 * d'autres prestataires (OpenAI, Mistral, Gemini via endpoint ouvert, vLLM...).
 * La clé API n'est jamais écrite dans la configuration : on nomme la variable d'environnement.
 */
export class OpenAICompatProvider {
  constructor({ id, baseUrl, apiKeyEnv, timeoutMs = 90000, headers = {} }) {
    if (!baseUrl || !apiKeyEnv) throw new Error('OpenAICompatProvider : baseUrl et apiKeyEnv requis');
    this.id = id;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.apiKeyEnv = apiKeyEnv;
    this.timeoutMs = timeoutMs;
    this.headers = headers;
  }

  async complete({ model, messages, temperature = 0.5, maxTokens, json = false }) {
    const key = process.env[this.apiKeyEnv];
    if (!key) throw Object.assign(new Error(`clé API absente : définir ${this.apiKeyEnv}`), { status: 401 });
    const body = { model, messages, temperature: clamp(Number(temperature) || 0, 0, 1), stream: false };
    if (maxTokens) body.max_tokens = Number(maxTokens);
    if (json) body.response_format = { type: 'json_object' };
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, ...this.headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw Object.assign(new Error(`${this.id} : HTTP ${response.status} ${await response.text()}`), { status: response.status });
    const payload = await response.json();
    const text = payload?.choices?.[0]?.message?.content;
    if (text === undefined || text === null) throw new Error('réponse vide du modèle');
    return { text, usage: payload.usage ?? null, model: payload.model ?? model };
  }
}

export class LlmGateway {
  constructor({ retries = 6, baseDelayMs = 1500, minIntervalMs = 1200, maxPerMinute = 14, onRetry = null } = {}) {
    this.providers = new Map();
    this.queue = new RateLimitedQueue(minIntervalMs, { maxPerMinute });
    this.queue.onRetry = null;
    this.retries = retries;
    this.baseDelayMs = baseDelayMs;
    this.onRetry = onRetry;
  }

  addProvider(provider) {
    this.providers.set(provider.id, provider);
    return this;
  }

  provider(id) {
    const provider = this.providers.get(id);
    if (!provider) throw new Error(`fournisseur inconnu : "${id}" (connus : ${[...this.providers.keys()].join(', ')})`);
    return provider;
  }

  /** `model` = identifiant logique du registre ; `provider` = fournisseur cible. */
  async complete({ provider, model, messages, temperature, maxTokens, json = false }) {
    const target = this.provider(provider);
    return this.queue.schedule(() => callWithRetry(
      () => target.complete({ model, messages, temperature, maxTokens, json }),
      { retries: this.retries, baseDelayMs: this.baseDelayMs, maxDelayMs: 40000, isRetryable: isRetryable, onRetry: this.onRetry },
    ));
  }
}

/** Passeoire par défaut : z-ai + tout fournisseur OpenAI-compat déclaré dans KORTEX_OPENAI_PROVIDERS. */
export function createDefaultGateway(options = {}) {
  const gateway = new LlmGateway(options);
  gateway.addProvider(new ZaiProvider({ id: 'zai' }));
  const extra = process.env.KORTEX_OPENAI_PROVIDERS;
  if (extra) {
    for (const spec of JSON.parse(extra)) gateway.addProvider(new OpenAICompatProvider(spec));
  }
  return gateway;
}
