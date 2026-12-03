import { prisma } from '@/lib/prisma'
import { stablecoinBaseRate, type StablecoinMode, type StablecoinRate } from '@/lib/stablecoin'
import { readLiveStablecoinRates } from './liveStablecoinRate'
import type { StablecoinRate as StoredRate } from '@prisma/client'

const currency = 'USDC'

export const stablecoinRateService = {
  async getRate() {
    const rate = await prisma.stablecoinRate.findUnique({ where: { currency } })
    return formatRate(rate)
  },

  async setRate(mode: StablecoinMode, currentRate = stablecoinBaseRate) {
    const rate = await prisma.stablecoinRate.upsert({
      where: { currency },
      create: { currency, mode, currentRate },
      update: mode === 'LIVE' ? { mode } : { mode, currentRate },
    })
    return formatRate(rate)
  },
}

async function formatRate(settings: StoredRate | null): Promise<StablecoinRate> {
  const mode = settings?.mode ?? 'LIVE'
  const live = mode === 'LIVE' ? await readLiveStablecoinRates() : null
  const checkedAt = live?.checkedAt ?? Date.now()
  const currentRate = live?.usdc.rate ?? settings?.currentRate ?? stablecoinBaseRate
  const difference = currentRate - stablecoinBaseRate
  const settingsUpdatedAt = settings?.updatedAt.toISOString() ?? null
  const source = mode === 'SIMULATION'
    ? '시연 시뮬레이션'
    : live?.usdc.isFallback ? '기본값 (Upbit 조회 실패)' : 'Upbit USDC/KRW'

  return {
    baseRate: stablecoinBaseRate,
    currentRate,
    changePercent: Number((difference / stablecoinBaseRate * 100).toFixed(2)),
    mode,
    status: difference > 0 ? 'SURGE' : difference < 0 ? 'DROP' : 'NORMAL',
    source,
    updatedAt: live ? (live.usdc.updatedAt ?? new Date(checkedAt).toISOString()) : (settingsUpdatedAt ?? new Date(checkedAt).toISOString()),
    settingsUpdatedAt,
    checkedAt,
    isFallback: live?.usdc.isFallback ?? false,
    usdKrw: live?.usd.rate ?? null,
    usdKrwUpdatedAt: live?.usd.updatedAt ?? null,
    usdKrwFallback: live?.usd.isFallback ?? false,
  }
}
