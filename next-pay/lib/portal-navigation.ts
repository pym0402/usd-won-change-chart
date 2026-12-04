import type { UserRole } from './roles'

export function portalRoleForPath(pathname: string): UserRole | undefined {
  switch (pathname.split('/')[1]) {
    case 'customer': return 'CUSTOMER'
    case 'merchant': return 'MERCHANT'
    case 'admin': return 'ADMIN'
  }
}

export function portalSignInHref(destination: string) {
  return '/auth/signin?' + new URLSearchParams({ callbackUrl: destination }).toString()
}

export function authorizedPortalCallback(value: string | null, origin: string, roles: readonly UserRole[]) {
  if (!value?.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return undefined

  const url = new URL(value, origin)
  const role = portalRoleForPath(url.pathname)
  if (url.origin !== origin || !role || !roles.includes(role)) return undefined
  return url.pathname + url.search + url.hash
}
