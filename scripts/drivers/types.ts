export interface GenerationParams {
  temperature: number;
  top_p: number;
  max_tokens: number;
  seed?: number;
}

export interface ModelResponse {
  response: string;
  tokens: { input: number; output: number; reasoning: number; total: number };
  cost: number;
  model: string;
}

export interface DriverOptions {
  apiKeyEnv?: string;
  baseURL?: string;
  organization?: string;
  timeout?: number;
  binary?: string;
  [key: string]: unknown;
}

export interface ModelDriver {
  name: string;
  call(model: string, prompt: string, params: GenerationParams, options?: DriverOptions): Promise<ModelResponse>;
}
