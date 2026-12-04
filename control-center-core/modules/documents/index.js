import fs from 'node:fs/promises';
import path from 'node:path';
import { listDocuments, search } from './lib/search.js';

export default {
  async activate(ctx) {
    const dir = ctx.dataDir;
    await fs.mkdir(dir, { recursive: true });
    if (!(await listDocuments(dir)).length) {
      await fs.writeFile(path.join(dir, 'bienvenida.md'), '# Sistema documental\n\nColoque documentos .txt o .md en este directorio para que puedan buscarse desde Control Center Core.\n');
    }
    return {
      async buscar({ query, limit }) {
        const results = await search(dir, query, limit);
        return { query, total: results.length, results };
      },
      async listar() {
        return { documents: await listDocuments(dir) };
      },
      async guardar({ name, content }, { caller }) {
        const safe = path.basename(name);
        await fs.writeFile(path.join(dir, safe), content, 'utf8');
        ctx.audit({ event: 'document_saved', action: 'guardar', result: 'success', finalState: safe, details: { by: caller?.username, bytes: Buffer.byteLength(content) } });
        return { saved: safe };
      },
    };
  },
};
