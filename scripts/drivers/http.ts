import type {
  ModelDriver,
  ModelResponse,
  GenerationParams,
  DriverOptions,
} from "./types.ts";

export const httpDriver: ModelDriver = {
  name: "http",

  async call(
    model: string,
    prompt: string,
    params: GenerationParams,
    options?: DriverOptions,
  ): Promise<ModelResponse> {
    const baseURL = options?.baseURL;
    if (!baseURL) {
      throw new Error("HTTP driver requires a baseURL in driver options");
    }

    const apiKey = options?.apiKeyEnv
      ? process.env[options.apiKeyEnv]
      : undefined;
    const timeout = options?.timeout ?? 120_000;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      const response = await fetch(
        `${baseURL.replace(/\/$/, "")}/chat/completions`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            model,
            messages: [{ role: "user", content: prompt }],
            temperature: params.temperature,
            top_p: params.top_p,
            max_tokens: params.max_tokens,
            seed: params.seed ?? undefined,
            stream: false,
          }),
          signal: controller.signal,
        },
      );

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new Error(
          `HTTP driver: ${response.status} ${response.statusText}${body ? ` — ${body}` : ""}`,
        );
      }

      const data: any = await response.json();
      const choice = data.choices?.[0];
      const text = choice?.message?.content ?? "";
      const usage = data.usage ?? {
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
      };

      return {
        response: text,
        tokens: {
          input: usage.prompt_tokens,
          output: usage.completion_tokens,
          reasoning: 0,
          total: usage.total_tokens,
        },
        cost: 0,
        model: data.model ?? model,
      };
    } finally {
      clearTimeout(timer);
    }
  },
};
