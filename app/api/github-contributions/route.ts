import { NextResponse } from "next/server";

export type ContributionDay = {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
};

export type ContributionsPayload = {
  username: string;
  selectedYear: string;
  years: string[];
  total: number;
  days: ContributionDay[];
  source: "github-graphql" | "github-api" | "github-html";
  syncedAt: string;
};

const DEFAULT_USERNAME = "WildaGhoniyuJiddan";
const FETCH_TIMEOUT_MS = 8000;
const CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
};

const GRAPHQL_LEVEL_MAP: Record<string, 0 | 1 | 2 | 3 | 4> = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};

function clampLevel(value: number): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0) return 0;
  if (value === 1) return 1;
  if (value === 2) return 2;
  if (value === 3) return 3;
  return 4;
}

function normalizeDays(days: ContributionDay[]): ContributionDay[] {
  return [...days].sort((a, b) => a.date.localeCompare(b.date));
}

function sumCounts(days: ContributionDay[]): number {
  return days.reduce((acc, day) => acc + day.count, 0);
}

async function fetchFromGraphql(
  username: string,
  selectedYear: string,
  token: string,
): Promise<ContributionsPayload> {
  const isLast = selectedYear === "last";
  const from = isLast ? undefined : `${selectedYear}-01-01T00:00:00Z`;
  const to = isLast ? undefined : `${selectedYear}-12-31T23:59:59Z`;

  const query = `
    query($login: String!, $from: DateTime, $to: DateTime) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) {
          contributionYears
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
                contributionLevel
              }
            }
          }
        }
      }
    }
  `;

  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "portfolio-signal-network",
    },
    body: JSON.stringify({
      query,
      variables: { login: username, from, to },
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`GitHub GraphQL responded with ${response.status}`);
  }

  const json = (await response.json()) as {
    errors?: Array<{ message: string }>;
    data?: {
      user?: {
        contributionsCollection?: {
          contributionYears?: number[];
          contributionCalendar?: {
            totalContributions?: number;
            weeks?: Array<{
              contributionDays?: Array<{
                date: string;
                contributionCount: number;
                contributionLevel: string;
              }>;
            }>;
          };
        };
      };
    };
  };

  if (json.errors?.length) {
    throw new Error(json.errors[0].message);
  }

  const collection = json.data?.user?.contributionsCollection;
  const calendar = collection?.contributionCalendar;
  if (!calendar?.weeks) {
    throw new Error("Missing contributionCalendar in GraphQL response");
  }

  const days = normalizeDays(
    calendar.weeks.flatMap((week) =>
      (week.contributionDays ?? []).map((day) => ({
        date: day.date,
        count: Math.max(0, Number(day.contributionCount) || 0),
        level: GRAPHQL_LEVEL_MAP[day.contributionLevel] ?? 0,
      })),
    ),
  );

  const years = (collection?.contributionYears ?? [])
    .map(String)
    .sort((a, b) => Number(b) - Number(a));

  return {
    username,
    selectedYear,
    years: years.length ? years : [String(new Date().getUTCFullYear())],
    total: typeof calendar.totalContributions === "number" ? calendar.totalContributions : sumCounts(days),
    days,
    source: "github-graphql",
    syncedAt: new Date().toISOString(),
  };
}

type JogruberResponse = {
  total?: Record<string, number>;
  contributions?: Array<{
    date: string;
    count: number;
    level: number;
  }>;
};

async function fetchFromContributionsApi(
  username: string,
  selectedYear: string,
): Promise<ContributionsPayload> {
  const baseUrl = `https://github-contributions-api.jogruber.de/v4/${encodeURIComponent(username)}`;
  const fetchOptions: RequestInit = {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  };

  const [allRes, lastRes] = await Promise.all([
    fetch(baseUrl, fetchOptions),
    selectedYear === "last" ? fetch(`${baseUrl}?y=last`, fetchOptions) : Promise.resolve(null),
  ]);

  if (!allRes.ok) {
    throw new Error(`Contributions API responded with ${allRes.status}`);
  }

  const allJson = (await allRes.json()) as JogruberResponse;
  const years = Object.keys(allJson.total ?? {})
    .filter((key) => /^\d{4}$/.test(key))
    .sort((a, b) => Number(b) - Number(a));

  let sourceContributions = allJson.contributions ?? [];
  let total = 0;

  if (selectedYear === "last") {
    if (lastRes?.ok) {
      const lastJson = (await lastRes.json()) as JogruberResponse;
      sourceContributions = lastJson.contributions ?? sourceContributions;
      total = lastJson.total?.lastYear ?? sumCounts(
        sourceContributions.map((item) => ({
          date: item.date,
          count: Math.max(0, Number(item.count) || 0),
          level: clampLevel(Number(item.level) || 0),
        })),
      );
    } else {
      total = sumCounts(
        sourceContributions.map((item) => ({
          date: item.date,
          count: Math.max(0, Number(item.count) || 0),
          level: clampLevel(Number(item.level) || 0),
        })),
      );
    }
  } else {
    sourceContributions = sourceContributions.filter((item) => item.date.startsWith(`${selectedYear}-`));
    total = allJson.total?.[selectedYear] ?? sumCounts(
      sourceContributions.map((item) => ({
        date: item.date,
        count: Math.max(0, Number(item.count) || 0),
        level: clampLevel(Number(item.level) || 0),
      })),
    );
  }

  const days = normalizeDays(
    sourceContributions.map((item) => ({
      date: item.date,
      count: Math.max(0, Number(item.count) || 0),
      level: clampLevel(Number(item.level) || 0),
    })),
  );

  if (!days.length) {
    throw new Error(`No contribution days found for year ${selectedYear}`);
  }

  return {
    username,
    selectedYear,
    years: years.length ? years : [String(new Date().getUTCFullYear())],
    total,
    days,
    source: "github-api",
    syncedAt: new Date().toISOString(),
  };
}

async function fetchFromGitHubHtml(
  username: string,
  selectedYear: string,
): Promise<ContributionsPayload> {
  const base = `https://github.com/users/${encodeURIComponent(username)}/contributions`;
  const url = selectedYear === "last"
    ? base
    : `${base}?from=${selectedYear}-01-01&to=${selectedYear}-12-31`;

  const response = await fetch(url, {
    headers: {
      Accept: "text/html",
      "User-Agent": "portfolio-signal-network",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`GitHub HTML responded with ${response.status}`);
  }

  const html = await response.text();

  const tooltipCounts = new Map<string, number>();
  const tooltipRegex = /<tool-tip\b[^>]*\bfor="([^"]+)"[^>]*>([\s\S]*?)<\/tool-tip>/g;
  for (const match of html.matchAll(tooltipRegex)) {
    const id = match[1];
    const text = match[2].replace(/<[^>]+>/g, " ").trim();
    const countMatch = /(\d[\d,]*)\s+contribution/i.exec(text);
    tooltipCounts.set(id, countMatch ? Number(countMatch[1].replace(/,/g, "")) : 0);
  }

  const days: ContributionDay[] = [];
  const tdRegex = /<td\b[^>]*\bdata-date="(\d{4}-\d{2}-\d{2})"[^>]*>/g;
  for (const match of html.matchAll(tdRegex)) {
    const tag = match[0];
    const date = match[1];
    const levelMatch = /\bdata-level="(\d)"/.exec(tag);
    const idMatch = /\bid="([^"]+)"/.exec(tag);
    const level = clampLevel(levelMatch ? Number(levelMatch[1]) : 0);
    const count = idMatch ? (tooltipCounts.get(idMatch[1]) ?? (level > 0 ? 1 : 0)) : (level > 0 ? 1 : 0);
    days.push({ date, count, level });
  }

  if (!days.length) {
    throw new Error("Could not parse contribution cells from GitHub HTML");
  }

  const sortedDays = normalizeDays(days);
  const totalMatch = /(\d[\d,]*)\s+contributions\s+in\s+(?:the\s+last\s+year|\d{4})/i.exec(html);
  const total = totalMatch ? Number(totalMatch[1].replace(/,/g, "")) : sumCounts(sortedDays);

  const yearSet = new Set<string>();
  for (const match of html.matchAll(/id="year-link-(\d{4})"/g)) {
    yearSet.add(match[1]);
  }
  if (!yearSet.size) {
    yearSet.add(String(new Date().getUTCFullYear()));
  }

  return {
    username,
    selectedYear,
    years: Array.from(yearSet).sort((a, b) => Number(b) - Number(a)),
    total,
    days: sortedDays,
    source: "github-html",
    syncedAt: new Date().toISOString(),
  };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const rawYear = url.searchParams.get("year") ?? "last";
  const selectedYear = /^(last|\d{4})$/.test(rawYear) ? rawYear : "last";
  const username = (typeof process !== "undefined" ? process.env.GITHUB_USERNAME : undefined) || DEFAULT_USERNAME;
  const token = typeof process !== "undefined" ? process.env.GITHUB_TOKEN : undefined;

  if (token) {
    try {
      const payload = await fetchFromGraphql(username, selectedYear, token);
      return NextResponse.json(payload, { headers: CACHE_HEADERS });
    } catch {
      // Fall through to public API and HTML tiers.
    }
  }

  try {
    const payload = await fetchFromContributionsApi(username, selectedYear);
    return NextResponse.json(payload, { headers: CACHE_HEADERS });
  } catch {
    // Fall through to direct GitHub HTML scraping tier.
  }

  try {
    const payload = await fetchFromGitHubHtml(username, selectedYear);
    return NextResponse.json(payload, { headers: CACHE_HEADERS });
  } catch {
    return NextResponse.json(
      { error: "Unable to sync GitHub contribution signal" },
      { status: 502 },
    );
  }
}
