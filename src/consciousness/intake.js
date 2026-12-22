// Le Super Conscient lit : un premier modèle rapide regarde la requête et la
// conversation, et dit quelles parties de la mémoire universelle sortent du grenier.

import { extractJson, validateShape } from '../llm/json.js';
import { buildSystemPrompt } from './prompt-engineer.js';
import { normalizeTokens } from '../memory/universal-memory.js';

export const INTAKE_SCHEMA = {
  type: 'object',
  properties: {
    intention: { type: 'string', minLength: 8, description: 'ce que le client cherche réellement, en une phrase' },
    langue: { type: 'string', enum: ['français', 'pidgin', 'camfranglais', 'anglais', 'mixte'], description: 'langue dominante du message' },
    registre: { type: 'string', minLength: 3, description: 'ton du client : pressé, méfiant, curieux, familier, sec…' },
    urgence: { enum: ['faible', 'normale', 'haute'], description: 'hâte de conclure' },
    complexite: { type: 'number', description: '0 (demande simple) à 1 (situation embrouillée, plusieurs enjeux)' },
    domaines: { type: 'array', minItems: 1, description: 'sous-ensemble des domaines de mémoire utiles' },
    observation: { type: 'string', description: 'indice noté dans les mots du client, en une phrase' },
  },
};

export class Intake {
  constructor({ gateway, registry, domains, modelId = null, logger = null }) {
    this.gateway = gateway;
    this.registry = registry;
    this.domains = domains; // tous les domaines connus de la mémoire universelle
    this.modelId = modelId;
    this.logger = logger;
  }

  route() {
    return this.registry.route(['lecture', 'analyse'], { preferSpeed: true });
  }

  async read({ userMessage, transcript, profileText }) {
    const routed = this.modelId ? { entry: this.registry.get(this.modelId), score: 1 } : this.route();
    const system = buildSystemPrompt({
      identity: 'Tu es la fonction de lecture du Super Conscient de Kortex. Tu ne réponds jamais au client : tu lis et tu indexes.',
      mission: 'Lire la dernière demande d’un client et la conversation, et décider quelles parties de la mémoire universelle doivent être rappelées pour bien le servir.',
      steps: [
        'Reformule ce que le client cherche réellement (intention), pas ce qu’il a écrit mot pour mot.',
        'Reconnais la langue dominante et le ton (registre) du client.',
        'Évalue l’urgence et la complexité réelle de la situation (0 à 1).',
        'Choisis parmi ces domaines de mémoire CEUX, et seulement ceux, utiles pour cette demande : ' + this.domains.join(' | '),
      ],
      schema: INTAKE_SCHEMA,
      guards: [
        'Ne cite que des domaines de la liste fournie.',
        'Ne réponds pas au client, ne vends rien.',
      ],
    });
    const user = `<<< demande du client >>>\n${userMessage}\n<<< fin demande >>>\n\n<<< conversation jusqu’ici >>>\n${transcript || '(premier message)'}\n<<< fin conversation >>>\n\n<<< fiche client connue >>>\n${profileText || 'aucune'}\n<<< fin fiche client >>>`;
    const { text, model, usage } = await this.gateway.complete({ provider: routed.entry.provider, model: routed.entry.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.2, json: true });
    const parsed = extractJson(text);
    if (!parsed.ok) throw new Error(`Super Conscient : lecture illisible (${parsed.error}) : ${text.slice(0, 120)}`);
    const intake = parsed.data;
    const problems = validateShape(intake, INTAKE_SCHEMA);
    if (problems.length) throw new Error(`Super Conscient : lecture incomplète (${problems.join('; ')})`);
    // Sécurité : un domaine cité mais inconnu est rapproché du domaine connu le plus proche par leurs termes.
    for (const key of Object.keys(intake)) {
      if (typeof intake[key] === 'string') intake[key] = intake[key].trim().replace(/^["'«]+|["'»]+$/g, '').trim();
    }
    intake.domaines = (intake.domaines ?? []).map((d) => this.resolveDomain(d));
    if (!intake.domaines.length) intake.domaines = ['general'];
    if (typeof intake.complexite !== 'number' || Number.isNaN(intake.complexite)) intake.complexite = 0.4;
    intake.complexite = Math.min(1, Math.max(0, intake.complexite));
    return { ...intake, model: routed.entry, score: routed.score, usage };
  }

  resolveDomain(name) {
    if (this.domains.includes(name)) return name;
    const terms = new Set(normalizeTokens(name));
    let best = { domain: 'general', overlap: 0 };
    for (const candidate of this.domains) {
      const overlap = normalizeTokens(candidate).filter((t) => terms.has(t)).length;
      if (overlap > best.overlap) best = { domain: candidate, overlap };
    }
    return best.domain;
  }
}
