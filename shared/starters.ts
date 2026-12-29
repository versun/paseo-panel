import type {
  StarterTemplateId,
  WidgetAlertRule,
  WidgetDataSource,
  WidgetRecord,
  WidgetSettingField,
  WidgetSize,
} from "./schema";

export interface StarterWidgetTemplate {
  templateId: StarterTemplateId;
  id: string;
  title: string;
  description: string;
  icon: string;
  board: string;
  size: WidgetSize;
  source: WidgetDataSource;
  settingsSchema?: WidgetSettingField[];
  alerts?: WidgetAlertRule[];
  refreshIntervalSeconds: number;
  initialState: Record<string, unknown>;
  code: string;
}

export const STARTER_WIDGETS: readonly StarterWidgetTemplate[] = [
  {
    templateId: "weather",
    id: "weather-now",
    title: "Weather",
    description: "Live weather and 5-day forecast powered by Open-Meteo",
    icon: "CloudSun",
    board: "main",
    size: "medium",
    refreshIntervalSeconds: 900,
    initialState: {
      city: "Tokyo",
      region: "Japan",
      latitude: 35.6762,
      longitude: 139.6503,
      unit: "C",
    },
    source: {
      kind: "http",
      url: "https://api.open-meteo.com/v1/forecast?latitude={{state.latitude}}&longitude={{state.longitude}}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=5",
      method: "GET",
      format: "json",
      timeoutMs: 10000,
    },
    code: `import React, { useState } from "react";
import { Button, Chip, Input, Label, Separator, Skeleton } from "@heroui/react";
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  MapPin,
  RefreshCw,
  Search,
  Sun,
  Wind,
} from "lucide-react";
import { useWidget, WidgetHeader, type LocationSearchResult } from "@paseo-panel/ui";

interface WeatherState {
  city?: string;
  region?: string;
  latitude?: number;
  longitude?: number;
  unit?: "C" | "F";
}

const CITY_PRESETS: Array<{ city: string; zhCity: string; region: string; latitude: number; longitude: number }> = [
  { city: "Shanghai", zhCity: "上海", region: "China", latitude: 31.2304, longitude: 121.4737 },
  { city: "Beijing", zhCity: "北京", region: "China", latitude: 39.9042, longitude: 116.4074 },
  { city: "Shenzhen", zhCity: "深圳", region: "China", latitude: 22.5431, longitude: 114.0579 },
  { city: "Hangzhou", zhCity: "杭州", region: "China", latitude: 30.2741, longitude: 120.1551 },
  { city: "Hong Kong", zhCity: "香港", region: "China", latitude: 22.3193, longitude: 114.1694 },
  { city: "Tokyo", zhCity: "东京", region: "Japan", latitude: 35.6762, longitude: 139.6503 },
  { city: "Singapore", zhCity: "新加坡", region: "Singapore", latitude: 1.3521, longitude: 103.8198 },
  { city: "San Francisco", zhCity: "旧金山", region: "United States", latitude: 37.7749, longitude: -122.4194 },
  { city: "New York", zhCity: "纽约", region: "United States", latitude: 40.7128, longitude: -74.006 },
  { city: "London", zhCity: "伦敦", region: "United Kingdom", latitude: 51.5072, longitude: -0.1276 },
];

const WMO_MAP: Record<number, { label: string; zhLabel: string; icon: React.ComponentType<{ className?: string }> }> = {
  0: { label: "Clear", zhLabel: "晴朗", icon: Sun },
  1: { label: "Mostly Clear", zhLabel: "晴间多云", icon: CloudSun },
  2: { label: "Partly Cloudy", zhLabel: "多云", icon: CloudSun },
  3: { label: "Overcast", zhLabel: "阴天", icon: Cloud },
  45: { label: "Fog", zhLabel: "有雾", icon: CloudFog },
  48: { label: "Rime Fog", zhLabel: "冻雾", icon: CloudFog },
  51: { label: "Drizzle", zhLabel: "毛毛雨", icon: CloudDrizzle },
  61: { label: "Rain", zhLabel: "小雨", icon: CloudRain },
  63: { label: "Rain", zhLabel: "中雨", icon: CloudRain },
  65: { label: "Heavy Rain", zhLabel: "大雨", icon: CloudRain },
  71: { label: "Snow", zhLabel: "降雪", icon: CloudSnow },
  80: { label: "Showers", zhLabel: "阵雨", icon: CloudRain },
  95: { label: "Storm", zhLabel: "雷暴", icon: CloudLightning },
};

function describeWmo(code: number) {
  return WMO_MAP[code] ?? (code >= 80 ? WMO_MAP[80] : code >= 60 ? WMO_MAP[61] : code >= 50 ? WMO_MAP[51] : WMO_MAP[2]);
}

function fmtTemp(c: number | undefined, unit: "C" | "F") {
  if (typeof c !== "number" || Number.isNaN(c)) return "--";
  const v = unit === "F" ? (c * 9) / 5 + 32 : c;
  return \`\${Math.round(v)}°\`;
}

function dayLabel(iso: string, idx: number, isZh: boolean) {
  if (idx === 0) return isZh ? "今天" : "Today";
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString(isZh ? "zh-CN" : "en-US", { weekday: "short" });
}

export default function WeatherWidget() {
  const { data, state, setState, size, locale, openSettings } = useWidget<any, WeatherState>();
  const isZh = locale.toLowerCase().startsWith("zh");
  const unit: "C" | "F" = state.unit === "F" ? "F" : "C";
  const city = state.city || "Tokyo";
  const current = data?.current;
  const daily = data?.daily;

  if (!current) {
    return (
      <div className="flex h-full flex-col justify-between gap-3">
        <WidgetHeader
          title={city}
          subtitle={isZh ? "正在加载天气…" : "Loading forecast..."}
          icon="CloudSun"
        />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-10 w-28 rounded-xl" />
          <Skeleton className="h-4 w-44 rounded-lg" />
        </div>
      </div>
    );
  }

  const info = describeWmo(current.weather_code ?? 0);
  const WeatherIcon = info.icon;
  const days = (daily?.time ?? []).slice(0, size === "small" ? 3 : 5);

  return (
    <div className="flex h-full flex-col justify-between gap-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <button
            type="button"
            onClick={openSettings}
            title={isZh ? "点击切换城市位置" : "Click to change location"}
            className="inline-flex items-center gap-1 rounded-lg text-xs font-medium text-muted hover:text-foreground transition-colors cursor-pointer"
          >
            <MapPin className="size-3 text-accent shrink-0" />
            <span className="truncate">{city}</span>
          </button>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="text-3xl font-semibold tracking-tight tabular-nums text-foreground">
              {fmtTemp(current.temperature_2m, unit)}
            </span>
            <Chip size="sm" variant="soft" color="accent">
              <WeatherIcon className="size-3" />
              {isZh ? info.zhLabel : info.label}
            </Chip>
          </div>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 min-w-0 px-2 text-xs font-medium text-muted"
          onPress={() => setState({ unit: unit === "C" ? "F" : "C" })}
        >
          °{unit}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs text-muted tabular-nums">
        <span className="inline-flex items-center gap-1">
          <Droplets className="size-3.5 text-sky-500" />
          {current.relative_humidity_2m ?? "--"}%
        </span>
        <span className="inline-flex items-center gap-1">
          <Wind className="size-3.5 text-sky-400" />
          {Math.round(current.wind_speed_10m ?? 0)} km/h
        </span>
        <span>
          {isZh ? "体感" : "Feels"} {fmtTemp(current.apparent_temperature, unit)}
        </span>
      </div>

      {size !== "small" && days.length > 0 ? (
        <>
          <Separator />
          <div className="grid grid-cols-5 gap-1.5 text-center">
            {days.map((iso: string, idx: number) => {
              const dInfo = describeWmo(daily.weather_code?.[idx] ?? 0);
              const DayIcon = dInfo.icon;
              return (
                <div
                  key={iso}
                  className="flex flex-col items-center gap-0.5 rounded-xl bg-surface-secondary/70 px-1 py-1"
                >
                  <span className="text-[10px] font-medium text-muted leading-tight">
                    {dayLabel(iso, idx, isZh)}
                  </span>
                  <DayIcon className="size-3.5 text-amber-500" />
                  <div className="text-[10px] font-semibold tabular-nums text-foreground leading-tight">
                    {fmtTemp(daily.temperature_2m_max?.[idx], unit)}
                    <span className="ml-0.5 font-normal text-muted">
                      {fmtTemp(daily.temperature_2m_min?.[idx], unit)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}

export function Settings() {
  const { state, setState, refresh, isRefreshing, locale, searchLocation, notify } =
    useWidget<any, WeatherState>();
  const isZh = locale.toLowerCase().startsWith("zh");
  const unit: "C" | "F" = state.unit === "F" ? "F" : "C";

  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<LocationSearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [manualCity, setManualCity] = useState(state.city ?? "Tokyo");
  const [manualLat, setManualLat] = useState(String(state.latitude ?? 35.6762));
  const [manualLon, setManualLon] = useState(String(state.longitude ?? 139.6503));

  const applyLocation = (next: { city: string; region?: string; latitude: number; longitude: number }) => {
    setManualCity(next.city);
    setManualLat(String(Number(next.latitude.toFixed(4))));
    setManualLon(String(Number(next.longitude.toFixed(4))));
    setState({
      city: next.city,
      region: next.region ?? "",
      latitude: Number(next.latitude.toFixed(4)),
      longitude: Number(next.longitude.toFixed(4)),
    });
    setResults([]);
    notify(
      isZh ? \`天气位置已更新为 \${next.city}\` : \`Weather location set to \${next.city}\`,
      "success",
    );
  };

  const handleSearch = async () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setSearching(true);
    setSearchError(null);
    try {
      const hits = await searchLocation(trimmed);
      setResults(hits);
      if (hits.length === 0) {
        setSearchError(isZh ? "未找到匹配城市，可尝试英文名或手动输入经纬度" : "No matching cities found. Try another spelling or enter coordinates manually.");
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  };

  const handleApplyManual = () => {
    const lat = Number(manualLat);
    const lon = Number(manualLon);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      notify(isZh ? "请输入有效的经纬度坐标（纬度 -90~90，经度 -180~180）" : "Enter valid coordinates (lat -90..90, lon -180..180)", "error");
      return;
    }
    applyLocation({
      city: manualCity.trim() || \`\${lat.toFixed(2)}, \${lon.toFixed(2)}\`,
      latitude: lat,
      longitude: lon,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2 rounded-2xl bg-surface-secondary/60 px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <MapPin className="size-3.5 text-accent shrink-0" />
            <span className="truncate">{state.city || "Tokyo"}</span>
            {state.region ? <span className="text-muted font-normal truncate">· {state.region}</span> : null}
          </div>
          <div className="text-[11px] text-muted tabular-nums mt-0.5">
            {Number(state.latitude ?? 35.6762).toFixed(4)}, {Number(state.longitude ?? 139.6503).toFixed(4)}
          </div>
        </div>
        <Button size="sm" variant="secondary" isDisabled={isRefreshing} onPress={refresh}>
          <RefreshCw className={\`size-3.5 \${isRefreshing ? "animate-spin" : ""}\`} />
          {isZh ? "立即刷新" : "Refresh"}
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        <Label className="text-xs font-semibold text-foreground">
          {isZh ? "搜索城市位置" : "Search City"}
        </Label>
        <div className="flex items-center gap-2">
          <Input
            fullWidth
            variant="secondary"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleSearch();
              }
            }}
            placeholder={isZh ? "输入城市名，如 上海、北京、Tokyo…" : "Type a city name, e.g. Shanghai, Tokyo…"}
          />
          <Button size="sm" variant="primary" isDisabled={searching || !query.trim()} onPress={() => void handleSearch()}>
            <Search className="size-3.5" />
            {searching ? (isZh ? "搜索中…" : "Searching…") : (isZh ? "搜索" : "Search")}
          </Button>
        </div>

        {searchError ? (
          <div className="text-xs text-warning">{searchError}</div>
        ) : null}

        {results.length > 0 ? (
          <div className="flex flex-col gap-1 rounded-2xl border border-border/70 bg-surface-secondary/40 p-1.5">
            {results.map((item, idx) => (
              <button
                key={\`\${item.name}-\${item.latitude}-\${item.longitude}-\${idx}\`}
                type="button"
                onClick={() =>
                  applyLocation({
                    city: item.name,
                    region: [item.admin1, item.country].filter(Boolean).join(", "),
                    latitude: item.latitude,
                    longitude: item.longitude,
                  })
                }
                className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left hover:bg-surface transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-foreground truncate">{item.name}</div>
                  <div className="text-[11px] text-muted truncate">
                    {[item.admin1, item.country].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <span className="shrink-0 text-[11px] text-muted tabular-nums">
                  {item.latitude.toFixed(2)}, {item.longitude.toFixed(2)}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <Label className="text-xs font-semibold text-foreground">
          {isZh ? "常用城市快捷切换" : "Popular Cities"}
        </Label>
        <div className="flex flex-wrap gap-1.5">
          {CITY_PRESETS.map((preset) => {
            const label = isZh ? preset.zhCity : preset.city;
            const active =
              Math.abs(Number(state.latitude ?? 0) - preset.latitude) < 0.05 &&
              Math.abs(Number(state.longitude ?? 0) - preset.longitude) < 0.05;
            return (
              <Button
                key={preset.city}
                size="sm"
                variant={active ? "primary" : "secondary"}
                className="h-7 px-2.5 text-xs"
                onPress={() =>
                  applyLocation({
                    city: label,
                    region: preset.region,
                    latitude: preset.latitude,
                    longitude: preset.longitude,
                  })
                }
              >
                {label}
              </Button>
            );
          })}
        </div>
      </div>

      <Separator />

      <div className="flex flex-col gap-2">
        <Label className="text-xs font-semibold text-foreground">
          {isZh ? "手动坐标与显示名称" : "Manual Location & Coordinates"}
        </Label>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <span className="text-[11px] text-muted">{isZh ? "显示名称" : "Display Name"}</span>
            <Input
              fullWidth
              variant="secondary"
              value={manualCity}
              onChange={(e) => setManualCity(e.target.value)}
              placeholder="City"
            />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[11px] text-muted">{isZh ? "纬度 (Lat)" : "Latitude"}</span>
            <Input
              fullWidth
              variant="secondary"
              type="number"
              step="0.0001"
              value={manualLat}
              onChange={(e) => setManualLat(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[11px] text-muted">{isZh ? "经度 (Lon)" : "Longitude"}</span>
            <Input
              fullWidth
              variant="secondary"
              type="number"
              step="0.0001"
              value={manualLon}
              onChange={(e) => setManualLon(e.target.value)}
            />
          </div>
        </div>
        <div className="flex justify-end">
          <Button size="sm" variant="secondary" onPress={handleApplyManual}>
            {isZh ? "应用位置并刷新" : "Apply Coordinates"}
          </Button>
        </div>
      </div>

      <Separator />

      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-foreground">
            {isZh ? "温度单位" : "Temperature Unit"}
          </div>
          <div className="text-[11px] text-muted">
            {isZh ? "切换摄氏度或华氏度显示" : "Display temperatures in Celsius or Fahrenheit"}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant={unit === "C" ? "primary" : "secondary"}
            onPress={() => setState({ unit: "C" })}
          >
            °C
          </Button>
          <Button
            size="sm"
            variant={unit === "F" ? "primary" : "secondary"}
            onPress={() => setState({ unit: "F" })}
          >
            °F
          </Button>
        </div>
      </div>
    </div>
  );
}
`,
  },
  {
    templateId: "stocks",
    id: "market-pulse",
    title: "Market Pulse",
    description: "Live BTC, ETH & SOL quotes with 24h change and sparklines",
    icon: "TrendingUp",
    board: "main",
    size: "large",
    refreshIntervalSeconds: 120,
    initialState: {
      filter: "all",
      currency: "usd",
      coins: "bitcoin,ethereum,solana,chainlink",
      alertEnabled: false,
      alertThresholdPct: 5,
    },
    alerts: [
      {
        id: "price-move-24h",
        path: "[*].price_change_percentage_24h",
        itemKeyField: "id",
        op: "abs_gte",
        value: 5,
        valueStateKey: "alertThresholdPct",
        enabled: true,
        enabledStateKey: "alertEnabled",
        title: "Market Pulse · {{item.symbol|upper}}",
        body: "{{item.name}} moved {{value|signed2}}% in 24h (threshold ±{{threshold}}%)",
        key: "market-pulse:{{item.id}}:24h",
      },
    ],
    source: {
      kind: "http",
      url: "https://api.coingecko.com/api/v3/coins/markets?vs_currency={{state.currency}}&ids={{state.coins}}&order=market_cap_desc&sparkline=true&price_change_percentage=24h",
      method: "GET",
      format: "json",
      timeoutMs: 12000,
    },
    code: `import React, { useEffect, useState } from "react";
import { Button, Chip, Input, Label, Separator, Skeleton, Switch, Tabs } from "@heroui/react";
import { ArrowDownRight, ArrowUpRight, RefreshCw } from "lucide-react";
import { useWidget, WidgetHeader, WidgetSparkline } from "@paseo-panel/ui";

interface MarketState {
  filter?: string;
  currency?: "usd" | "eur" | "cny" | "jpy";
  coins?: string;
  alertEnabled?: boolean;
  alertThresholdPct?: number;
}

const CURRENCY_SYMBOL: Record<string, string> = {
  usd: "$",
  eur: "€",
  cny: "¥",
  jpy: "¥",
};

const POPULAR_COINS = [
  { id: "bitcoin", label: "BTC" },
  { id: "ethereum", label: "ETH" },
  { id: "solana", label: "SOL" },
  { id: "chainlink", label: "LINK" },
  { id: "dogecoin", label: "DOGE" },
  { id: "sui", label: "SUI" },
  { id: "avalanche-2", label: "AVAX" },
  { id: "cardano", label: "ADA" },
];

function fmtPrice(v: number, currency: string) {
  const sym = CURRENCY_SYMBOL[currency] ?? "$";
  if (v >= 1000) return sym + v.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (v >= 1) return sym + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return sym + v.toFixed(4);
}

export default function MarketPulseWidget() {
  const { data, state, setState, size } = useWidget<any[], MarketState>();
  const filter = state.filter ?? "all";
  const currency = state.currency ?? "usd";
  const rows = Array.isArray(data) ? data : [];

  const filtered = rows.filter((item) => {
    const pct = Number(item.price_change_percentage_24h ?? 0);
    if (filter === "up") return pct >= 0;
    if (filter === "down") return pct < 0;
    return true;
  });

  const visibleCoins =
    size === "small"
      ? filtered.slice(0, 2)
      : size === "medium"
        ? filtered.slice(0, 4)
        : filtered;

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <WidgetHeader
          title="Market Pulse"
          subtitle={\`24h Spot · \${currency.toUpperCase()}\`}
          icon="TrendingUp"
        />
        {size !== "small" ? (
          <Tabs
            selectedKey={filter}
            onSelectionChange={(k) => setState({ filter: String(k) })}
          >
            <Tabs.ListContainer>
              <Tabs.List aria-label="Filter assets" className="h-7 p-0.5 text-xs">
                <Tabs.Tab id="all" className="px-2 py-0.5 text-xs">All<Tabs.Indicator /></Tabs.Tab>
                <Tabs.Tab id="up" className="px-2 py-0.5 text-xs">Up<Tabs.Indicator /></Tabs.Tab>
                <Tabs.Tab id="down" className="px-2 py-0.5 text-xs">Down<Tabs.Indicator /></Tabs.Tab>
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <div className="flex flex-1 flex-col gap-2.5 pt-1">
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-between gap-1.5 overflow-y-auto pr-0.5">
          {visibleCoins.map((coin, index) => {
            const pct = Number(coin.price_change_percentage_24h ?? 0);
            const up = pct >= 0;
            const spark: number[] = Array.isArray(coin.sparkline_in_7d?.price)
              ? coin.sparkline_in_7d.price.slice(-24)
              : [];
            return (
              <React.Fragment key={coin.id}>
                {index > 0 ? <Separator className="shrink-0" /> : null}
                <div className="flex shrink-0 items-center justify-between gap-2 py-1">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold uppercase tracking-wide text-foreground">
                        {coin.symbol}
                      </span>
                      <span className="truncate text-xs text-muted">{coin.name}</span>
                    </div>
                  </div>
                  {size !== "small" && spark.length > 2 ? (
                    <WidgetSparkline
                      values={spark}
                      tone={up ? "success" : "danger"}
                      width={72}
                      height={24}
                    />
                  ) : null}
                  <div className="flex flex-col items-end tabular-nums">
                    <span className="text-sm font-semibold text-foreground">
                      {fmtPrice(Number(coin.current_price ?? 0), currency)}
                    </span>
                    <Chip
                      size="sm"
                      variant="soft"
                      color={up ? "success" : "danger"}
                      className="mt-0.5 h-5 px-1.5 text-[11px]"
                    >
                      {up ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
                      {up ? "+" : ""}
                      {pct.toFixed(2)}%
                    </Chip>
                  </div>
                </div>
              </React.Fragment>
            );
          })}
          {filtered.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-xs text-muted">
              No assets match this filter.
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

export function Settings() {
  const { state, setState, refresh, isRefreshing, locale } = useWidget<any[], MarketState>();
  const isZh = locale.toLowerCase().startsWith("zh");
  const currency = state.currency ?? "usd";
  const selectedIds = (state.coins ?? "bitcoin,ethereum,solana,chainlink")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const [customCoins, setCustomCoins] = useState(state.coins ?? "bitcoin,ethereum,solana,chainlink");
  const alertEnabled = state.alertEnabled === true;
  const rawThreshold = Number(state.alertThresholdPct ?? 5);
  const alertThresholdPct = Math.max(
    0.5,
    Math.min(100, Number.isFinite(rawThreshold) ? rawThreshold : 5),
  );
  const [thresholdDraft, setThresholdDraft] = useState(String(alertThresholdPct));

  useEffect(() => {
    setThresholdDraft(String(alertThresholdPct));
  }, [alertThresholdPct]);

  const commitThreshold = () => {
    const trimmed = thresholdDraft.trim();
    const parsed = trimmed ? Number(trimmed) : NaN;
    if (!Number.isFinite(parsed)) {
      setThresholdDraft(String(alertThresholdPct));
      return;
    }
    const clamped = Math.max(0.5, Math.min(100, Number(parsed.toFixed(1))));
    setThresholdDraft(String(clamped));
    if (clamped !== alertThresholdPct) {
      setState({ alertThresholdPct: clamped });
    }
  };

  const toggleCoin = (coinId: string) => {
    const exists = selectedIds.includes(coinId);
    const next = exists ? selectedIds.filter((c) => c !== coinId) : [...selectedIds, coinId];
    if (next.length === 0) return;
    const joined = next.join(",");
    setCustomCoins(joined);
    setState({ coins: joined });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-foreground">
            {isZh ? "计价货币" : "Quote Currency"}
          </div>
          <div className="text-[11px] text-muted">
            {isZh ? "选择行情显示币种" : "Select display currency"}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {(["usd", "eur", "cny", "jpy"] as const).map((cur) => (
            <Button
              key={cur}
              size="sm"
              variant={currency === cur ? "primary" : "secondary"}
              className="h-7 px-2.5 text-xs uppercase"
              onPress={() => setState({ currency: cur })}
            >
              {cur}
            </Button>
          ))}
        </div>
      </div>

      <Separator />

      <div className="flex flex-col gap-2">
        <Label className="text-xs font-semibold text-foreground">
          {isZh ? "关注的资产" : "Tracked Assets"}
        </Label>
        <div className="flex flex-wrap gap-1.5">
          {POPULAR_COINS.map((coin) => {
            const active = selectedIds.includes(coin.id);
            return (
              <Button
                key={coin.id}
                size="sm"
                variant={active ? "primary" : "secondary"}
                className="h-7 px-2.5 text-xs"
                onPress={() => toggleCoin(coin.id)}
              >
                {coin.label}
              </Button>
            );
          })}
        </div>
        <div className="mt-1 flex items-center gap-2">
          <Input
            fullWidth
            variant="secondary"
            value={customCoins}
            onChange={(e) => setCustomCoins(e.target.value)}
            placeholder="bitcoin,ethereum,solana"
          />
          <Button
            size="sm"
            variant="secondary"
            onPress={() => {
              const cleaned = customCoins
                .split(",")
                .map((s) => s.trim().toLowerCase())
                .filter(Boolean)
                .join(",");
              if (cleaned) setState({ coins: cleaned });
            }}
          >
            {isZh ? "应用" : "Apply"}
          </Button>
        </div>
      </div>

      <Separator />

      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-foreground">
              {isZh ? "24h 异动后台通知" : "24h Price Move Alert"}
            </div>
            <div className="text-[11px] text-muted">
              {isZh
                ? "任一关注币种 24h 涨跌幅绝对值达到阈值时发送 Paseo 通知"
                : "Send a Paseo notification when any tracked asset moves beyond threshold"}
            </div>
          </div>
          <Switch
            aria-label="24h Price Move Alert"
            isSelected={alertEnabled}
            onChange={(v) => setState({ alertEnabled: v })}
          >
            <Switch.Control>
              <Switch.Thumb />
            </Switch.Control>
          </Switch>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[3, 5, 10].map((pct) => (
            <Button
              key={pct}
              size="sm"
              variant={alertThresholdPct === pct ? "primary" : "secondary"}
              className="h-7 px-2.5 text-xs tabular-nums"
              onPress={() => setState({ alertThresholdPct: pct })}
            >
              ±{pct}%
            </Button>
          ))}
          <Input
            variant="secondary"
            type="number"
            min={0.5}
            max={100}
            step={0.5}
            className="w-20"
            value={thresholdDraft}
            onChange={(e) => setThresholdDraft(e.target.value)}
            onBlur={commitThreshold}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitThreshold();
              }
            }}
          />
          <span className="text-xs text-muted">%</span>
        </div>
      </div>

      <div className="flex justify-end">
        <Button size="sm" variant="secondary" isDisabled={isRefreshing} onPress={refresh}>
          <RefreshCw className={\`size-3.5 \${isRefreshing ? "animate-spin" : ""}\`} />
          {isZh ? "立即刷新行情" : "Refresh Quotes"}
        </Button>
      </div>
    </div>
  );
}
`,
  },
  {
    templateId: "pomodoro",
    id: "focus-timer",
    title: "Focus Timer",
    description: "Interactive Pomodoro timer with Focus and Break modes",
    icon: "Timer",
    board: "main",
    size: "small",
    refreshIntervalSeconds: 0,
    initialState: { mode: "focus", sessions: 0, focusMinutes: 25, breakMinutes: 5 },
    source: { kind: "static" },
    code: `import React, { useEffect, useState } from "react";
import { Button, Chip, Input, Label, ProgressBar, Separator } from "@heroui/react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { useWidget, WidgetHeader } from "@paseo-panel/ui";

interface FocusTimerState {
  mode?: "focus" | "break";
  sessions?: number;
  focusMinutes?: number;
  breakMinutes?: number;
}

export default function FocusTimerWidget() {
  const { state, setState, notify } = useWidget<unknown, FocusTimerState>();
  const mode = state.mode === "break" ? "break" : "focus";
  const sessions = Number(state.sessions ?? 0);
  const focusMinutes = Math.max(1, Math.min(180, Number(state.focusMinutes ?? 25)));
  const breakMinutes = Math.max(1, Math.min(60, Number(state.breakMinutes ?? 5)));
  const total = (mode === "focus" ? focusMinutes : breakMinutes) * 60;

  const [secondsLeft, setSecondsLeft] = useState<number>(total);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    setSecondsLeft(total);
    setRunning(false);
  }, [mode, total]);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [running]);

  useEffect(() => {
    if (!running || secondsLeft > 0) return;
    setRunning(false);
    if (mode === "focus") {
      setState({ mode: "break", sessions: sessions + 1 });
      notify(
        \`Focus session complete! Time for a \${breakMinutes}m break.\`,
        "success",
        { title: "Focus Timer", key: \`focus-timer:focus:\${sessions + 1}\` },
      );
    } else {
      setState({ mode: "focus" });
      notify("Break complete! Ready for the next sprint.", "info", {
        title: "Focus Timer",
        key: \`focus-timer:break:\${sessions}\`,
      });
    }
  }, [running, secondsLeft, mode, sessions, breakMinutes, setState, notify]);

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const secs = String(secondsLeft % 60).padStart(2, "0");
  const progress = Math.round(((total - secondsLeft) / Math.max(1, total)) * 100);

  return (
    <div className="flex h-full flex-col justify-between gap-2.5">
      <div className="flex items-center justify-between gap-1">
        <WidgetHeader
          title={mode === "focus" ? "Focus" : "Break"}
          subtitle={\`\${sessions} done\`}
          icon="Timer"
        />
        <Chip
          size="sm"
          variant="soft"
          color={mode === "focus" ? "accent" : "success"}
          className="cursor-pointer"
          onClick={() => setState({ mode: mode === "focus" ? "break" : "focus" })}
        >
          {mode === "focus" ? \`\${focusMinutes}m\` : \`\${breakMinutes}m\`}
        </Chip>
      </div>

      <div className="flex flex-col items-center gap-2">
        <div className="text-4xl font-semibold tracking-tight tabular-nums text-foreground">
          {mins}:{secs}
        </div>
        <ProgressBar
          aria-label="Session progress"
          size="sm"
          color={mode === "focus" ? "accent" : "success"}
          value={progress}
          className="w-full"
        >
          <ProgressBar.Track>
            <ProgressBar.Fill />
          </ProgressBar.Track>
        </ProgressBar>
      </div>

      <div className="flex items-center justify-center gap-2">
        <Button
          size="sm"
          variant={running ? "secondary" : "primary"}
          onPress={() => {
            if (!running && secondsLeft <= 0) {
              setSecondsLeft(total);
            }
            setRunning((r) => !r);
          }}
        >
          {running ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          {running ? "Pause" : "Start"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          isIconOnly
          aria-label="Reset timer"
          onPress={() => {
            setRunning(false);
            setSecondsLeft(total);
          }}
        >
          <RotateCcw className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

export function Settings() {
  const { state, setState, locale } = useWidget<unknown, FocusTimerState>();
  const isZh = locale.toLowerCase().startsWith("zh");
  const focusMinutes = Math.max(1, Math.min(180, Number(state.focusMinutes ?? 25)));
  const breakMinutes = Math.max(1, Math.min(60, Number(state.breakMinutes ?? 5)));
  const sessions = Number(state.sessions ?? 0);

  const [focusDraft, setFocusDraft] = useState(String(focusMinutes));
  const [breakDraft, setBreakDraft] = useState(String(breakMinutes));

  useEffect(() => {
    setFocusDraft(String(focusMinutes));
  }, [focusMinutes]);

  useEffect(() => {
    setBreakDraft(String(breakMinutes));
  }, [breakMinutes]);

  const commitFocus = () => {
    const trimmed = focusDraft.trim();
    const parsed = trimmed ? Number(trimmed) : NaN;
    if (!Number.isFinite(parsed)) {
      setFocusDraft(String(focusMinutes));
      return;
    }
    const clamped = Math.max(1, Math.min(180, Math.round(parsed)));
    setFocusDraft(String(clamped));
    if (clamped !== focusMinutes) {
      setState({ focusMinutes: clamped });
    }
  };

  const commitBreak = () => {
    const trimmed = breakDraft.trim();
    const parsed = trimmed ? Number(trimmed) : NaN;
    if (!Number.isFinite(parsed)) {
      setBreakDraft(String(breakMinutes));
      return;
    }
    const clamped = Math.max(1, Math.min(60, Math.round(parsed)));
    setBreakDraft(String(clamped));
    if (clamped !== breakMinutes) {
      setState({ breakMinutes: clamped });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label className="text-xs font-semibold text-foreground">
          {isZh ? "专注时长（分钟）" : "Focus Duration (minutes)"}
        </Label>
        <div className="flex flex-wrap items-center gap-1.5">
          {[15, 25, 45, 60].map((m) => (
            <Button
              key={m}
              size="sm"
              variant={focusMinutes === m ? "primary" : "secondary"}
              className="h-7 px-2.5 text-xs"
              onPress={() => setState({ focusMinutes: m })}
            >
              {m}m
            </Button>
          ))}
          <Input
            variant="secondary"
            type="number"
            min={1}
            max={180}
            className="w-20"
            value={focusDraft}
            onChange={(e) => setFocusDraft(e.target.value)}
            onBlur={commitFocus}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitFocus();
              }
            }}
          />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label className="text-xs font-semibold text-foreground">
          {isZh ? "休息时长（分钟）" : "Break Duration (minutes)"}
        </Label>
        <div className="flex flex-wrap items-center gap-1.5">
          {[5, 10, 15].map((m) => (
            <Button
              key={m}
              size="sm"
              variant={breakMinutes === m ? "primary" : "secondary"}
              className="h-7 px-2.5 text-xs"
              onPress={() => setState({ breakMinutes: m })}
            >
              {m}m
            </Button>
          ))}
          <Input
            variant="secondary"
            type="number"
            min={1}
            max={60}
            className="w-20"
            value={breakDraft}
            onChange={(e) => setBreakDraft(e.target.value)}
            onBlur={commitBreak}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitBreak();
              }
            }}
          />
        </div>
      </div>

      <Separator />

      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-foreground">
            {isZh ? "已完成专注次数" : "Completed Sessions"}
          </div>
          <div className="text-[11px] text-muted tabular-nums">
            {isZh ? \`当前累计 \${sessions} 次\` : \`\${sessions} session(s) completed\`}
          </div>
        </div>
        <Button size="sm" variant="secondary" onPress={() => setState({ sessions: 0 })}>
          <RotateCcw className="size-3.5" />
          {isZh ? "清零" : "Reset"}
        </Button>
      </div>
    </div>
  );
}
`,
  },
  {
    templateId: "system",
    id: "host-vitals",
    title: "Host Vitals",
    description: "Live CPU load, memory usage, and uptime from this Paseo daemon",
    icon: "Cpu",
    board: "main",
    size: "small",
    refreshIntervalSeconds: 30,
    initialState: {
      showHost: true,
      showUptime: true,
      memAlertEnabled: false,
      memAlertPct: 90,
    },
    alerts: [
      {
        id: "memory-high",
        path: "memUsedPct",
        op: "gte",
        value: 90,
        valueStateKey: "memAlertPct",
        enabled: true,
        enabledStateKey: "memAlertEnabled",
        title: "Host Vitals · High Memory",
        body: "Memory usage reached {{value}}% ({{data.memUsedGb}}/{{data.memTotalGb}} GB, threshold {{threshold}}%)",
        key: "host-vitals:memory-high",
      },
    ],
    source: {
      kind: "command",
      command:
        'node -e \'const os=require("os");const total=os.totalmem();const gib=1024**3;let used=Math.max(0,total-os.freemem());const plat=os.platform();if(plat==="darwin"){try{const out=require("child_process").execFileSync("vm_stat",{encoding:"utf8"});const ps=Number((out.match(/page size of (\\d+) bytes/i)||[])[1])||(os.arch()==="arm64"?16384:4096);const a=(out.match(/Pages active:\\s*(\\d+)/i)||[])[1];const w=(out.match(/Pages wired down:\\s*(\\d+)/i)||[])[1];const c=(out.match(/Pages occupied by compressor:\\s*(\\d+)/i)||[])[1];if(a&&w&&c)used=Math.max(0,Math.min(total,(Number(a)+Number(w)+Number(c))*ps));}catch{}}else if(plat==="linux"){try{const mi=require("fs").readFileSync("/proc/meminfo","utf8");const m=mi.match(/^MemAvailable:\\s*(\\d+)\\s*kB/mi);if(m)used=Math.max(0,Math.min(total,total-Number(m[1])*1024));}catch{}}console.log(JSON.stringify({host:os.hostname(),platform:plat,cpus:os.cpus().length,load1:Number(os.loadavg()[0].toFixed(2)),memUsedPct:total>0?Math.round((used/total)*100):0,memUsedGb:Number((used/gib).toFixed(1)),memTotalGb:Number((total/gib).toFixed(1)),uptimeHours:Math.floor(os.uptime()/3600)}))\'',
      format: "json",
      timeoutMs: 5000,
    },
    code: `import React, { useEffect, useState } from "react";
import { Button, Chip, Input, Label, ProgressBar, Separator, Skeleton, Switch } from "@heroui/react";
import { RefreshCw } from "lucide-react";
import { useWidget, WidgetHeader } from "@paseo-panel/ui";

interface HostVitalsState {
  showHost?: boolean;
  showUptime?: boolean;
  memAlertEnabled?: boolean;
  memAlertPct?: number;
}

export default function HostVitalsWidget() {
  const { data, state } = useWidget<{
    host?: string;
    cpus?: number;
    load1?: number;
    memUsedPct?: number;
    memUsedGb?: number;
    memTotalGb?: number;
    uptimeHours?: number;
  }, HostVitalsState>();
  const showHost = state.showHost !== false;
  const showUptime = state.showUptime !== false;

  if (!data) {
    return (
      <div className="flex h-full flex-col justify-between gap-3">
        <WidgetHeader title="Host Vitals" subtitle="Sampling..." icon="Cpu" />
        <Skeleton className="h-16 w-full rounded-xl" />
      </div>
    );
  }

  const cpuPct = Math.min(100, Math.round(((data.load1 ?? 0) / Math.max(1, data.cpus ?? 1)) * 100));
  const memPct = Math.min(100, Math.max(0, data.memUsedPct ?? 0));

  return (
    <div className="flex h-full flex-col justify-between gap-2.5">
      <div className="flex items-start justify-between gap-1">
        <WidgetHeader
          title="Host Vitals"
          subtitle={showHost ? (data.host ?? "Daemon") : undefined}
          icon="Cpu"
        />
        {showUptime ? (
          <Chip size="sm" variant="soft" color="default" className="tabular-nums">
            {data.uptimeHours ?? 0}h up
          </Chip>
        ) : null}
      </div>

      <div className="flex flex-col gap-2.5">
        <ProgressBar
          aria-label="CPU load"
          size="sm"
          color={cpuPct > 80 ? "danger" : cpuPct > 55 ? "warning" : "accent"}
          value={cpuPct}
        >
          <div className="mb-1 flex items-center justify-between text-xs">
            <Label className="text-xs text-muted">CPU ({data.cpus ?? 1}c)</Label>
            <span className="font-semibold tabular-nums text-foreground">{data.load1 ?? 0}</span>
          </div>
          <ProgressBar.Track>
            <ProgressBar.Fill />
          </ProgressBar.Track>
        </ProgressBar>

        <ProgressBar
          aria-label="Memory usage"
          size="sm"
          color={memPct > 85 ? "danger" : memPct > 70 ? "warning" : "success"}
          value={memPct}
        >
          <div className="mb-1 flex items-center justify-between text-xs">
            <Label className="text-xs text-muted">Memory</Label>
            <span className="font-semibold tabular-nums text-foreground">
              {data.memUsedGb ?? 0}/{data.memTotalGb ?? 0} GB
            </span>
          </div>
          <ProgressBar.Track>
            <ProgressBar.Fill />
          </ProgressBar.Track>
        </ProgressBar>
      </div>
    </div>
  );
}

export function Settings() {
  const { state, setState, refresh, isRefreshing, locale } = useWidget<unknown, HostVitalsState>();
  const isZh = locale.toLowerCase().startsWith("zh");
  const showHost = state.showHost !== false;
  const showUptime = state.showUptime !== false;
  const memAlertEnabled = state.memAlertEnabled === true;
  const rawMemAlertPct = Number(state.memAlertPct ?? 90);
  const memAlertPct = Math.max(
    50,
    Math.min(99, Math.round(Number.isFinite(rawMemAlertPct) ? rawMemAlertPct : 90)),
  );
  const [memDraft, setMemDraft] = useState(String(memAlertPct));

  useEffect(() => {
    setMemDraft(String(memAlertPct));
  }, [memAlertPct]);

  const commitMemThreshold = () => {
    const trimmed = memDraft.trim();
    const parsed = trimmed ? Number(trimmed) : NaN;
    if (!Number.isFinite(parsed)) {
      setMemDraft(String(memAlertPct));
      return;
    }
    const clamped = Math.max(50, Math.min(99, Math.round(parsed)));
    setMemDraft(String(clamped));
    if (clamped !== memAlertPct) {
      setState({ memAlertPct: clamped });
    }
  };

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold text-foreground">
            {isZh ? "显示主机名" : "Show Hostname"}
          </div>
          <div className="text-[11px] text-muted">
            {isZh ? "在标题下方显示当前主机名" : "Display host machine name under the title"}
          </div>
        </div>
        <Switch
          aria-label="Show Hostname"
          isSelected={showHost}
          onChange={(v) => setState({ showHost: v })}
        >
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
        </Switch>
      </div>

      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold text-foreground">
            {isZh ? "显示运行时长徽章" : "Show Uptime Badge"}
          </div>
          <div className="text-[11px] text-muted">
            {isZh ? "在右上角显示系统连续运行时长" : "Show system uptime chip in the top right"}
          </div>
        </div>
        <Switch
          aria-label="Show Uptime Badge"
          isSelected={showUptime}
          onChange={(v) => setState({ showUptime: v })}
        >
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
        </Switch>
      </div>

      <Separator />

      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-foreground">
              {isZh ? "内存过高后台通知" : "High Memory Alert"}
            </div>
            <div className="text-[11px] text-muted">
              {isZh
                ? "内存占用率达到阈值时发送 Paseo 通知"
                : "Send a Paseo notification when memory usage reaches threshold"}
            </div>
          </div>
          <Switch
            aria-label="High Memory Alert"
            isSelected={memAlertEnabled}
            onChange={(v) => setState({ memAlertEnabled: v })}
          >
            <Switch.Control>
              <Switch.Thumb />
            </Switch.Control>
          </Switch>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[80, 85, 90, 95].map((pct) => (
            <Button
              key={pct}
              size="sm"
              variant={memAlertPct === pct ? "primary" : "secondary"}
              className="h-7 px-2.5 text-xs tabular-nums"
              onPress={() => setState({ memAlertPct: pct })}
            >
              {pct}%
            </Button>
          ))}
          <Input
            variant="secondary"
            type="number"
            min={50}
            max={99}
            className="w-20"
            value={memDraft}
            onChange={(e) => setMemDraft(e.target.value)}
            onBlur={commitMemThreshold}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitMemThreshold();
              }
            }}
          />
          <span className="text-xs text-muted">%</span>
        </div>
      </div>

      <div className="flex justify-end pt-1">
        <Button size="sm" variant="secondary" isDisabled={isRefreshing} onPress={refresh}>
          <RefreshCw className={\`size-3.5 \${isRefreshing ? "animate-spin" : ""}\`} />
          {isZh ? "立即采样" : "Sample Now"}
        </Button>
      </div>
    </div>
  );
}
`,
  },
];

export function getStarterWidget(templateId: StarterTemplateId): StarterWidgetTemplate | undefined {
  return STARTER_WIDGETS.find((w) => w.templateId === templateId);
}

/**
 * Detect unmodified built-in starter widgets so they can be seamlessly upgraded
 * (e.g., adding per-widget Settings pages or fixing built-in data sources)
 * while preserving user layout and state.
 */
export function findUpgradeableStarter(record: WidgetRecord): StarterWidgetTemplate | undefined {
  const tpl = STARTER_WIDGETS.find((s) => s.id === record.id);
  if (!tpl) return undefined;

  const hasSettings = /export\s+(?:default\s+)?function\s+Settings\b/.test(record.code);

  switch (tpl.id) {
    case "weather-now":
      return !hasSettings &&
        record.code.includes("export default function WeatherWidget()") &&
        record.source.kind === "http" &&
        record.source.url.includes("latitude=35.6762&longitude=139.6503")
        ? tpl
        : undefined;
    case "market-pulse": {
      if (!record.code.includes("export default function MarketPulseWidget()")) {
        return undefined;
      }
      if (
        !hasSettings &&
        record.source.kind === "http" &&
        record.source.url.includes("vs_currency=usd&ids=bitcoin,ethereum,solana,chainlink")
      ) {
        return tpl;
      }
      const isUnmodifiedV2 =
        hasSettings &&
        record.code.includes("const POPULAR_COINS =") &&
        record.code.includes("Refresh Quotes") &&
        !record.code.includes("alertThresholdPct");
      return isUnmodifiedV2 ? tpl : undefined;
    }
    case "focus-timer":
      return !hasSettings &&
        record.code.includes("export default function FocusTimerWidget()") &&
        record.code.includes("const DURATIONS = { focus: 25 * 60, break: 5 * 60 }")
        ? tpl
        : undefined;
    case "host-vitals": {
      if (!record.code.includes("export default function HostVitalsWidget()")) {
        return undefined;
      }
      const hasLegacyCommand =
        record.source.kind === "command" &&
        record.source.command.includes("os.freemem()") &&
        record.source.command.includes("/1e9") &&
        !record.source.command.includes("vm_stat");
      if (!hasSettings && !record.code.includes("showUptime")) {
        return tpl;
      }
      if (hasLegacyCommand) {
        return tpl;
      }
      const isUnmodifiedV2 =
        hasSettings &&
        record.code.includes("Show Uptime Badge") &&
        record.code.includes("Sample Now") &&
        !record.code.includes("memAlertPct");
      return isUnmodifiedV2 ? tpl : undefined;
    }
    default:
      return undefined;
  }
}
