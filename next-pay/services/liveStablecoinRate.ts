import { stablecoinBaseRate, stablecoinMaxRate } from '@/lib/stablecoin'

const cacheMs = 60_000
const dayMs = 24 * 60 * 60_000
const usdUrl = 'https://open.er-api.com/v6/latest/USD'
const usdcUrl = 'https://api.upbit.com/v1/ticker?markets=KRW-USDC'

type RateReading = { rate: number; updatedAt: string | null; isFallback: boolean }
type LiveRates = { usdc: RateReading; usd: RateReading; checkedAt: number }
type Cache = {
  live?: { quote: LiveRates; expiresAt: number }
  pending?: Promise<LiveRates>
  usd?: { quote: RateReading; expiresAt: number }
}

// The rate API and checkout share this cache in the same server process.
const runtime = globalThis as typeof globalThis & { nextPayLiveRates?: Cache }
const cache = (runtime.nextPayLiveRates ??= {})
const fallback: RateReading = { rate: stablecoinBaseRate, updatedAt: null, isFallback: true }

async function readJson(url: string) {
  const response = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(4_000),
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`Rate provider returned ${response.status}`)
  return response.json()
}

function validRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= stablecoinMaxRate
}

function timestamp(value: unknown, unit: number) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  const date = new Date(value * unit)
  return Number.isNaN(date.getTime()) ? null : date
}

async function readUsdRate(): Promise<RateReading> {
  if (cache.usd && cache.usd.expiresAt > Date.now()) return cache.usd.quote

  try {
    const payload = await readJson(usdUrl)
    if (payload?.result !== 'success' || payload.base_code !== 'USD' || !validRate(payload.rates?.KRW)) {
      return fallback
    }
    const quote = {
      rate: payload.rates.KRW,
      updatedAt: timestamp(payload.time_last_update_unix, 1000)?.toISOString() ?? null,
      isFallback: false,
    }
    const now = Date.now()
    const nextPublication = timestamp(payload.time_next_update_unix, 1000)?.getTime() ?? now
    cache.usd = { quote, expiresAt: Math.max(now + cacheMs, Math.min(nextPublication, now + dayMs)) }
    return quote
  } catch {
    return fallback
  }
}

async function readUsdcRate(): Promise<RateReading> {
  try {
    const payload = await readJson(usdcUrl)
    const ticker = Array.isArray(payload) ? payload.find((row) => row?.market === 'KRW-USDC') : undefined
    if (!validRate(ticker?.trade_price)) return fallback
    return {
      rate: Math.round(ticker.trade_price),
      updatedAt: timestamp(ticker.trade_timestamp, 1)?.toISOString() ?? null,
      isFallback: false,
    }
  } catch {
    return fallback
  }
}

export function readLiveStablecoinRates(): Promise<LiveRates> {
  if (cache.live && cache.live.expiresAt > Date.now()) return Promise.resolve(cache.live.quote)
  return (cache.pending ??= Promise.all([readUsdcRate(), readUsdRate()]).then(([usdc, usd]) => {
    const quote = { usdc, usd, checkedAt: Date.now() }
    cache.live = { quote, expiresAt: quote.checkedAt + cacheMs }
    return quote
  }).finally(() => {
    cache.pending = undefined
  }))
}
