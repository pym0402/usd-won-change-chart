import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import bcrypt from 'bcryptjs'

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    const { email, password, name, role = 'CUSTOMER' }: {
      email?: unknown
      password?: unknown
      name?: unknown
      role?: unknown
    } = body ?? {}

    if (typeof email !== 'string' || !email || typeof password !== 'string' || !password) {
      return NextResponse.json(
        { error: '이메일과 비밀번호는 필수입니다.' },
        { status: 400 }
      )
    }

    if (!/^[^\s@]+@[^\s@]+$/.test(email) || (name != null && typeof name !== 'string')) {
      return NextResponse.json({ error: '이메일 또는 이름 형식이 올바르지 않습니다.' }, { status: 400 })
    }

    if (role !== 'CUSTOMER' && role !== 'MERCHANT') {
      return NextResponse.json({ error: '가입 유형은 고객 또는 가맹점만 선택할 수 있습니다.' }, { status: 400 })
    }

    // 이메일 중복 확인
    const existingUser = await prisma.user.findUnique({
      where: { email }
    })

    if (existingUser) {
      return NextResponse.json(
        { error: '이미 존재하는 이메일입니다.' },
        { status: 400 }
      )
    }

    // 비밀번호 해싱
    const hashedPassword = await bcrypt.hash(password, 12)

    const user = await prisma.$transaction(async (tx) => {
      await tx.role.createMany({ data: { name: role }, skipDuplicates: true })
      return tx.user.create({
        data: {
          email,
          password: hashedPassword,
          name: name || null,
          roles: { create: { role: { connect: { name: role } } } },
          wallet: { create: { balance: 0, currency: 'KRW' } },
        },
      })
    })

    return NextResponse.json(
      { 
        message: '회원가입이 완료되었습니다.',
        user: {
          id: user.id,
          email: user.email,
          name: user.name
        }
      },
      { status: 201 }
    )
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        Array.isArray(error.meta?.target) && error.meta.target.includes('email')) {
      return NextResponse.json({ error: '이미 존재하는 이메일입니다.' }, { status: 400 })
    }
    console.error('Registration error:', error)
    return NextResponse.json(
      { error: '회원가입 중 오류가 발생했습니다.' },
      { status: 500 }
    )
  }
}
