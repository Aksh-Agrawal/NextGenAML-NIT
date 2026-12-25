'use client'

import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Send, Loader2 } from 'lucide-react'
import { api, type MonitorResponse } from '@/lib/api'
import { useLiveTransactions } from '@/lib/useLiveTransactions'
import { getRiskFromScore, getRiskColor } from '@/lib/utils'
import { RiskBadge, ProbabilityBar } from '@/components/ui'
import { LiveStats } from '@/components/simulator/LiveStats'
import { LiveTimeline } from '@/components/simulator/LiveTimeline'

/** Every payment as the server scores it: customers' payments and simulator traffic. */
export default function MonitorPage() {
  const { txns, stats, connected } = useLiveTransactions()
  const [form, setForm] = useState({ sender: '', receiver: '', amount: '', currency: 'INR' })
  const [scoring, setScoring] = useState(false)
  const [scoreResult, setScoreResult] = useState<MonitorResponse | null>(null)
  const [problem, setProblem] = useState('')

  const handleScore = async () => {
    if (!form.sender || !form.receiver || !form.amount) return
    setScoring(true)
    setScoreResult(null)
    setProblem('')
    try {
      setScoreResult(await api.monitorTransaction({
        sender_account: form.sender,
        receiver_account: form.receiver,
        amount: parseFloat(form.amount),
        currency: form.currency,
      }))
    } catch {
      setProblem("Couldn't score this transaction. Check the values, then try again.")
    } finally {
      setScoring(false)
    }
  }

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700 }}>Live monitor</h1>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 2 }}>
            Customer payments and simulator traffic, as they are scored
          </p>
        </div>
        <span role="status" style={{ fontSize: 13, fontWeight: 600, color: connected ? 'var(--accent-green)' : 'var(--accent-amber)' }}>
          {connected ? 'Live' : 'Connecting…'}
        </span>
      </div>

      <LiveStats stats={stats} />

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="card lg:col-span-2" aria-label="Transactions">
          <LiveTimeline txns={txns} height={480} />
        </section>
        <section className="card p-5 flex flex-col gap-4">
          <div>
            <h3 style={{ fontSize: 13, fontWeight: 600 }}>Manual Transaction Scorer</h3>
            <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>Score any transaction in real-time</p>
          </div>

          <div className="space-y-3">
            {([
              { label: 'Sender Account', key: 'sender', placeholder: 'ACCT001' },
              { label: 'Receiver Account', key: 'receiver', placeholder: 'ACCT002' },
              { label: 'Amount (₹)', key: 'amount', placeholder: '500000' },
            ] as const).map(({ label, key, placeholder }) => (
              <div key={key}>
                <label style={{ fontSize: 10, color: 'var(--text-muted)', display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.8px' }}>
                  {label}
                </label>
                <input
                  className="input-dark"
                  style={{ width: '100%' }}
                  placeholder={placeholder}
                  value={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                />
              </div>
            ))}

            <div>
              <label style={{ fontSize: 10, color: 'var(--text-muted)', display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.8px' }}>
                Currency
              </label>
              <select className="select-dark" style={{ width: '100%' }} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
                <option value="INR">INR</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
              </select>
            </div>
          </div>

          <button
            className="btn-primary"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={handleScore}
            disabled={scoring}
          >
            {scoring ? (
              <>
                <Loader2 size={14} style={{ animation: 'spin 0.8s linear infinite' }} />
                Scoring...
              </>
            ) : (
              <>
                <Send size={13} />
                Score Transaction
              </>
            )}
          </button>

          {problem && <p role="alert" className="console-problem">{problem}</p>}

          <AnimatePresence>
            {scoreResult && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                style={{
                  padding: 14,
                  background: 'var(--bg-overlay)',
                  border: '1px solid var(--border)',
                  borderRadius: 10,
                  borderLeft: `3px solid ${getRiskColor(getRiskFromScore(scoreResult.risk_score * 100))}`,
                }}
              >
                <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 8, fontFamily: 'JetBrains Mono, monospace' }}>
                  {scoreResult.transaction_id}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <div>
                    <div style={{ fontSize: 28, fontWeight: 800, fontFamily: 'JetBrains Mono, monospace', color: getRiskColor(getRiskFromScore(scoreResult.risk_score * 100)) }}>
                      {(scoreResult.risk_score * 100).toFixed(1)}%
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Fraud Probability</div>
                  </div>
                  <RiskBadge level={getRiskFromScore(scoreResult.risk_score * 100)} />
                </div>
                <ProbabilityBar value={scoreResult.risk_score} height={6} />
                {scoreResult.flags.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>FLAGS</div>
                    {scoreResult.flags.map((f, i) => (
                      <div key={i} style={{ fontSize: 11, color: 'var(--accent-amber)', fontFamily: 'JetBrains Mono, monospace' }}>
                        · {f}
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      </div>
    </div>
  )
}
