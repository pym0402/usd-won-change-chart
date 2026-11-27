export function isLocalDemo(request: Request) {
  if (process.env.NEXT_PAY_DEMO_RECOVERY !== '1') return false
  try {
    const database = new URL(process.env.DATABASE_URL ?? '')
    const origin = 'http://127.0.0.1:3110'
    const requestOrigin = request.headers.get('origin')
    return ['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) &&
      database.searchParams.get('schema') === 'nextpay_demo_recovery' &&
      process.env.AUTH_URL === origin &&
      request.headers.get('host') === '127.0.0.1:3110' &&
      (!requestOrigin || requestOrigin === origin)
  } catch {
    return false
  }
}
