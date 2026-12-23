// Kortex — le super conscient. Un seul appel : `kortex.penser(messageClient)`.
// Il lit, trie la mémoire, ingénie le prompt, route, supervise chaque zone, et répond.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDefaultGateway } from './llm/gateway.js';
import { ModelRegistry } from './llm/registry.js';
import { Intake } from './consciousness/intake.js';
import { buildRequestBrief } from './consciousness/prompt-engineer.js';
import { Supervisor } from './cortex/supervisor.js';
import { Role } from './roles/role.js';
import { Session } from './memory/conversation.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function createRegistry() {
  const file = process.env.KORTEX_MODELS_FILE;
  const entries = JSON.parse(fs.readFileSync(file ?? path.join(here, 'llm/models.default.json'), 'utf8')).entries;
  return ModelRegistry.load(entries);
}

export function createGateway(options = {}) {
  return createDefaultGateway(options);
}

export class Kortex {
  static async create({ roleDir, gateway, registry, critic = process.env.KORTEX_CRITIC === '1', minIntervalMs = 1200, maxRepairs = 2, logger = null } = {}) {
    if (!roleDir) throw new Error('roleDir requis : dossier du rôle (contient role.json)');
    const resolvedDir = path.isAbsolute(roleDir) ? roleDir : path.join(here, 'roles', roleDir);
    const gw = gateway ?? createGateway({ minIntervalMs });
    const reg = registry ?? createRegistry();
    const supervisor = new Supervisor({ gateway: gw, registry: reg, critic });
    const role = await Role.load(resolvedDir, { gateway: gw, registry: reg, supervisor, pipelineOptions: { maxRepairs } });
    const intake = new Intake({ gateway: gw, registry: reg, domains: role.domaines });
    return new Kortex({ role, gateway: gw, registry: reg, supervisor, intake, logger });
  }

  constructor({ role, gateway, registry, supervisor, intake, logger }) {
    this.role = role;
    this.gateway = gateway;
    this.registry = registry;
    this.supervisor = supervisor;
    this.intake = intake;
    this.logger = logger;
  }

  /** Un tour de réflexion complet. Retourne la réponse et la trace complète (explicable). */
  async penser(userMessage, session = new Session(), { trace: collect = true } = {}) {
    const started = Date.now();
    const calls = [];
    const transcript = session.conversation.transcript({ maxTurns: 10 });
    // 1. Lecture par le Super Conscient : intention, langue, domaines de mémoire à rappeler.
    const lecture = await this.intake.read({ userMessage, transcript, profileText: session.profile.render() });
    // 2. Budget de contexte : plus la situation est complexe, plus on autorise de mémoire.
    const budgetTokens = 2500 + Math.round(lecture.complexite * 2500);
    const brief = buildRequestBrief({ userMessage, intake: lecture, domains: lecture.domaines, memoryTokens: budgetTokens * this.role.zones.length });
    // 3. Dispatch dans les zones, chacune avec SON contexte, sous supervision.
    // La zone Expression ne voit pas la conversation, mais doit se souvenir de SA propre voix :
    // le Super Conscient lui transmet ses dernières répliques (et rien d'autre).
    const dernieres = session.conversation.messages.filter((m) => m.role === 'assistant').slice(-6).map((m) => `« ${m.content} »`).join('\n');
    const extras = { transcript, fiche_client: session.profile.render(), dernieres_repliques: dernieres || null };
    const run = await this.role.pipeline.run({ brief, extras, memory: this.role.memory, intake: lecture, registry: this.registry, gateway: this.gateway, supervisor: this.supervisor, trace: collect ? calls : null, userMessage, defaultBudgetTokens: budgetTokens });
    const { artifacts } = run;
    const reponse = this.role.replyFrom(artifacts);
    // 4. Mémoire : la conversation et la fiche client se mettent à jour.
    session.conversation.add('user', userMessage).add('assistant', reponse);
    session.profile.update(this.profileSheet(artifacts));
    return {
      reponse,
      session,
      trace: {
        role: this.role.id, date: new Date(started).toISOString(), dureeMs: Date.now() - started,
        reponse, lecture, brief, zones: run.steps, appels: calls, memoire: this.role.memory.stats(), artefacts: artifacts,
      },
    };
  }

  get ask() { return this.penser.bind(this); }

  /** La fiche de compréhension alimente la mémoire client (mappage déclaré dans role.json → fiche). */
  profileSheet(artifacts) {
    const map = this.role.manifest.fiche ?? {};
    const sheet = artifacts[map.zone ?? 'comprehension'] ?? {};
    const picked = {};
    for (const key of ['profil', 'budget', 'langue', 'registre', 'besoin', 'situation']) {
      const source = map[key];
      if (source && sheet[source] !== undefined) picked[key] = sheet[source];
    }
    return picked;
  }
}
