import Stripe from 'stripe'

export class StripeUnavailableError extends Error {}

let client: Stripe | undefined

export function requireStripe() {
  const key = process.env.STRIPE_SECRET_KEY?.trim()
  if (!key) throw new StripeUnavailableError('카드 결제 서비스가 설정되지 않았습니다. 포인트 결제는 이용할 수 있습니다.')
  return (client ??= new Stripe(key, { apiVersion: '2026-11-18.endive' }))
}
