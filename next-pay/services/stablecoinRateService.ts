import { prisma } from '@/lib/prisma'
import { stablecoinBaseRate } from '@/lib/stablecoin'

const currency = 'USDC'

export const stablecoinRateService = {
  async getRate() {
    const rate = await prisma.stablecoinRate.findUnique({ where: { currency } })
    return formatRate(rate?.currentRate ?? stablecoinBaseRate, rate?.updatedAt)
  },

  async setRate(currentRate: number) {
    const rate = await prisma.stablecoinRate.upsert({
      where: { currency },
      create: { currency, currentRate },
      update: { currentRate },
    })
    return formatRate(rate.currentRate, rate.updatedAt)
  },
}

function formatRate(currentRate: number, updatedAt?: Date) {
  return {
    baseRate: stablecoinBaseRate,
    currentRate,
    changePercent: Number((((currentRate - stablecoinBaseRate) / stablecoinBaseRate) * 100).toFixed(2)),
    updatedAt: updatedAt?.toISOString() ?? null,
  }
}
