export const stablecoinBaseRate = 1400
export const stablecoinPresets = { SURGE: 1421, NORMAL: 1400, DROP: 1379 } as const
export const stablecoinMaxRate = 100_000

export type StablecoinMode = 'LIVE' | 'SIMULATION'
export type StablecoinStatus = keyof typeof stablecoinPresets

export type StablecoinRate = {
  baseRate: number
  currentRate: number
  changePercent: number
  mode: StablecoinMode
  status: StablecoinStatus
  source: string
  updatedAt: string
  settingsUpdatedAt: string | null
  checkedAt: number
  isFallback: boolean
  usdKrw: number | null
  usdKrwUpdatedAt: string | null
  usdKrwFallback: boolean
}

export type StablecoinRateQuote = StablecoinRate & { canSimulate: boolean }

export function maxStablecoinPoints(total: number, rate: number) {
  if (!Number.isSafeInteger(total) || total <= 0) return 0
  const numerator = BigInt(total) * BigInt(stablecoinBaseRate)
  const limit = (numerator + BigInt(rate) - BigInt(1)) / BigInt(rate)
  return Number(limit > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : limit)
}

export function stablecoinCoveredWon(total: number, points: number, rate: number) {
  if (!Number.isSafeInteger(points) || points <= 0 || !Number.isSafeInteger(total) || total <= 0) return 0
  const value = BigInt(points) * BigInt(rate) / BigInt(stablecoinBaseRate)
  return Number(value < BigInt(total) ? value : BigInt(total))
}

export function formatUsdc(points: number) {
  return (points / stablecoinBaseRate).toLocaleString('ko-KR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  })
}
