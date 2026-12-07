'use client'

import { useState, useEffect, useCallback } from 'react'
import { usePortalQuery } from '@/app/_portal/use-portal-query'
import { ChevronDown, CircleAlert, CircleCheck, CircleX, Clock, CreditCard, Gift, List, ReceiptText } from 'lucide-react'
import { Toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Confetti } from '@/components/ui/confetti'
import { StripePaymentModal, authenticateSavedCard, loadCardCheckout } from '@/components/ui/stripe-payment-modal'
import { formatUsdc, maxStablecoinPoints, stablecoinBaseRate, stablecoinCoveredWon } from '@/lib/stablecoin'
import { StablecoinRateCard, useStablecoinRate } from '../stablecoin-rate'
import styles from '../customer.module.css'

interface PaymentMethod {
  id: string
  type: string
  last4?: string
  isDefault: boolean
}

interface Payment {
  id: string
  merchantId: string
  customerId: string
  amount: number
  pointAmount: number
  stablecoinRate?: number | null
  cardAmount: number
  clientSecret?: string | null
  paymentMethodId?: string
  status: string
  createdAt: string
}

const pending = { label: '대기 중', tone: styles.amber, icon: Clock }
const completed = { label: '승인됨', tone: styles.mint, icon: CircleCheck }
const refunded = { label: '환불됨', tone: styles.violet, icon: CircleAlert }

const paymentStatuses = new Map([
  ['PENDING', pending],
  ['PROCESSING', { ...pending, label: '처리 중' }],
  ['CONFIRMED', completed],
  ['COMPLETED', completed],
  ['CANCELLED', { label: '취소됨', tone: styles.red, icon: CircleX }],
  ['FAILED', { label: '실패', tone: styles.red, icon: CircleX }],
  ['REFUNDED', refunded],
  ['PARTIALLY_REFUNDED', { ...refunded, label: '부분 환불' }],
])

function PaymentStatus({ status }: { status: string }) {
  const { label, tone, icon: Icon } = paymentStatuses.get(status) ?? {
    label: status,
    tone: styles.neutral,
    icon: CircleAlert,
  }

  return <span className={`${styles.badge} ${tone}`}><Icon size={15} aria-hidden="true" />{label}</span>
}

export default function PaymentsPage() {
  const { result: merchantResult, refresh: refreshMerchants } = usePortalQuery<Array<{ id: string; businessName: string }>>('/api/merchants/approved')
  const merchants = merchantResult.status === 'ready' ? merchantResult.data : []
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [merchantId, setMerchantId] = useState('')
  const [amount, setAmount] = useState('')
  const { rate, apply: applyRate, refresh: refreshRate } = useStablecoinRate()
  const [manualPoints, setManualPoints] = useState<{ quote: string; value: string } | null>(null)
  const [manualCard, setManualCard] = useState<{ quote: string; value: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const [showConfetti, setShowConfetti] = useState(false)
  const [checkout, setCheckout] = useState<{ paymentId: string; clientSecret: string; amount: number; returnUrl: string } | null>(null)
  const [recentPaymentResult, setRecentPaymentResult] = useState<Payment | null>(null)
  const [currentWalletBalance, setCurrentWalletBalance] = useState<number | null>(null)

  const total = Math.max(0, Number(amount) || 0)
  const currentRate = rate?.currentRate ?? stablecoinBaseRate
  const quote = rate ? [rate.mode, rate.currentRate, rate.settingsUpdatedAt].join(':') : ''
  const availablePoints = Math.max(0, Math.floor(currentWalletBalance ?? 0))
  const maxPoints = Math.min(availablePoints, maxStablecoinPoints(total, currentRate))
  const pointAmount = manualPoints?.quote === quote
    ? manualPoints.value : String(currentRate > stablecoinBaseRate ? maxPoints : 0)
  const points = pointAmount === '' ? 0 : Number(pointAmount)
  const coinWon = stablecoinCoveredWon(total, points, currentRate)
  const cardAmount = Math.max(0, total - coinWon)
  const defaultCard = paymentMethods.find((method) => method.isDefault) ?? paymentMethods[0]
  const selectedPaymentMethod = currentRate < stablecoinBaseRate && manualCard?.quote !== quote
    ? defaultCard?.id ?? ''
    : manualCard?.value ?? (currentRate > stablecoinBaseRate ? defaultCard?.id ?? '' : '')
  const setPointAmount = (value: string) => setManualPoints({ quote, value })
  const setSelectedPaymentMethod = (value: string) => setManualCard({ quote, value })
  const selectedCard = paymentMethods.find((method) => method.id === selectedPaymentMethod)
  const cardLabel = selectedCard ? "등록 카드 •••• " + (selectedCard.last4 ?? "") : "새 카드 (Stripe)"

  const fetchPaymentMethods = async () => {
    try {
      const response = await fetch('/api/payment-methods')
      if (response.ok) {
        const data = await response.json()
        setPaymentMethods(data.filter((method: PaymentMethod) => method.type === 'CARD'))
      }
    } catch (err) {
      console.error('결제 수단 조회 오류:', err)
    }
  }

  const fetchPayments = useCallback(async () => {
    try {
      const response = await fetch('/api/payments?scope=customer')
      if (response.ok) {
        const data = await response.json()
        setPayments(data.payments || data)
      }
    } catch (err) {
      console.error('결제 내역 조회 오류:', err)
    }
  }, [])

  const fetchWalletBalance = useCallback(async () => {
    try {
      const response = await fetch('/api/wallet')
      if (response.ok) {
        const data = await response.json()
        setCurrentWalletBalance(data.balance)
      }
    } catch (err) {
      console.error('지갑 잔액 조회 오류:', err)
    }
  }, [])

  const handleCreatePaymentIntent = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    try {
      if (!merchants.some((merchant) => merchant.id === merchantId) || !Number.isSafeInteger(total) || total <= 0) {
        setToast({ message: '가맹점을 선택하고 결제 금액을 입력해 주세요.', type: 'error' })
        setLoading(false)
        return
      }

      if (!Number.isSafeInteger(points) || points < 0 || points > maxPoints ||
          (points > 0 && (!rate || coinWon === 0))) {
        setToast({ message: '현재 시세에서 결제에 사용할 수 있는 포인트를 확인해 주세요.', type: 'error' })
        return
      }

      if (cardAmount > 0) await loadCardCheckout()

      const response = await fetch('/api/payments/create-intent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          merchantId,
          amount: total,
          pointAmount: points,
          expectedStablecoinRate: points > 0 ? currentRate : undefined,
          paymentMethodId: cardAmount > 0 ? selectedPaymentMethod || undefined : undefined,
        }),
      })

      if (response.ok) {
        const data = await response.json()
        if (data.blocked) {
          setToast({ message: '이 결제는 이상 거래 검토로 차단되었습니다.', type: 'error' })
          fetchPayments()
          return
        }
        if (data.clientSecret && !selectedPaymentMethod) {
          const returnUrl = new URL('/customer/payments', window.location.origin)
          returnUrl.searchParams.set('stripeReturn', data.payment.id)
          setCheckout({ paymentId: data.payment.id, clientSecret: data.clientSecret,
            amount: data.payment.cardAmount, returnUrl: returnUrl.href })
          fetchWalletBalance()
          fetchPayments()
        } else {
          await handleConfirmPayment(data.payment.id)
        }
      } else {
        const data = await response.json()
        if (response.status === 409) await refreshRate()
        setToast({ message: data.error || 'Payment Intent 생성 중 오류가 발생했습니다.', type: 'error' })
      }
    } catch (error) {
      setToast({ message: error instanceof Error ? error.message : '결제를 시작하지 못했습니다.', type: 'error' })
    } finally {
      setLoading(false)
    }
  }

  const calculateEarnedPoints = (amount: string) => {
    const amt = parseInt(amount) || 0
    return Math.floor(amt * 0.01)
  }

  const handleConfirmPayment = useCallback(async (paymentId: string) => {
    setLoading(true)
    async function confirmOnServer(): Promise<Payment> {
      const response = await fetch('/api/payments/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentId }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || '결제 승인 중 오류가 발생했습니다.')
      return data
    }

    try {
      let payment = await confirmOnServer()
      if (payment.clientSecret) {
        await authenticateSavedCard(payment.clientSecret)
        payment = await confirmOnServer()
      }
      if (payment.status !== 'COMPLETED') {
        setToast({ message: '카드 승인 결과를 기다리고 있습니다. 결제 내역에서 상태를 확인해 주세요.', type: 'success' })
        return
      }

      setRecentPaymentResult(payment)
      setToast({ message: "결제가 승인되었습니다. " + payment.amount.toLocaleString() + "원", type: "success" })
      setShowConfetti(true)
      setMerchantId('')
      setAmount('')
      setManualPoints(null)
      setManualCard(null)
    } catch (error) {
      setToast({ message: error instanceof Error ? error.message : '결제 승인 중 오류가 발생했습니다.', type: 'error' })
    } finally {
      fetchWalletBalance()
      fetchPayments()
      setLoading(false)
    }
  }, [fetchPayments, fetchWalletBalance])

  useEffect(() => {
    void fetchPaymentMethods()
    void fetchPayments()
    void fetchWalletBalance()
    const url = new URL(window.location.href)
    const paymentId = url.searchParams.get('stripeReturn')
    if (!paymentId) return

    for (const key of ['stripeReturn', 'payment_intent', 'payment_intent_client_secret', 'redirect_status']) {
      url.searchParams.delete(key)
    }
    window.history.replaceState(null, '', url.pathname + url.search + url.hash)
    void handleConfirmPayment(paymentId)
  }, [fetchPayments, fetchWalletBalance, handleConfirmPayment])

  const handleCancelPayment = async (paymentId: string, confirmCancellation = true) => {
    if (confirmCancellation && !confirm('정말 이 결제를 취소하시겠습니까?')) {
      return
    }

    try {
      const response = await fetch(`/api/payments/${paymentId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })

      if (response.ok) {
        fetchWalletBalance()
        setToast({ message: '결제가 취소되었습니다.', type: 'success' })
        fetchPayments()
      } else {
        const data = await response.json()
        setToast({ message: data.error || '결제 취소 중 오류가 발생했습니다.', type: 'error' })
      }
    } catch (err) {
      setToast({ message: '결제 취소 중 오류가 발생했습니다.', type: 'error' })
    }
  }

  const closeStripeCheckout = () => {
    if (!checkout) return
    void handleCancelPayment(checkout.paymentId, false)
    setCheckout(null)
  }

  const handleStripePaymentSuccess = () => {
    if (!checkout) return
    void handleConfirmPayment(checkout.paymentId)
    setCheckout(null)
  }

  return (
    <div className={styles.stack}>
      <div className={styles.notice} aria-live="polite">
        {toast && (
          <Toast
            message={toast.message}
            type={toast.type}
            onClose={() => setToast(null)}
          />
        )}
      </div>
      <Confetti trigger={showConfetti} onComplete={() => setShowConfetti(false)} />

      <header className={styles.pageHeader}>
        <h1>결제 테스트</h1>
        <p>카드와 포인트로 결제를 테스트하고 승인 결과를 확인하세요.</p>
      </header>

      {rate ? (
        <StablecoinRateCard rate={rate} balance={currentWalletBalance}
          benefit={Math.max(0, coinWon - points)} disabled={loading || !!checkout} onRateChange={applyRate} />
      ) : (
        <p className={styles.formHint}>USDC 시세를 불러오는 중… <button type="button" className={styles.retry}
          onClick={() => void refreshRate()}>다시 조회</button></p>
      )}

      <div className={styles.paymentGrid}>
        <section className={styles.card} aria-labelledby="payment-form-heading">
          <div className={styles.cardHeading}>
            <span className={styles.icon}><CreditCard size={22} aria-hidden="true" /></span>
            <h2 id="payment-form-heading">결제 정보</h2>
          </div>
          <form onSubmit={handleCreatePaymentIntent} className={styles.form}>
            <div className={styles.field}>
              <label htmlFor="merchantId">가맹점</label>
              <div className={styles.select}>
                <select id="merchantId" value={merchantId} onChange={(e) => setMerchantId(e.target.value)}
                  disabled={merchants.length === 0} required>
                  <option value="">가맹점을 선택하세요</option>
                  {merchants.map(({ id, businessName }) => (
                    <option key={id} value={id}>{businessName} ({id.slice(0, 6)}…{id.slice(-4)})</option>
                  ))}
                </select>
                <ChevronDown size={18} aria-hidden="true" />
              </div>
              {merchantResult.status === 'loading' && <p className={styles.formHint} role="status">가맹점을 불러오는 중입니다.</p>}
              {merchantResult.status === 'error' && (
                <div className={styles.formHint} role="alert">
                  가맹점을 불러오지 못했습니다. <button type="button" className={styles.retry} onClick={refreshMerchants}>다시 시도</button>
                </div>
              )}
              {merchantResult.status === 'ready' && merchants.length === 0 && (
                <p className={styles.formHint} role="status">아직 승인된 가맹점이 없습니다.</p>
              )}
            </div>

            <div className={styles.fieldsGrid}>
              <div className={styles.field}>
                <label htmlFor="amount">결제 금액 (원)</label>
                <input
                  type="number"
                  id="amount"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="결제 금액"
                  required
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="pointAmount">USDC 사용액 <span>(포인트 기준)</span></label>
                <div className={styles.pointControls}>
                  <input
                    type="number"
                    id="pointAmount"
                    value={pointAmount}
                    onChange={(e) => setPointAmount(e.target.value)}
                    placeholder="0"
                    min="0"
                  />
                  <button
                    type="button"
                    className={styles.pointButton}
                    disabled={loading || !rate || stablecoinCoveredWon(total, maxPoints, currentRate) === 0}
                    onClick={() => setPointAmount(String(maxPoints))}
                  >전액 사용</button>
                </div>
              </div>
            </div>

            {amount && parseInt(amount) > 0 && (
              <p className={styles.rewardNote}>
                <Gift size={18} aria-hidden="true" />
                <span>예상 적립 포인트 <strong>{calculateEarnedPoints(amount).toLocaleString()} P</strong> (1%)</span>
              </p>
            )}

            <div className={styles.field}>
              <label htmlFor="paymentMethod">결제 수단 <span>(선택)</span></label>
              <div className={styles.select}>
                <select
                  id="paymentMethod"
                  value={selectedPaymentMethod}
                  onChange={(e) => setSelectedPaymentMethod(e.target.value)}
                >
                  <option value="">새 카드로 결제 (Stripe)</option>
                  {paymentMethods.map((method) => (
                    <option key={method.id} value={method.id}>
                      등록 카드 •••• {method.last4}{method.isDefault ? ' (기본)' : ''}
                    </option>
                  ))}
                </select>
                <ChevronDown size={18} aria-hidden="true" />
              </div>
            </div>

            <dl className={styles.checkoutSummary} aria-label="결제 금액 요약" aria-live="polite">
              <div><dt>총 결제 금액</dt><dd>{total.toLocaleString()}원</dd></div>
              <div><dt>USDC 사용액 <span>{formatUsdc(Number.isFinite(points) ? Math.max(0, points) : 0)} USDC</span></dt>
                <dd>{coinWon.toLocaleString()}원</dd></div>
              <div><dt>결제수단 청구액 <span>{cardLabel}</span></dt><dd>{cardAmount.toLocaleString()}원</dd></div>
            </dl>

            <Button type="submit" loading={loading} disabled={merchants.length === 0 || !!checkout} className={styles.primary}>
              {loading ? '생성 중...' : '결제하기'}
            </Button>
          </form>
        </section>

        <section className={`${styles.card} ${styles.result}`} aria-labelledby="recent-payment-heading" aria-live="polite">
          <div className={styles.cardHeading}>
            <span className={styles.icon}><ReceiptText size={22} aria-hidden="true" /></span>
            <h2 id="recent-payment-heading">최근 결제 결과</h2>
          </div>

          {recentPaymentResult ? (
            <>
              <div className={styles.resultAmount}>
                <div>
                  <p>총 결제 금액</p>
                  <strong>{recentPaymentResult.amount.toLocaleString()}원</strong>
                </div>
                <PaymentStatus status={recentPaymentResult.status} />
              </div>
              <dl className={styles.receiptDetails}>
                <div>
                  <dt>결제 ID</dt>
                  <dd>{recentPaymentResult.id}</dd>
                </div>
                <div>
                  <dt>{recentPaymentResult.stablecoinRate ? 'USDC 사용액' : '사용 포인트'}</dt>
                  <dd>{recentPaymentResult.stablecoinRate
                    ? formatUsdc(recentPaymentResult.pointAmount) + ' USDC · ' + (recentPaymentResult.amount - recentPaymentResult.cardAmount).toLocaleString() + '원'
                    : recentPaymentResult.pointAmount.toLocaleString() + ' P'}</dd>
                </div>
                <div>
                  <dt>남은 지갑 잔액</dt>
                  <dd>{currentWalletBalance?.toLocaleString() || '0'} P</dd>
                </div>
                <div>
                  <dt>적립 리워드 (1%)</dt>
                  <dd className={styles.rewardValue}>{Math.floor(recentPaymentResult.amount * 0.01).toLocaleString()} P</dd>
                </div>
              </dl>
            </>
          ) : (
            <p className={styles.empty}>결제 승인 결과가 여기에 표시됩니다.</p>
          )}
        </section>
      </div>

      <section className={styles.card} aria-labelledby="payments-heading">
        <div className={styles.cardHeading}>
          <span className={styles.icon}><List size={22} aria-hidden="true" /></span>
          <h2 id="payments-heading">결제 내역</h2>
        </div>

        {payments.length > 0 ? (
          <ul className={styles.history}>
            {payments.map((payment) => (
              <li key={payment.id} className={`${styles.historyRow} ${styles.paymentRow}`}>
                <div className={styles.rowIdentity}>
                  <span className={`${styles.rowIcon} ${styles.blue}`}><CreditCard size={20} aria-hidden="true" /></span>
                  <div className={styles.rowCopy}>
                    <div className={styles.rowTitle}>
                      <p title={payment.id}>결제 {payment.id.slice(0, 12)}...</p>
                      <PaymentStatus status={payment.status} />
                    </div>
                    <span>가맹점 {payment.merchantId}</span>
                    <time dateTime={payment.createdAt}>{new Date(payment.createdAt).toLocaleString('ko-KR')}</time>
                  </div>
                </div>
                <div className={styles.rowValues}>
                  <strong>{payment.amount.toLocaleString()}원</strong>
                  <span>사용 포인트 {payment.pointAmount.toLocaleString()} P</span>
                </div>
                {(payment.status === 'PENDING' || payment.status === 'CONFIRMED') && (
                  <div className={styles.rowActions}>
                    {payment.status === 'PENDING' && (
                      <Button variant="secondary" size="sm" className={styles.action} disabled={loading || !!checkout} onClick={() => handleConfirmPayment(payment.id)}>
                        승인 확인
                      </Button>
                    )}
                    <Button variant="danger" size="sm" className={`${styles.action} ${styles.danger}`} disabled={loading || !!checkout} onClick={() => handleCancelPayment(payment.id)}>
                      취소
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>결제 내역이 없습니다.</p>
        )}
      </section>

      {checkout && <div className={styles.checkout}>
        <StripePaymentModal
          isOpen
          onClose={closeStripeCheckout}
          clientSecret={checkout.clientSecret}
          returnUrl={checkout.returnUrl}
          amount={checkout.amount}
          onSuccess={handleStripePaymentSuccess}
        />
      </div>}
    </div>
  )
}
