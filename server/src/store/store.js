// JSON-хранилище состояния. Одна точка записи, атомарная запись через tmp + rename,
// чтобы при падении процесса файл не оказался наполовину записанным.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInitialState } from '../core/initialState.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, '../../data');

export class Store {
  constructor(file = process.env.STATE_FILE || path.join(DATA_DIR, 'state.json')) {
    this.file = file;
    this.state = this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        // Мягкая миграция: недостающие поля берём из начального состояния
        return { ...createInitialState(), ...raw };
      }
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

  reset(part) {
    const fresh = createInitialState();
    if (!part || part === 'all') this.state = fresh;
    else if (part === 'adaptation') this.state.adaptation = fresh.adaptation;
    else if (part === 'mood') this.state.mood = fresh.mood;
    else if (part === 'memory') this.state.memory = fresh.memory;
    else if (part === 'stories') { this.state.stories = fresh.stories; }
    else throw new Error('Неизвестная часть состояния: ' + part);
    this.save();
    return this.state;
  }
}
