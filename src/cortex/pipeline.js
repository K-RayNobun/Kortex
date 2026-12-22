// Le pipeline cortical : les zones travaillent en séquence, chacune dans son contexte,
// et ne se transmettent que des ARTEFACTS DE SORTIE (paquets nerveux), jamais leur contexte.

import { estimateTokens } from '../llm/json.js';

export class Pipeline {
  constructor(zones, { maxRepairs = 2 } = {}) {
    this.zones = zones;
    this.maxRepairs = maxRepairs;
  }

  /**
   * inputs par zone = bref (commun) + artefacts déclarés (sorties des zones amont) + extras.
   * `extras` (transcription, fiche client) ne vont qu'aux zones qui les déclarent.
   */
  static inputsFor(zone, { brief, artifacts, extras }) {
    const declared = zone.def.inputs ?? [];
    const picked = {};
    for (const name of declared) if (artifacts[name] !== undefined) picked[name] = artifacts[name];
    const extra = {};
    for (const name of declared) if (extras[name] !== undefined) extra[name] = extras[name];
    return { brief, artifacts: picked, extra };
  }

  async run({ brief, extras = {}, memory, intake, registry, gateway, supervisor, trace, userMessage, defaultBudgetTokens = 3000 }) {
    const artifacts = {};
    if (extras.dernieres_repliques) artifacts.__dernieres_repliques = extras.dernieres_repliques; // visible des gardes, jamais des zones
    const steps = [];
    for (const zone of this.zones) {
      const inputs = Pipeline.inputsFor(zone, { brief, artifacts, extras });
      // Sélection mémoire propre à la zone : domaines imposés par le rôle, sinon ceux choisis par le Super Conscient.
      let memorySelection = null;
      if (memory && zone.def.memory !== false) {
        const domainList = zone.def.memory?.domains ?? intake.domaines;
        const budget = zone.def.memory?.budgetTokens ?? defaultBudgetTokens;
        memorySelection = memory.select({
          query: `${userMessage}\n${intake.intention}\n${zone.def.memory?.boost ?? ''}`,
          domains: domainList,
          budgetTokens: budget,
          maxSections: zone.def.memory?.maxSections ?? 8,
        });
      }
      const routed = registry.route(zone.def.tasks, { preferSpeed: Boolean(zone.def.preferSpeed) });
      const result = await zone.run({ inputs, memorySelection, routed, gateway, registry, supervisor, artifacts, brief, maxRepairs: this.maxRepairs, trace });
      artifacts[zone.id] = result.output;
      steps.push({
        zone: zone.id, nom: zone.def.nom, aire: zone.def.aire, model: routed.entry.id, provider: routed.entry.provider, score: routed.score,
        memory: memorySelection?.rationale ?? [], memoryTokens: memorySelection?.tokens ?? 0,
        attempts: result.attempts, ok: result.ok, checks: result.checks, history: result.history, ms: result.ms,
        output: result.output,
      });
      if (!result.ok) steps.at(-1).avertissement = 'zone non validée après corrections : sortie conservée avec réserves';
    }
    return { artifacts, steps };
  }
}

export { estimateTokens };
