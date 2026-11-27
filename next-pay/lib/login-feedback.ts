export const maxLoginAttempts = 5
export const loginLockMinutes = 15

export function getLoginFeedback(code?: string | null) {
  const attempts = /^invalid_([1-4])$/.exec(code ?? '')
  if (attempts) {
    return {
      message: `비밀번호가 올바르지 않습니다. (${attempts[1]}/${maxLoginAttempts}회 실패)`,
      minutes: 0,
    }
  }

  const locked = /^locked_(\d+)$/.exec(code ?? '')
  const minutes = locked ? Number(locked[1]) : 0
  if (minutes > 0 && minutes <= loginLockMinutes) {
    return { message: `비밀번호 입력 실패로 계정이 잠겼습니다. 약 ${minutes}분 후 다시 시도해 주세요.`, minutes }
  }

  return { message: '이메일 또는 비밀번호가 올바르지 않습니다.', minutes: 0 }
}
