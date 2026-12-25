"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Loader2,
  Download,
  Copy,
  FileText,
  CheckCircle,
  Eye,
  EyeOff,
} from "lucide-react";
import { Light as SyntaxHighlighter } from "react-syntax-highlighter";
import xml from "react-syntax-highlighter/dist/esm/languages/hljs/xml";
import { atomOneDark } from "react-syntax-highlighter/dist/esm/styles/hljs";
import { api } from "@/lib/api";
import { ErrorCard, LoadingState, RiskBadge } from "@/components/ui";
import type { ReportDraft } from "@/lib/api";
import { Pager } from "@/components/bank/shared";
import { formatDateTime, getRiskFromScore } from "@/lib/utils";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

SyntaxHighlighter.registerLanguage("xml", xml);

const TYPOLOGIES = [
  "Rapid Layering",
  "Circular Flows",
  "Structuring / Smurfing",
  "Dormant Account Activation",
  "KYC Mismatch",
  "Cross-Border Transfers",
  "Shell Account Network",
];

const escapeXml = (text: string) =>
  text.replace(/[<>&"']/g, (character) => `&#${character.charCodeAt(0)};`);

function generateXML(report: ReportDraft, bank: string, registration: string, typologies: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- DRAFT. Not filed, and not checked against the official FIU-IND format. -->
<SuspiciousActivityReportDraft>
  <ReportId>${report.report_id}</ReportId>
  <CreatedAt>${report.created_at}</CreatedAt>
  <CreatedBy>${escapeXml(report.created_by)}</CreatedBy>
  <ReportingEntity>${escapeXml(bank)}</ReportingEntity>
  <RegistrationNumber>${escapeXml(registration)}</RegistrationNumber>
  <AccountId>${escapeXml(report.account_id)}</AccountId>
  <RiskScore>${report.risk_score.toFixed(1)}</RiskScore>
  <SuspectedPatterns>
${typologies.map((t) => `    <Pattern>${escapeXml(t)}</Pattern>`).join("\n")}
  </SuspectedPatterns>
  <Narrative>${escapeXml(report.report_text)}</Narrative>
</SuspiciousActivityReportDraft>`;
}

function SARReportForm() {
  const searchParams = useSearchParams();
  const prefilledId = searchParams?.get("accountId") ?? "";

  const [accountId, setAccountId] = useState(prefilledId);
  const [bankName, setBankName] = useState("X-Bank of India");
  const [fiuReg, setFiuReg] = useState("");
  const [selectedTypologies, setSelectedTypologies] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<ReportDraft | null>(null);
  const [page, setPage] = useState(1);
  const drafts = useQuery({ queryKey: ["reports", page], queryFn: () => api.reports(page), placeholderData: keepPreviousData });
  const [error, setError] = useState<string | null>(null);
  const [showXML, setShowXML] = useState(false);
  const [copied, setCopied] = useState(false);
  const [xmlCopied, setXmlCopied] = useState(false);

  useEffect(() => {
    if (prefilledId) setAccountId(prefilledId);
  }, [prefilledId]);

  const handleGenerate = async () => {
    if (!accountId.trim()) return;
    setLoading(true);
    setError(null);
    setReport(null);
    try {
      const result = await api.generateReport(accountId.trim());
      setReport(result);
      setPage(1);
      void drafts.refetch();
    } catch (err: any) {
      setError(err.message ?? "Failed to generate report");
    } finally {
      setLoading(false);
    }
  };

  const toggleTypology = (t: string) => {
    const s = new Set(selectedTypologies);
    s.has(t) ? s.delete(t) : s.add(t);
    setSelectedTypologies(s);
  };

  const xmlContent = report
    ? generateXML(report, bankName, fiuReg, Array.from(selectedTypologies))
    : "";

  const handleCopyNarrative = () => {
    if (report) {
      navigator.clipboard.writeText(report.report_text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleCopyXML = () => {
    navigator.clipboard.writeText(xmlContent);
    setXmlCopied(true);
    setTimeout(() => setXmlCopied(false), 2000);
  };

  const handleDownloadXML = () => {
    const blob = new Blob([xmlContent], { type: "text/xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${report?.report_id ?? "SAR-DRAFT"}.xml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-6">
      <div className="mb-5">
        <h1 style={{ fontSize: 22, fontWeight: 700 }}>SAR drafts</h1>
        <p style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 2 }}>
          Draft a suspicious activity report from an account's own data. A person must check and file it.
        </p>
      </div>

      <div className="flex gap-5" style={{ alignItems: "flex-start" }}>
        {/* Left: Input Form (40%) */}
        <motion.div
          className="card p-5 space-y-4"
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          style={{ flex: "0 0 38%" }}
        >
          <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>
            Report Parameters
          </h3>

          <div>
            <label
              style={{
                fontSize: 11,
                color: "var(--text-muted)",
                display: "block",
                marginBottom: 6,
                textTransform: "uppercase",
                letterSpacing: "0.8px",
              }}
            >
              Account ID *
            </label>
            <input
              className="input-dark"
              style={{ width: "100%" }}
              placeholder="e.g. ACCT001"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
            />
          </div>

          <div>
            <label
              style={{
                fontSize: 11,
                color: "var(--text-muted)",
                display: "block",
                marginBottom: 6,
                textTransform: "uppercase",
                letterSpacing: "0.8px",
              }}
            >
              Reporting Bank
            </label>
            <input
              className="input-dark"
              style={{ width: "100%" }}
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
            />
          </div>

          <div>
            <label
              style={{
                fontSize: 11,
                color: "var(--text-muted)",
                display: "block",
                marginBottom: 6,
                textTransform: "uppercase",
                letterSpacing: "0.8px",
              }}
            >
              FIU-IND Registration No.
            </label>
            <input
              className="input-dark"
              style={{ width: "100%", fontFamily: "JetBrains Mono, monospace" }}
              value={fiuReg}
              onChange={(e) => setFiuReg(e.target.value)}
            />
          </div>

          {/* Typology Checkboxes */}
          <div>
            <label
              style={{
                fontSize: 11,
                color: "var(--text-muted)",
                display: "block",
                marginBottom: 8,
                textTransform: "uppercase",
                letterSpacing: "0.8px",
              }}
            >
              Patterns you suspect
            </label>
            <div className="space-y-2">
              {TYPOLOGIES.map((t) => (
                <label
                  key={t}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    cursor: "pointer",
                    padding: "6px 10px",
                    borderRadius: 6,
                    border: "1px solid",
                    borderColor: selectedTypologies.has(t)
                      ? "color-mix(in srgb, var(--accent-ochre) 40%, transparent)"
                      : "var(--border)",
                    background: selectedTypologies.has(t)
                      ? "var(--ochre-tint)"
                      : "transparent",
                    transition: "all 0.15s ease",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={selectedTypologies.has(t)}
                    onChange={() => toggleTypology(t)}
                    style={{
                      accentColor: "var(--accent-purple)",
                      width: 14,
                      height: 14,
                    }}
                  />
                  <span
                    style={{
                      fontSize: 12,
                      color: selectedTypologies.has(t)
                        ? "var(--accent-purple)"
                        : "var(--text-secondary)",
                    }}
                  >
                    {t}
                  </span>
                </label>
              ))}
            </div>
          </div>

          {error && (
            <div
              style={{
                padding: "10px 14px",
                background: "rgba(255,61,87,0.1)",
                border: "1px solid rgba(255,61,87,0.3)",
                borderRadius: 8,
                fontSize: 12,
                color: "var(--accent-red)",
              }}
            >
              {error}
            </div>
          )}

          <button
            className="btn-purple"
            style={{
              width: "100%",
              justifyContent: "center",
              padding: "12px 0",
              fontSize: 14,
            }}
            onClick={handleGenerate}
            disabled={loading || !accountId.trim()}
          >
            {loading ? (
              <>
                <Loader2
                  size={15}
                  style={{ animation: "spin 0.8s linear infinite" }}
                />
                Generating draft...
              </>
            ) : (
              <>
                <FileText size={15} />
                Generate draft
              </>
            )}
          </button>
        </motion.div>

        {/* Right: Report Preview (60%) */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <AnimatePresence mode="wait">
            {loading ? (
              <motion.div
                key="loading"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="card p-6 space-y-4"
              >
                <div
                  style={{
                    fontSize: 13,
                    color: "var(--text-muted)",
                    marginBottom: 8,
                  }}
                >
                  Generating draft...
                </div>
                {[100, 80, 60, 40].map((w, i) => (
                  <div
                    key={i}
                    className="skeleton"
                    style={{ height: 14, width: `${w}%` }}
                  />
                ))}
              </motion.div>
            ) : report ? (
              <motion.div
                key="report"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-4"
              >
                {/* Report Meta */}
                <div className="card p-4 flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <CheckCircle
                      size={20}
                      style={{ color: "var(--accent-green)" }}
                    />
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>
                        Draft saved. Not filed.
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          fontFamily: "JetBrains Mono, monospace",
                          color: "var(--text-muted)",
                          marginTop: 2,
                        }}
                      >
                        {report.report_id}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div>
                      <div style={{ fontSize: 10, color: "var(--text-muted)" }}>
                        Account
                      </div>
                      <div
                        style={{
                          fontSize: 13,
                          fontFamily: "JetBrains Mono, monospace",
                          color: "var(--text-primary)",
                        }}
                      >
                        {report.account_id}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: 10, color: "var(--text-muted)" }}>
                        Risk Score
                      </div>
                      <div
                        style={{
                          fontSize: 13,
                          fontFamily: "JetBrains Mono, monospace",
                          color:
                            getRiskFromScore(report.risk_score) === "critical"
                              ? "var(--accent-red)"
                              : "var(--accent-amber)",
                        }}
                      >
                        {report.risk_score.toFixed(1)}/100
                      </div>
                    </div>
                    <RiskBadge level={getRiskFromScore(report.risk_score)} />
                  </div>
                </div>

                {/* Narrative */}
                <div
                  className="card"
                  style={{ borderLeft: "4px solid var(--accent-purple)" }}
                >
                  <div
                    className="flex items-center justify-between px-5 py-3 border-b"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 600 }}>
                      Draft text
                    </span>
                    <button
                      className="btn-ghost"
                      style={{ fontSize: 12, padding: "4px 10px" }}
                      onClick={handleCopyNarrative}
                    >
                      {copied ? (
                        <CheckCircle
                          size={13}
                          style={{ color: "var(--accent-green)" }}
                        />
                      ) : (
                        <Copy size={13} />
                      )}
                      {copied ? "Copied!" : "Copy"}
                    </button>
                  </div>
                  <div className="p-5">
                    <pre className="sar-prose">{report.report_text}</pre>
                  </div>
                </div>

                {/* XML Preview */}
                <div className="card overflow-hidden">
                  <div
                    className="flex items-center justify-between px-5 py-3 border-b"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 600 }}>
                      Draft as XML
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        className="btn-ghost"
                        style={{ fontSize: 12, padding: "4px 10px" }}
                        onClick={() => setShowXML(!showXML)}
                      >
                        {showXML ? <EyeOff size={13} /> : <Eye size={13} />}
                        {showXML ? "Hide" : "Preview"}
                      </button>
                      <button
                        className="btn-ghost"
                        style={{ fontSize: 12, padding: "4px 10px" }}
                        onClick={handleCopyXML}
                      >
                        {xmlCopied ? (
                          <CheckCircle
                            size={13}
                            style={{ color: "var(--accent-green)" }}
                          />
                        ) : (
                          <Copy size={13} />
                        )}
                        {xmlCopied ? "Copied!" : "Copy XML"}
                      </button>
                      <button
                        className="btn-primary"
                        style={{ fontSize: 12, padding: "5px 12px" }}
                        onClick={handleDownloadXML}
                      >
                        <Download size={13} />
                        Download XML
                      </button>
                    </div>
                  </div>

                  <AnimatePresence>
                    {showXML && (
                      <motion.div
                        initial={{ height: 0 }}
                        animate={{ height: "auto" }}
                        exit={{ height: 0 }}
                        style={{ overflow: "hidden" }}
                      >
                        <SyntaxHighlighter
                          language="xml"
                          style={atomOneDark}
                          customStyle={{
                            background: "var(--bg-base)",
                            fontSize: 11,
                            padding: "16px 20px",
                            margin: 0,
                            maxHeight: 400,
                            overflowY: "auto",
                          }}
                          showLineNumbers
                          lineNumberStyle={{
                            color: "var(--text-muted)",
                            fontSize: 10,
                          }}
                        >
                          {xmlContent}
                        </SyntaxHighlighter>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Footer */}
                  <div
                    className="flex items-center justify-between px-5 py-3 border-t"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <span
                      style={{
                        fontSize: 11,
                        fontFamily: "JetBrains Mono, monospace",
                        color: "var(--text-muted)",
                      }}
                    >
                      {report.report_id} by {report.created_by}, {formatDateTime(report.created_at)}
                    </span>
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      Draft, not filed
                    </span>
                  </div>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="empty"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="card flex flex-col items-center justify-center py-20 gap-5"
              >
                <div
                  style={{
                    width: 64,
                    height: 64,
                    borderRadius: "50%",
                    background: "var(--ochre-tint)",
                    border: "1px solid color-mix(in srgb, var(--accent-ochre) 20%, transparent)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <FileText
                    size={28}
                    style={{ color: "var(--accent-purple)", opacity: 0.7 }}
                  />
                </div>
                <div style={{ textAlign: "center" }}>
                  <div
                    style={{
                      fontSize: 15,
                      fontWeight: 600,
                      color: "var(--text-secondary)",
                      marginBottom: 6,
                    }}
                  >
                    No draft open
                  </div>
                  <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                    Enter an account ID, or open a draft below
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <section className="card console-section" aria-label="Saved drafts" style={{ marginTop: 20 }}>
        <h2>Saved drafts</h2>
        {drafts.error && !drafts.data ? <ErrorCard message={drafts.error.message} onRetry={() => void drafts.refetch()} />
          : !drafts.data ? <LoadingState lines={3} />
            : drafts.data.items.length === 0 ? <p className="console-empty">No drafts yet.</p> : (
              <>
                <div className="console-table">
                  <table className="table-dark">
                    <thead><tr><th>Draft</th><th>Account</th><th>Risk score</th><th>Made by</th><th>Date</th><th /></tr></thead>
                    <tbody>
                      {drafts.data.items.map((draft) => (
                        <tr key={draft.report_id}>
                          <td>{draft.report_id}</td><td>{draft.account_id}</td><td>{draft.risk_score.toFixed(1)}</td>
                          <td>{draft.created_by}</td><td>{formatDateTime(draft.created_at)}</td>
                          <td>
                            <button type="button" className="btn-ghost" aria-label={`Open ${draft.report_id}`}
                              onClick={() => { setReport(draft); setAccountId(draft.account_id); }}>Open</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pager page={page} limit={drafts.data.limit} total={drafts.data.total} onPage={setPage} />
              </>
            )}
      </section>
    </div>
  );
}

export default function SARReportPage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <SARReportForm />
    </Suspense>
  );
}
