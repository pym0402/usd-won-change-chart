import { prisma } from '@/lib/prisma'
import { PaymentStatus, AccountType, ReferenceType, type Payment, type Prisma } from '@prisma/client'
import Stripe from 'stripe'
import crypto from 'crypto'
import { settlementService } from './settlementService'
import { walletService } from './walletService'
import { stablecoinBaseRate, stablecoinCoveredWon } from '@/lib/stablecoin'

import { requireStripe, StripeUnavailableError } from '@/lib/stripe'

async function debitPaymentPoints(tx: Prisma.TransactionClient, payment: Payment) {
  if (payment.pointAmount <= 0) return
  const claimed = await tx.payment.updateMany({
    where: {
      id: payment.id,
      pointsDebited: false,
      status: { in: [PaymentStatus.PENDING, PaymentStatus.COMPLETED] },
    },
    data: { pointsDebited: true },
  })
  if (!claimed.count) return
  await walletService.usePoints({
    userId: payment.customerId,
    amount: payment.pointAmount,
    description: '결제 포인트 사용',
    referenceId: payment.id,
  }, tx)
}

async function releasePayment(paymentId: string, status: "FAILED" | "REFUNDED", reason?: string) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } })
    const updated = await tx.payment.updateMany({
      where: {
        id: paymentId,
        status: status === PaymentStatus.FAILED
          ? { in: [PaymentStatus.PENDING, PaymentStatus.PROCESSING, PaymentStatus.FAILED] }
          : { not: PaymentStatus.REFUNDED },
      },
      data: { status, ...(reason && { metadata: { refundReason: reason } }) },
    })
    if (updated.count && payment.pointAmount > 0) {
      const debit = await tx.payment.updateMany({
        where: { id: paymentId, pointsDebited: true },
        data: { pointsDebited: false },
      })
      if (debit.count) await walletService.refundPaymentPoints(payment.customerId, payment.pointAmount, payment.id, tx)
      if (status === PaymentStatus.REFUNDED && payment.stablecoinRate !== null) {
        const adjustment = await tx.ledgerEntry.findFirst({
          where: { referenceId: paymentId, referenceType: ReferenceType.PAYMENT, accountType: AccountType.FX_ADJUSTMENT },
        })
        if (adjustment) await recordStablecoinAdjustment(tx, payment, true)
      }
    }
    return tx.payment.findUniqueOrThrow({ where: { id: paymentId } })
  })
}

async function recordStablecoinAdjustment(tx: Prisma.TransactionClient, payment: Payment, reverse = false) {
  if (payment.stablecoinRate === null) return
  const difference = (payment.amount - payment.cardAmount - payment.pointAmount) * (reverse ? -1 : 1)
  if (difference === 0) return
  const amount = Math.abs(difference)
  const fxDebit = difference > 0
  const reference = {
    referenceId: payment.id,
    referenceType: ReferenceType.PAYMENT,
    description: reverse ? 'USDC 시세 조정 취소' : 'USDC 시세 차이 반영',
  }
  await tx.ledgerEntry.createMany({ data: [
    { ...reference, accountType: AccountType.FX_ADJUSTMENT, debit: fxDebit ? amount : 0, credit: fxDebit ? 0 : amount },
    { ...reference, accountType: AccountType.REVENUE, debit: fxDebit ? 0 : amount, credit: fxDebit ? amount : 0 },
  ] })
}

export const paymentService = {
  /**
   * 멱등성 키 생성
   */
  generateIdempotencyKey(merchantId: string, customerId: string): string {
    return `payment_${merchantId}_${customerId}_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`
  },

  /**
   * Payment Intent 생성
   */
  async createPaymentIntent(
    merchantId: string,
    customerId: string,
    amount: number,
    paymentMethodId?: string,
    pointAmount: number = 0,
    rate: number = stablecoinBaseRate,
  ) {
    const idempotencyKey = this.generateIdempotencyKey(merchantId, customerId)

    // 카드 결제 금액 계산
    const cardAmount = amount - stablecoinCoveredWon(amount, pointAmount, rate)

    // 포인트 잔액 검증
    if (pointAmount > 0) {
      const wallet = await walletService.getWallet(customerId)
      if (wallet.balance < pointAmount) {
        throw new Error(`포인트 잔액이 부족합니다. 현재 잔액: ${wallet.balance}P, 요청 금액: ${pointAmount}P`)
      }
    }

    const savedCard = cardAmount > 0 && paymentMethodId ? await prisma.paymentMethod.findFirst({
      where: { id: paymentMethodId, userId: customerId, type: 'CARD', status: 'ACTIVE' },
      select: { provider: true, providerMethodId: true },
    }) : null
    if (cardAmount > 0 && paymentMethodId && (!savedCard?.provider || !savedCard.providerMethodId)) {
      throw new Error('사용할 수 있는 등록 카드를 선택해 주세요.')
    }

    // Stripe Payment Intent 생성 (카드 결제가 있는 경우에만)
    let stripePaymentIntent = null
    let clientSecret = null

    if (cardAmount > 0) {
      const stripe = requireStripe()
      if (!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim()) {
        throw new StripeUnavailableError('카드 결제가 설정되지 않았습니다. 포인트 결제는 이용할 수 있습니다.')
      }

      stripePaymentIntent = await stripe.paymentIntents.create(
        {
          amount: cardAmount,
          currency: 'krw',
          allowed_payment_method_types: ['card'],
          automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
          ...(savedCard?.provider && savedCard.providerMethodId && {
            customer: savedCard.provider,
            payment_method: savedCard.providerMethodId,
          }),
          metadata: {
            merchantId,
            customerId,
            idempotencyKey
          }
        },
        {
          idempotencyKey
        }
      )

      clientSecret = stripePaymentIntent.client_secret
    }

    // Payment 레코드 생성
    const payment = await prisma.payment.create({
      data: {
        merchantId,
        customerId,
        amount,
        status: PaymentStatus.PENDING,
        paymentMethodId: savedCard ? paymentMethodId : undefined,
        pointAmount,
        stablecoinRate: pointAmount > 0 ? rate : null,
        cardAmount,
        idempotencyKey,
        stripePaymentId: stripePaymentIntent?.id
      }
    })

    // FDS 검사 수행
    const { fraudDetectionService } = await import('./fraudDetectionService')
    const fraudResult = await fraudDetectionService.analyzePayment(payment.id)

    // 차단된 경우 에러 반환
    if (fraudResult.action === 'BLOCK') {
      if (stripePaymentIntent) await requireStripe().paymentIntents.cancel(stripePaymentIntent.id)
      return {
        payment,
        clientSecret: null,
        idempotencyKey,
        blocked: true,
        fraudResult
      }
    }

    if (stripePaymentIntent && pointAmount > 0) {
      try {
        await prisma.$transaction((tx) => debitPaymentPoints(tx, payment))
      } catch (error) {
        await this.cancelPayment(payment.id)
        throw error
      }
    }

    return {
      payment,
      clientSecret,
      idempotencyKey,
      blocked: false,
      fraudResult
    }
  },

  /**
   * 결제 승인
   */
  async confirmPayment(paymentId: string) {
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })
    if (payment.status === PaymentStatus.COMPLETED) return payment
    if (payment.status !== PaymentStatus.PENDING && payment.status !== PaymentStatus.PROCESSING) {
      throw new Error('이미 처리된 결제입니다.')
    }
    if (payment.fraudDetected && payment.fraudScore && payment.fraudScore >= 70) {
      throw new Error('FDS에 의해 차단된 결제입니다.')
    }

    if (payment.cardAmount > 0 && payment.stripePaymentId) {
      const stripe = requireStripe()
      let intent = await stripe.paymentIntents.retrieve(payment.stripePaymentId)
      if (intent.status === 'requires_confirmation' && payment.paymentMethodId) {
        try {
          intent = await stripe.paymentIntents.confirm(intent.id, { use_stripe_sdk: true }, { idempotencyKey: payment.id })
        } catch (error) {
          if (error instanceof Stripe.errors.StripeCardError) await this.handlePaymentIntentFailed(intent)
          throw error
        }
      }
      if (intent.status === 'succeeded') {
        await this.handlePaymentIntentSucceeded(intent)
        return prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })
      }
      if (intent.status === 'requires_action') {
        return { ...payment, clientSecret: intent.client_secret }
      }
      if (intent.status === 'processing') return { ...payment, status: PaymentStatus.PROCESSING }
      throw new Error('카드 승인을 완료하지 못했습니다.')
    }
    if (payment.cardAmount !== 0) throw new Error('카드 결제 정보를 찾을 수 없습니다.')

    return prisma.$transaction(async (tx) => {
      const updated = await tx.payment.updateMany({
        where: { id: paymentId, status: PaymentStatus.PENDING },
        data: { status: PaymentStatus.COMPLETED },
      })
      if (!updated.count) throw new Error('이미 처리된 결제입니다.')
      await debitPaymentPoints(tx, payment)
      await recordStablecoinAdjustment(tx, payment)
      await walletService.earnPoints(payment.customerId, payment.amount * 0.01, '결제 완료 포인트 적립', paymentId, tx)
      await settlementService.createSettlement(paymentId, tx)
      return tx.payment.findUniqueOrThrow({ where: { id: paymentId } })
    })
  },

  async cancelPayment(paymentId: string, reason?: string) {
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })
    if (payment.status === PaymentStatus.REFUNDED) return payment

    if (payment.stripePaymentId && payment.cardAmount > 0) {
      const stripe = requireStripe()
      const intent = await stripe.paymentIntents.retrieve(payment.stripePaymentId)
      if (intent.status === 'succeeded') {
        await stripe.refunds.create({
          payment_intent: intent.id,
          reason: 'requested_by_customer',
        }, { idempotencyKey: payment.id + "_refund" })
      } else if (intent.status !== 'canceled') {
        await stripe.paymentIntents.cancel(intent.id)
      }
    }

    return releasePayment(paymentId, PaymentStatus.REFUNDED, reason)
  },

  /**
   * 결제 상세 조회
   */
  async getPayment(paymentId: string) {
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        merchant: {
          include: {
            user: { select: { id: true, name: true, email: true } }
          }
        },
        customer: { select: { id: true, name: true, email: true } },
        paymentMethod: { select: { id: true, type: true, last4: true, bankName: true } },
        settlement: true
      }
    })

    if (!payment) {
      throw new Error('결제 정보를 찾을 수 없습니다.')
    }

    return payment
  },

  /**
   * 결제 내역 조회
   */
  async getPayments(
    ownerId: string,
    role: 'customer' | 'merchant',
    status?: PaymentStatus,
    limit: number = 50,
    offset: number = 0
  ) {
    const where = role === 'customer' ? { customerId: ownerId, status } : { merchantId: ownerId, status }


    const payments = await prisma.payment.findMany({
      where,
      include: {
        merchant: { select: { id: true, businessName: true } },
        customer: { select: { id: true, name: true, email: true } },
        paymentMethod: { select: { id: true, type: true, last4: true, bankName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      skip: offset
    })

    const total = await prisma.payment.count({ where })

    return {
      payments,
      pagination: {
        total,
        limit,
        offset,
        hasMore: offset + limit < total
      }
    }
  },

  /**
   * 결제 원장 엔트리 생성
   */
  async createLedgerEntriesForPayment(tx: Prisma.TransactionClient, paymentId: string, cardAmount: number) {
    // 카드 결제 원장 기록
    if (cardAmount > 0) {
      // 차변: CASH
      await tx.ledgerEntry.create({
        data: {
          referenceId: paymentId,
          referenceType: ReferenceType.PAYMENT,
          accountType: AccountType.CASH,
          debit: cardAmount,
          credit: 0,
          description: `카드 결제 - ${cardAmount}원`
        }
      })

      // 대변: REVENUE
      await tx.ledgerEntry.create({
        data: {
          referenceId: paymentId,
          referenceType: ReferenceType.PAYMENT,
          accountType: AccountType.REVENUE,
          debit: 0,
          credit: cardAmount,
          description: `카드 결제 - ${cardAmount}원`
        }
      })
    }
  },

  /**
   * 웹훅 서명 검증
   */
  verifyWebhookSignature(payload: string, signature: string): Stripe.Event {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET

    if (!webhookSecret) {
      throw new StripeUnavailableError('Stripe 웹훅이 설정되지 않았습니다.')
    }

    return requireStripe().webhooks.constructEvent(payload, signature, webhookSecret)
  },

  /**
   * 웹훅 이벤트 처리
   */
  async handleWebhookEvent(event: Stripe.Event) {
    switch (event.type) {
      case 'payment_intent.succeeded':
        await this.handlePaymentIntentSucceeded(event.data.object as Stripe.PaymentIntent)
        break

      case 'payment_intent.payment_failed':
        await this.handlePaymentIntentFailed(event.data.object as Stripe.PaymentIntent)
        break

      case 'payment_intent.canceled':
        await this.handlePaymentIntentCanceled(event.data.object as Stripe.PaymentIntent)
        break
      case 'charge.refunded':
        await this.handleChargeRefunded(event.data.object as Stripe.Charge)
        break

      default:
        console.log(`처리되지 않은 이벤트 타입: ${event.type}`)
    }
  },

  /**
   * 결제 성공 처리
   */
  async handlePaymentIntentSucceeded(paymentIntent: Stripe.PaymentIntent) {
    const { merchantId, customerId } = paymentIntent.metadata

    if (!merchantId || !customerId) {
      console.error('메타데이터에 merchantId 또는 customerId가 없습니다.')
      return
    }

    await prisma.$transaction(async (tx) => {
      // Payment 조회
      const payment = await tx.payment.findFirst({
        where: {
          stripePaymentId: paymentIntent.id
        }
      })

      if (!payment) {
        console.error('Payment 레코드를 찾을 수 없습니다.')
        return
      }

      if (paymentIntent.status !== 'succeeded' || paymentIntent.currency !== 'krw' ||
          paymentIntent.amount_received !== payment.cardAmount || payment.cardAmount <= 0 ||
          merchantId !== payment.merchantId || customerId !== payment.customerId) {
        throw new Error('Stripe 승인 정보가 결제 주문과 일치하지 않습니다.')
      }

      // 결제 상태 업데이트
      const updated = await tx.payment.updateMany({
        where: {
          id: payment.id,
          status: { in: [PaymentStatus.PENDING, PaymentStatus.PROCESSING, PaymentStatus.FAILED] }
        },
        data: {
          status: PaymentStatus.COMPLETED
        }
      })

      if (!updated.count) {
        const current = await tx.payment.findUniqueOrThrow({
          where: { id: payment.id },
          select: { status: true }
        })
        if (current.status === PaymentStatus.COMPLETED) {
          await settlementService.createSettlement(payment.id, tx)
        }
        return
      }

      await debitPaymentPoints(tx, payment)
      await recordStablecoinAdjustment(tx, payment)

      // 원장 기록
      await this.createLedgerEntriesForPayment(tx, payment.id, payment.cardAmount)

      // 포인트 적립 (1%)
      const earnAmount = payment.amount * 0.01
      if (earnAmount > 0) {
        await walletService.earnPoints(
          payment.customerId,
          earnAmount,
          '결제 완료 포인트 적립',
          payment.id,
          tx
        )
      }

      // 정산 생성
      await settlementService.createSettlement(payment.id, tx)
    })
  },

  /**
   * 결제 실패 처리
   */
  async handlePaymentIntentFailed(paymentIntent: Stripe.PaymentIntent) {
    // Release points only once Stripe has made this intent non-payable.
    const stripe = requireStripe()
    const current = await stripe.paymentIntents.retrieve(paymentIntent.id)
    if (current.status === 'requires_payment_method') {
      await stripe.paymentIntents.cancel(current.id)
    } else if (current.status !== 'canceled') {
      return
    }
    await this.handlePaymentIntentCanceled(current)
  },

  async handlePaymentIntentCanceled(paymentIntent: Stripe.PaymentIntent) {
    const payment = await prisma.payment.findUnique({ where: { stripePaymentId: paymentIntent.id } })
    if (payment) await releasePayment(payment.id, PaymentStatus.FAILED)
  },

  async handleChargeRefunded(charge: Stripe.Charge) {
    if (!charge.refunded || !charge.payment_intent) return
    const stripePaymentId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent.id
    const payment = await prisma.payment.findUnique({ where: { stripePaymentId } })
    if (payment) await releasePayment(payment.id, PaymentStatus.REFUNDED)
  },
}
