import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const accounts = [
  { email: 'customer@test.com', name: '고객', role: 'CUSTOMER' },
  { email: 'merchant@test.com', name: '가맹점', role: 'MERCHANT' },
  { email: 'admin@test.com', name: '관리자', role: 'ADMIN' },
]
const initialPoints = 14_000
const localPassword = 'test1234'

function seedPassword() {
  const url = new URL(process.env.DATABASE_URL ?? '')
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  const password = process.env.SEED_TEST_PASSWORD || (local ? localPassword : '')
  if ((!local && (password.length < 16 || password === localPassword)) || Buffer.byteLength(password) > 72) {
    throw new Error('클라우드 시드에는 16자 이상, 72바이트 이하의 SEED_TEST_PASSWORD를 지정해 주세요.')
  }
  return password
}

async function main() {
  const password = await bcrypt.hash(seedPassword(), 12)
  const prisma = new PrismaClient()
  try {
    await prisma.$transaction(async (tx) => {
      for (const { email, name, role } of accounts) {
        const accountRole = await tx.role.upsert({
          where: { name: role },
          update: {},
          create: { name: role, description: name },
        })
        const account = await tx.user.upsert({
          where: { email },
          update: {},
          create: { email, name, password, roles: { create: { roleId: accountRole.id } } },
          include: { roles: { select: { roleId: true } } },
        })
        if (!account.roles.some(({ roleId }) => roleId === accountRole.id)) {
          throw new Error(`${email}에 기존 계정이 있습니다. 시드 계정의 역할을 확인해 주세요.`)
        }

        if (role === 'CUSTOMER') {
          const wallet = await tx.wallet.upsert({
            where: { userId: account.id },
            update: {},
            create: { userId: account.id },
          })
          const initialized = await tx.wallet.updateMany({
            where: { id: wallet.id, balance: 0, transactions: { none: {} } },
            data: { balance: initialPoints },
          })
          if (initialized.count) {
            const entry = await tx.pointTransaction.create({
              data: {
                walletId: wallet.id, type: 'CHARGE', amount: initialPoints,
                balanceAfter: initialPoints, description: '시연용 초기 포인트',
              },
            })
            await tx.ledgerEntry.createMany({ data: [
              { referenceId: entry.id, referenceType: 'POINT_TRANSACTION', accountType: 'CASH', debit: initialPoints, credit: 0 },
              { referenceId: entry.id, referenceType: 'POINT_TRANSACTION', accountType: 'POINTS', debit: 0, credit: initialPoints },
            ] })
          }
        }

        if (role === 'MERCHANT') {
          await tx.merchant.upsert({
            where: { userId: account.id },
            update: {},
            create: { userId: account.id, businessName: '롯데백화점', description: '테스트용 가맹점', status: 'APPROVED' },
          })
        }
      }
    })
    console.log('테스트 계정, 승인 가맹점, 초기 고객 포인트 시드를 확인했습니다.')
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : '시드에 실패했습니다.')
  process.exitCode = 1
})
