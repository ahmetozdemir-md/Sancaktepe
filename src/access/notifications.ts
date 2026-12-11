import { useCallback, useEffect, useRef, useState } from 'react'
import { PersonalAccessError, portalRpc } from './client'

export type NotificationKind = 'message' | 'duty' | 'guide' | 'duty_preference'
export type NotificationAction = 'read' | 'later'
export interface PortalNotification {
  id: string; kind: NotificationKind; title: string; detail: string; body: string
  createdAt: string; senderName: string; status: string; actionRequired: boolean
  readAt: string | null; showOnOpen: boolean
}
export interface NotificationInbox { items: PortalNotification[]; unreadCount: number }
export interface NotificationTargets {
  assistants: Array<{ id: string; name: string; rank: number }>
  ranks: Array<{ rank: number; count: number }>
}
export interface SendNotificationInput {
  title: string; message: string; ranks: number[]; accountIds: string[]; requestId: string
}
export interface SentNotification {
  id: string; title: string; body: string; createdAt: string; senderName: string
  recipientCount: number; readCount: number
}
const EMPTY_INBOX: NotificationInbox = { items: [], unreadCount: 0 }
export function notificationKey(item: Pick<PortalNotification, 'id' | 'kind'>): string { return `${item.kind}:${item.id}` }
export function loadNotifications(): Promise<NotificationInbox> { return portalRpc('portal_notifications') }
export function updateNotification(item: Pick<PortalNotification, 'id' | 'kind'>, action: NotificationAction): Promise<NotificationInbox> {
  return portalRpc('portal_notification_action', { p_kind: item.kind, p_id: item.id, p_action: action })
}
export function loadNotificationTargets(): Promise<NotificationTargets> { return portalRpc('portal_notification_targets') }
export function sendNotification(input: SendNotificationInput): Promise<{ id: string; recipientCount: number }> {
  return portalRpc('portal_send_notification', { p_title: input.title, p_message: input.message, p_ranks: input.ranks, p_account_ids: input.accountIds, p_request_id: input.requestId })
}
export function loadSentNotifications(): Promise<{ items: SentNotification[] }> { return portalRpc('portal_sent_notifications') }

interface InboxState {
  sessionKey: string | null; inbox: NotificationInbox; initialized: boolean; loading: boolean
  error: string; pendingKey: string | null; startupKeys: string[]
}
export interface NotificationController {
  items: PortalNotification[]; unreadCount: number; loading: boolean; error: string
  pendingKey: string | null; startup: PortalNotification | null; startupCount: number
  refresh(): Promise<void>
  act(item: PortalNotification, action: NotificationAction): Promise<boolean>
  dismissStartup(): void
}
const initialState = (sessionKey: string | null): InboxState => ({ sessionKey, inbox: EMPTY_INBOX, initialized: false, loading: Boolean(sessionKey), error: '', pendingKey: null, startupKeys: [] })
const accessDenied = (cause: unknown) => cause instanceof PersonalAccessError && ['42501', 'PGRST301', 'PGRST302'].includes(cause.code)

/** One controller per signed-in identity; read/later choices are owned by the server. */
export function useNotifications(sessionKey: string | null): NotificationController {
  const [state, setState] = useState<InboxState>(() => initialState(sessionKey))
  const requestNumber = useRef(0)
  const actionInFlight = useRef(false)
  const refresh = useCallback(async (initial = false) => {
    if (!sessionKey || actionInFlight.current) return
    const request = ++requestNumber.current
    setState(previous => ({ ...(!initial && previous.sessionKey === sessionKey ? previous : initialState(sessionKey)), loading: true, error: '' }))
    try {
      const inbox = await loadNotifications()
      if (request !== requestNumber.current) return
      setState(previous => {
        const firstLoad = previous.sessionKey !== sessionKey || !previous.initialized
        const startupKeys = firstLoad
          ? inbox.items.filter(item => !item.readAt && item.showOnOpen).map(notificationKey)
          : previous.startupKeys.filter(key => inbox.items.some(item => notificationKey(item) === key && !item.readAt && item.showOnOpen))
        return { sessionKey, inbox, initialized: true, loading: false, error: '', pendingKey: null, startupKeys }
      })
    } catch (cause) {
      if (request === requestNumber.current) setState(previous => ({ ...(accessDenied(cause) ? initialState(sessionKey) : previous), loading: false, error: cause instanceof Error ? cause.message : 'Bildirimler yüklenemedi. Yeniden deneyebilirsin.' }))
    }
  }, [sessionKey])
  useEffect(() => {
    if (!sessionKey) return
    void refresh(true)
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 30000)
    const onRefresh = () => { void refresh() }
    const cancelPending = () => { requestNumber.current++; actionInFlight.current = false }
    window.addEventListener('focus', onRefresh)
    window.addEventListener('portal-requests-changed', onRefresh)
    window.addEventListener('portal-notifications-changed', onRefresh)
    return () => {
      cancelPending()
      window.clearInterval(timer)
      window.removeEventListener('focus', onRefresh)
      window.removeEventListener('portal-requests-changed', onRefresh)
      window.removeEventListener('portal-notifications-changed', onRefresh)
    }
  }, [sessionKey, refresh])
  const act = useCallback(async (item: PortalNotification, action: NotificationAction): Promise<boolean> => {
    if (!sessionKey || actionInFlight.current) return false
    actionInFlight.current = true
    const request = ++requestNumber.current, key = notificationKey(item)
    setState(previous => ({ ...previous, pendingKey: key, loading: false, error: '' }))
    try {
      const inbox = await updateNotification(item, action)
      if (request !== requestNumber.current) return false
      setState(previous => ({ ...previous, inbox, pendingKey: null, startupKeys: previous.startupKeys.filter(value => value !== key) }))
      return true
    } catch (cause) {
      if (request === requestNumber.current) setState(previous => ({ ...(accessDenied(cause) ? initialState(sessionKey) : previous), loading: false, pendingKey: null, error: cause instanceof Error ? cause.message : 'Bildirim tercihi kaydedilemedi. Tekrar dene.' }))
      return false
    } finally { if (request === requestNumber.current) actionInFlight.current = false }
  }, [sessionKey])
  const dismissStartup = useCallback(() => setState(previous => ({ ...(previous.sessionKey === sessionKey ? previous : initialState(sessionKey)), initialized: true, startupKeys: [] })), [sessionKey])
  const visible = state.sessionKey === sessionKey && sessionKey ? state : initialState(sessionKey)
  const startupItems = visible.startupKeys.flatMap(key => {
    const item = visible.inbox.items.find(value => notificationKey(value) === key && !value.readAt && value.showOnOpen)
    return item ? [item] : []
  })
  return { ...visible.inbox, loading: visible.loading, error: visible.error, pendingKey: visible.pendingKey, startup: startupItems[0] ?? null, startupCount: startupItems.length, refresh, act, dismissStartup }
}
