// Sortie structurée : extraction de JSON tolérante et estimation de taille.

/** Estimation prudente : ~3,5 caractères par token pour du français. */
export function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(String(text).length / 3.5) + 1;
}

/** Retire les balises de bloc markdown et le texte autour du premier objet JSON. */
function stripNoise(text) {
  let t = String(text).trim();
  const fence = t.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  return t;
}

/**
 * Extrait le premier objet ou tableau JSON complet d'une réponse de modèle.
 * Retourne { ok: true, data } ou { ok: false, error, raw }.
 */
export function extractJson(text) {
  const t = stripNoise(text);
  try {
    return { ok: true, data: JSON.parse(t) };
  } catch {}
  const starts = ['{', '['];
  for (const open of starts) {
    const close = open === '{' ? '}' : ']';
    const start = t.indexOf(open);
    if (start === -1) continue;
    const end = t.lastIndexOf(close);
    if (end <= start) continue;
    const candidate = t.slice(start, end + 1);
    try {
      return { ok: true, data: JSON.parse(candidate) };
    } catch {}
    // Variantes fréquentes : virgule finale, guillemets doubles maqués.
    const repaired = candidate
      .replace(/,\s*([}\]])/g, '$1')
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/[\u2018\u2019]/g, "'");
    if (repaired !== candidate) {
      try {
        return { ok: true, data: JSON.parse(repaired), repaired: true };
      } catch {}
    }
  }
  return { ok: false, error: 'Aucun JSON exploitable dans la réponse', raw: text };
}

/** Valide grossièrement une sortie structurée contre un mini-schéma déclaré. */
export function validateShape(data, schema = {}) {
  const errors = [];
  const root = schema.type === 'array' ? 'array' : 'object';
  if (root === 'object' && (typeof data !== 'object' || data === null || Array.isArray(data))) {
    return [`La sortie doit être un objet JSON, reçu : ${Array.isArray(data) ? 'un tableau' : typeof data}`];
  }
  if (root === 'array' && !Array.isArray(data)) return ['La sortie doit être un tableau JSON.'];
  if (root === 'object') {
    for (const [field, spec] of Object.entries(schema.properties ?? {})) {
      const value = data[field];
      const nullable = Array.isArray(spec.type) && spec.type.includes('null');
      if (value === null && nullable) continue;
      if (spec.required !== false && (value === undefined || value === null || value === '')) {
        errors.push(`champ "${field}" manquant ou vide`);
        continue;
      }
      if (value === undefined || value === null) continue;
      if (spec.enum && !spec.enum.includes(value)) {
        errors.push(`champ "${field}" = ${JSON.stringify(value)} hors des valeurs admises [${spec.enum.join(', ')}]`);
      }
      const types = Array.isArray(spec.type) ? spec.type : [spec.type ?? 'string'];
      if (types.includes('number') && !types.includes('string') && typeof value !== 'number') errors.push(`champ "${field}" doit être un nombre`);
      if (types.includes('string') && !types.includes('number') && typeof value !== 'string') errors.push(`champ "${field}" doit être une chaîne`);
      if (types.includes('array') && !Array.isArray(value)) errors.push(`champ "${field}" doit être un tableau`);
      if (spec.type === 'array' && !Array.isArray(value)) errors.push(`champ "${field}" doit être un tableau`);
      if (spec.type === 'object' && (typeof value !== 'object' || value === null || Array.isArray(value))) {
        errors.push(`champ "${field}" doit être un objet`);
      }
      if (spec.minLength && typeof value === 'string' && value.length < spec.minLength) {
        errors.push(`champ "${field}" trop court (min. ${spec.minLength} caractères)`);
      }
      if (spec.minItems && Array.isArray(value) && value.length < spec.minItems) {
        errors.push(`champ "${field}" doit contenir au moins ${spec.minItems} éléments`);
      }
    }
  }
  return errors;
}

/** Sérialise un contrat de sortie en consigne lisible par un modèle. */
export function describeSchema(schema) {
  const lines = [];
  for (const [field, spec] of Object.entries(schema.properties ?? {})) {
    const bits = [spec.type ?? 'string'];
    if (spec.enum) bits.push(`parmi: ${spec.enum.map((v) => JSON.stringify(v)).join(', ')}`);
    if (spec.minLength) bits.push(`min. ${spec.minLength} caractères`);
    if (spec.minItems) bits.push(`au moins ${spec.minItems} éléments`);
    lines.push(`- "${field}" : ${bits.join(', ')} — ${spec.description ?? ''}`);
  }
  return `Réponds UNIQUEMENT par un objet JSON avec exactement ces champs :\n${lines.join('\n')}`;
}
