'use client'

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface DialogProps {
  isOpen: boolean
  onClose: () => void
  title?: string
  children: React.ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'
  className?: string
}

export function Dialog({ isOpen, onClose, title, children, size = 'md', className }: DialogProps) {
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = 'unset'
    }

    return () => {
      document.body.style.overflow = 'unset'
    }
  }, [isOpen])

  if (!mounted) return null

  const sizeClasses = {
    sm: 'max-w-md',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl'
  }

  return (
    <>
      {isOpen && (
        <div className={cn('fixed inset-0 z-50 flex items-center justify-center', className)}>
          <div
            data-slot="dialog-backdrop"
            className="fixed inset-0 bg-black/50 backdrop-blur-sm transition-opacity"
            onClick={onClose}
          />
          <div
            data-slot="dialog-panel"
            role="dialog"
            aria-label={title}
            className={cn(
              'relative bg-white rounded-xl shadow-2xl w-full mx-4 transform transition-all',
              sizeClasses[size]
            )}
          >
            {title && (
              <div data-slot="dialog-header" className="flex items-center justify-between p-6 border-b border-gray-100">
                <h3 className="text-xl font-semibold text-gray-900">{title}</h3>
                <button
                  type="button"
                  aria-label="닫기"
                  data-slot="dialog-close"
                  onClick={onClose}
                  className="text-gray-400 hover:text-gray-600 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            )}
            <div data-slot="dialog-body" className="p-6">{children}</div>
          </div>
        </div>
      )}
    </>
  )
}
