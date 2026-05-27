import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  readdirSync,
} from "fs";
import { join, dirname } from "path";

import { getDriver } from "./drivers/index.ts";
import type { DriverOptions } from "./drivers/types.ts";

interface Provider {
  name: string;
  model: string;
  driver?: string;
  options?: DriverOptions;
  description: string;
}

interface ModelConfig {
  parameters: {
    temperature: number;
    top_p: number;
    max_tokens: number;
    seed: number;
  };
  categories: Record<
    string,
    {
      weight: number;
      prompt_dir: string;
    }
  >;
  output: {
    raw_dir: string;
    scored_dir: string;
    report_dir: string;
  };
}

interface RunConfig {
  retry_attempts: number;
  timeout_seconds: number;
  parallel_limit: number;
  drivers: Record<string, DriverOptions>;
  scoring: {
    methods: string[];
    embedding_model: string;
  };
}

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

const ROOT = join(dirname(new URL(import.meta.url).pathname), "..");

function loadConfig<T>(path: string): T {
  return JSON.parse(readFileSync(join(ROOT, path), "utf-8"));
}

function ensureDir(dir: string) {
  const fullPath = join(ROOT, dir);
  if (!existsSync(fullPath)) mkdirSync(fullPath, { recursive: true });
}

async function runCategory(
  provider: Provider,
  category: string,
  categoryConfig: { weight: number; prompt_dir: string },
  modelParams: ModelConfig,
  runConfig: RunConfig,
  outputs: RawOutput[],
) {
  const promptDir = join(ROOT, categoryConfig.prompt_dir);
  const promptFiles = readdirSync(promptDir)
    .filter((f) => f.endsWith(".txt"))
    .sort();

  const driverName = provider.driver ?? "opencode";
  const globalDriverOpts = runConfig.drivers?.[driverName];
  const mergedOptions: DriverOptions = {
    ...globalDriverOpts,
    ...provider.options,
  };

  const driver = await getDriver(driverName, mergedOptions);

  const modelId =
    driverName === "opencode"
      ? `${provider.name}/${provider.model}`
      : provider.model;

  console.log(
    `  Running ${promptFiles.length} prompts in category "${category}" (driver: ${driverName})...`,
  );

  for (const promptFile of promptFiles) {
    const promptPath = join(promptDir, promptFile);
    const prompt = readFileSync(promptPath, "utf-8");

    const outputFilename = `${provider.name}-${provider.model}-${category}-${promptFile.replace(".txt", "")}.json`;
    const outputPath = join(ROOT, modelParams.output.raw_dir, outputFilename);

    console.log(`    [${promptFile}] sending via ${driverName}...`);

    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= runConfig.retry_attempts; attempt++) {
      try {
        const result = await driver.call(
          modelId,
          prompt,
          modelParams.parameters,
          mergedOptions,
        );

        const output: RawOutput = {
          provider: provider.name,
          model: provider.model,
          driver: driverName,
          category,
          prompt_file: promptFile,
          response: result.response,
          tokens: result.tokens,
          cost: result.cost,
        };

        outputs.push(output);
        writeFileSync(outputPath, JSON.stringify(output, null, 2));
        break;
      } catch (err) {
        lastError = err as Error;
        if (attempt < runConfig.retry_attempts) {
          console.log(
            `    [${promptFile}] retry ${attempt + 1}/${runConfig.retry_attempts}...`,
          );
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    }

    if (lastError) {
      console.error(
        `    [${promptFile}] FAILED after ${runConfig.retry_attempts} retries: ${lastError.message}`,
      );
      outputs.push({
        provider: provider.name,
        model: provider.model,
        driver: driverName,
        category,
        prompt_file: promptFile,
        response: "",
        tokens: { input: 0, output: 0, reasoning: 0, total: 0 },
        cost: 0,
        error: lastError.message,
      });
    }
  }
}

async function main() {
  const providers = loadConfig<Provider[]>("configs/provider.json");
  const modelParams = loadConfig<ModelConfig>("configs/models.json");
  const runConfig = loadConfig<RunConfig>("configs/run-config.json");

  for (const dir of [
    modelParams.output.raw_dir,
    modelParams.output.scored_dir,
    modelParams.output.report_dir,
  ]) {
    ensureDir(dir);
  }

  const allOutputs: RawOutput[] = [];

  for (const provider of providers) {
    console.log(
      `\nProvider: ${provider.name}/${provider.model} (${provider.description})`,
    );
    console.log(`  Driver:  ${provider.driver ?? "opencode"}`);

    for (const [category, categoryConfig] of Object.entries(
      modelParams.categories,
    )) {
      await runCategory(
        provider,
        category,
        categoryConfig,
        modelParams,
        runConfig,
        allOutputs,
      );
    }
  }

  const summaryPath = join(ROOT, modelParams.output.raw_dir, "_summary.json");
  writeFileSync(summaryPath, JSON.stringify(allOutputs, null, 2));
  console.log(`\nDone. Summary written to ${summaryPath}`);
  console.log(`${allOutputs.length} total responses collected.`);
}

main().catch(console.error);
