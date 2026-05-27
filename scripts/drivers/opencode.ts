import { spawn } from "child_process";
import type {
  ModelDriver,
  ModelResponse,
  GenerationParams,
  DriverOptions,
} from "./types.ts";

const DEFAULT_BINARY = "opencode";

export const opencodeDriver: ModelDriver = {
  name: "opencode",

  async call(
    model: string,
    prompt: string,
    params: GenerationParams,
    options?: DriverOptions,
  ): Promise<ModelResponse> {
    const binary = options?.binary ?? DEFAULT_BINARY;
    const timeout = options?.timeout ?? 120_000;

    return new Promise((resolve, reject) => {
      const args = ["run", "--model", model, "--format", "json"];

      const proc = spawn(binary, args, {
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
          reject(new Error(`opencode exited with code ${code}: ${stderr}`));
          return;
        }

        let response = "";
        let tokens = { input: 0, output: 0, reasoning: 0, total: 0 };
        let cost = 0;

        for (const line of stdout.trim().split("\n")) {
          try {
            const event = JSON.parse(line);
            if (event.type === "text") {
              response += event.part?.text || "";
            }
            if (event.type === "step_finish") {
              tokens = event.part?.tokens ?? tokens;
              cost = event.part?.cost ?? cost;
            }
          } catch {}
        }

        resolve({ response, tokens, cost, model });
      });

      proc.on("error", reject);
      proc.stdin.write(prompt);
      proc.stdin.end();
    });
  },
};
