export {
  createSyncService,
  RETRYABLE,
  type SyncService,
  type SyncServiceDeps,
  type WindowResult,
} from './application/sync-service.js';
export type {
  AnalyticsStore,
  Ga4ReportRequest,
  Ga4Source,
  SearchConsoleQuery,
  SearchConsoleSource,
  WindowOutcome,
} from './application/ports.js';
export {
  isGa4Property,
  isSearchConsoleProperty,
  isSyncable,
  PROVIDERS,
  type BrandId,
  type Connection,
  type ConnectionId,
  type ConnectionRef,
  type ConnectionStatus,
  type Provider,
} from './domain/connection.js';
export { parseLocalDate, type LocalDate } from './domain/local-date.js';
export {
  defaultHistoryStart,
  GA4_POLICY,
  planWindows,
  SEARCH_CONSOLE_POLICY,
  settledThrough,
  type DateWindow,
  type SyncPolicy,
} from './domain/sync-plan.js';
export {
  createGoogleTokenProvider,
  GOOGLE_TOKEN_URL,
  parseServiceAccountKey,
  SCOPES,
  type ServiceAccountKey,
  type TokenProvider,
} from './infrastructure/google-service-account.js';
export { createAnalyticsStore } from './infrastructure/kysely-analytics-store.js';
export {
  createSearchConsoleClient,
  SEARCH_CONSOLE_BASE_URL,
} from './infrastructure/search-console-client.js';
export { checkAgentSql, MAX_AGENT_SQL_LENGTH } from './domain/agent-sql.js';
export {
  runAgentQuery,
  type AgentQueryOptions,
  type AgentQueryResult,
} from './infrastructure/agent-query-runner.js';
export {
  createConnectionsService,
  normaliseGa4Property,
  normaliseSearchConsoleProperty,
  type ConnectableProvider,
  type Actor,
  type BrandRef,
  type ConnectionsService,
  type ConnectionsStore,
  type ConnectionView,
  type NewConnection,
  type SettableStatus,
} from './application/connections-service.js';
export { createConnectionsStore } from './infrastructure/kysely-connections-store.js';
export {
  GA4_DIMENSIONS,
  GA4_METRICS,
  minorUnitDigits,
  parseGa4Report,
  toMinorUnits,
  type Ga4Fact,
} from './domain/ga4.js';
export { createGa4Client, GA4_BASE_URL } from './infrastructure/ga4-client.js';
export {
  createSeoReportsService,
  PAGE_TWO_LIMITS,
  type PageTwoReport,
  type PageTwoRequest,
  type SeoReportStore,
  type SeoReportsService,
} from './application/seo-reports-service.js';
export {
  expectedCtr,
  isOnPageTwo,
  PAGE_TWO,
  pageTwoOpportunities,
  TARGET_POSITION,
  type PageTwoOpportunity,
  type QueryPagePerformance,
} from './domain/seo-opportunities.js';
export { createSeoReportStore, MAX_CANDIDATES } from './infrastructure/kysely-seo-report-store.js';
export {
  ANALYST_ANSWER_PURPOSE,
  ANALYST_MAX_ROWS,
  ANALYST_QUERY_PURPOSE,
  ANALYST_SCHEMA_DOC,
  createMarketingAnalyst,
  MAX_ANALYST_QUESTION_CHARS,
  type AnalystAnswer,
  type AnalystQuery,
  type AnalystRequest,
  type MarketingAnalyst,
} from './application/marketing-analyst.js';
export {
  createMarketingDailyService,
  MAX_MARKETING_DAYS,
  type MarketingDailyService,
  type MarketingDailyStore,
  type MarketingDay,
} from './application/marketing-daily.js';
export { createMarketingDailyStore } from './infrastructure/kysely-marketing-daily-store.js';
export {
  createMetaAdsReportService,
  MAX_META_ADS_ROWS,
  type MetaAdsCampaignDay,
  type MetaAdsDailyRequest,
  type MetaAdsReportService,
  type MetaAdsReportStore,
} from './application/meta-ads-report.js';
export { createMetaAdsReportStore } from './infrastructure/kysely-meta-ads-report-store.js';
export { MAX_REPORT_DAYS, parseReportRange, type ReportRange } from './application/report-range.js';
export {
  isMetaAdAccount,
  META_ADS_POLICY,
  parseMetaAdsPage,
  type MetaAdsFact,
} from './domain/meta-ads.js';
export { createMetaAdsClient } from './infrastructure/meta-ads-client.js';
export { createVaultCredentialReader } from './infrastructure/vault-credential-reader.js';
export type { CredentialReader, MetaAdsSource } from './application/ports.js';
export {
  ANOMALY_STATUSES,
  createAnomalyService,
  DEFAULT_ANOMALY_PAGE,
  MAX_ANOMALY_PAGE,
  REPORTING_TIME_ZONE,
  SCAN_TENANT_PAGE,
  type ActiveConnection,
  type AnomalyId,
  type AnomalyPage,
  type AnomalyService,
  type AnomalyStatus,
  type AnomalyStore,
  type AnomalyView,
  type MetricTotalsQuery,
  type MetricTotalsReader,
  type ScanOutcome,
} from './application/anomaly-service.js';
export {
  createWeeklyReportService,
  type CampaignMover,
  type CampaignWeeks,
  type ChannelMover,
  type ChannelWeeks,
  type ConnectionFreshness,
  type WeeklyReportService,
  type WeeklyReportStore,
  type WeeklySummary,
  type WeekSums,
} from './application/weekly-report.js';
export {
  ANOMALY_LOOKBACK_DAYS,
  ANOMALY_POLICY,
  ANOMALY_WINDOW_DAYS,
  detectAnomalies,
  detectAnomaly,
  SEVERITIES,
  type AnomalyPolicy,
  type DetectedAnomaly,
  type Detection,
  type Direction,
  type Severity,
} from './domain/anomaly-detection.js';
export {
  isMarketingMetric,
  MARKETING_METRICS,
  METRICS,
  type MarketingMetric,
  type MetricDefinition,
  type MetricPoint,
} from './domain/marketing-metrics.js';
export {
  AVERAGE_WEEKS,
  TOP_MOVERS,
  type MetricSummary,
  type ReportWeeks,
  type SourceFreshness,
  type WeekPair,
} from './domain/weekly-summary.js';
export {
  ANOMALY_DETECTED_EVENT,
  createAnomalyStore,
  createWeeklyReportStore,
} from './infrastructure/kysely-reporting-store.js';
export {
  BASELINE_QUERY_DAYS,
  CONTENT_CAMPAIGN_PREFIX,
  RECENT_QUERY_DAYS,
  type CampaignDayTotals,
  type GrowthDataStore,
  type MetaCampaignDayTotals,
  type QueryWindowTotals,
  type SearchConsoleBrand,
} from './application/growth-data.js';
export { createGrowthDataStore } from './infrastructure/kysely-growth-data-store.js';
export type {
  AudienceDataStore,
  CampaignTotals,
  DateRange,
  DimensionTotals,
  Ga4Breakdown,
  QueryTotals,
} from './application/audience-data.js';
export { createAudienceDataStore } from './infrastructure/kysely-audience-data-store.js';
export {
  MAX_RANKING_ROWS,
  type QueryRanking,
  type SearchRankingStore,
} from './application/search-ranking.js';
export { createSearchRankingStore } from './infrastructure/kysely-search-ranking-store.js';
