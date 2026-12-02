import type { FullConfig } from "@playwright/test";

export default async function stopTestServer(config: FullConfig) {
  const baseURL = config.projects[0]?.use.baseURL;
  if (!baseURL) return;
  await fetch(new URL("/__test/shutdown", baseURL), {
    method: "POST",
    signal: AbortSignal.timeout(3000),
  }).catch(() => undefined);
}
