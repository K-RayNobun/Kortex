// Rôle cérébral : un dossier qui transforme Kortex en un spécialiste.
// role.json décrit les zones ; chaque zone possède son prompt, ses exemples, ses compétences ;
// memoire/ contient les domaines de la mémoire universelle ; donnees/ les données structurées.

import fs from 'node:fs';
import path from 'node:path';
import { Zone } from '../cortex/zone.js';
import { Pipeline } from '../cortex/pipeline.js';
import { UniversalMemory } from '../memory/universal-memory.js';
import { parseMarkdown } from '../memory/universal-memory.js';

/** Découpe un prompt système en blocs `## Titre` ; les listes "- " deviennent des tableaux. */
function parseSystemPrompt(markdown) {
  const { meta, body } = parseMarkdown(markdown);
  const sections = { ...meta };
  for (const part of body.split(/^##\s+/m).filter((p) => p.trim())) {
    const newline = part.indexOf('\n');
    const title = (newline === -1 ? part : part.slice(0, newline)).trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    const content = (newline === -1 ? '' : part.slice(newline)).trim();
    const lines = content.split('\n').map((l) => l.trim()).filter(Boolean);
    const items = lines.filter((l) => l.startsWith('- ')).map((l) => l.slice(2).trim());
    const canonical = title.startsWith('etapes') ? 'etapes' : title.startsWith('raisonnement') ? 'raisonnement' : title.startsWith('interdits') ? 'interdits' : title;
    sections[canonical] = items.length && items.length === lines.length ? items : content;
  }
  return sections;
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const exists = (file) => fs.existsSync(file);

export class Role {
  static readJson(file) { return readJson(file); }

  static async load(dir, { gateway, registry, supervisor, pipelineOptions = {} } = {}) {
    const manifest = readJson(path.join(dir, 'role.json'));
    const memory = new UniversalMemory({ id: `memoire:${manifest.id}` });
    for (const folder of manifest.memoire?.dossiers ?? ['memoire']) {
      memory.ingestDirectory(path.join(dir, folder));
    }
    // Données structurées → une section de mémoire (une seule source de vérité pour les faits).
    const data = {};
    const dataDir = path.join(dir, manifest.donnees?.dossier ?? 'donnees');
    if (exists(dataDir)) {
      for (const file of fs.readdirSync(dataDir).filter((f) => f.endsWith('.json'))) {
        const datum = readJson(path.join(dataDir, file));
        data[file.replace(/\.json$/, '')] = datum;
        if (datum?.markdown) memory.ingestMarkdown(datum.markdown, { source: path.join(dataDir, file), domain: datum.domaine ?? 'general' });
      }
    }
    const zones = [];
    for (const def of manifest.zones) {
      const zoneDir = path.join(dir, def.dossier);
      const systemFile = path.join(zoneDir, 'system.md');
      const system = exists(systemFile) ? parseSystemPrompt(fs.readFileSync(systemFile, 'utf8')) : {};
      const fewShotsFile = path.join(zoneDir, 'fewshots.json');
      const skillsDir = path.join(zoneDir, 'skills');
      const skills = exists(skillsDir) ? fs.readdirSync(skillsDir).filter((f) => f.endsWith('.md')).sort().map((f) => {
        const { meta, body } = parseMarkdown(fs.readFileSync(path.join(skillsDir, f), 'utf8'));
        return { title: meta.titre ?? f.replace(/\.md$/, ''), content: body };
      }) : [];
      const schemaFile = path.join(zoneDir, 'schema.json');
      const schema = exists(schemaFile) ? readJson(schemaFile) : null;
      if (!schema) throw new Error(`zone ${def.id} : schema.json (contrat de sortie) requis`);
      zones.push(new Zone({ ...manifest.zone ?? {}, ...def }, { system, fewShots: exists(fewShotsFile) ? readJson(fewShotsFile) : [], skills, schema }));
    }
    const role = new Role({ dir, manifest, zones, memory, data, pipelineOptions });
    role.armCatalogueGuards();
    return role;
  }

  constructor({ dir, manifest, zones, memory, data, pipelineOptions }) {
    this.dir = dir;
    this.manifest = manifest;
    this.zones = zones;
    this.memory = memory;
    this.data = data;
    this.pipeline = new Pipeline(zones, pipelineOptions);
  }

  get id() { return this.manifest.id; }
  get sortie() {
    const s = this.manifest.sortie ?? {};
    return { zone: s.zone ?? this.zones.at(-1).id, champ: s.champ ?? 'texte', secours: s.secours ?? '…' };
  }
  get domaines() { return this.memory.domainNames; }

  /**
   * Les prix connus (et les fourchettes plancher..prix négociables) alimentent la garde
   * "montants_du_catalogue" de toutes les zones qui l'utilisent : le vendeur ne peut pas
   * prononcer un montant que le catalogue ne justifie pas.
   */
  armCatalogueGuards() {
    const items = [...this.data.catalogue?.items ?? [], ...this.data.catalogue?.lots ?? []];
    const prixConnus = items.flatMap((i) => [i.prix, i.plancher]).filter((v) => Number.isFinite(v) && v > 0)
      .concat(Object.values(this.data?.catalogue?.tarifsAnnexes ?? {}).filter((v) => Number.isFinite(v) && v > 0));
    const fourchettes = items.filter((i) => Number.isFinite(i.plancher) && i.plancher > 0 && i.prix > 0).map((i) => [i.plancher, i.prix]);
    for (const zone of this.zones) {
      if ((zone.def.guards ?? []).includes('montants_du_catalogue')) {
        zone.guardParams.montants_du_catalogue = { prixConnus, fourchettes };
      }
    }
  }

  /** Réponse finale du rôle à partir des artefacts du pipeline. */
  replyFrom(artifacts) {
    const { zone, champ, secours } = this.sortie;
    const value = artifacts[zone]?.[champ];
    return typeof value === 'string' && value.trim() ? value.trim() : secours;
  }

  describe() {
    return {
      id: this.id,
      nom: this.manifest.nom,
      zones: this.zones.map((z) => ({ id: z.id, nom: z.def.nom, aire: z.def.aire, tasks: z.def.tasks, skills: z.assets.skills.map((s) => s.title), fewShots: z.assets.fewShots.length })),
      memoire: this.memory.stats(),
    };
  }
}
