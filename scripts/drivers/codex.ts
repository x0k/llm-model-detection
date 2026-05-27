import { spawn } from "child_process";
import type {
  ModelDriver,
  ModelResponse,
  GenerationParams,
  DriverOptions,
} from "./types.ts";

const DEFAULT_BINARY = "codex";

export const codexDriver: ModelDriver = {
  name: "codex",

  async call(
    model: string,
    prompt: string,
    params: GenerationParams,
    options?: DriverOptions,
  ): Promise<ModelResponse> {
    const binary = options?.binary ?? DEFAULT_BINARY;
    const timeout = options?.timeout ?? 120_000;

    return new Promise((resolve, reject) => {
      const proc = spawn(binary, ["exec", "-m", model, "--json"], {
        timeout,
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";

      proc.stdout.on("data", (data: Buffer) => {
        stdout += data.toString();
      });
      proc.stderr.on("data", (data: Buffer) => {
        stderr += data.toString();
      });

      proc.on("close", (code) => {
        if (code !== 0 && !stdout) {
          reject(new Error(`codex exited with code ${code}: ${stderr}`));
          return;
        }

        let response = "";
        let inputTokens = 0;
        let outputTokens = 0;
        let reasoningTokens = 0;
        let cachedTokens = 0;

        for (const line of stdout.trim().split("\n")) {
          try {
            const event = JSON.parse(line);
            if (
              event.type === "item.completed" &&
              event.item?.type === "agent_message"
            ) {
              response += event.item.text || "";
            }
            if (event.type === "turn.completed" && event.usage) {
              inputTokens = event.usage.input_tokens ?? 0;
              outputTokens = event.usage.output_tokens ?? 0;
              reasoningTokens = event.usage.reasoning_output_tokens ?? 0;
              cachedTokens = event.usage.cached_input_tokens ?? 0;
            }
          } catch {}
        }

        resolve({
          response,
          tokens: {
            input: inputTokens,
            output: outputTokens,
            reasoning: reasoningTokens,
            total: inputTokens + outputTokens,
          },
          cost: 0,
          model,
        });
      });

      proc.on("error", reject);
      proc.stdin.write(prompt);
      proc.stdin.end();
    });
  },
};
