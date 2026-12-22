// Le superviseur : à chaque étape, le Super Conscient vérifie le travail de l'IA réceptrice.
// Deux niveaux : garde-fous déterministes (toujours) et critique par un modèle (optionnelle).

import { GUARDS } from './guards.js';
import { validateShape, extractJson } from '../llm/json.js';
import { buildSystemPrompt } from '../consciousness/prompt-engineer.js';

const CRITIC_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { enum: ['accepte', 'rejete'], description: 'rejete si au moins un critère essentiel échoue' },
    notes: { type: 'object', description: 'critère -> "ok" ou défaut constaté' },
    problems: { type: 'array', description: 'défauts à corriger, vide si accepté' },
  },
};

export class Supervisor {
  constructor({ gateway = null, registry = null, modelId = null, critic = false } = {}) {
    this.gateway = gateway;
    this.registry = registry;
    this.modelId = modelId;
    this.critic = critic;
  }

  /** Vérifications sans modèle : forme (contrat JSON) puis gardes déclarées par la zone. */
  inspect({ zone, output, raw, artifacts, brief = '', inputs = null }) {
    const issues = [];
    const shape = validateShape(output, zone.schema);
    shape.forEach((message) => issues.push({ source: 'contrat', message }));
    for (const name of zone.def.guards ?? []) {
      const guard = GUARDS[name];
      if (!guard) {
        issues.push({ source: 'garde', message: `garde inconnue "${name}"` });
        continue;
      }
      if (name === 'contrat') continue;
      try {
        for (const message of guard(output, { artifacts, brief, inputs, params: zone.guardParams?.[name] ?? {}, raw })) {
          issues.push({ source: name, message });
        }
      } catch (error) {
        issues.push({ source: name, message: `garde en erreur : ${error.message}` });
      }
    }
    return issues;
  }

  /** Critique par un modèle tiers : évalue la sortie contre la grille (rubrique) de la zone. */
  async critique({ zone, output, artifacts, brief }) {
    if (!this.critic || !this.gateway) return { verdict: 'accepte', problems: [], notes: {} };
    const routed = this.registry.route(['critique', 'analyse'], { preferSpeed: true });
    const rubrique = (zone.def.rubrique ?? []).map((r, i) => `${i + 1}. ${r}`).join('\n');
    const system = buildSystemPrompt({
      identity: 'Tu es le superviseur de Kortex. Tu évalues le travail d’une autre IA, tu ne le refais pas.',
      mission: `Vérifier si la sortie de la zone « ${zone.def.nom} » satisfait sa grille. Sois strict sur le fond, indifférent à la formulation.`,
      steps: ['Confronte la sortie à chaque critère de la grille.', 'Rejette uniquement si un critère essentiel échoue ou si un fait est inventé.'],
      schema: CRITIC_SCHEMA,
      guards: ['Ne réécris pas la sortie.'],
    });
    const user = `### BREF\n${brief}\n\n### GRILLE\n${rubrique || '(aucune grille : vérifier cohérence et absence de faits inventés)'}\n\n### ENTRÉES DE LA ZONE\n${JSON.stringify(artifacts, null, 1).slice(0, 6000)}\n\n### SORTIE À ÉVALUER\n${JSON.stringify(output, null, 1)}`;
    const { text } = await this.gateway.complete({ provider: routed.entry.provider, model: routed.entry.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.1, json: true });
    const parsed = extractJson(text);
    if (!parsed.ok) return { verdict: 'accepte', problems: [], notes: {}, error: 'critique illisible' };
    const problems = Array.isArray(parsed.data.problems) ? parsed.data.problems.filter((p) => typeof p === 'string' && p) : [];
    return { verdict: parsed.data.verdict === 'rejete' ? 'rejete' : 'accepte', problems, notes: parsed.data.notes ?? {} };
  }

  async check({ zone, output, raw, artifacts, brief, inputs }) {
    const issues = this.inspect({ zone, output, raw, artifacts, brief, inputs });
    let criticResult = { verdict: 'accepte', problems: [], notes: {} };
    if (!issues.length) {
      criticResult = await this.critique({ zone, output, artifacts, brief });
      for (const problem of criticResult.problems) issues.push({ source: 'critique', message: problem });
    }
    return { ok: issues.length === 0, issues, critic: criticResult };
  }
}
