// Moteur de prompt engineering : les bonnes pratiques, appliquées de façon mécanique
// et déclarées (le traceur peut montrer quelle technique a servi à quelle zone).

import { describeSchema } from '../llm/json.js';

/**
 * Assemble le prompt système d'une IA réceptrice.
 * L'ordre suit l'importance décroissante pour un modèle : identité → mission →
 * méthode de raisonnement → contrat de sortie → exemples → savoir → garde-fous.
 */
export function buildSystemPrompt({
  identity,
  mission,
  steps = [],
  schema = null,
  skills = [],
  fewShots = null,
  memory = '',
  guards = [],
  reasoning = null,
}) {
  const parts = [];
  parts.push(`# RÔLE\n${identity}`);
  parts.push(`# MISSION\n${mission}`);
  if (steps.length) {
    parts.push(`# MÉTHODE DE RAISONNEMENT — suis ces étapes dans l'ordre, sans en sauter\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`);
  }
  if (reasoning) parts.push(`# RAISONNEMENT ATTENDU\n${reasoning}`);
  if (schema) parts.push(`# CONTRAT DE SORTIE\n${describeSchema(schema)}\nAucun texte hors du JSON. Pas de balises markdown.`);
  if (fewShots?.length) {
    parts.push(`# EXEMPLES (few-shot) — ils montrent la méthode, la profondeur d'analyse et le format. Ne recopie jamais leur contenu : la situation réelle est différente.${fewShots.slice(0, 6).map((ex, i) => `\n${ex.input}\n${ex.output}`).join('')}`);
  }
  for (const skill of skills) {
    parts.push(`# COMPÉTENCE : ${skill.title}\n<<< savoir | ${skill.title} >>>\n${skill.content}\n<<< fin savoir >>>`);
  }
  if (memory) parts.push(`# MÉMOIRE UTILE — extraits sélectionnés pour cette requête, seule source de faits\n${memory}`);
  if (guards.length) parts.push(`# INTERDITS\n${guards.map((g) => `- ${g}`).join('\n')}`);
  return parts.join('\n\n');
}

/** Met en forme des exemples few-shot : entrée → sortie attendue, sans commentaire. */
export function fewShotBlock(examples, { inputLabel = 'SITUATION', outputLabel = 'RÉPONSE' } = {}) {
  return (examples ?? []).map((ex) => ({
    input: `${inputLabel} : ${typeof ex.input === 'string' ? ex.input : JSON.stringify(ex.input)}`,
    output: `${outputLabel} : ${typeof ex.output === 'string' ? ex.output : JSON.stringify(ex.output)}`,
  }));
}

/**
 * Le "bref de requête" : la demande brute reformulée par le Super Conscient en
 * consigne nette (intention restituée, langue, contraintes, périmètre de mémoire).
 * C'est ce bref — et non la demande brute — qui entre dans les zones.
 */
export function buildRequestBrief({ userMessage, intake, domains, memoryTokens, steps = [] }) {
  const lines = [
    '### BREF DE REQUÊTE — établi par le Super Conscient avant dispatch',
    `- Demande brute du client : « ${userMessage} »`,
    `- Intention réelle probable : ${intake.intention}`,
    `- Langue / registre du client : ${intake.langue}${intake.registre ? ` / ${intake.registre}` : ''}`,
    `- Urgence : ${intake.urgence} ; complexité : ${Math.round((intake.complexite ?? 0) * 100)} %`,
    `- Domaines de mémoire mobilisés : ${domains.length ? domains.join(', ') : 'aucun'} (${memoryTokens} tokens fournis)`,
    `- Observation de lecture : ${intake.observation ?? 'aucune'}`,
  ];
  if (steps.length) lines.push(`- Marche à suivre pour cette zone : ${steps.join(' → ')}`);
  return lines.join('\n');
}

const LABELS = { dernieres_repliques: 'MES DERNIÈRES RÉPLIQUES AU CLIENT', transcript: 'CONVERSATION JUSQU\'ICI', fiche_client: 'FICHE CLIENT CONNUE' };

/** Paquet d'entrée d'une zone : bref + seuls les artefacts de sortie autorisés. */
export function buildZoneUserPrompt({ brief, artifacts = {}, extra = {} }) {
  const blocks = [brief];
  for (const [name, value] of Object.entries({ ...artifacts, ...extra })) {
    if (value === undefined || value === null) continue;
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 1);
    blocks.push(`<<< ${LABELS[name] ?? name} >>>\n${text}\n<<< fin ${LABELS[name] ?? name} >>>`);
  }
  return blocks.join('\n\n');
}
