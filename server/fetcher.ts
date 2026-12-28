import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { LocationSearchResult, WidgetDataSource, WidgetHttpRequest } from "../shared/schema";

const execFileAsync = promisify(execFile);

export interface FetchSourceOptions {
  state?: Record<string, unknown>;
  allowCommands?: boolean;
  signal?: AbortSignal;
}

export function interpolateStateTemplate(
  template: string,
  state: Record<string, unknown> = {},
  encodeUri = false,
): string {
  return template.replace(/\{\{\s*state\.([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, keyPath: string) => {
    const parts = keyPath.split(".");
    let cur: unknown = state;
    for (const part of parts) {
      if (cur && typeof cur === "object" && part in (cur as Record<string, unknown>)) {
        cur = (cur as Record<string, unknown>)[part];
      } else {
        return match;
      }
    }
    if (cur === null || cur === undefined) return "";
    const str = String(cur);
    return encodeUri ? encodeURIComponent(str) : str;
  });
}

async function runHttpRequest(
  req: WidgetHttpRequest,
  state: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  const url = interpolateStateTemplate(req.url, state, true);
  const parsedUrl = new URL(url);
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new Error(`Unsupported URL protocol: ${parsedUrl.protocol}`);
  }

  const headers: Record<string, string> = {
    "User-Agent": "paseo-panel/0.1",
    Accept: req.format === "text" ? "text/plain, */*" : "application/json, */*",
  };
  if (req.headers) {
    for (const [k, v] of Object.entries(req.headers)) {
      headers[k] = interpolateStateTemplate(v, state, false);
    }
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), req.timeoutMs ?? 10000);
  const onExternalAbort = () => controller.abort();
  if (signal?.aborted) {
    controller.abort();
  } else {
    signal?.addEventListener("abort", onExternalAbort, { once: true });
  }

  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method: req.method ?? "GET",
      headers,
      body: req.body ? interpolateStateTemplate(req.body, state, false) : undefined,
      signal: controller.signal,
    });
    text = await response.text();
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", onExternalAbort);
  }
  if (!response.ok) {
    const preview = text.replace(/\s+/g, " ").trim().slice(0, 140);
    throw new Error(`HTTP ${response.status} ${response.statusText}${preview ? `: ${preview}` : ""}`);
  }

  if (req.format === "text") {
    return text;
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(
      `Expected JSON from ${parsedUrl.hostname}, got invalid JSON: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

export async function fetchWidgetDataSource(
  source: WidgetDataSource,
  options: FetchSourceOptions = {},
): Promise<{ changed: boolean; data: unknown }> {
  const state = options.state ?? {};

  if (source.kind === "static") {
    return { changed: false, data: undefined };
  }

  if (source.kind === "http") {
    const data = await runHttpRequest(
      {
        url: source.url,
        method: source.method,
        headers: source.headers,
        body: source.body,
        format: source.format,
        timeoutMs: source.timeoutMs,
      },
      state,
      options.signal,
    );
    return { changed: true, data };
  }

  if (source.kind === "multi_http") {
    const entries = Object.entries(source.requests);
    const results = await Promise.all(
      entries.map(async ([key, req]) => {
        const value = await runHttpRequest(req, state, options.signal);
        return [key, value] as const;
      }),
    );
    return { changed: true, data: Object.fromEntries(results) };
  }

  if (source.kind === "command") {
    if (options.allowCommands === false) {
      throw new Error("Command data sources are disabled in Panel settings.");
    }
    const shell = process.platform === "win32" ? "cmd.exe" : "/bin/sh";
    const args = process.platform === "win32" ? ["/c", source.command] : ["-c", source.command];
    const { stdout } = await execFileAsync(shell, args, {
      cwd: source.cwd || process.cwd(),
      timeout: source.timeoutMs ?? 10000,
      maxBuffer: 2 * 1024 * 1024,
      signal: options.signal,
    });
    const out = stdout.trim();
    if (source.format === "text") {
      return { changed: true, data: out };
    }
    try {
      return { changed: true, data: JSON.parse(out) };
    } catch (err) {
      throw new Error(
        `Command did not output valid JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return { changed: false, data: undefined };
}

const FALLBACK_CITIES: Array<LocationSearchResult & { aliases: string[] }> = [
  { name: "Shanghai", admin1: "Shanghai", country: "China", latitude: 31.2304, longitude: 121.4737, timezone: "Asia/Shanghai", aliases: ["上海", "shanghai"] },
  { name: "Beijing", admin1: "Beijing", country: "China", latitude: 39.9042, longitude: 116.4074, timezone: "Asia/Shanghai", aliases: ["北京", "beijing"] },
  { name: "Shenzhen", admin1: "Guangdong", country: "China", latitude: 22.5431, longitude: 114.0579, timezone: "Asia/Shanghai", aliases: ["深圳", "shenzhen"] },
  { name: "Guangzhou", admin1: "Guangdong", country: "China", latitude: 23.1291, longitude: 113.2644, timezone: "Asia/Shanghai", aliases: ["广州", "guangzhou"] },
  { name: "Hangzhou", admin1: "Zhejiang", country: "China", latitude: 30.2741, longitude: 120.1551, timezone: "Asia/Shanghai", aliases: ["杭州", "hangzhou"] },
  { name: "Chengdu", admin1: "Sichuan", country: "China", latitude: 30.5728, longitude: 104.0668, timezone: "Asia/Shanghai", aliases: ["成都", "chengdu"] },
  { name: "Nanjing", admin1: "Jiangsu", country: "China", latitude: 32.0603, longitude: 118.7969, timezone: "Asia/Shanghai", aliases: ["南京", "nanjing"] },
  { name: "Wuhan", admin1: "Hubei", country: "China", latitude: 30.5928, longitude: 114.3055, timezone: "Asia/Shanghai", aliases: ["武汉", "wuhan"] },
  { name: "Hong Kong", admin1: "Hong Kong", country: "China", latitude: 22.3193, longitude: 114.1694, timezone: "Asia/Hong_Kong", aliases: ["香港", "hong kong", "hk"] },
  { name: "Taipei", admin1: "Taipei", country: "Taiwan", latitude: 25.033, longitude: 121.5654, timezone: "Asia/Taipei", aliases: ["台北", "臺北", "taipei"] },
  { name: "Tokyo", admin1: "Tokyo", country: "Japan", latitude: 35.6762, longitude: 139.6503, timezone: "Asia/Tokyo", aliases: ["东京", "東京", "tokyo"] },
  { name: "Osaka", admin1: "Osaka", country: "Japan", latitude: 34.6937, longitude: 135.5023, timezone: "Asia/Tokyo", aliases: ["大阪", "osaka"] },
  { name: "Seoul", admin1: "Seoul", country: "South Korea", latitude: 37.5665, longitude: 126.978, timezone: "Asia/Seoul", aliases: ["首尔", "seoul"] },
  { name: "Singapore", admin1: "Singapore", country: "Singapore", latitude: 1.3521, longitude: 103.8198, timezone: "Asia/Singapore", aliases: ["新加坡", "singapore"] },
  { name: "San Francisco", admin1: "California", country: "United States", latitude: 37.7749, longitude: -122.4194, timezone: "America/Los_Angeles", aliases: ["旧金山", "三藩市", "san francisco", "sf"] },
  { name: "New York", admin1: "New York", country: "United States", latitude: 40.7128, longitude: -74.006, timezone: "America/New_York", aliases: ["纽约", "new york", "nyc"] },
  { name: "Seattle", admin1: "Washington", country: "United States", latitude: 47.6062, longitude: -122.3321, timezone: "America/Los_Angeles", aliases: ["西雅图", "seattle"] },
  { name: "Los Angeles", admin1: "California", country: "United States", latitude: 34.0522, longitude: -118.2437, timezone: "America/Los_Angeles", aliases: ["洛杉矶", "los angeles", "la"] },
  { name: "London", admin1: "England", country: "United Kingdom", latitude: 51.5072, longitude: -0.1276, timezone: "Europe/London", aliases: ["伦敦", "london"] },
  { name: "Paris", admin1: "Île-de-France", country: "France", latitude: 48.8566, longitude: 2.3522, timezone: "Europe/Paris", aliases: ["巴黎", "paris"] },
  { name: "Berlin", admin1: "Berlin", country: "Germany", latitude: 52.52, longitude: 13.405, timezone: "Europe/Berlin", aliases: ["柏林", "berlin"] },
  { name: "Sydney", admin1: "New South Wales", country: "Australia", latitude: -33.8688, longitude: 151.2093, timezone: "Australia/Sydney", aliases: ["悉尼", "sydney"] },
];

function matchFallbackCities(query: string): LocationSearchResult[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return FALLBACK_CITIES.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.aliases.some((alias) => alias.includes(q) || q.includes(alias)),
  )
    .slice(0, 6)
    .map(({ aliases: _aliases, ...rest }) => rest);
}

export async function searchLocations(
  query: string,
  language?: string,
  signal?: AbortSignal,
): Promise<LocationSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const lang = (language ?? "en").split("-")[0] || "en";
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    trimmed,
  )}&count=6&language=${encodeURIComponent(lang)}&format=json`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  const onExternalAbort = () => controller.abort();
  if (signal?.aborted) {
    controller.abort();
  } else {
    signal?.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "paseo-panel/0.1",
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      return matchFallbackCities(trimmed);
    }
    const payload = (await response.json()) as {
      results?: Array<{
        name?: string;
        admin1?: string;
        country?: string;
        latitude?: number;
        longitude?: number;
        timezone?: string;
      }>;
    };
    const mapped: LocationSearchResult[] = (payload.results ?? [])
      .filter(
        (r): r is Required<Pick<typeof r, "name" | "latitude" | "longitude">> & typeof r =>
          typeof r.name === "string" &&
          typeof r.latitude === "number" &&
          typeof r.longitude === "number",
      )
      .map((r) => ({
        name: r.name,
        admin1: r.admin1,
        country: r.country,
        latitude: r.latitude,
        longitude: r.longitude,
        timezone: r.timezone,
      }));
    if (mapped.length > 0) return mapped;
    return matchFallbackCities(trimmed);
  } catch {
    return matchFallbackCities(trimmed);
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", onExternalAbort);
  }
}
