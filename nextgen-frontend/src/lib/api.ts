/**
 * NextGenAML API Client
 * All data fetching functions connecting to the FastAPI backend.
 */

/** In production the API serves these pages itself, so the session cookie stays on one address. */
export const API_BASE = process.env.NODE_ENV === "development"
  ? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8089"
  : "";

/** Every call sends the session cookie. When the session has ended, private pages go to sign-in. */
async function request(path: string, options?: RequestInit): Promise<Response> {
  const response = await fetch(`${API_BASE}${path}`, { ...options, credentials: "include" });
  if (response.status === 401) leaveIfPrivate();
  return response;
}

function leaveIfPrivate() {
  const side = /^\/(app|bank)(\/|$)/.exec(window.location.pathname)?.[1];
  if (side) window.location.replace(side === "bank" ? "/bank-signin" : "/signin");
}

// ── Types ──────────────────────────────────────────────

export type RiskLevel = "low" | "medium" | "high" | "critical";

export interface GraphStats {
  total_accounts: number;
  total_transactions: number;
  flagged_accounts: number;
  total_volume: number;
  avg_transaction: number;
  suspicious_volume: number;
  risk_distribution: Record<string, number>;
}

export interface AlertItem {
  account_id: string;
  risk_score: number;
  pattern_detected: string;
  status: string;
  volume_30d: number;
  transaction_count: number;
}

export interface PredictionResponse {
  account_id: string;
  fraud_probability: number;
  risk_level: RiskLevel;
  confidence: number;
  attention_weights: number[];
}

export interface GraphNode {
  id: string;
  label: string;
  type: string;
  risk: number;
  tier?: BehavioralTier | null;
  behavioral_score?: number | null;
}

export interface GraphEdge {
  source: string;
  target: string;
  value: number;
  is_suspicious: boolean;
}

export interface SubgraphResponse {
  nodes: GraphNode[];
  links: GraphEdge[];
  center_account?: string;
}

export interface FlowTransaction {
  index: number;
  sender: string;
  receiver: string;
  amount: number;
  currency: string;
  timestamp: string;
  transaction_type: string;
  label: number;
}

export interface TransactionFlowResponse {
  account_id: string | null;
  transactions: FlowTransaction[];
  total: number;
  limit: number;
  offset: number;
}

export interface ExplainResponse {
  account_id: string;
  risk_score: number;
  risk_factors: Array<{ factor: string; score: number; description: string }>;
  top_suspicious_edges: Array<{
    source: string;
    target: string;
    amount: number;
    tx_count: number;
    suspicious: boolean;
  }>;
  recommendation: string;
}

export interface PatternCycle {
  account_chain: string[];
  total_flow: number;
  cycle_length: number;
}

export interface StructuringPattern {
  sender: string;
  transactions: number;
  total_amount: number;
  avg_amount: number;
  time_window_minutes: number;
}

export interface DormantActivation {
  account_id: string;
  dormant_days: number;
  activation_amount: number;
  activation_date: string;
}

export interface DashboardMetrics {
  total_transactions: number;
  total_volume: number;
  flagged_amount: number;
  high_risk_entities: number;
  active_cases: number;
  system_risk_score: number;
  recent_activity: Array<{
    id: string;
    sender: string;
    receiver: string;
    amount: number;
    timestamp: string;
    pattern: string;
  }>;
  trends: Record<string, number>;
}

export interface MonitorResponse {
  transaction_id: string;
  status: string;
  risk_score: number;
  flags: string[];
}

export interface ModelInfo {
  model_type: string;
  version: string;
  num_layers: number;
  input_features: number;
  fraud_threshold: number;
  training_epochs: number;
  last_trained: string;
  accuracy: number;
  precision: number;
  recall: number;
  f1_score: number;
}

export interface Profile {
  role: "customer" | "bank_admin";
  login_id: string;
  name: string;
  kyc_status: "pending" | "active" | null;
  upi_id: string | null;
  balance_paise: number | null;
}

export interface BankStatus {
  graph_loaded: boolean;
  model_loaded: boolean;
  total_accounts: number;
  total_transactions: number;
}

// ── Simulator (real-time UPI) ──────────────────────────

export interface SimulatorAccount {
  account_id: string;
  name: string;
  mobile: string;
  upi_id: string;
  balance: number;
  risk_score: number;
  channel: string;
  city: string;
  avatar_color: string;
}

export interface SimulatorTxnRisk {
  score: number;
  level: RiskLevel;
  flags: string[];
  reason: string;
}

export interface SimulatorAlert {
  id: string;
  transaction_id: string;
  sender: string;
  receiver: string;
  amount: number;
  severity: string;
  reason: string;
  created_at: string;
}

export interface SimulatorHistoryItem {
  transaction_id: string;
  sender: string;
  receiver: string;
  amount: number;
  amount_paise: number;
  currency: string;
  remark: string;
  timestamp: string;
  device_id: string;
  ip: string;
  location: string;
  channel: string;
  status: string;
  failure_reason?: string | null;
  simulated: boolean;
  risk_score: number;
  risk_level: RiskLevel;
  flags: string[];
  reason: string;
  sender_risk: number;
  receiver_risk: number;
}

export interface SimulatorStreamState {
  state: string;
  tps: number;
  preset: string | null;
  processed: number;
}

export interface SimulatorStats {
  today_transactions: number;
  total_volume: number;
  avg_amount: number;
  risk_alerts: number;
  high_risk_accounts: number;
  active_accounts: number;
  tps: number;
  avg_risk_score: number;
  total_transactions: number;
  total_traffic_volume: number;
  stream: SimulatorStreamState;
}

export interface SimulatorGraphDelta {
  new_nodes: Array<{ id: string; label: string; risk: number }>;
  new_edges: Array<{
    source: string;
    target: string;
    amount: number;
    tx_count: number;
    is_new: boolean;
    is_suspicious: boolean;
    risk: number;
  }>;
  updated_node_ids: string[];
}

export interface LiveEnvelope {
  type: string;
  transaction: Omit<SimulatorHistoryItem, "risk_score" | "risk_level" | "flags" | "reason" | "sender_risk" | "receiver_risk">;
  risk: {
    sender?: { account_id: string; risk_score: number; status: string } | null;
    receiver?: { account_id: string; risk_score: number; status: string } | null;
  };
  tx_risk: SimulatorTxnRisk;
  alert: SimulatorAlert | null;
  graph_delta: SimulatorGraphDelta;
  stats: SimulatorStats;
}

/** A payment waiting for the payer's voice, as the bank sees it. */
export interface VoiceCheck {
  transaction_id: string;
  customer_name: string;
  sender: string;
  receiver: string;
  amount: number;
  timestamp: string;
  risk_score: number;
  reason: string;
  voice_mismatches: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export type Decision = "approve" | "reject";

export interface HeldPayment extends SimulatorHistoryItem {
  sender_name: string;
  receiver_name: string;
  voice_score: number | null;
  review: { decision: Decision; note: string; decided_by: string; decided_at: string } | null;
}

export interface BankCustomer {
  account_id: string;
  login_id: string;
  name: string;
  mobile: string;
  upi_id: string | null;
  balance_paise: number;
  kyc_status: "pending" | "active";
  frozen: boolean;
  created_at: string;
}

export interface BankCustomerDetail extends BankCustomer {
  voice_enrolled_at: string | null;
  voice_locked_until: number | null;
  voice_change: VoiceChange["status"];
  risk_score: number;
  payments: SimulatorHistoryItem[];
}

export interface AuditEntry {
  id: number;
  at: string;
  actor: string;
  action: string;
  target: string;
  detail: string;
}

export interface VoiceStats {
  pending: number;
  confirmed: number;
  denied: number;
}

// ── Customer app ───────────────────────────────────────

export interface Payee {
  name: string;
  upi_id: string;
}

export interface Payment {
  transaction_id: string;
  direction: "in" | "out";
  counterparty: Payee;
  amount_paise: number;
  remark: string;
  timestamp: string;
  status: "success" | "awaiting_voice" | "under_review" | "cancelled" | "failed";
  message: string;
}

export interface AccountSummary {
  balance_paise: number;
  upi_id: string;
  month_out_paise: number;
  month_in_paise: number;
  trend: Array<{ date: string; amount_paise: number }>;
  top_payees: Array<Payee & { amount_paise: number }>;
  recent: Payment[];
}

export interface VoiceChange {
  status: "requested" | "approved" | "rejected" | "used" | "expired" | null;
  /** Unix seconds, once approved. */
  expires_at: number | null;
}

export interface VoiceVerifyResult {
  status: "approved" | "cancelled" | "stopped" | "mismatch" | "retry";
  message: string;
  transcript: string;
  /** Set once the payment is decided. */
  payment: Payment | null;
}

export interface SimulatorPresetInfo {
  name: string;
  label: string;
}

export interface SimulatorHistoryResponse {
  items: SimulatorHistoryItem[];
  total: number;
  page: number;
  limit: number;
}

// ── Fetch Helpers ──────────────────────────────────────

async function fetchAPI<T>(path: string, options?: RequestInit): Promise<T> {
  const hasFormDataBody = options?.body instanceof FormData;
  const response = await request(`/api/bank${path}`, {
    ...options,
    headers: {
      ...(hasFormDataBody ? {} : { "Content-Type": "application/json" }),
      ...(options?.headers ?? {}),
    },
  });
  if (!response.ok) {
    const err = await response.text();
    throw new Error(`API error ${response.status}: ${err}`);
  }
  return response.json();
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Calls whose error message is shown to the person using the page. */
async function fetchJson<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await request(path, options).catch((error: unknown) => {
    if (options?.signal?.aborted) throw error;
    throw new Error("Couldn't reach the server. Check your connection, then try again.");
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const detail = Array.isArray(error?.detail) ? error.detail[0]?.msg?.replace(/^Value error, /, "") : error?.detail;
    throw new ApiError(typeof detail === "string" ? detail : "Something went wrong. Try again.", response.status);
  }
  return response.json();
}

function postJson<T>(path: string, body?: object): Promise<T> {
  return fetchJson<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
}

async function fetchBehavioral<T>(path: string, responseField?: string, options?: RequestInit): Promise<T> {
  const missingApi = `The backend is missing the Behavioral API. Restart it from the current NextGenAML checkout, then retry.`;
  let response: Response;
  try {
    response = await request(`/api/bank/behavioral${path}`, options);
  } catch {
    throw new Error(`Could not reach the NextGenAML API. Check that the backend is running, then retry.`);
  }
  if ((response.ok && response.headers.get("content-type")?.includes("text/html"))
    || response.status === 405
    || (response.status === 404 && !path.startsWith("/profile/"))) {
    throw new Error(missingApi);
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(typeof data?.detail === "string" ? data.detail : `Behavioral API request failed (HTTP ${response.status}).`);
  }
  const valid = responseField === undefined
    ? Array.isArray(data)
    : data !== null && typeof data === "object" && responseField in data;
  if (!valid) throw new Error(missingApi);
  return data;
}

export interface UploadStatusResponse {
  loaded: boolean;
  rows: number;
  accounts: number;
  edges: number;
  columns?: string[];
}

export type BehavioralTier = "Trusted" | "Watch" | "Elevated" | "High-Risk";

export interface BehavioralDataset {
  loaded: boolean;
  filename: string;
  rows: number;
  accounts: number;
}

export interface BehavioralStats {
  total_profiles: number;
  avg_score: number;
  trusted: number;
  watch: number;
  elevated: number;
  high_risk: number;
}

export interface BehavioralProfile {
  account_id: string;
  behavioral_score: number;
  tier: BehavioralTier;
  latest_amount: number;
  currency: string;
  volume_baseline: number;
  latest_interval_hours: number | null;
  avg_interval_hours: number | null;
  cross_bank_ratio: number | null;
  primary_format: string;
  is_laundering_flagged: boolean | null;
  total_transactions: number;
}

interface BehavioralTransaction {
  timestamp: string;
  amount: number;
  currency: string;
  volume_baseline: number;
  payment_format: string;
  composite_score: number;
  tier: BehavioralTier;
}

interface BehavioralProfileDetail extends BehavioralProfile {
  factors: {
    volume: { score: number; current: number; baseline: number; z_score: number };
    frequency: { score: number; current_interval_hours: number | null; baseline_hours: number | null };
    basis: { score: number | null; latest_is_cross_bank: boolean | null };
  };
  full_timeline: BehavioralTransaction[];
  recent_transactions: BehavioralTransaction[];
}

export interface UploadCsvResponse {
  status: string;
  filename: string;
  rows: number;
  accounts: number;
  edges: number;
}

export interface UploadProgress {
  percent: number;
  message: string;
}

// ── API Functions ──────────────────────────────────────

export const api = {
  // ── Accounts and sessions ────────────────────────────
  me: () => fetchJson<Profile>("/api/auth/me"),
  signIn: (login_id: string, password: string) => postJson<Profile>("/api/auth/sign-in", { login_id, password }),
  signOut: () => postJson("/api/auth/sign-out"),
  signUp: (details: { name: string; mobile: string; password: string }) =>
    postJson<{ login_id: string }>("/api/auth/signup", details),
  changePassword: (current: string, next: string) => postJson("/api/auth/password", { current, new: next }),

  // ── Bank console ─────────────────────────────────────
  bankStatus: () => fetchAPI<BankStatus>("/status"),

  uploadStatus: () => fetchAPI<UploadStatusResponse>("/upload/status"),

  behavioralStatus: () => fetchBehavioral<BehavioralDataset>("/status", "loaded"),

  behavioralStats: () => fetchBehavioral<BehavioralStats>("/stats", "total_profiles"),

  behavioralProfiles: ({ tier, search, limit, minScore, offset }: {
    tier: string; search?: string; limit: number; minScore?: number; offset?: number;
  }) => {
    const params = new URLSearchParams({ tier, limit: String(limit) });
    if (search) params.set("search", search);
    if (minScore !== undefined) params.set("min_score", String(minScore));
    if (offset !== undefined) params.set("offset", String(offset));
    return fetchBehavioral<BehavioralProfile[]>(`/profiles?${params}`);
  },

  behavioralProfile: (accountId: string) =>
    fetchBehavioral<BehavioralProfileDetail>(`/profile/${encodeURIComponent(accountId)}`, "full_timeline"),

  uploadBehavioralCsv: (file: File) => {
    const body = new FormData();
    body.append("file", file);
    return fetchBehavioral<BehavioralDataset>("/upload_csv", "loaded", { method: "POST", body });
  },

  uploadTransactions: async (
    file: File,
    onProgress?: (progress: UploadProgress) => void,
  ) => {
    const formData = new FormData();
    formData.append("file", file);

    return new Promise<UploadCsvResponse>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API_BASE}/api/bank/upload/csv`);
      xhr.withCredentials = true;

      xhr.upload.onprogress = (event) => {
        if (!event.lengthComputable) {
          onProgress?.({
            percent: 12,
            message: "Uploading file...",
          });
          return;
        }

        const uploadPercent = Math.round((event.loaded / event.total) * 85);
        onProgress?.({
          percent: Math.max(5, Math.min(uploadPercent, 85)),
          message: "Uploading file...",
        });
      };

      xhr.upload.onload = () => {
        onProgress?.({
          percent: 90,
          message: "Updating graph, model, and risk scores...",
        });
      };

      xhr.onload = () => {
        if (xhr.status === 401) leaveIfPrivate();
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress?.({
            percent: 100,
            message: "Update complete",
          });
          resolve(JSON.parse(xhr.responseText) as UploadCsvResponse);
          return;
        }

        reject(new Error(`API error ${xhr.status}: ${xhr.responseText}`));
      };

      xhr.onerror = () => {
        reject(new Error("Upload failed. Please check your connection."));
      };

      xhr.send(formData);
    });
  },

  graphStats: () => fetchAPI<GraphStats>("/graph/stats"),

  dashboard: () => fetchAPI<DashboardMetrics>("/dashboard"),

  alerts: (minRisk = 0.5, limit = 50) =>
    fetchAPI<AlertItem[]>("/alert", {
      method: "POST",
      body: JSON.stringify({ min_risk: minRisk, limit }),
    }),

  predict: (accountId: string) =>
    fetchAPI<PredictionResponse>("/predict", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(null), // account_id as query param
    }),

  predictQuery: (accountId: string) =>
    fetchAPI<PredictionResponse>(
      `/predict?account_id=${encodeURIComponent(accountId)}`,
      {
        method: "POST",
      },
    ),

  subgraph: (accountId: string, hops = 2) =>
    fetchAPI<SubgraphResponse>(
      `/graph/subgraph/${encodeURIComponent(accountId)}?hops=${hops}`,
    ),

  transactionFlow: (accountId?: string, limit = 200, offset = 0) => {
    const params = new URLSearchParams();
    if (accountId) params.set("account_id", accountId);
    params.set("limit", String(limit));
    params.set("offset", String(offset));
    return fetchAPI<TransactionFlowResponse>(`/graph/flow?${params.toString()}`);
  },

  explain: (accountId: string) =>
    fetchAPI<ExplainResponse>(`/explain/${encodeURIComponent(accountId)}`),

  patternsCircular: () => fetchAPI<PatternCycle[]>("/patterns/circular"),

  patternsStructuring: () =>
    fetchAPI<StructuringPattern[]>("/patterns/structuring"),

  patternsDormant: () => fetchAPI<DormantActivation[]>("/patterns/dormant"),

  monitorTransaction: (payload: {
    sender_account: string;
    receiver_account: string;
    amount: number;
    currency?: string;
    transaction_type?: string;
  }) =>
    fetchAPI<MonitorResponse>("/monitor/transaction", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  generateReport: (accountId: string, includeGraph = true) =>
    fetchAPI<{
      report_id: string;
      account_id: string;
      risk_score: number;
      report_text: string;
      status: string;
    }>("/reports/generate", {
      method: "POST",
      body: JSON.stringify({
        account_id: accountId,
        include_graph: includeGraph,
      }),
    }),

  modelInfo: () => fetchAPI<ModelInfo>("/model/info"),

  fullGraph: (limit = 200) =>
    fetchAPI<SubgraphResponse>(`/graph/full?limit=${limit}`),

  // ── Simulator ────────────────────────────────────────
  simulatorAccounts: () => fetchAPI<SimulatorAccount[]>("/simulator/accounts"),

  simulatorSimulate: (payload: { preset?: string; amount?: number }) =>
    fetchAPI<LiveEnvelope>("/simulator/simulate", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  simulatorStream: (action: "start" | "pause" | "resume" | "stop", tps = 5, preset?: string) =>
    fetchAPI<SimulatorStreamState>(`/simulator/stream/${action}`, {
      method: "POST",
      body: JSON.stringify({ tps, preset }),
    }),

  simulatorPreset: (name: string, action: "start" | "pause" | "resume" | "stop", tps = 5) =>
    fetchAPI<SimulatorStreamState>(`/simulator/preset/${name}`, {
      method: "POST",
      body: JSON.stringify({ action, tps }),
    }),

  simulatorHistory: (params?: Record<string, string | number>) => {
    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      }
    }
    const query = qs.toString();
    return fetchAPI<SimulatorHistoryResponse>(
      `/simulator/history${query ? `?${query}` : ""}`,
    );
  },

  simulatorAlerts: (limit = 50) =>
    fetchAPI<SimulatorAlert[]>(`/simulator/alerts?limit=${limit}`),

  simulatorStats: () => fetchAPI<SimulatorStats>("/simulator/stats"),

  simulatorPresets: () =>
    fetchAPI<{ presets: SimulatorPresetInfo[]; tps_options: number[] }>(
      "/simulator/presets",
    ),

  // ── Voice: read-only for the bank ────────────────────
  voicePending: () => fetchAPI<VoiceCheck[]>("/voice/pending"),

  voiceStats: () => fetchAPI<VoiceStats>("/voice/stats"),

  // ── Reviews, customers and the audit log ─────────────
  reviews: (waiting: boolean, page: number) =>
    fetchJson<Page<HeldPayment>>(`/api/bank/reviews?waiting=${waiting}&page=${page}`),

  decideReview: (id: string, decision: Decision, note: string) =>
    postJson<SimulatorHistoryItem>(`/api/bank/reviews/${encodeURIComponent(id)}/${decision}`, { note }),

  customers: (search: string, page: number) =>
    fetchJson<Page<BankCustomer>>(`/api/bank/customers?${new URLSearchParams({ search, page: String(page) })}`),

  customer: (id: string) => fetchJson<BankCustomerDetail>(`/api/bank/customers/${encodeURIComponent(id)}`),

  setFrozen: (id: string, frozen: boolean) =>
    postJson<BankCustomer>(`/api/bank/customers/${encodeURIComponent(id)}/${frozen ? "freeze" : "unfreeze"}`),

  voiceChanges: () =>
    fetchJson<Array<{ id: number; account_id: string; name: string; requested_at: string }>>("/api/bank/voice-changes"),

  decideVoiceChange: (id: number, decision: Decision) => postJson(`/api/bank/voice-changes/${id}/${decision}`),

  audit: (search: string, page: number) =>
    fetchJson<Page<AuditEntry>>(`/api/bank/audit?${new URLSearchParams({ search, page: String(page) })}`),

  // ── Customer app ─────────────────────────────────────
  summary: () => fetchJson<AccountSummary>("/api/customer/summary"),

  recentPayees: () => fetchJson<Payee[]>("/api/customer/payees"),

  findPayee: (to: string) => postJson<Payee>("/api/customer/payees/lookup", { to }),

  transactions: (filters: Record<string, string>, page: number) => {
    const used = Object.entries(filters).filter(([, value]) => value);
    return fetchJson<{ items: Payment[]; total: number; limit: number }>(
      `/api/customer/transactions?${new URLSearchParams([...used, ["page", String(page)]])}`,
    );
  },

  transaction: (id: string) => fetchJson<Payment>(`/api/customer/transactions/${encodeURIComponent(id)}`),

  pay: (details: { to: string; amount_paise: number; remark: string; idempotency_key: string }) =>
    postJson<Payment>("/api/customer/payments", details),

  cancelPayment: (id: string) => postJson<Payment>(`/api/customer/payments/${encodeURIComponent(id)}/cancel`),

  paymentAudio: async (id: string, signal: AbortSignal) => {
    const response = await request(`/api/customer/payments/${encodeURIComponent(id)}/audio`, { signal });
    if (!response.ok) throw new Error("Couldn't load the spoken instructions.");
    return response.blob();
  },

  voiceChallenge: (id: string, signal: AbortSignal) =>
    fetchJson<{ phrase: string; expires_in: number }>(
      `/api/customer/payments/${encodeURIComponent(id)}/challenge`, { method: "POST", signal },
    ),

  voiceVerify: (id: string, recording: Blob) => {
    const body = new FormData();
    body.append("audio", recording, "response.wav");
    return fetchJson<VoiceVerifyResult>(`/api/customer/payments/${encodeURIComponent(id)}/verify`, { method: "POST", body });
  },

  voiceChange: () => fetchJson<VoiceChange>("/api/customer/voice-change"),

  requestVoiceChange: (password: string) => postJson<VoiceChange>("/api/customer/voice-change", { password }),

  recordNewVoice: (recording: Blob, password: string) => {
    const body = new FormData();
    body.append("audio", recording, "voice.wav");
    body.append("consent", "true");
    body.append("password", password);
    return fetchJson<VoiceChange>("/api/customer/voice-change/recording", { method: "POST", body });
  },

  voiceEnroll: (recording: Blob) => {
    const body = new FormData();
    body.append("audio", recording, "enrollment.wav");
    body.append("consent", "true");
    return fetchJson<{ kyc_status: string; speech_seconds: number }>("/api/customer/kyc/voice", { method: "POST", body });
  },
};
