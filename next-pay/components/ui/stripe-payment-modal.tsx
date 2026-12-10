'use client'

import { useState } from 'react'
import { loadStripe, type Appearance } from '@stripe/stripe-js'
import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js'
import { Dialog } from './dialog'
import { Button } from './button'
import { CreditCard, Lock } from 'lucide-react'
import homeStyles from '@/app/home.module.css'
import dialogStyles from './portal-dialog.module.css'
import styles from './stripe-payment-modal.module.css'

const stripePublishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim()
let stripePromise: ReturnType<typeof loadStripe> | undefined

export async function loadCardCheckout() {
  if (!stripePublishableKey) throw new Error('카드 결제 서비스가 설정되지 않았습니다. 포인트 결제는 이용할 수 있습니다.')
  stripePromise ??= loadStripe(stripePublishableKey)
  try {
    const stripe = await stripePromise
    if (stripe) return stripe
  } catch {
    // A later attempt can retry a failed Stripe.js load.
  }
  stripePromise = undefined
  throw new Error('Stripe 결제창을 불러오지 못했습니다. 네트워크 연결을 확인한 뒤 다시 시도해 주세요.')
}

export async function authenticateSavedCard(clientSecret: string) {
  const stripe = await loadCardCheckout()
  const result = await stripe.handleNextAction({ clientSecret })
  if (result.error) throw new Error(result.error.message || '카드 인증에 실패했습니다.')
}

interface StripePaymentModalProps {
  isOpen: boolean
  onClose: () => void
  clientSecret: string
  returnUrl: string
  amount: number
  onSuccess: () => void
}

const appearance: Appearance = {
  theme: 'stripe',
  variables: {
    colorPrimary: '#2059da',
    colorBackground: '#ffffff',
    colorText: '#15243d',
    colorTextSecondary: '#4e5f77',
    colorTextPlaceholder: '#64748b',
    colorDanger: '#a62d43',
    fontFamily: 'Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif',
    fontSizeBase: '16px',
    spacingUnit: '4px',
    borderRadius: '12px',
    focusBoxShadow: '0 0 0 3px rgba(32, 89, 218, 0.20)',
  },
  rules: {
    '.Input': { border: '1px solid #dce3ef', boxShadow: 'none' },
    '.Input:focus': { borderColor: '#2059da', boxShadow: 'var(--focusBoxShadow)' },
    '.Input--invalid': { borderColor: '#a62d43' },
    '.Label': { color: '#15243d', fontWeight: '600' },
    '.Tab': { border: '1px solid #dce3ef', boxShadow: 'none' },
    '.Tab--selected': { backgroundColor: '#edf3ff', borderColor: '#2059da', boxShadow: 'none' },
  },
}

function PaymentForm({ returnUrl, amount, onClose, onSuccess, loading, setLoading }: {
  returnUrl: string
  amount: number
  onClose: () => void
  onSuccess: () => void
  loading: boolean
  setLoading: (loading: boolean) => void
}) {
  const stripe = useStripe()
  const elements = useElements()
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!stripe || !elements || !ready || loading) return
    setLoading(true)
    setError(null)

    try {
      const result = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: returnUrl },
        redirect: 'if_required',
      })
      if (result.error) {
        setError(result.error.message || '카드 승인에 실패했습니다.')
      } else {
        onSuccess()
      }
    } catch {
      setError('Stripe 승인 응답을 받지 못했습니다. 다시 시도하기 전에 결제 상태를 확인해 주세요.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className={styles.form}>
      <section className={styles.cardFields} aria-labelledby="stripe-card-fields">
        <h4 id="stripe-card-fields">카드 정보</h4>
        <div className={styles.element}>
          <PaymentElement
            onReady={() => setReady(true)}
            onLoadError={() => setError('카드 입력란을 불러오지 못했습니다. 결제창을 닫고 다시 시도해 주세요.')}
          />
        </div>
      </section>

      {error && (
        <div role="alert" className={styles.error}>
          {error}
        </div>
      )}

      <p className={styles.secure}><Lock size={15} aria-hidden="true" /> Stripe 보안 결제</p>
      <div className={styles.actions}>
        <button type="button" className={homeStyles.secondary} onClick={onClose} disabled={loading}>
          취소
        </button>
        <Button
          type="submit"
          loading={loading}
          disabled={!stripe || !elements || !ready}
          className={homeStyles.primary}
        >
          {loading ? '결제 처리 중...' : `${amount.toLocaleString()}원 결제하기`}
        </Button>
      </div>
    </form>
  )
}

export function StripePaymentModal({ isOpen, onClose, clientSecret, returnUrl, amount, onSuccess }: StripePaymentModalProps) {
  const [loading, setLoading] = useState(false)
  const options = { clientSecret, appearance }
  const close = () => { if (!loading) onClose() }

  return (
    <Dialog isOpen={isOpen} onClose={close} title="카드 결제하기" className={dialogStyles.dialog}>
      <div className={styles.summary}>
        <div className={styles.summaryAmount}>
          <p>카드 청구액</p>
          <strong>{amount.toLocaleString()}원</strong>
        </div>
        <span className={styles.method}><CreditCard size={16} aria-hidden="true" /> 새 카드</span>
      </div>

      {clientSecret ? (
        <Elements stripe={stripePromise ?? null} options={options}>
          <PaymentForm
            returnUrl={returnUrl}
            amount={amount}
            onClose={close}
            onSuccess={onSuccess}
            loading={loading}
            setLoading={setLoading}
          />
        </Elements>
      ) : (
        <p className={styles.loading} role="status">결제 정보를 불러오는 중...</p>
      )}
    </Dialog>
  )
}
