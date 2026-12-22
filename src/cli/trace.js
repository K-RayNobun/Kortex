// Mise en forme lisible de la trace : pourquoi Kortex a répondu cela.

const line = (c = '─') => c.repeat(64);

export function formatTrace(trace, { detail = true } = {}) {
  const out = [];
  const l = trace.lecture ?? {};
  out.push(line('━'), `TRACE KORTEX — rôle ${trace.role} — ${Math.round(trace.dureeMs / 100) / 10} s, ${trace.appels.length} appels modèle`);
  out.push(line(), 'SUPER CONSCIENT — lecture de la requête');
  out.push(`  intention probable : ${l.intention}`);
  out.push(`  langue/registre    : ${l.langue}${l.registre ? ` / ${l.registre}` : ''}   urgence : ${l.urgence}   complexité : ${Math.round((l.complexite ?? 0) * 100)} %`);
  out.push(`  domaines rappelés  : ${(l.domaines ?? []).join(', ')}   modèle de lecture : ${l.model?.id}`);
  out.push(`  observation        : ${l.observation ?? '—'}`);
  for (const a of trace.appels ?? []) out.push(`  appel ${String(a.zone).padEnd(13)} ${a.model.padEnd(20)} essai ${a.attempt}  ${Math.round(a.ms / 100) / 10} s  in ${a.usage?.prompt_tokens ?? '?'} / out ${a.usage?.completion_tokens ?? '?'} tokens`);
  for (const z of trace.zones ?? []) {
    out.push(line(), `ZONE ${z.nom} — ${z.aire}`);
    out.push(`  modèle routé       : ${z.model} (score ${z.score}) via ${z.provider}   tentatives : ${z.attempts}   ${z.ok ? 'validée' : 'NON VALIDÉE'}   ${Math.round(z.ms / 1000)} s`);
    out.push(`  mémoire            : ${z.memory.length ? z.memory.map((m) => `${m.domain}/${m.id.split(':').pop()}`).join(', ') : 'aucune'} (${z.memoryTokens} tokens)`);
    for (const h of z.history ?? []) if (!h.ok) out.push(`  rejet (essai ${h.attempt})  : ${h.issues.map((i) => `[${i.source}] ${i.message}`).join(' | ')}`);
    if (detail) out.push(`  sortie             : ${JSON.stringify(z.output).slice(0, 900)}`);
  }
  out.push(line(), `RÉPONSE : ${trace.reponse ?? ''}`);
  return out.join('\n');
}

export function formatShort(trace) {
  const z = (id) => trace.zones.find((s) => s.zone === id) ?? {};
  const c = z('comprehension').output ?? {};
  const s = z('strategie').output ?? {};
  return `[lecture: ${trace.lecture.langue} · ${Math.round((trace.lecture.complexite ?? 0) * 100)} %] [zone 1: ${c.etape_vente} / ${c.profil_client} / budget ${c.budget_niveau}] [zone 2: ${s.prochain_pas}${s.prix_propose ? ` à ${s.prix_propose} F` : ''}] ${z('strategie').ok && z('comprehension').ok ? '' : '(réserves du superviseur)'} ${Math.round(trace.dureeMs / 1000)} s`;
}
