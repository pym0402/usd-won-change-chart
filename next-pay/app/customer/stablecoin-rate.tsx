'use client'

import { useCallback, useEffect, useState } from 'react'
import { formatUsdc, type StablecoinRateQuote } from '@/lib/stablecoin'
import styles from './customer.module.css'

type Preset = 'SURGE' | 'NORMAL' | 'DROP'
const presets: { mode: Preset; label: string }[] = [
  { mode: 'SURGE', label: '상승 +1.5%' },
  { mode: 'NORMAL', label: '기준 0%' },
  { mode: 'DROP', label: '하락 -1.5%' },
]

export function useStablecoinRate() {
  const [rate, setRate] = useState<StablecoinRateQuote | null>(null)

  const apply = useCallback((incoming: StablecoinRateQuote) => {
    setRate((previous) =>
      previous?.updatedAt && (incoming.updatedAt ?? '') < previous.updatedAt ? previous : incoming
    )
  }, [])

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch('/api/stablecoin/rate', { cache: 'no-store', signal })
      if (!response.ok) return
      const data: StablecoinRateQuote = await response.json()
      if (!signal?.aborted) apply(data)
    } catch {
      // A previous quote remains visible until the next refresh.
    }
  }, [apply])

  useEffect(() => {
    const controller = new AbortController()
    const load = () => void refresh(controller.signal)
    load()
    const timer = window.setInterval(load, 15_000)
    window.addEventListener('focus', load)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', load)
    }
  }, [refresh])

  return { rate, apply, refresh }
}

export function StablecoinBalance({ balance, rate }: { balance: number; rate: StablecoinRateQuote }) {
  const value = Math.floor(balance * rate.currentRate / rate.baseRate)
  return <p className={styles.stablecoinBalance}>보유 USDC 환산 {formatUsdc(balance)} USDC · 현재 평가액 {value.toLocaleString()}원</p>
}

export function StablecoinRateCard({ rate, balance, benefit, disabled, onRateChange }: {
  rate: StablecoinRateQuote
  balance: number | null
  benefit: number
  disabled: boolean
  onRateChange: (rate: StablecoinRateQuote) => void
}) {
  const [simulatorOpen, setSimulatorOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const rising = rate.currentRate > rate.baseRate
  const falling = rate.currentRate < rate.baseRate

  async function changeRate(mode: Preset) {
    setSaving(true)
    setError('')
    try {
      const response = await fetch('/api/stablecoin/rate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      })
      if (!response.ok) throw new Error()
      onRateChange(await response.json())
    } catch {
      setError('시세를 변경하지 못했습니다. 다시 시도해 주세요.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className={`${styles.card} ${styles.stablecoinCard}`} aria-labelledby="stablecoin-heading">
      <div className={styles.stablecoinHeader}>
        <h2 id="stablecoin-heading">USDC 시세</h2>
        {rate.canSimulate && (
          <button type="button" className={styles.pointButton} aria-expanded={simulatorOpen}
            aria-controls="stablecoin-simulator" onClick={() => setSimulatorOpen(!simulatorOpen)}>
            시세 시뮬레이터
          </button>
        )}
      </div>
      {rate.canSimulate && (
        <div id="stablecoin-simulator" hidden={!simulatorOpen}>
          <div className={styles.stablecoinPresets}>
            {presets.map(({ mode, label }) => (
              <button key={mode} type="button" className={styles.pointButton} disabled={disabled || saving}
                onClick={() => void changeRate(mode)}>{label}</button>
            ))}
          </div>
          {error && <p role="alert" className={styles.formError}>{error}</p>}
        </div>
      )}
      <div aria-live="polite" className={styles.stablecoinDetails}>
        <p className={`${styles.badge} ${rising ? styles.mint : falling ? styles.amber : styles.blue}`}>
          1 USDC = {rate.currentRate.toLocaleString()}원 {rising ? '▲ +' : falling ? '▼ ' : ''}
          {rate.changePercent.toFixed(2)}%
        </p>
        {balance !== null && <StablecoinBalance balance={balance} rate={rate} />}
        <div className={rising ? styles.formSuccess : falling ? styles.formError : styles.formHint}>
          <strong>{rising ? '스테이블코인 결제 추천' : falling ? '카드 결제 추천 — 코인 가치 보호' : '기준 환율'}</strong>
          <p>
            {rising
              ? (benefit > 0 ? `이번 결제에서 기준가 대비 약 ${benefit.toLocaleString()}원 가치 상승 혜택` : 'USDC를 사용하면 기준가보다 높은 원화 가치가 적용됩니다.')
              : falling
                ? '기준가보다 코인 가치가 낮습니다. 카드로 결제하거나 코인 사용액을 직접 입력할 수 있어요.'
                : 'USDC 환산 포인트와 카드 사용액을 자유롭게 선택하세요.'}
          </p>
        </div>
      </div>
    </section>
  )
}
