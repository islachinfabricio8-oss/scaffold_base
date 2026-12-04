// RT-017: respaldos manuales y automáticos (cada 24 h) de la base de datos operativa.
import fs from 'node:fs';
import path from 'node:path';

export class BackupService {
  constructor({ db, dir, keep, audit, logger }) {
    Object.assign(this, { db, dir, keep, audit, logger });
    this.lastBackup = null;
    fs.mkdirSync(dir, { recursive: true });
  }

  create({ actor = 'system', reason = 'manual' } = {}) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(this.dir, `ccc-${ts}.db`);
    const started = Date.now();
    try {
      this.db.prepare('VACUUM INTO ?').run(file);
      const info = { file: path.basename(file), size: fs.statSync(file).size, createdAt: new Date().toISOString(), durationMs: Date.now() - started, reason };
      this.lastBackup = info;
      this.audit.record({ event: 'backup.created', source: 'core:backup', action: reason, actor, result: 'success', finalState: info.file, details: info });
      this.prune();
      return info;
    } catch (err) {
      this.audit.record({ event: 'backup.failed', source: 'core:backup', action: reason, actor, result: 'failure', severity: 'error', finalState: 'sin respaldo', details: { error: err.message } });
      throw err;
    }
  }

  list() {
    return fs.readdirSync(this.dir)
      .filter((f) => /^ccc-.*\.db$/.test(f))
      .map((f) => {
        const st = fs.statSync(path.join(this.dir, f));
        return { file: f, size: st.size, createdAt: st.mtime.toISOString() };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  prune() {
    for (const b of this.list().slice(this.keep)) fs.rmSync(path.join(this.dir, b.file), { force: true });
  }
}
