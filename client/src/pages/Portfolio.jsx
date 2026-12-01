import { useState } from 'react';
import PortfolioSummary from '../components/PortfolioSummary';
import api from '../services/api';

export default function Portfolio() {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function requestExplanation() {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.post('/portfolio/explain');
      setResult(data.data);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load your explanation. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold" style={{ color: 'var(--text-primary)' }}>Your Portfolio</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>Monitor your virtual assets, PnL performance, and holdings</p>
        </div>
        <button type="button" className="btn-secondary text-sm disabled:opacity-60"
                disabled={loading} onClick={requestExplanation}>
          {loading ? 'Explaining…' : 'Explain my portfolio'}
        </button>
      </div>

      {error && <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
      <div role="status" aria-live="polite" className="empty:sr-only">
        {result && (
          <section className="glass-card p-5 space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                {result.source === 'ai' ? 'AI explanation' : 'Calculated summary'}
              </h2>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Portfolio as of <time dateTime={result.snapshotAt}>{new Date(result.snapshotAt).toLocaleString()}</time>
              </span>
            </div>
            <p className="max-w-prose text-sm leading-relaxed">{result.explanation}</p>
          </section>
        )}
      </div>
      <PortfolioSummary />
    </div>
  );
}
