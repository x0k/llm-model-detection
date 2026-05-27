import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { spawn } from 'child_process';

interface Provider {
  name: string;
  model: string;
  description: string;
}

interface ModelConfig {
  parameters: {
    temperature: number;
    top_p: number;
    max_tokens: number;
    seed: number;
  };
  categories: Record<string, {
    weight: number;
    prompt_dir: string;
  }>;
  output: {
    raw_dir: string;
    scored_dir: string;
    report_dir: string;
  };
}

interface RunConfig {
  open_code_binary: string;
  retry_attempts: number;
  timeout_seconds: number;
}

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');

function loadConfig<T>(path: string): T {
  return JSON.parse(readFileSync(join(ROOT, path), 'utf-8'));
}

async function runOpenCode(
  binary: string,
  model: string,
  prompt: string,
  timeoutMs: number,
): Promise<{ response: string; tokens: any; cost: number }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(binary, ['run', '--model', model, '--format', 'json'], {
      timeout: timeoutMs,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (data: Buffer) => { stdout += data.toString(); });
    proc.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });

    proc.on('close', (code) => {
      if (code !== 0 && !stdout) {
        reject(new Error(`Exit code ${code}: ${stderr}`));
        return;
      }

      let response = '';
      let tokens = { input: 0, output: 0, reasoning: 0, total: 0 };
      let cost = 0;

      for (const line of stdout.trim().split('\n')) {
        try {
          const event = JSON.parse(line);
          if (event.type === 'text') response += event.part?.text || '';
          if (event.type === 'step_finish') {
            tokens = event.part?.tokens || tokens;
            cost = event.part?.cost || cost;
          }
        } catch { }
      }

      resolve({ response, tokens, cost });
    });

    proc.on('error', reject);
    proc.stdin.write(prompt);
    proc.stdin.end();
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.error('Usage: npx tsx scripts/run-category.ts <provider-name> <category>');
    console.error('Example: npx tsx scripts/run-category.ts openai constraints');
    console.error('');
    console.error('Available categories: constraints, long-context, coding, style');
    process.exit(1);
  }

  const [providerName, category] = args;
  const providers = loadConfig<Provider[]>('configs/provider.json');
  const modelParams = loadConfig<ModelConfig>('configs/models.json');
  const runConfig = loadConfig<RunConfig>('configs/run-config.json');

  const categoryConfig = modelParams.categories[category];
  if (!categoryConfig) {
    console.error(`Unknown category: ${category}`);
    console.error(`Available: ${Object.keys(modelParams.categories).join(', ')}`);
    process.exit(1);
  }

  const provider = providers.find(p => p.name === providerName);
  if (!provider) {
    console.error(`Unknown provider: ${providerName}`);
    console.error(`Available: ${providers.map(p => `${p.name}/${p.model}`).join(', ')}`);
    process.exit(1);
  }

  const promptDir = join(ROOT, categoryConfig.prompt_dir);
  const promptFiles = readdirSync(promptDir)
    .filter(f => f.endsWith('.txt'))
    .sort();

  console.log(`Running category "${category}" for ${provider.name}/${provider.model}`);
  console.log(`Found ${promptFiles.length} prompts\n`);

  const results: any[] = [];

  for (const promptFile of promptFiles) {
    const promptPath = join(promptDir, promptFile);
    const prompt = readFileSync(promptPath, 'utf-8');

    process.stdout.write(`  [${promptFile}] ... `);

    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= runConfig.retry_attempts; attempt++) {
      try {
        const result = await runOpenCode(
          runConfig.open_code_binary,
          `${provider.name}/${provider.model}`,
          prompt,
          runConfig.timeout_seconds * 1000,
        );

        const output = {
          provider: provider.name,
          model: provider.model,
          category,
          prompt_file: promptFile,
          prompt,
          response: result.response,
          tokens: result.tokens,
          cost: result.cost,
        };

        results.push(output);
        console.log(`OK (${result.tokens.output} tokens, $${(result.cost || 0).toFixed(6)})`);
        break;
      } catch (err) {
        lastError = err as Error;
        if (attempt < runConfig.retry_attempts) {
          process.stdout.write(`retry ${attempt + 1}... `);
          await new Promise(r => setTimeout(r, 2000));
        }
      }
    }

    if (lastError) {
      console.log(`FAILED: ${lastError.message}`);
      results.push({
        provider: provider.name,
        model: provider.model,
        category,
        prompt_file: promptFile,
        prompt,
        response: '',
        error: lastError.message,
      });
    }
  }

  const outputDir = join(ROOT, modelParams.output.raw_dir);
  if (!existsSync(outputDir)) {
    mkdirSync(outputDir, { recursive: true });
  }

  const outputFile = join(outputDir, `${provider.name}-${provider.model}-${category}.json`);
  writeFileSync(outputFile, JSON.stringify(results, null, 2));

  const successCount = results.filter(r => !r.error).length;
  console.log(`\nDone. ${successCount}/${results.length} successful.`);
  console.log(`Output: ${outputFile}`);
}

main().catch(console.error);
