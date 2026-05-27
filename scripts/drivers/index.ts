import type { ModelDriver, DriverOptions } from "./types.ts";

const DRIVER_CACHE = new Map<string, ModelDriver>();

export async function getDriver(
  name: string,
  globalOptions?: DriverOptions,
): Promise<ModelDriver> {
  const cached = DRIVER_CACHE.get(name);
  if (cached) return cached;

  let driver: ModelDriver;

  switch (name) {
    case "opencode": {
      const mod = await import("./opencode.ts");
      driver = { ...mod.opencodeDriver };
      break;
    }
    case "openai": {
      const mod = await import("./openai.ts");
      driver = { ...mod.openaiDriver };
      break;
    }
    case "http": {
      const mod = await import("./http.ts");
      driver = { ...mod.httpDriver };
      break;
    }
    case "codex": {
      const mod = await import("./codex.ts");
      driver = { ...mod.codexDriver };
      break;
    }
    default:
      throw new Error(
        `Unknown driver: "${name}". Available: opencode, openai, http, codex`,
      );
  }

  DRIVER_CACHE.set(name, driver);
  return driver;
}

export function clearDriverCache(): void {
  DRIVER_CACHE.clear();
}

export { type ModelDriver, type DriverOptions } from "./types.ts";
