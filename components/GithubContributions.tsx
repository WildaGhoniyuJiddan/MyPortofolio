"use client";

import { ExternalLink, GitCommitHorizontal, RefreshCw } from "lucide-react";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import type { ContributionDay, ContributionsPayload } from "../app/api/github-contributions/route";

type SoundCue = "click" | "ping" | "success" | "error" | "chime";

type GithubContributionsProps = {
  username?: string;
  onSoundCue?: (cue: SoundCue) => void;
};

type FallbackApiResponse = {
  total?: Record<string, number>;
  contributions?: Array<{ date: string; count: number; level: number }>;
};

const MONTH_NAMES = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"] as const;
const WEEKDAY_LABELS = ["", "MON", "", "WED", "", "FRI", ""] as const;
const FALLBACK_YEARS = ["2026", "2025"];
const SKELETON_CELLS = Array.from({ length: 53 * 7 }, (_, index) => index);

function clampLevel(value: number): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0) return 0;
  if (value === 1) return 1;
  if (value === 2) return 2;
  if (value === 3) return 3;
  return 4;
}

function parseUtcDate(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00Z`);
}

async function fetchDirectFallback(
  username: string,
  selectedYear: string,
  signal: AbortSignal,
): Promise<ContributionsPayload> {
  const baseUrl = `https://github-contributions-api.jogruber.de/v4/${encodeURIComponent(username)}`;
  const [allRes, lastRes] = await Promise.all([
    fetch(baseUrl, { signal }),
    selectedYear === "last" ? fetch(`${baseUrl}?y=last`, { signal }) : Promise.resolve(null),
  ]);

  if (!allRes.ok) {
    throw new Error(`Fallback API returned ${allRes.status}`);
  }

  const allJson = (await allRes.json()) as FallbackApiResponse;
  const years = Object.keys(allJson.total ?? {})
    .filter((key) => /^\d{4}$/.test(key))
    .sort((a, b) => Number(b) - Number(a));

  let raw = allJson.contributions ?? [];
  let total = 0;

  if (selectedYear === "last") {
    if (lastRes?.ok) {
      const lastJson = (await lastRes.json()) as FallbackApiResponse;
      raw = lastJson.contributions ?? raw;
      total = lastJson.total?.lastYear ?? raw.reduce((acc, item) => acc + (Number(item.count) || 0), 0);
    } else {
      total = raw.reduce((acc, item) => acc + (Number(item.count) || 0), 0);
    }
  } else {
    raw = raw.filter((item) => item.date.startsWith(`${selectedYear}-`));
    total = allJson.total?.[selectedYear] ?? raw.reduce((acc, item) => acc + (Number(item.count) || 0), 0);
  }

  const days: ContributionDay[] = raw
    .map((item) => ({
      date: item.date,
      count: Math.max(0, Number(item.count) || 0),
      level: clampLevel(Number(item.level) || 0),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  if (!days.length) {
    throw new Error("No contribution days returned");
  }

  return {
    username,
    selectedYear,
    years: years.length ? years : FALLBACK_YEARS,
    total,
    days,
    source: "github-api",
    syncedAt: new Date().toISOString(),
  };
}

export function GithubContributions({
  username = "WildaGhoniyuJiddan",
  onSoundCue,
}: GithubContributionsProps) {
  const [selectedYear, setSelectedYear] = useState<string>("last");
  const [data, setData] = useState<ContributionsPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [activeDay, setActiveDay] = useState<ContributionDay | null>(null);
  const [retryTick, setRetryTick] = useState<number>(0);
  const cacheRef = useRef<Record<string, ContributionsPayload>>({});

  useEffect(() => {
    const cacheKey = `${username}:${selectedYear}`;
    if (cacheRef.current[cacheKey]) {
      return;
    }

    const controller = new AbortController();

    void (async () => {
      let payload: ContributionsPayload | null = null;

      try {
        const res = await fetch(
          `/api/github-contributions?year=${encodeURIComponent(selectedYear)}`,
          { signal: controller.signal },
        );
        if (res.ok) {
          payload = (await res.json()) as ContributionsPayload;
        }
      } catch {
        if (controller.signal.aborted) return;
      }

      if (!payload) {
        try {
          payload = await fetchDirectFallback(username, selectedYear, controller.signal);
        } catch (err) {
          if (controller.signal.aborted) return;
          setError(err instanceof Error ? err.message : "Failed to sync GitHub contribution matrix.");
          setLoading(false);
          return;
        }
      }

      if (controller.signal.aborted) return;
      cacheRef.current[cacheKey] = payload;
      setData(payload);
      setError(null);
      setLoading(false);
    })();

    return () => controller.abort();
  }, [selectedYear, username, retryTick]);

  const handleSelectYear = (year: string) => {
    if (year === selectedYear) return;
    onSoundCue?.("click");
    setSelectedYear(year);
    setActiveDay(null);
    const cached = cacheRef.current[`${username}:${year}`];
    if (cached) {
      setData(cached);
      setError(null);
      setLoading(false);
    } else {
      setError(null);
      setLoading(true);
    }
  };

  const handleRetry = () => {
    onSoundCue?.("click");
    delete cacheRef.current[`${username}:${selectedYear}`];
    setError(null);
    setLoading(true);
    setRetryTick((tick) => tick + 1);
  };

  const { weeks, monthLabels, activeDays, longestStreak, peakDay } = useMemo(() => {
    const days = data?.days ?? [];
    if (!days.length) {
      return {
        weeks: [] as Array<Array<ContributionDay | null>>,
        monthLabels: [] as Array<{ col: number; label: string }>,
        activeDays: 0,
        longestStreak: 0,
        peakDay: null as ContributionDay | null,
      };
    }

    const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
    const startOffset = parseUtcDate(sorted[0].date).getUTCDay();
    const padded: Array<ContributionDay | null> = [
      ...Array.from({ length: startOffset }, () => null),
      ...sorted,
    ];
    while (padded.length % 7 !== 0) {
      padded.push(null);
    }

    const weekColumns: Array<Array<ContributionDay | null>> = [];
    for (let i = 0; i < padded.length; i += 7) {
      weekColumns.push(padded.slice(i, i + 7));
    }

    const labels: Array<{ col: number; label: string }> = [];
    let lastLabelCol = -10;
    weekColumns.forEach((week, col) => {
      const monthStart = week.find((day) => day !== null && parseUtcDate(day.date).getUTCDate() === 1);
      const target = monthStart ?? (col === 0 ? week.find((day) => day !== null) : undefined);
      if (!target) return;
      const monthName = MONTH_NAMES[parseUtcDate(target.date).getUTCMonth()];
      if (col - lastLabelCol >= 3) {
        labels.push({ col, label: monthName });
        lastLabelCol = col;
      }
    });

    let active = 0;
    let streak = 0;
    let maxStreak = 0;
    let peak: ContributionDay | null = null;

    for (const day of sorted) {
      if (day.count > 0) {
        active += 1;
        streak += 1;
        if (streak > maxStreak) maxStreak = streak;
      } else {
        streak = 0;
      }
      if (!peak || day.count > peak.count) {
        peak = day;
      }
    }

    return {
      weeks: weekColumns,
      monthLabels: labels,
      activeDays: active,
      longestStreak: maxStreak,
      peakDay: peak,
    };
  }, [data]);

  const availableYears = data?.years?.length ? data.years : FALLBACK_YEARS;
  const totalCount = data?.total ?? 0;
  const subtitle = selectedYear === "last"
    ? "CONTRIBUTIONS IN THE LAST YEAR"
    : `CONTRIBUTIONS IN ${selectedYear}`;

  return (
    <section id="github-contributions" className="page-section github-section" aria-labelledby="github-title">
      <div className="section-heading section-heading--row">
        <div>
          <span className="section-code">GIT.02 / CONTRIBUTION SIGNAL</span>
          <h2 id="github-title">GITHUB<br /><em>COMMIT MATRIX.</em></h2>
        </div>
        <p>Live commit frequency and daily build cadence synced directly from GitHub in tactical pixel telemetry.</p>
      </div>

      <div className="gh-frame">
        <header className="gh-frame__head">
          <div className="gh-identity">
            <span className="gh-led" aria-hidden="true" />
            <span>GITHUB // @{username}</span>
            <small className="gh-sync-badge">
              {loading ? "SYNCING..." : error ? "OFFLINE" : "SYNC: LIVE"}
            </small>
          </div>
          <a
            href={`https://github.com/${username}`}
            target="_blank"
            rel="noopener noreferrer"
            className="gh-profile-link"
            onClick={() => onSoundCue?.("click")}
          >
            OPEN PROFILE <ExternalLink aria-hidden="true" />
          </a>
        </header>

        <div className="gh-toolbar">
          <div className="gh-total">
            <strong>{loading && !data ? "---" : totalCount.toLocaleString()}</strong>
            <span>{subtitle}</span>
          </div>

          <div className="gh-years" role="group" aria-label="Select contribution year">
            <button
              type="button"
              className={`gh-year-btn ${selectedYear === "last" ? "is-active" : ""}`}
              aria-pressed={selectedYear === "last"}
              onClick={() => handleSelectYear("last")}
            >
              LAST YEAR
            </button>
            {availableYears.map((year) => (
              <button
                key={year}
                type="button"
                className={`gh-year-btn ${selectedYear === year ? "is-active" : ""}`}
                aria-pressed={selectedYear === year}
                onClick={() => handleSelectYear(year)}
              >
                {year}
              </button>
            ))}
          </div>
        </div>

        <div className="gh-matrix-wrap">
          {loading ? (
            <div className="gh-skeleton" aria-label="Loading GitHub contribution matrix" role="status">
              {SKELETON_CELLS.map((cell) => (
                <span key={cell} className="gh-skeleton-cell" aria-hidden="true" />
              ))}
            </div>
          ) : error ? (
            <div className="empty-state gh-error">
              <GitCommitHorizontal aria-hidden="true" />
              <h3>SIGNAL OFFLINE</h3>
              <p>{error}</p>
              <button type="button" className="pixel-button" onClick={handleRetry}>
                <RefreshCw size={14} aria-hidden="true" /> RETRY SYNC
              </button>
            </div>
          ) : (
            <div className="gh-scroll">
              <div
                className="gh-calendar"
                style={{ "--gh-weeks": Math.max(weeks.length, 1) } as CSSProperties}
              >
                <div className="gh-weekdays" aria-hidden="true">
                  {WEEKDAY_LABELS.map((label, index) => (
                    <span key={index}>{label}</span>
                  ))}
                </div>

                <div className="gh-grid-area">
                  <div className="gh-months" aria-hidden="true">
                    {monthLabels.map((item) => (
                      <span
                        key={`${item.col}-${item.label}`}
                        className="gh-month-label"
                        style={{ gridColumn: `${item.col + 1} / span 3` }}
                      >
                        {item.label}
                      </span>
                    ))}
                  </div>

                  <div className="gh-grid" role="grid" aria-label={`GitHub contributions for ${username}`}>
                    {weeks.map((week, weekIndex) =>
                      week.map((day, dayIndex) => {
                        if (!day) {
                          return (
                            <span
                              key={`pad-${weekIndex}-${dayIndex}`}
                              className="gh-cell gh-cell--pad"
                              aria-hidden="true"
                            />
                          );
                        }
                        const isSelected = activeDay?.date === day.date;
                        const label = `${day.count} ${day.count === 1 ? "contribution" : "contributions"} on ${day.date}`;
                        return (
                          <button
                            key={day.date}
                            type="button"
                            className={`gh-cell gh-cell--l${day.level}${isSelected ? " is-active" : ""}`}
                            aria-label={label}
                            title={label}
                            onMouseEnter={() => setActiveDay(day)}
                            onFocus={() => setActiveDay(day)}
                            onClick={() => {
                              setActiveDay(day);
                              onSoundCue?.("click");
                            }}
                          />
                        );
                      }),
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <footer className="gh-footer">
          <div className="gh-readout" aria-live="polite">
            {activeDay ? (
              <>
                <span className={`gh-cell gh-cell--l${activeDay.level} gh-cell--swatch`} aria-hidden="true" />
                <span>
                  <b>{activeDay.count}</b> {activeDay.count === 1 ? "CONTRIBUTION" : "CONTRIBUTIONS"} ON{" "}
                  <b>{activeDay.date}</b>
                </span>
                <small>LVL 0{activeDay.level}</small>
              </>
            ) : (
              <span>HOVER OR TAP A PIXEL BLOCK TO INSPECT DAILY COMMITS</span>
            )}
          </div>

          <div className="gh-legend" aria-label="Contribution intensity legend">
            <span>LESS</span>
            {([0, 1, 2, 3, 4] as const).map((level) => (
              <span key={level} className={`gh-cell gh-cell--l${level} gh-cell--swatch`} aria-hidden="true" />
            ))}
            <span>MORE</span>
          </div>
        </footer>

        <div className="gh-stats">
          <div className="gh-stat">
            <span>TOTAL COMMITS</span>
            <b>{loading && !data ? "---" : totalCount.toLocaleString()}</b>
          </div>
          <div className="gh-stat">
            <span>ACTIVE DAYS</span>
            <b>{loading && !data ? "---" : `${activeDays}D`}</b>
          </div>
          <div className="gh-stat">
            <span>LONGEST STREAK</span>
            <b>{loading && !data ? "---" : `${longestStreak}D`}</b>
          </div>
          <div className="gh-stat">
            <span>PEAK DAY</span>
            <b>{loading && !data ? "---" : peakDay && peakDay.count > 0 ? `${peakDay.count} // ${peakDay.date}` : "0"}</b>
          </div>
        </div>
      </div>
    </section>
  );
}
