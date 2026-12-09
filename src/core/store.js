'use strict';
/**
 * Persistenza su file JSON (scrittura atomica: file temporaneo + rename).
 *   data/cell.json     configurazione cella (linee, stazioni, IO, utensile)
 *   data/recipes.json  ricette pallet
 *   data/state.json    contatori di produzione (sopravvivono al riavvio)
 */

const fs = require('fs');
const path = require('path');
const { defaultCell, defaultRecipe, defaultLine, defaultStation, defaultInterlayer } = require('./model');
const { standardLayout, sampleRecipe } = require('./layout');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(`[store] file ${file} non leggibile: ${e.message}`);
    return fallback;
  }
}

function writeJsonAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

/** Unisce i default con i dati salvati (per compatibilità tra versioni) */
function deepDefaults(def, val) {
  if (Array.isArray(def)) return Array.isArray(val) ? val : def;
  if (def && typeof def === 'object') {
    const out = {};
    const v = val && typeof val === 'object' ? val : {};
    Object.keys(def).forEach((k) => { out[k] = deepDefaults(def[k], v[k]); });
    Object.keys(v).forEach((k) => { if (!(k in out)) out[k] = v[k]; });
    return out;
  }
  return val === undefined ? def : val;
}

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.files = {
      cell: path.join(dir, 'cell.json'),
      recipes: path.join(dir, 'recipes.json'),
      state: path.join(dir, 'state.json'),
    };
    this.load();
  }

  load() {
    const saved = readJson(this.files.cell, null);
    const cell = deepDefaults(defaultCell(), saved);
    cell.lines = [1, 2].map((id, i) => deepDefaults(defaultLine(id), cell.lines[i]));
    cell.stations = [1, 2].map((id, i) => deepDefaults(defaultStation(id), cell.stations[i]));
    this.cell = cell;
    const recipes = readJson(this.files.recipes, null);
    this.recipes = {};
    Object.keys(recipes || {}).forEach((id) => { this.recipes[id] = this.normalizeRecipe(recipes[id]); });
    // prima installazione: layout standard EXON (postazione del sito) e ricetta d'esempio
    if (!saved) {
      standardLayout(cell);
      if (!recipes) {
        const r = this.normalizeRecipe(sampleRecipe());
        r._rev = 1;
        this.recipes[r.id] = r;
        cell.stations.forEach((s) => { s.recipeId = r.id; });
      }
    }
    this.state = deepDefaults({ stations: {}, sheets: {}, stats: { boxes: 0, cycles: 0 } }, readJson(this.files.state, null));
  }

  normalizeRecipe(r) {
    const d = defaultRecipe(r.id, r.name);
    const out = deepDefaults(d, r);
    out.interlayer = deepDefaults(defaultInterlayer(out.pallet), r.interlayer);
    return out;
  }

  getCell() { return this.cell; }
  saveCell(cell) {
    if (cell) this.cell = cell;
    writeJsonAtomic(this.files.cell, this.cell);
  }

  listRecipes() {
    return Object.keys(this.recipes).sort().map((id) => {
      const r = this.recipes[id];
      return { id: r.id, name: r.name, box: r.box, pallet: r.pallet, layers: r.layers.length, stack: r.stack.length };
    });
  }
  getRecipe(id) { return this.recipes[id] || null; }
  saveRecipe(recipe) {
    const prev = this.recipes[recipe.id];
    const r = this.normalizeRecipe(recipe);
    r._rev = (prev && prev._rev ? prev._rev : 0) + 1;
    this.recipes[r.id] = r;
    writeJsonAtomic(this.files.recipes, this.recipes);
    return r;
  }
  deleteRecipe(id) {
    delete this.recipes[id];
    writeJsonAtomic(this.files.recipes, this.recipes);
  }

  getState() { return this.state; }
  saveState() { writeJsonAtomic(this.files.state, this.state); }
}

module.exports = { Store, deepDefaults };
