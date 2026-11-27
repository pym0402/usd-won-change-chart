import { handlers } from '@/lib/auth'
import { getLoginFeedback } from '@/lib/login-feedback'
import { NextResponse, type NextRequest } from 'next/server'

export const GET = handlers.GET
export async function POST(request: NextRequest) {
  const response = await handlers.POST(request)
  if (!request.nextUrl.pathname.endsWith('/callback/credentials')) return response

  const redirectUrl = response.headers.get('location') ??
    (await response.clone().json().catch(() => null))?.url
  if (typeof redirectUrl !== 'string') return response
  const params = new URL(redirectUrl, request.url).searchParams
  if (params.get('error') !== 'CredentialsSignin') return response
  const { message, minutes } = getLoginFeedback(params.get('code'))
  return NextResponse.json(
    { url: redirectUrl, message, ...(minutes && { remainingMinutes: minutes }) },
    { status: minutes ? 423 : 401, headers: { 'Cache-Control': 'no-store' } },
  )
}
