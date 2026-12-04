import fs from 'node:fs/promises';
import path from 'node:path';

const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export async function listDocuments(dir) {
  const out = [];
  for (const name of await fs.readdir(dir)) {
    if (!/\.(txt|md)$/i.test(name)) continue;
    const st = await fs.stat(path.join(dir, name));
    out.push({ name, size: st.size, modifiedAt: st.mtime.toISOString() });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function search(dir, query, limit) {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  const results = [];
  for (const doc of await listDocuments(dir)) {
    const text = await fs.readFile(path.join(dir, doc.name), 'utf8');
    const folded = fold(text);
    const nameHit = terms.every((t) => fold(doc.name).includes(t));
    const score = terms.reduce((acc, t) => acc + (folded.split(t).length - 1), 0);
    if (!nameHit && !terms.every((t) => folded.includes(t))) continue;
    const idx = folded.indexOf(terms[0]);
    const start = Math.max(0, idx - 80);
    results.push({ document: doc.name, score: score + (nameHit ? 10 : 0), snippet: (start > 0 ? '…' : '') + text.slice(start, start + 240).replace(/\s+/g, ' ').trim() + '…' });
  }
  return results.sort((a, b) => b.score - a.score).slice(0, limit);
}
