// Registre des modèles : qui sait faire quoi, et vers quel fournisseur appeler.

/**
 * Domaines de compétence reconnus par le routeur. Chaque zone corticale
 * déclare les siens, chaque modèle déclare ceux où il a fait ses preuves.
 */
export const TASKS = Object.freeze([
  'lecture', // lire une requête, en extraire intention, langue, urgence
  'comprehension', // comprendre la situation, profiler, lire entre les lignes
  'analyse',
  'strategie', // décider du prochain pas
  'negociation', // échanger de la valeur, gérer les objections de prix
  'resolution',
  'expression', // formuler dans un registre de langue donné
  'style',
  'traduction',
  'synthese',
  'code',
  'math',
  'critique', // évaluer la production d'une autre IA
]);

const normalise = (tags = []) => tags.map((t) => String(t).toLowerCase().trim()).filter(Boolean);

export class ModelRegistry {
  constructor(entries = []) {
    this.entries = new Map();
    for (const entry of entries) this.add(entry);
  }

  add(entry) {
    const { id, provider, model } = entry;
    if (!id || !provider || !model) throw new Error('entrée de registre invalide : id, provider et model requis');
    const unknown = normalise(entry.strengths).filter((t) => !TASKS.includes(t));
    if (unknown.length) throw new Error(`compétences inconnues pour "${id}" : ${unknown.join(', ')}`);
    this.entries.set(id, {
      quality: 3, // 1..5
      speed: 3, // 1..5
      cost: 3, // 1 (cher) .. 5 (économique)
      contextWindow: 128000,
      strengths: [],
      ...entry,
      strengths: normalise(entry.strengths),
    });
    return this;
  }

  get(id) {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`modèle inconnu : "${id}" (connus : ${[...this.entries.keys()].join(', ')})`);
    return entry;
  }

  list() {
    return [...this.entries.values()];
  }

  /**
   * Choisi le modèle dont les compétences recouvrent le mieux `tasks`.
   * Le recouvrement pèse 60 %, la qualité 25 %, la rapidité 15 %
   * (inversés quand `preferSpeed`). Sans recouvrement : repli sur la qualité.
   */
  route(tasks, { preferSpeed = false, exclude = [] } = {}) {
    const wanted = normalise(tasks);
    if (!wanted.length) throw new Error('route : au moins une tâche requise');
    const qW = preferSpeed ? 0.15 : 0.25;
    const sW = preferSpeed ? 0.25 : 0.15;
    const scored = this.list()
      .filter((entry) => !exclude.includes(entry.id))
      .map((entry) => {
        const hits = wanted.filter((t) => entry.strengths.includes(t));
        const coverage = hits.length / wanted.length;
        const score = 0.6 * coverage + qW * (entry.quality / 5) + sW * (entry.speed / 5);
        return { entry, score: Number(score.toFixed(3)), coverage: Number(coverage.toFixed(2)), hits };
      })
      .sort((a, b) => b.score - a.score);
    if (!scored.length) throw new Error('route : aucun modèle candidat');
    const best = scored[0];
    if (best.coverage === 0) {
      const fallback = [...scored].sort((a, b) => b.entry.quality - a.entry.quality)[0];
      fallback.note = 'aucun modèle ne déclare ces compétences ; repli sur le plus qualitatif';
      return fallback;
    }
    return best;
  }

  /** Charge un registre depuis un fichier JSON ; sinon, registre par défaut. */
  static load(entries) {
    return new ModelRegistry(entries);
  }
}
