/**
 * diag-area.ts — one-off diagnostic: which stage of predictArea loses the true area?
 * For each held-out area issue: cosine top-10 membership, rerank top-1, decide pick.
 * Run: npx tsx agent/diag-area.ts  (writes phase1/area-diag.json, prints a table)
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { cosine, embedTexts, rerank, decide } from './sie';
import type { Area } from './baseline';
import type { Issue } from './github';
import { logAction, repoRoot } from './log';

function issueText(i: { title: string; body?: string }): string {
  return `${i.title}\n\n${i.body ?? ''}`;
}

async function main(): Promise<void> {
  const root = repoRoot();
  const dataDir = path.join(root, 'data');
  const areas = (JSON.parse(fs.readFileSync(path.join(dataDir, 'areas.json'), 'utf8')) as { areas: Area[] }).areas;
  const heldout = JSON.parse(fs.readFileSync(path.join(dataDir, 'heldout-area-30.json'), 'utf8')) as { issues: Issue[] };

  // Embed all area descriptions once.
  const areaVecs = await embedTexts(areas.map((a) => ({ id: a.name, text: `${a.name}: ${a.description}` })));
  const byName = new Map(areas.map((a) => [a.name, a]));

  const rows: Record<string, unknown>[] = [];
  for (const issue of heldout.issues) {
    const trueArea = issue.labels.find((l) => areas.some((a) => a.name.toLowerCase() === l.toLowerCase())) ?? null;
    const text = issueText(issue);
    const issueVec = (await embedTexts([{ id: '__issue__', text }])).get('__issue__')!;
    const cosTop10 = areas
      .map((a) => ({ name: a.name, score: cosine(issueVec, areaVecs.get(a.name) ?? []) }))
      .sort((x, y) => y.score - x.score)
      .slice(0, 10);
    const ranked = await rerank(text, cosTop10.map((s) => ({ id: s.name, text: `${s.name}: ${byName.get(s.name)?.description ?? ''}` })));
    const rerankTop1 = [...ranked].sort((a, b) => b.score - a.score)[0]?.id ?? null;
    const top5 = [...ranked].sort((a, b) => b.score - a.score).slice(0, 5);
    const options: Record<string, string> = {};
    for (const c of top5) options[c.id] = byName.get(c.id)?.description ?? c.id;
    const probs = await decide('area', 'Which area of the codebase does this issue concern?', options, text.slice(0, 1000));
    const sorted = Object.entries(probs).sort((a, b) => b[1] - a[1]);
    const decideTop = sorted[0]?.[0] ?? null;
    const decideMargin = sorted.length > 1 ? sorted[0][1] - sorted[1][1] : 0;
    rows.push({
      number: issue.number,
      trueArea,
      inCosTop10: trueArea ? cosTop10.some((s) => s.name === trueArea) : false,
      cosRank: trueArea ? cosTop10.findIndex((s) => s.name === trueArea) + 1 || null : null,
      rerankTop1,
      decideTop,
      decideTopProb: sorted[0]?.[1] ?? 0,
      decideMargin: Math.round(decideMargin * 1000) / 1000,
    });
    console.log(`#${issue.number} true=${trueArea} cosTop10=${rows[rows.length - 1]['inCosTop10']} rerankTop1=${rerankTop1} decide=${decideTop} (p=${(sorted[0]?.[1] ?? 0).toFixed(2)}, m=${(decideMargin).toFixed(2)})`);
  }
  const inCos = rows.filter((r) => r['inCosTop10']).length;
  const rerankHit = rows.filter((r) => r['rerankTop1'] === r['trueArea']).length;
  const decideHit = rows.filter((r) => r['decideTop'] === r['trueArea']).length;
  console.log(`\nTrue area in cosine top-10: ${inCos}/30`);
  console.log(`Rerank top-1 == true area: ${rerankHit}/30`);
  console.log(`Decide top == true area: ${decideHit}/30`);
  fs.mkdirSync(path.join(root, 'phase1'), { recursive: true });
  fs.writeFileSync(path.join(root, 'phase1', 'area-diag.json'), JSON.stringify(rows, null, 2) + '\n', 'utf8');
  logAction({ action: { verb: 'diag', target: 'predictArea stages' }, input: { n: 30 }, output: { inCos, rerankHit, decideHit }, policyDecision: { allowed: true, reason: 'Diagnostic is read-only.' } });
}

if (require.main === module) {
  main().catch((err: Error) => {
    console.error(`Diag failed: ${err.message}`);
    process.exit(1);
  });
}
