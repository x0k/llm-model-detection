import {
  readFileSync,
  writeFileSync,
  existsSync,
  readdirSync,
  mkdirSync,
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
  drivers: Record<string, DriverOptions>;
}

const ROOT = join(dirname(new URL(import.meta.url).pathname), "..");

function loadConfig<T>(path: string): T {
  return JSON.parse(readFileSync(join(ROOT, path), "utf-8"));
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.error(
      "Usage: node scripts/run-category.ts <provider-name> <category>",
    );
    console.error(
      "Example: node scripts/run-category.ts freemodel constraints",
    );
    console.error("");
    console.error(
      "Available categories: constraints, long-context, coding, style",
    );
    process.exit(1);
  }

  const [providerName, category] = args;
  const providers = loadConfig<Provider[]>("configs/provider.json");
  const modelParams = loadConfig<ModelConfig>("configs/models.json");
  const runConfig = loadConfig<RunConfig>("configs/run-config.json");

  const categoryConfig = modelParams.categories[category];
  if (!categoryConfig) {
    console.error(`Unknown category: ${category}`);
    console.error(
      `Available: ${Object.keys(modelParams.categories).join(", ")}`,
    );
    process.exit(1);
  }

  const provider = providers.find((p) => p.name === providerName);
  if (!provider) {
    console.error(`Unknown provider: ${providerName}`);
    console.error(
      `Available: ${providers.map((p) => `${p.name}/${p.model}`).join(", ")}`,
    );
    process.exit(1);
  }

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

  const promptDir = join(ROOT, categoryConfig.prompt_dir);
  const promptFiles = readdirSync(promptDir)
    .filter((f) => f.endsWith(".txt"))
    .sort();

  console.log(
    `Running category "${category}" for ${provider.name}/${provider.model}`,
  );
  console.log(`Driver: ${driverName}`);
  console.log(`Found ${promptFiles.length} prompts\n`);

  const results: any[] = [];

  for (const promptFile of promptFiles) {
    const promptPath = join(promptDir, promptFile);
    const prompt = readFileSync(promptPath, "utf-8");

    process.stdout.write(`  [${promptFile}] ... `);

    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= runConfig.retry_attempts; attempt++) {
      try {
        const result = await driver.call(
          modelId,
          prompt,
          modelParams.parameters,
          mergedOptions,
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
        console.log(
          `OK (${result.tokens.output} tokens, $${(result.cost || 0).toFixed(6)})`,
        );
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
      results.push({
        provider: provider.name,
        model: provider.model,
        category,
        prompt_file: promptFile,
        prompt,
        response: "",
        error: lastError.message,
      });
    }
  }

  const outputDir = join(ROOT, modelParams.output.raw_dir);
  if (!existsSync(outputDir)) {
    mkdirSync(outputDir, { recursive: true });
  }

  const outputFile = join(
    outputDir,
    `${provider.name}-${provider.model}-${category}.json`,
  );
  writeFileSync(outputFile, JSON.stringify(results, null, 2));

  const successCount = results.filter((r) => !r.error).length;
  console.log(`\nDone. ${successCount}/${results.length} successful.`);
  console.log(`Output: ${outputFile}`);
}

main().catch(console.error);
