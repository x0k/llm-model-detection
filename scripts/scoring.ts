import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'fs';
import { join, dirname } from 'path';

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
): { lexical: number; length: number; format: number } {
  const lexical = jaccardSimilarity(baselineResp, candidateResp);
  const length = responseLengthSimilarity(baselineResp.length, candidateResp.length);
  const format = formatSimilarity(baselineResp);

  return { lexical, length, format };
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

function compareProviders(baseline: ProviderScore, candidate: ProviderScore, outputs: RawOutput[], modelConfig: ModelConfig): ComparisonResult {
  const similarityScores: Record<string, number> = {};

  for (const [cat, catConfig] of Object.entries(modelConfig.categories)) {
    const baselineResponses = outputs.filter(
      o => o.provider === baseline.provider && o.model === baseline.model && o.category === cat
    );
    const candidateResponses = outputs.filter(
      o => o.provider === candidate.provider && o.model === candidate.model && o.category === cat
    );

    const pairs = Math.min(baselineResponses.length, candidateResponses.length);
    if (pairs === 0) {
      similarityScores[cat] = 0;
      continue;
    }

    let totalSimilarity = 0;
    for (let i = 0; i < pairs; i++) {
      const br = baselineResponses[i]?.response || '';
      const cr = candidateResponses[i]?.response || '';
      if (!br && !cr) {
        totalSimilarity += 1;
      } else if (!br || !cr) {
        totalSimilarity += 0;
      } else {
        const sim = computeSimilarity(br, cr, cat);
        totalSimilarity += (sim.lexical * 0.5 + sim.length * 0.3 + sim.format * 0.2);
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

  report += 'Behavioral Similarity Analysis:\n';
  report += '-------------------------------\n\n';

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
      const comp = compareProviders(baseline, providerScores[i], outputs, modelConfig);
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
