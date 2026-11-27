import { NextResponse } from 'next/server'
import { authorize } from '@/lib/authorize'
import { isLocalDemo } from '@/lib/local-demo'
import { stablecoinMaxRate, stablecoinPresets } from '@/lib/stablecoin'
import { stablecoinRateService } from '@/services/stablecoinRateService'

export async function GET(request: Request) {
  const user = await authorize('CUSTOMER', 'ADMIN')
  if (user instanceof NextResponse) return user
  const canSimulate = user.roles.includes('ADMIN') || isLocalDemo(request)
  return NextResponse.json({ ...await stablecoinRateService.getRate(), canSimulate }, {
    headers: { 'Cache-Control': 'no-store' },
  })
}

export async function POST(request: Request) {
  const user = await authorize('CUSTOMER', 'ADMIN')
  if (user instanceof NextResponse) return user
  if (!user.roles.includes('ADMIN') && !isLocalDemo(request)) {
    return NextResponse.json({ error: '시세를 변경할 수 있는 권한이 없습니다.' }, { status: 403 })
  }

  const body: { mode?: unknown; currentRate?: unknown } | null = await request.json().catch(() => null)
  const mode = body?.mode
  const currentRate = mode === 'SURGE' || mode === 'NORMAL' || mode === 'DROP'
    ? stablecoinPresets[mode]
    : mode === undefined ? body?.currentRate : undefined
  if (typeof currentRate !== 'number' || !Number.isInteger(currentRate) ||
      currentRate < 1 || currentRate > stablecoinMaxRate) {
    return NextResponse.json({ error: '프리셋 또는 1~100,000원 사이의 정수 환율을 입력해 주세요.' }, { status: 400 })
  }
  return NextResponse.json({ ...await stablecoinRateService.setRate(currentRate), canSimulate: true }, {
    headers: { 'Cache-Control': 'no-store' },
  })
}
