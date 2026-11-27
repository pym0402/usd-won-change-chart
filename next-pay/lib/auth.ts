import NextAuth, { CredentialsSignin } from 'next-auth'
import CredentialsProvider from 'next-auth/providers/credentials'
import GoogleProvider from 'next-auth/providers/google'
import GitHubProvider from 'next-auth/providers/github'
import { prisma } from './prisma'
import bcrypt from 'bcryptjs'
import { authConfig } from './auth.config'
import { normalizeRoles } from './roles'
import { loginLockMinutes, maxLoginAttempts } from './login-feedback'

class LoginFailure extends CredentialsSignin {
  constructor(code: string) {
    super()
    this.code = code
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    CredentialsProvider({
      name: 'Credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' }
      },
      async authorize(credentials) {
        const { email, password } = credentials
        if (typeof email !== 'string' || !email || typeof password !== 'string' || !password) {
          throw new LoginFailure('credentials')
        }

        while (true) {
          const user = await prisma.user.findUnique({
            where: { email },
            include: { roles: { include: { role: true } } },
          })
          if (!user) throw new LoginFailure('credentials')

          const activeLock = user.lockedUntil && user.lockedUntil > new Date() ? user.lockedUntil : null
          const validPassword = !activeLock && !!user.password && await bcrypt.compare(password, user.password)
          const temporary = !validPassword && !!user.temporaryPasswordHash &&
            !!user.temporaryPasswordExpiresAt && user.temporaryPasswordExpiresAt > new Date() &&
            await bcrypt.compare(password, user.temporaryPasswordHash)
          const now = Date.now()
          if (temporary && user.temporaryPasswordExpiresAt && user.temporaryPasswordExpiresAt.getTime() <= now) continue
          if (activeLock && !temporary) {
            if (activeLock.getTime() <= now) continue
            throw new LoginFailure(`locked_${Math.ceil((activeLock.getTime() - now) / 60_000)}`)
          }

          const valid = validPassword || temporary
          const attempts = valid ? 0 : (user.lockedUntil ? 0 : user.failedLoginAttempts) + 1
          const lockedUntil = attempts >= maxLoginAttempts ? new Date(now + loginLockMinutes * 60_000) : null
          // Retry if another attempt or password recovery changed this snapshot.
          const updated = await prisma.user.updateMany({
            where: {
              id: user.id,
              passwordVersion: user.passwordVersion,
              temporaryPasswordHash: user.temporaryPasswordHash,
              temporaryPasswordExpiresAt: user.temporaryPasswordExpiresAt,
              failedLoginAttempts: user.failedLoginAttempts,
              lockedUntil: user.lockedUntil,
            },
            data: { failedLoginAttempts: attempts, lockedUntil },
          })
          if (!updated.count) continue
          if (!valid) throw new LoginFailure(lockedUntil ? `locked_${loginLockMinutes}` : `invalid_${attempts}`)

          return {
            id: user.id,
            email: user.email,
            name: user.name,
            image: user.image,
            roles: temporary ? [] : normalizeRoles(user.roles.map(({ role }) => role.name)),
            passwordVersion: user.passwordVersion,
            temporaryPasswordExpiresAt: temporary ? user.temporaryPasswordExpiresAt?.getTime() : undefined,
          }
        }
      }
    }),
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    }),
    GitHubProvider({
      clientId: process.env.GITHUB_CLIENT_ID || '',
      clientSecret: process.env.GITHUB_CLIENT_SECRET || '',
    })
  ],
  session: {
    strategy: 'jwt',
    maxAge: 30 * 24 * 60 * 60, // 30 days
  },
  pages: {
    signIn: '/auth/signin',
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id
        token.roles = normalizeRoles(user.roles)
        token.passwordVersion = user.passwordVersion
        token.temporaryPasswordExpiresAt = user.temporaryPasswordExpiresAt
      }
      if (token.id && (token.passwordVersion !== undefined || normalizeRoles(token.roles).length)) {
        const account = await prisma.user.findUnique({
          where: { id: token.id },
          select: {
            passwordVersion: true,
            temporaryPasswordExpiresAt: true,
            roles: { select: { role: { select: { name: true } } } }
          },
        })
        if (!account || (token.passwordVersion ?? 0) !== account.passwordVersion) return null
        if (token.temporaryPasswordExpiresAt !== undefined &&
            (token.temporaryPasswordExpiresAt <= Date.now() ||
              account.temporaryPasswordExpiresAt?.getTime() !== token.temporaryPasswordExpiresAt)) return null
        token.roles = token.temporaryPasswordExpiresAt === undefined
          ? normalizeRoles(account.roles.map(({ role }) => role.name))
          : []
      }
      return token
    },
    async session({ session, token }) {
      if (token && session.user) {
        if (typeof token.id === 'string') session.user.id = token.id
        session.user.roles = normalizeRoles(token.roles)
        session.user.mustChangePassword = token.temporaryPasswordExpiresAt !== undefined
      }
      return session
    }
  },
  secret: process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET,
})
