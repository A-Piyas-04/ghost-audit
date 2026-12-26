'use client'
// Marks the page as hydrated so GhostAudit never clicks before React attaches
// handlers. Render it once in app/layout.tsx; it adds no visible output.
import { useEffect } from 'react'

export function AuditReady() {
  useEffect(() => {
    document.body.dataset.auditReady = 'true'
    return () => {
      delete document.body.dataset.auditReady
    }
  }, [])
  return null
}
