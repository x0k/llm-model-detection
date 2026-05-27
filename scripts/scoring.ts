import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { computeEmbeddings, cosineSimilarity } from './drivers/embedding.ts';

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

interface ModelConfig {
  parameters: Record<string, number>;
  categories: Record<string, { weight: number; prompt_dir: string }>;
  output: { raw_dir: string; scored_dir: string; report_dir: string };
}

interface CategoryScore {
  category: string;
  weight: number;
  prompt_count: number;
  success_count: number;
  pass_rate: number;
  avg_output_tokens: number;
  total_cost: number;
}

interface ProviderScore {
  provider: string;
  model: string;
  categories: CategoryScore[];
  overall_score: number;
  total_cost: number;
}

interface ComparisonResult {
  baseline: string;
  candidate: string;
  baseline_provider: string;
  candidate_provider: string;
  similarity_scores: Record<string, number>;
  overall_similarity: number;
}

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');

function loadConfig<T>(path: string): T {
  return JSON.parse(readFileSync(join(ROOT, path), 'utf-8'));
}

function jaccardSimilarity(a: string, b: string): number {
  const setA = new Set(a.toLowerCase().split(/\s+/).filter(Boolean));
  const setB = new Set(b.toLowerCase().split(/\s+/).filter(Boolean));
  const intersection = new Set([...setA].filter(x => setB.has(x)));
  const union = new Set([...setA, ...setB]);
  return union.size === 0 ? 0 : intersection.size / union.size;
}

function formatSimilarity(text: string): number {
  const bulletsA = (text.match(/^[-*]\s/gm) || []).length;
  const bulletsB = (text.match(/```/g) || []).length;
  const codeBlocks = (text.match(/```/g) || []).length;
  const lists = (text.match(/^\d+\.\s/gm) || []).length;
  const headers = (text.match(/^#{1,6}\s/gm) || []).length;
  return Math.min(1, (bulletsA + bulletsB + codeBlocks + lists + headers) / 20);
}

function responseLengthSimilarity(lenA: number, lenB: number): number {
  if (lenA === 0 && lenB === 0) return 1;
  if (lenA === 0 || lenB === 0) return 0;
  const ratio = Math.min(lenA, lenB) / Math.max(lenA, lenB);
  return ratio;
}

function computeSimilarity(
  baselineResp: string,
  candidateResp: string,
  category: string,
  embeddingSim?: number,
): { lexical: number; length: number; format: number; embedding: number } {
  const lexical = jaccardSimilarity(baselineResp, candidateResp);
  const length = responseLengthSimilarity(baselineResp.length, candidateResp.length);
  const format = formatSimilarity(baselineResp);
  const embedding = embeddingSim ?? 0;

  return { lexical, length, format, embedding };
}

function scoreCategory(
  outputs: RawOutput[],
  category: string,
  weight: number,
): { category_score: CategoryScore; responses: RawOutput[] } {
  const catOutputs = outputs.filter(o => o.category === category);
  const successCount = catOutputs.filter(o => !o.error).length;
  const passRate = catOutputs.length > 0 ? successCount / catOutputs.length : 0;
  const avgTokens = successCount > 0
    ? catOutputs.filter(o => !o.error).reduce((s, o) => s + (o.tokens?.output || 0), 0) / successCount
    : 0;
  const totalCost = catOutputs.reduce((s, o) => s + (o.cost || 0), 0);

  return {
    category_score: {
      category,
      weight,
      prompt_count: catOutputs.length,
      success_count: successCount,
      pass_rate: passRate,
      avg_output_tokens: avgTokens,
      total_cost: totalCost,
    },
    responses: catOutputs,
  };
}

function scoreProvider(outputs: RawOutput[], modelConfig: ModelConfig): ProviderScore {
  const categories: CategoryScore[] = [];
  let overallScore = 0;

  for (const [cat, catConfig] of Object.entries(modelConfig.categories)) {
    const { category_score } = scoreCategory(outputs, cat, catConfig.weight);
    categories.push(category_score);
    overallScore += category_score.pass_rate * category_score.weight;
  }

  return {
    provider: outputs[0]?.provider || 'unknown',
    model: outputs[0]?.model || 'unknown',
    categories,
    overall_score: overallScore,
    total_cost: outputs.reduce((s, o) => s + (o.cost || 0), 0),
  };
}

async function compareProviders(baseline: ProviderScore, candidate: ProviderScore, outputs: RawOutput[], modelConfig: ModelConfig): Promise<ComparisonResult> {
  const similarityScores: Record<string, number> = {};

  const baselineOutputs = outputs.filter(
    o => o.provider === baseline.provider && o.model === baseline.model
  );
  const candidateOutputs = outputs.filter(
    o => o.provider === candidate.provider && o.model === candidate.model
  );

  const embedMethod = process.env['EMBEDDING_METHOD'] || 'tfidf';
  const embedModel = process.env['EMBEDDING_MODEL'] || 'text-embedding-3-small';

  const baselineTexts = baselineOutputs.map(o => o.response).filter(Boolean);
  const candidateTexts = candidateOutputs.map(o => o.response).filter(Boolean);
  const allTexts = [...baselineTexts, ...candidateTexts];

  let baselineEmbeds: Map<string, number[]> = new Map();
  let candidateEmbeds: Map<string, number[]> = new Map();
  if (allTexts.length > 0) {
    try {
      console.log(`  Computing embeddings (${embedMethod}) for ${allTexts.length} texts...`);
      const embedVectors = await computeEmbeddings(allTexts, embedMethod, embedModel);
      for (let i = 0; i < baselineTexts.length; i++) {
        baselineEmbeds.set(baselineTexts[i], embedVectors[i]);
      }
      for (let i = 0; i < candidateTexts.length; i++) {
        candidateEmbeds.set(candidateTexts[i], embedVectors[baselineTexts.length + i]);
      }
    } catch (err) {
      console.warn(`  Embedding failed: ${(err as Error).message}. Falling back to lexical only.`);
    }
  }

  for (const [cat, catConfig] of Object.entries(modelConfig.categories)) {
    const bCat = baselineOutputs.filter(o => o.category === cat).sort((a, b) => a.prompt_file.localeCompare(b.prompt_file));
    const cCat = candidateOutputs.filter(o => o.category === cat).sort((a, b) => a.prompt_file.localeCompare(b.prompt_file));

    const pairs = Math.min(bCat.length, cCat.length);
    if (pairs === 0) {
      similarityScores[cat] = 0;
      continue;
    }

    let totalSimilarity = 0;
    for (let i = 0; i < pairs; i++) {
      const br = bCat[i]?.response || '';
      const cr = cCat[i]?.response || '';

      let embeddingSim = 0;
      const bVec = baselineEmbeds.get(br);
      const cVec = candidateEmbeds.get(cr);
      if (bVec && cVec) {
        embeddingSim = cosineSimilarity(bVec, cVec);
      }

      if (!br && !cr) {
        totalSimilarity += 1;
      } else if (!br || !cr) {
        totalSimilarity += 0;
      } else {
        const sim = computeSimilarity(br, cr, cat, embeddingSim);
        totalSimilarity += (sim.lexical * 0.3 + sim.length * 0.15 + sim.format * 0.1 + sim.embedding * 0.45);
      }
    }

    similarityScores[cat] = totalSimilarity / pairs;
  }

  let overallSimilarity = 0;
  for (const [cat, catConfig] of Object.entries(modelConfig.categories)) {
    overallSimilarity += (similarityScores[cat] || 0) * catConfig.weight;
  }

  return {
    baseline: `${baseline.provider}/${baseline.model}`,
    candidate: `${candidate.provider}/${candidate.model}`,
    baseline_provider: baseline.provider,
    candidate_provider: candidate.provider,
    similarity_scores: similarityScores,
    overall_similarity: overallSimilarity,
  };
}

function generateReport(
  providerScores: ProviderScore[],
  comparisons: ComparisonResult[],
  modelConfig: ModelConfig,
): string {
  let report = '';

  report += 'LLM Model Detection - Evaluation Report\n';
  report += '========================================\n\n';

  report += 'Providers Tested:\n';
  for (const ps of providerScores) {
    report += `  ${ps.provider}/${ps.model}\n`;
  }
  report += '\n';

  report += 'Per-Provider Scores:\n';
  report += '--------------------\n\n';
  for (const ps of providerScores) {
    report += `${ps.provider}/${ps.model}:\n`;
    report += `  Overall Score: ${(ps.overall_score * 100).toFixed(1)}%\n`;
    report += `  Total Cost:    $${ps.total_cost.toFixed(6)}\n`;
    for (const cs of ps.categories) {
      report += `  ${cs.category}: ${(cs.pass_rate * 100).toFixed(1)}% pass rate, ${cs.avg_output_tokens.toFixed(0)} avg tokens\n`;
    }
    report += '\n';
  }

  report += 'Behavioral Similarity Analysis (lexical 30% + length 15% + format 10% + embedding 45%):\n';
  report += '----------------------------------------------------------------------\n\n';

  const baseline = comparisons.length > 0 ? comparisons[0].baseline : '';

  for (const comp of comparisons) {
    report += `${comp.candidate} vs ${comp.baseline}:\n`;
    report += `  Overall Similarity: ${(comp.overall_similarity * 100).toFixed(1)}%\n`;
    for (const [cat, sim] of Object.entries(comp.similarity_scores)) {
      report += `  ${cat}: ${(sim * 100).toFixed(1)}%\n`;
    }
    report += '\n';
  }

  const sortedComparisons = [...comparisons]
    .filter(c => c.candidate !== baseline)
    .sort((a, b) => b.overall_similarity - a.overall_similarity);

  if (sortedComparisons.length > 0) {
    const bestMatch = sortedComparisons[0];
    report += '=== CONCLUSION ===\n\n';
    report += `Claimed model: ${baseline}\n\n`;
    report += `Observed behavior:\n`;
    report += `  Closest match -> ${bestMatch.candidate} (${(bestMatch.overall_similarity * 100).toFixed(1)}%)\n\n`;
    report += 'All comparisons:\n';
    for (const comp of sortedComparisons) {
      report += `  ${comp.candidate}: ${(comp.overall_similarity * 100).toFixed(1)}%\n`;
    }
  }

  return report;
}

async function main() {
  const modelConfig = loadConfig<ModelConfig>('configs/models.json');
  const rawDir = join(ROOT, modelConfig.output.raw_dir);
  const scoredDir = join(ROOT, modelConfig.output.scored_dir);
  const reportDir = join(ROOT, modelConfig.output.report_dir);

  for (const dir of [scoredDir, reportDir]) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }

  const summaryPath = join(rawDir, '_summary.json');
  if (!existsSync(summaryPath)) {
    console.error('No _summary.json found. Run run-suite.ts first.');
    process.exit(1);
  }

  const outputs = JSON.parse(readFileSync(summaryPath, 'utf-8')) as RawOutput[];

  const providerModels = [...new Set(outputs.map(o => `${o.provider}|${o.model}`))];
  const providerScores: ProviderScore[] = [];
  const comparisons: ComparisonResult[] = [];

  for (const pm of providerModels) {
    const [provider, model] = pm.split('|');
    const provOutputs = outputs.filter(o => o.provider === provider && o.model === model);
    const score = scoreProvider(provOutputs, modelConfig);
    providerScores.push(score);
  }

  const baseline = providerScores[0];
  if (baseline) {
    for (let i = 1; i < providerScores.length; i++) {
      console.log(`\nComparing ${baseline.provider}/${baseline.model} vs ${providerScores[i].provider}/${providerScores[i].model}...`);
      const comp = await compareProviders(baseline, providerScores[i], outputs, modelConfig);
      comparisons.push(comp);
    }
  }

  const scoredPath = join(scoredDir, 'scores.json');
  writeFileSync(scoredPath, JSON.stringify({ provider_scores: providerScores, comparisons }, null, 2));

  const report = generateReport(providerScores, comparisons, modelConfig);
  const reportPath = join(reportDir, 'report.txt');
  writeFileSync(reportPath, report);

  console.log(report);
  console.log(`\nFull scores: ${scoredPath}`);
  console.log(`Report: ${reportPath}`);
}

main().catch(console.error);
