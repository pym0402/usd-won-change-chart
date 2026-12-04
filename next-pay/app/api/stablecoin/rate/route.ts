import { NextResponse } from 'next/server'
import { authorize } from '@/lib/authorize'
import { isLocalDemo } from '@/lib/local-demo'
import type { UserRole } from '@/lib/roles'
import { stablecoinMaxRate, stablecoinPresets } from '@/lib/stablecoin'
import { stablecoinRateService } from '@/services/stablecoinRateService'

const rateResponse = { headers: { 'Cache-Control': 'no-store' } }

function canSimulateRate(request: Request, user: { email?: string | null; roles: UserRole[] }) {
  if (user.roles.includes('ADMIN') || isLocalDemo(request)) return true

  const allowedEmails = process.env.STABLECOIN_SIMULATOR_EMAILS?.split(',').map((email) => email.trim())
  return !!user.email && (allowedEmails?.includes(user.email) ?? false)
}

export async function GET(request: Request) {
  const user = await authorize('CUSTOMER', 'ADMIN')
  if (user instanceof NextResponse) return user
  const canSimulate = canSimulateRate(request, user)
  return NextResponse.json({ ...await stablecoinRateService.getRate(), canSimulate }, rateResponse)
}

export async function POST(request: Request) {
  const user = await authorize('CUSTOMER', 'ADMIN')
  if (user instanceof NextResponse) return user
  if (!canSimulateRate(request, user)) {
    return NextResponse.json({ error: '시세를 변경할 수 있는 권한이 없습니다.' }, { status: 403 })
  }

  const body: { mode?: unknown; preset?: unknown; currentRate?: unknown } | null = await request.json().catch(() => null)
  const mode = body?.mode
  if (mode === 'LIVE') {
    return NextResponse.json({ ...await stablecoinRateService.setRate('LIVE'), canSimulate: true }, rateResponse)
  }

  const preset = mode === 'SIMULATION' ? body?.preset : mode
  const currentRate = preset === 'SURGE' || preset === 'NORMAL' || preset === 'DROP'
    ? stablecoinPresets[preset]
    : preset === undefined ? body?.currentRate : undefined
  if (typeof currentRate !== 'number' || !Number.isInteger(currentRate) ||
      currentRate < 1 || currentRate > stablecoinMaxRate) {
    return NextResponse.json({ error: '프리셋 또는 1~100,000원 사이의 정수 환율을 입력해 주세요.' }, { status: 400 })
  }
  return NextResponse.json({ ...await stablecoinRateService.setRate('SIMULATION', currentRate), canSimulate: true }, rateResponse)
}
