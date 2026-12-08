// JSON-хранилище состояния. Одна точка записи, атомарная запись через tmp + rename,
// чтобы при падении процесса файл не оказался наполовину записанным.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInitialState, createCharacterState, migrateState } from '../core/initialState.js';
import { getCharacter } from '../core/persona.js';
import { defaultAdaptation } from '../core/adaptation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, '../../data');

export class Store {
  constructor(file = process.env.STATE_FILE || path.join(DATA_DIR, 'state.json')) {
    this.file = file;
    this.state = this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.file)) return migrateState(JSON.parse(fs.readFileSync(this.file, 'utf8')));
    } catch (e) {
      // Повреждённый файл не удаляем, а откладываем в сторону
      const bak = this.file.replace(/\.json$/, `.${Date.now()}.bak`);
      try { fs.renameSync(this.file, bak); } catch {}
      console.error('[store] state.json повреждён, сохранён как', bak, e.message);
    }
    return createInitialState();
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  /** Изменить состояние и сразу сохранить. */
  update(fn) {
    fn(this.state);
    this.save();
    return this.state;
  }

  /** Сбросить часть состояния одного персонажа. Устойчивые черты и арки не трогаются. */
  resetCharacter(id, part = 'all') {
    const ch = getCharacter(this.state, id);
    if (!ch) throw Object.assign(new Error('Персонаж не найден'), { status: 404 });
    const fresh = createCharacterState(ch.persona, ch.arcs);
    const rec = ch.rec;
    if (part === 'all') {
      const keep = { id: rec.id, builtin: rec.builtin, persona: rec.persona, arcs: rec.arcs, arcsSource: rec.arcsSource };
      for (const k of Object.keys(rec)) delete rec[k];
      Object.assign(rec, keep, fresh);
    } else if (part === 'adaptation') rec.adaptation = defaultAdaptation();
    else if (part === 'mood') rec.mood = fresh.mood;
    else if (part === 'memory') rec.memory = fresh.memory;
    else if (part === 'stories') {
      rec.stories = fresh.stories;
      rec.memory.timeline = [];
      rec.memory.friends = fresh.memory.friends;
    } else throw Object.assign(new Error('Неизвестная часть состояния: ' + part), { status: 400 });
    this.save();
  }

  /** Полный сброс приложения (все персонажи пользователя удаляются). */
  resetAll() {
    this.state = createInitialState();
    this.save();
  }
}
