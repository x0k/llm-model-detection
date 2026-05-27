import { readFileSync, writeFileSync, existsSync } from "fs";
import { join, dirname } from "path";

interface RawOutput {
  provider: string;
  model: string;
  category: string;
  prompt_file: string;
  response: string;
  tokens: { input: number; output: number; reasoning: number; total: number };
  cost: number;
  error?: string;
}

const ROOT = join(dirname(new URL(import.meta.url).pathname), "..");

function jaccardSimilarity(a: string, b: string): number {
  const setA = new Set(a.toLowerCase().split(/\s+/).filter(Boolean));
  const setB = new Set(b.toLowerCase().split(/\s+/).filter(Boolean));
  const intersection = new Set([...setA].filter((x) => setB.has(x)));
  const union = new Set([...setA, ...setB]);
  return union.size === 0 ? 0 : intersection.size / union.size;
}

function lengthSimilarity(lenA: number, lenB: number): number {
  if (lenA === 0 && lenB === 0) return 1;
  if (lenA === 0 || lenB === 0) return 0;
  return Math.min(lenA, lenB) / Math.max(lenA, lenB);
}

function compareResponses(baseline: RawOutput, candidate: RawOutput) {
  const lexical = jaccardSimilarity(baseline.response, candidate.response);
  const length = lengthSimilarity(
    baseline.response.length,
    candidate.response.length,
  );

  const bCode = (baseline.response.match(/```/g) || []).length;
  const cCode = (candidate.response.match(/```/g) || []).length;
  const codeSim = lengthSimilarity(bCode, cCode);

  const bLists = (baseline.response.match(/^[-*]\s/gm) || []).length;
  const cLists = (candidate.response.match(/^[-*]\s/gm) || []).length;
  const listSim = lengthSimilarity(bLists, cLists);

  const overall = lexical * 0.4 + length * 0.2 + codeSim * 0.2 + listSim * 0.2;

  return { lexical, length, codeSim, listSim, overall };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.error(
      "Usage: node scripts/compare.ts <baseline-provider/model> <candidate-provider/model> [category]",
    );
    console.error(
      "Example: node scripts/compare.ts freemodel/gpt-5.5 opencode/deepseek-v4-flash-free",
    );
    console.error(
      "Example: node scripts/compare.ts freemodel/gpt-5.5 opencode/deepseek-v4-flash-free constraints",
    );
    process.exit(1);
  }

  const baselineKey = args[0];
  const candidateKey = args[1];
  const categoryFilter = args[2];

  const [baselineProvider, baselineModel] = baselineKey.split("/");
  const [candidateProvider, candidateModel] = candidateKey.split("/");

  const rawDir = join(ROOT, "outputs/raw");
  const summaryPath = join(rawDir, "_summary.json");

  if (!existsSync(summaryPath)) {
    console.error("No _summary.json found. Run run-suite.ts first.");
    process.exit(1);
  }

  const outputs = JSON.parse(readFileSync(summaryPath, "utf-8")) as RawOutput[];

  const baselineOutputs = outputs.filter(
    (o) => o.provider === baselineProvider && o.model === baselineModel,
  );
  const candidateOutputs = outputs.filter(
    (o) => o.provider === candidateProvider && o.model === candidateModel,
  );

  if (baselineOutputs.length === 0) {
    console.error(`No outputs found for baseline: ${baselineKey}`);
    process.exit(1);
  }
  if (candidateOutputs.length === 0) {
    console.error(`No outputs found for candidate: ${candidateKey}`);
    process.exit(1);
  }

  console.log(
    `Comparing: ${baselineKey} (baseline) vs ${candidateKey} (candidate)\n`,
  );

  const categories = [...new Set(outputs.map((o) => o.category))].filter(
    Boolean,
  );
  let totalOverall = 0;
  let categoryCount = 0;

  for (const cat of categories) {
    if (categoryFilter && cat !== categoryFilter) continue;

    const bCat = baselineOutputs.filter((o) => o.category === cat);
    const cCat = candidateOutputs.filter((o) => o.category === cat);
    const pairs = Math.min(bCat.length, cCat.length);

    if (pairs === 0) continue;

    let catOverall = 0;
    let pairCount = 0;
    console.log(`Category: ${cat}`);
    console.log("-".repeat(50));

    for (let i = 0; i < pairs; i++) {
      const result = compareResponses(bCat[i], cCat[i]);
      catOverall += result.overall;

      const promptLabel = bCat[i].prompt_file || `#${i + 1}`;
      console.log(
        `  ${promptLabel}: lexical=${(result.lexical * 100).toFixed(1)}% len=${(result.length * 100).toFixed(1)}% overall=${(result.overall * 100).toFixed(1)}%`,
      );
      pairCount++;
    }

    const avgCat = catOverall / pairCount;
    totalOverall += avgCat;
    categoryCount++;
    console.log(`  --- Category avg: ${(avgCat * 100).toFixed(1)}%\n`);
  }

  const overallAvg = totalOverall / categoryCount;
  console.log("=".repeat(50));
  console.log(`Overall similarity: ${(overallAvg * 100).toFixed(1)}%`);
  console.log("=".repeat(50));

  const result = {
    baseline: baselineKey,
    candidate: candidateKey,
    overall_similarity: overallAvg,
  };

  writeFileSync(
    join(
      ROOT,
      "outputs/reports",
      `compare-${baselineProvider}-${baselineModel}-vs-${candidateProvider}-${candidateModel}.json`,
    ),
    JSON.stringify(result, null, 2),
  );
}

main().catch(console.error);
