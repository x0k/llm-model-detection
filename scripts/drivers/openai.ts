import type {
  ModelDriver,
  ModelResponse,
  GenerationParams,
  DriverOptions,
} from "./types.ts";

export const openaiDriver: ModelDriver = {
  name: "openai",

  async call(
    model: string,
    prompt: string,
    params: GenerationParams,
    options?: DriverOptions,
  ): Promise<ModelResponse> {
    const apiKey = process.env[options?.apiKeyEnv ?? "OPENAI_API_KEY"];
    if (!apiKey) {
      throw new Error(
        `OpenAI driver: missing API key (env: ${options?.apiKeyEnv ?? "OPENAI_API_KEY"})`,
      );
    }

    let OpenAI: any;
    try {
      OpenAI = (await import("openai")).default;
    } catch {
      throw new Error(
        'OpenAI driver requires the "openai" package. Install it: npm install openai',
      );
    }

    const client = new OpenAI({
      apiKey,
      baseURL: options?.baseURL,
      organization: options?.organization,
      timeout: options?.timeout ?? 120_000,
      maxRetries: 0,
    });

    const response = await client.chat.completions.create({
      model,
      messages: [{ role: "user", content: prompt }],
      temperature: params.temperature,
      top_p: params.top_p,
      max_tokens: params.max_tokens,
      seed: params.seed ?? undefined,
    });

    const choice = response.choices?.[0];
    const text = choice?.message?.content ?? "";
    const usage = response.usage ?? {
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
    };

    const OPENAI_PRICES: Record<string, { input: number; output: number }> = {
      "gpt-4o": { input: 2.5 / 1_000_000, output: 10.0 / 1_000_000 },
      "gpt-4o-mini": { input: 0.15 / 1_000_000, output: 0.6 / 1_000_000 },
      "gpt-4o-2024-08-06": { input: 2.5 / 1_000_000, output: 10.0 / 1_000_000 },
      "gpt-4o-mini-2024-07-18": {
        input: 0.15 / 1_000_000,
        output: 0.6 / 1_000_000,
      },
    };
    const pricing = OPENAI_PRICES[model] ?? {
      input: 2.5 / 1_000_000,
      output: 10.0 / 1_000_000,
    };
    const estimatedCost =
      usage.prompt_tokens * pricing.input +
      usage.completion_tokens * pricing.output;

    return {
      response: text,
      tokens: {
        input: usage.prompt_tokens,
        output: usage.completion_tokens,
        reasoning: 0,
        total: usage.total_tokens,
      },
      cost: estimatedCost,
      model: response.model ?? model,
    };
  },
};
