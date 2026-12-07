'use client'

import { useState } from 'react'
import { loadStripe } from '@stripe/stripe-js'
import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js'
import { Dialog } from './dialog'
import { Button } from './button'
import { CreditCard, Lock } from 'lucide-react'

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

function PaymentForm({ returnUrl, amount, onSuccess, loading, setLoading }: {
  returnUrl: string
  amount: number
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
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="space-y-2">
        <label className="block text-sm font-medium text-gray-700">카드 정보</label>
        <div className="p-4 border border-gray-200 rounded-lg bg-gray-50">
          <PaymentElement
            onReady={() => setReady(true)}
            onLoadError={() => setError('카드 입력란을 불러오지 못했습니다. 결제창을 닫고 다시 시도해 주세요.')}
          />
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-600">
          {error}
        </div>
      )}

      <div className="flex items-center justify-between text-sm text-gray-600">
        <div className="flex items-center space-x-2">
          <Lock className="w-4 h-4" />
          <span>안전한 결제</span>
        </div>
        <span className="font-semibold">{amount.toLocaleString()}원</span>
      </div>

      <Button
        type="submit"
        loading={loading}
        disabled={!stripe || !elements || !ready}
        className="w-full"
      >
        {loading ? '결제 처리 중...' : `${amount.toLocaleString()}원 결제하기`}
      </Button>
    </form>
  )
}

export function StripePaymentModal({ isOpen, onClose, clientSecret, returnUrl, amount, onSuccess }: StripePaymentModalProps) {
  const [loading, setLoading] = useState(false)
  const options = {
    clientSecret,
    appearance: {
      theme: 'stripe' as const,
      variables: {
        colorPrimary: '#3b82f6',
      },
    },
  }

  return (
    <Dialog isOpen={isOpen} onClose={() => { if (!loading) onClose() }} title="카드 결제하기">
      <div className="space-y-4">
        <div className="flex items-center space-x-3 p-4 bg-blue-50 rounded-lg">
          <CreditCard className="w-5 h-5 text-blue-600" />
          <div>
            <p className="text-sm font-medium text-gray-900">결제 금액</p>
            <p className="text-lg font-bold text-blue-600">{amount.toLocaleString()}원</p>
          </div>
        </div>

        {clientSecret ? (
          <Elements stripe={stripePromise ?? null} options={options}>
            <PaymentForm
              returnUrl={returnUrl}
              amount={amount}
              onSuccess={onSuccess}
              loading={loading}
              setLoading={setLoading}
            />
          </Elements>
        ) : (
          <div className="text-center py-8 text-gray-500">
            결제 정보를 불러오는 중...
          </div>
        )}
      </div>
    </Dialog>
  )
}
