// Une zone corticale : une IA réceptrice spécialisée, avec SON contexte à elle.
// Rien de ce qu'une zone a lu (prompt, exemples, savoir, mémoire) ne fuit vers une autre.

import { buildSystemPrompt, buildZoneUserPrompt } from '../consciousness/prompt-engineer.js';
import { UniversalMemory } from '../memory/universal-memory.js';
import { extractJson } from '../llm/json.js';

export class Zone {
  /**
   * def : description depuis le rôle ; assets : { system (markdown sections), fewShots, skills, schema }
   */
  constructor(def, assets) {
    this.def = def;
    this.id = def.id;
    this.assets = assets;
    this.schema = assets.schema ?? null;
    this.guardParams = { ...(def.guardParams ?? {}) }; // contextes des gardes (rempli par le rôle / Kortex)
    this.base = {
      identity: assets.system?.role ?? assets.system?.identity ?? def.identite,
      mission: assets.system?.mission ?? def.mission,
      steps: assets.system?.etapes ?? def.etapes ?? [],
      reasoning: assets.system?.raisonnement ?? null,
      skills: assets.skills ?? [],
      fewShots: assets.fewShots ?? [],
      guards: assets.system?.interdits ?? def.interdits ?? [],
    };
    this.lastRender = null; // preuve d'isolation : ce que la zone a VU (gardé pour le traceur)
  }

  /** Messages complets de la zone pour cette exécution. */
  buildMessages({ inputs, memorySelection = null, repair = null, previous = null }) {
    const memory = memorySelection ? UniversalMemory.render(memorySelection, { heading: this.def.memory?.heading ?? 'MÉMOIRE' }) : '';
    const system = buildSystemPrompt({ ...this.base, schema: this.schema, memory });
    const messages = [{ role: 'system', content: system }, { role: 'user', content: buildZoneUserPrompt({ brief: inputs.brief, artifacts: inputs.artifacts, extra: inputs.extra }) }];
    if (previous) messages.push({ role: 'assistant', content: previous }, { role: 'user', content: repair });
    this.lastRender = { systemChars: system.length, memoryIds: memorySelection?.sections.map((s) => s.section.id) ?? [] };
    return messages;
  }

  /**
   * Exécute la zone, puis laisse le superviseur vérifier ; en cas de rejet, la zone
   * corrige dans SON contexte (maxRepairs fois). Retourne { output, raw, checks, attempts }.
   */
  async run({ inputs, memorySelection, routed, gateway, registry, supervisor, artifacts, brief, maxRepairs = 2, trace }) {
    const started = Date.now();
    let previous = null;
    let repair = null;
    let output = null;
    let raw = null;
    let checks = [];
    const history = [];
    let attempts = 0;
    let lastShapeIssue = null;
    for (attempts = 1; attempts <= 1 + maxRepairs; attempts += 1) {
      const messages = this.buildMessages({ inputs, memorySelection, repair, previous });
      const result = await gateway.complete({ provider: routed.entry.provider, model: routed.entry.model, messages, temperature: this.def.temperature ?? 0.4, json: Boolean(this.schema) });
      raw = result.text;
      previous = raw;
      trace?.push({ type: 'appel', zone: this.id, model: routed.entry.id, provider: routed.entry.provider, attempt: attempts, chars: messages.reduce((s, m) => s + m.content.length, 0), usage: result.usage, ms: Date.now() - started });
      const parsed = this.schema ? extractJson(raw) : { ok: true, data: raw };
      if (!parsed.ok) {
        lastShapeIssue = `sortie illisible : ${parsed.error}`;
        checks = [{ ok: false, issues: [{ source: 'contrat', message: lastShapeIssue }] }];
        repair = `REJET DU SUPERVISEUR : ${lastShapeIssue}. Renvoie UNIQUEMENT l'objet JSON conforme au contrat, rien d'autre.`;
        continue;
      }
      output = parsed.data;
      const check = await supervisor.check({ zone: this, output, raw, artifacts, brief, inputs });
      checks = [{ ok: check.ok, issues: check.issues, critic: check.critic }];
      history.push({ attempt: attempts, ok: check.ok, issues: check.issues });
      if (check.ok) break;
      repair = `REJET DU SUPERVISEUR sur ta dernière sortie : ${check.issues.map((i) => `- [${i.source}] ${i.message}`).join('; ')}. Corrige et renvoie l'objet JSON complet, conforme au contrat.`;
    }
    return { output, raw, checks, history, attempts: history.length + (checks.length && !history.length ? attempts : 0), ok: checks.at(-1)?.ok ?? false, ms: Date.now() - started, render: this.lastRender };
  }
}
