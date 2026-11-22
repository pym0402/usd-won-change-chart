'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { AuthFrame, AuthSuccess } from '../auth-frame'
import styles from '../auth.module.css'

const accountTypes = {
  CUSTOMER: { label: '고객 (일반 회원)', description: '포인트 충전, 간편결제, 송금을 이용할 수 있어요.' },
  MERCHANT: { label: '가맹점 (사업자 회원)', description: '가입 후 가맹점 포털에서 입점을 신청하고, 승인되면 매출과 정산을 관리할 수 있어요.' },
}

const signupRoles = ['CUSTOMER', 'MERCHANT'] as const

export default function RegisterPage() {
  const router = useRouter()
  const [role, setRole] = useState<(typeof signupRoles)[number]>('CUSTOMER')
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    name: '',
    confirmPassword: ''
  })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  const [showPopup, setShowPopup] = useState(false)

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (formData.password !== formData.confirmPassword) {
      setError('비밀번호가 일치하지 않습니다.')
      return
    }

    if (formData.password.length < 8) {
      setError('비밀번호는 최소 8자 이상이어야 합니다.')
      return
    }

    setLoading(true)

    try {
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email: formData.email,
          password: formData.password,
          name: formData.name,
          role
        })
      })

      const data = await response.json()

      if (!response.ok) {
        setError(data.error || '회원가입 중 오류가 발생했습니다.')
        return
      }

      setSuccess(true)
      setShowPopup(true)
      setLoading(false)
    } catch (error) {
      setError('회원가입 중 오류가 발생했습니다.')
    } finally {
      if (!success) {
        setLoading(false)
      }
    }
  }

  return (
    <>
      <AuthFrame
        title="회원가입"
        description="가입 유형을 선택하고 Next Pay를 시작하세요."
      >
        <form className={styles.form} onSubmit={handleSubmit}>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <fieldset className={styles.accountTypes} aria-describedby="account-type-description">
            <legend>가입 유형</legend>
            <div className={styles.accountOptions}>
              {signupRoles.map((value) => (
                <label key={value} className={styles.accountOption}>
                  <input
                    type="radio"
                    name="role"
                    value={value}
                    checked={role === value}
                    onChange={() => setRole(value)}
                  />
                  {accountTypes[value].label}
                </label>
              ))}
            </div>
            <p id="account-type-description" className={styles.hint} aria-live="polite">
              {accountTypes[role].description}
            </p>
          </fieldset>
          <div className={styles.field}>
            <label htmlFor="name">이름</label>
            <input
              id="name"
              name="name"
              type="text"
              autoComplete="name"
              required
              placeholder="이름"
              value={formData.name}
              onChange={handleChange}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="email">이메일</label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="이메일 주소"
              value={formData.email}
              onChange={handleChange}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="password">비밀번호</label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              aria-describedby="password-hint"
              placeholder="비밀번호"
              value={formData.password}
              onChange={handleChange}
            />
            <p id="password-hint" className={styles.hint}>최소 8자 이상 입력해 주세요.</p>
          </div>

          <div className={styles.field}>
            <label htmlFor="confirmPassword">비밀번호 확인</label>
            <input
              id="confirmPassword"
              name="confirmPassword"
              type="password"
              autoComplete="new-password"
              required
              placeholder="비밀번호 확인"
              value={formData.confirmPassword}
              onChange={handleChange}
            />
          </div>

          <button type="submit" disabled={loading} className={styles.submit}>
            {loading ? '가입 중...' : '회원가입'}
          </button>
        </form>

        <p className={styles.switch}>이미 계정이 있으신가요? <Link href="/auth/signin">로그인</Link></p>
      </AuthFrame>

      {showPopup && (
        <AuthSuccess
          title="회원가입 완료"
          onConfirm={() => {
            setShowPopup(false)
            router.push('/auth/signin?registered=true')
          }}
        />
      )}
    </>
  )
}
