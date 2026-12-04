// Logger estructurado (JSON Lines) con rotación diaria de archivos.
import fs from 'node:fs';
import path from 'node:path';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

export class Logger {
  constructor({ dir = null, level = 'info', console: toConsole = true, stream = process.stderr } = {}, bindings = {}, shared = null) {
    this.shared = shared ?? { dir, level, toConsole, stream, file: null, day: null };
    this.bindings = bindings;
    if (!shared && dir) fs.mkdirSync(dir, { recursive: true });
  }

  child(bindings) {
    return new Logger({}, { ...this.bindings, ...bindings }, this.shared);
  }

  _file() {
    const s = this.shared;
    const day = new Date().toISOString().slice(0, 10);
    if (s.day !== day) {
      s.file?.end();
      s.file = fs.createWriteStream(path.join(s.dir, `ccc-${day}.log`), { flags: 'a' });
      s.day = day;
    }
    return s.file;
  }

  log(level, msg, data) {
    const s = this.shared;
    if (LEVELS[level] < LEVELS[s.level]) return;
    const entry = { ts: new Date().toISOString(), level, msg, ...this.bindings, ...(data ?? {}) };
    if (s.dir) this._file().write(JSON.stringify(entry) + '\n');
    if (s.toConsole) {
      const ctx = this.bindings.component ? `[${this.bindings.component}] ` : '';
      s.stream.write(`[${entry.ts}] ${level.toUpperCase().padEnd(5)} ${ctx}${msg}${data ? ' ' + JSON.stringify(data) : ''}\n`);
    }
  }

  debug(m, d) { this.log('debug', m, d); }
  info(m, d) { this.log('info', m, d); }
  warn(m, d) { this.log('warn', m, d); }
  error(m, d) { this.log('error', m, d); }

  close() {
    this.shared.file?.end();
    this.shared.file = null;
    this.shared.day = null;
  }

  // RT-010: los archivos de log se conservan como mínimo `days` días.
  purgeOlderThan(days) {
    const dir = this.shared.dir;
    if (!dir) return 0;
    const cutoff = Date.now() - days * 86400000;
    let n = 0;
    for (const f of fs.readdirSync(dir)) {
      const m = /^ccc-(\d{4}-\d{2}-\d{2})\.log$/.exec(f);
      if (m && Date.parse(m[1]) < cutoff) { fs.rmSync(path.join(dir, f)); n++; }
    }
    return n;
  }
}
