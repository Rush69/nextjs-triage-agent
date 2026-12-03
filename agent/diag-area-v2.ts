/**
 * diag-area-v2.ts — one-off diagnostic: rerank ALL 45 areas per issue (no cosine
 * shortlist, no decide step). Is the reranker alone a better area predictor?
 * Run: npx tsx agent/diag-area-v2.ts (writes phase1/area-diag-v2.json)
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { cosine, embedTexts, rerank } from './sie';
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

  const areaVecs = await embedTexts(areas.map((a) => ({ id: a.name, text: `${a.name}: ${a.description}` })));
  const allItems = areas.map((a) => ({ id: a.name, text: `${a.name}: ${a.description}` }));

  const rows: Record<string, unknown>[] = [];
  for (const issue of heldout.issues) {
    const trueArea = issue.labels.find((l) => areas.some((a) => a.name.toLowerCase() === l.toLowerCase())) ?? null;
    const text = issueText(issue);
    const issueVec = (await embedTexts([{ id: '__issue__', text }])).get('__issue__')!;
    const cosTop10 = areas
      .map((a) => ({ name: a.name, score: cosine(issueVec, areaVecs.get(a.name) ?? []) }))
      .sort((x, y) => y.score - x.score)
      .slice(0, 10);
    const rankedAll = await rerank(text, allItems);
    const sorted = [...rankedAll].sort((a, b) => b.score - a.score);
    const top1 = sorted[0]?.id ?? null;
    const top3 = sorted.slice(0, 3).map((r) => r.id);
    rows.push({
      number: issue.number,
      trueArea,
      inCosTop10: trueArea ? cosTop10.some((s) => s.name === trueArea) : false,
      rerankAllTop1: top1,
      rerankAllTop1Score: sorted[0]?.score ?? 0,
      inRerankAllTop3: trueArea ? top3.includes(trueArea) : false,
    });
    console.log(`#${issue.number} true=${trueArea} cosTop10=${rows[rows.length - 1]['inCosTop10']} rerankAllTop1=${top1} (s=${(sorted[0]?.score ?? 0).toFixed(3)}) inTop3=${rows[rows.length - 1]['inRerankAllTop3']}`);
  }
  const inCos = rows.filter((r) => r['inCosTop10']).length;
  const top1Hit = rows.filter((r) => r['rerankAllTop1'] === r['trueArea']).length;
  const top3Hit = rows.filter((r) => r['inRerankAllTop3']).length;
  console.log(`\nTrue area in cosine top-10: ${inCos}/30`);
  console.log(`Rerank-all-45 top-1 == true area: ${top1Hit}/30`);
  console.log(`Rerank-all-45 top-3 contains true area: ${top3Hit}/30`);
  fs.mkdirSync(path.join(root, 'phase1'), { recursive: true });
  fs.writeFileSync(path.join(root, 'phase1', 'area-diag-v2.json'), JSON.stringify(rows, null, 2) + '\n', 'utf8');
  logAction({ action: { verb: 'diag', target: 'rerank-all-45 area' }, input: { n: 30 }, output: { inCos, top1Hit, top3Hit }, policyDecision: { allowed: true, reason: 'Diagnostic is read-only.' } });
}

if (require.main === module) {
  main().catch((err: Error) => {
    console.error(`Diag failed: ${err.message}`);
    process.exit(1);
  });
}
