import { NextResponse } from 'next/server'
import type { NextFetchEvent, NextRequest } from 'next/server'
import { getToken } from 'next-auth/jwt'
import { auth } from './lib/auth'
import { portalRoleForPath, portalSignInHref } from './lib/portal-navigation'

function redirectToSignIn(request: NextRequest) {
  const destination = request.nextUrl.clone()
  destination.searchParams.delete('_rsc')
  return NextResponse.redirect(new URL(portalSignInHref(destination.pathname + destination.search), request.url))
}

const portalProxy = auth((request, _event: NextFetchEvent) => {
  const user = request.auth?.user
  if (!user?.id) return redirectToSignIn(request)
  const role = portalRoleForPath(request.nextUrl.pathname)
  if (role && user.roles.includes(role)) return NextResponse.next()
  return NextResponse.redirect(new URL('/', request.url))
})

export async function proxy(request: NextRequest, event: NextFetchEvent) {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET
  const authUrl = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL ?? request.url
  const token = secret
    ? await getToken({ req: request, secret, secureCookie: authUrl.startsWith('https:') })
    : null
  const path = request.nextUrl.pathname
  if (token?.temporaryPasswordExpiresAt !== undefined) {
    if (path.startsWith('/api/auth/')) return NextResponse.next()
    if (path.startsWith('/api/')) {
      return NextResponse.json({ error: '먼저 비밀번호를 변경해 주세요.' }, { status: 403 })
    }

    const destination = token.temporaryPasswordExpiresAt > Date.now() ? '/auth/change-password' : '/auth/signin'
    if (destination === '/auth/signin' && portalRoleForPath(path)) return redirectToSignIn(request)
    return NextResponse.redirect(new URL(destination, request.url))
  }

  if (path === '/' || path.startsWith('/api/')) {
    return NextResponse.next()
  }
  return token ? portalProxy(request, event) : redirectToSignIn(request)
}

export const config = {
  matcher: ['/', '/customer/:path*', '/merchant/:path*', '/admin/:path*', '/api/:path*']
}
