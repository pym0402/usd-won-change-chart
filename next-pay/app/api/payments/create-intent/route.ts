import { NextResponse } from 'next/server'
import { authorize } from '@/lib/authorize'
import { paymentService } from '@/services/paymentService'
import { prisma } from '@/lib/prisma'
import { StripeUnavailableError } from '@/lib/stripe'
import { maxStablecoinPoints, stablecoinBaseRate, stablecoinCoveredWon } from '@/lib/stablecoin'
import { stablecoinRateService } from '@/services/stablecoinRateService'

export async function POST(request: Request) {
  try {
    const user = await authorize('CUSTOMER')
    if (user instanceof NextResponse) return user

    const userId = user.id
    const body = await request.json()
    const { merchantId, amount, paymentMethodId, pointAmount = 0, expectedStablecoinRate } = body

    if (typeof merchantId !== 'string' || !merchantId || !amount) {
      return NextResponse.json(
        { error: 'merchantId와 amount는 필수입니다.' },
        { status: 400 }
      )
    }

    if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0 ||
        typeof pointAmount !== 'number' || !Number.isSafeInteger(pointAmount) || pointAmount < 0 ||
        (expectedStablecoinRate !== undefined &&
          (typeof expectedStablecoinRate !== 'number' || !Number.isInteger(expectedStablecoinRate))) ||
        (paymentMethodId !== undefined && typeof paymentMethodId !== 'string')) {
      return NextResponse.json(
        { error: '결제 금액과 포인트 사용액, 결제 수단을 확인해 주세요.' },
        { status: 400 }
      )
    }

    const merchant = await prisma.merchant.findFirst({
      where: { id: merchantId, status: 'APPROVED' },
      select: { id: true },
    })
    if (!merchant) return NextResponse.json({ error: '결제할 수 있는 가맹점을 선택해 주세요.' }, { status: 400 })

    const rate = pointAmount > 0 ? (await stablecoinRateService.getRate()).currentRate : stablecoinBaseRate
    if (pointAmount > 0 && expectedStablecoinRate !== undefined && expectedStablecoinRate !== rate) {
      return NextResponse.json({ error: 'USDC 시세가 바뀌었습니다. 결제 금액을 확인한 뒤 다시 시도해 주세요.' }, { status: 409 })
    }
    if (pointAmount > maxStablecoinPoints(amount, rate) ||
        (pointAmount > 0 && stablecoinCoveredWon(amount, pointAmount, rate) === 0)) {
      return NextResponse.json({ error: '결제 금액에 사용할 수 있는 USDC 범위를 확인해 주세요.' }, { status: 400 })
    }

    const result = await paymentService.createPaymentIntent(
      merchantId,
      userId,
      amount,
      paymentMethodId,
      pointAmount,
      rate,
    )

    return NextResponse.json(result)
  } catch (error) {
    if (error instanceof StripeUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: 503 })
    }
    console.error('Payment Intent 생성 오류:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Payment Intent 생성 중 오류가 발생했습니다.' },
      { status: 500 }
    )
  }
}
