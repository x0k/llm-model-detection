import { readFileSync, writeFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { getDriver } from "./drivers/index.ts";
import type { DriverOptions } from "./drivers/types.ts";

interface RawOutput {
  provider: string;
  model: string;
  driver?: string;
  category: string;
  prompt_file: string;
  response: string;
  tokens: { input: number; output: number; reasoning: number; total: number };
  cost: number;
  error?: string;
}

interface RunConfig {
  retry_attempts: number;
  timeout_seconds: number;
  drivers: Record<string, DriverOptions>;
}

interface ModelConfig {
  parameters: {
    temperature: number;
    top_p: number;
    max_tokens: number;
    seed: number;
  };
  output: {
    raw_dir: string;
  };
}

const ROOT = join(dirname(new URL(import.meta.url).pathname), "..");

async function main() {
  const rawDir = join(ROOT, "outputs/raw");
  const summaryPath = join(rawDir, "_summary.json");

  if (!existsSync(summaryPath)) {
    console.error("No _summary.json found. Run run-suite.ts first.");
    process.exit(1);
  }

  const allOutputs = JSON.parse(readFileSync(summaryPath, "utf-8")) as RawOutput[];
  const failed = allOutputs.filter((o) => o.error);
  const succeeded = allOutputs.filter((o) => !o.error);

  if (failed.length === 0) {
    console.log("No failed cases to retry.");
    return;
  }

  console.log(`Found ${failed.length} failed cases. Retrying...\n`);

  const modelConfig = loadConfig<ModelConfig>("configs/models.json");
  const runConfig = loadConfig<RunConfig>("configs/run-config.json");

  for (const entry of failed) {
    const driverName = entry.driver ?? "opencode";
    const globalDriverOpts = runConfig.drivers?.[driverName];
    const driver = await getDriver(driverName, globalDriverOpts);

    const modelId = driverName === "opencode"
      ? `${entry.provider}/${entry.model}`
      : entry.model;

    const promptDir = join(ROOT, `prompts/${entry.category}`);
    const promptPath = join(promptDir, entry.prompt_file);
    const prompt = readFileSync(promptPath, "utf-8");

    const outputFilename = `${entry.provider}-${entry.model}-${entry.category}-${entry.prompt_file.replace(".txt", "")}.json`;
    const outputPath = join(rawDir, outputFilename);

    process.stdout.write(`  [${entry.provider}/${entry.model}] ${entry.category}/${entry.prompt_file} ... `);

    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= runConfig.retry_attempts; attempt++) {
      try {
        const result = await driver.call(modelId, prompt, modelConfig.parameters, globalDriverOpts);

        const updated: RawOutput = {
          provider: entry.provider,
          model: entry.model,
          driver: driverName,
          category: entry.category,
          prompt_file: entry.prompt_file,
          response: result.response,
          tokens: result.tokens,
          cost: result.cost,
        };

        writeFileSync(outputPath, JSON.stringify(updated, null, 2));
        succeeded.push(updated);
        console.log(`OK (${result.tokens.output} tokens)`);
        break;
      } catch (err) {
        lastError = err as Error;
        if (attempt < runConfig.retry_attempts) {
          process.stdout.write(`retry ${attempt + 1}... `);
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    }

    if (lastError) {
      console.log(`FAILED: ${lastError.message}`);
      succeeded.push(entry);
    }
  }

  writeFileSync(summaryPath, JSON.stringify(succeeded, null, 2));
  const stillFailed = succeeded.filter((o) => o.error).length;
  console.log(`\nDone. ${succeeded.length - stillFailed}/${succeeded.length} successful. ${stillFailed} still failing.`);
}

function loadConfig<T>(path: string): T {
  return JSON.parse(readFileSync(join(ROOT, path), "utf-8"));
}

main().catch(console.error);
