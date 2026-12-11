import { safeStorageGetItem, safeStorageSetItem, safeStorageRemoveItem } from './browserStorage'
import BulkImportPanel from './BulkImportPanel'
import LocationWeekdayFeatureEditor from './LocationWeekdayFeatureEditor'
import { getLocationWeekdayFeature, sanitizeWeekdayFeatures, withLocationWeekdayFeatures } from './locationWeekdayFeatures'
import { blockedDailyAdditions, canAddDailyAssistant, dailyAssignableAssistants, retainDailyNames } from './dailyEligibility'
import { resolveSpecialistWorkLocations } from './workLocationMatching'
import { prepareBulkImport, type ImportRules } from './bulkImport'
import type {
  LocationKind,
  LocationTone,
  DutySite,
  SpecialistDutySite,
  SeniorityLevel,
  ManualAssignments,
  DutyRoster,
  SpecialistWorkAssignments,
  SpecialistDutyRoster,
  RotatorRoster,
  RotatorAssignments,
  RotatorDayAssignments,
  LocationOwners,
  LocationOwnersByMonth,
  PostDutyPoolByMonth,
  AssistantRanks,
  DutyAssignment,
  SpecialistDutyAssignment,
  WorkLocation,
  PlannerState,
} from './plannerTypes'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import portalMark from './assets/portal-mark.png'
import { loginDirectory, loginPersonal, logoutPersonal, getPersonalActor, getPersonalToken, setPersonalToken, provisionPersonalAccounts, savePortalState, type PersonalActor } from './access/client'
import AccountManagement, { CredentialNotice, type TemporaryCredential } from './access/AccountManagement'
import ChangePin from './access/ChangePin'
import { scopedSchedulePayload, mergeSavedScheduleView } from './access/scopedSchedulePayload'
import { NotificationBell, NotificationPage, NotificationStartupDialog } from './access/NotificationHub'
import { useNotifications } from './access/notifications'
import NotificationComposer from './access/NotificationComposer'
import DutySwapPanel from './access/DutySwapPanel'
import './access/access.css'
import type { PublishedPortalPayload } from './dutyPlannerCloud'
import { readPortalState, readPortalRevision, isPortalAccessError, type PortalCloudSnapshot } from './portalCloudAccess'
import { withPortalReadTimeout } from './portalReadTimeout.js'
import { canStartPortalRefresh, canAdoptPortalRefresh, type PortalRefreshContext } from './portalRefreshGuard.js'
import { AssistantIdentityControls } from './AssistantRegistryPanel'
import AssistantRemovalDialog from './AssistantRemovalDialog'
import AssistantEditDialog from './AssistantEditDialog'
import { assistantDutyEnabled, assistantIdentityForName, ensureAssistantRegistry, updateAssistantProfileInPlanner, retainAssistantRanks, renameAssistantBindings, setAssistantDutyEnabled, setAssistantDailyExcluded, setAssistantArchived } from './assistantIdentity.js'
import {
  isCloudWriteEnabled,
  isSupabaseAdminAuthRequired,
  CHANGE_ASSISTANT_ACCESS_PASSWORD_RPC,
  LOGIN_EVENTS_TABLE,
  REMOTE_STATE_HISTORY_TABLE,
  VALIDATE_ASSISTANT_ACCESS_RPC,
  VERIFY_ASSISTANT_ACCESS_RPC,
  isSupabaseConfigured,
  REMOTE_STATE_ROW_ID,
  supabase,
} from './supabase'
import WeeklyRotaExportView, {
  type WeeklyRotaExportDay,
  type WeeklyRotaExportGroup,
  type WeeklyRotaExportRow,
} from './WeeklyRotaExportView'
import AssistantMonthlyTableView, {
  type AssistantMonthlyCalendarCell,
  type AssistantMonthlyCalendarDayData,
} from './AssistantMonthlyTableView'

const LibraryPanel = lazy(() => import('./library/LibraryPanel'))
const McqPanel = lazy(() => import('./mcq/McqPanel'))
const DutyPreferencesPanel = lazy(() => import('./access/DutyPreferencesPanel'))

type PanelMode = 'admin' | 'observer'
type AdminSection =
  | 'assistants'
  | 'bulkImport'
  | 'library'
  | 'mcq'
  | 'locations'
  | 'duty'
  | 'planner'
  | 'backups'
  | 'loginEvents'
  | 'password'
  | 'permissions'
  | 'swaps'
  | 'sendNotification'
  | 'dutyPreferences'
type ObserverSection = 'myPanel' | 'personWeek' | 'dailyMap' | 'library' | 'mcq' | 'swaps' | 'dutyPreferences'
type LoginView = 'choose' | 'admin' | 'assistant-password' | 'assistant'
type AssistantAccessTarget = 'assistant' | 'specialist'
type ObserverWeekDetailView = 'specialist' | 'assistant' | 'room' | 'duty'
type PlannerView = 'rooms' | 'status'

type AdminCloudAuthStatus = 'disabled' | 'checking' | 'signed-out' | 'signed-in' | 'unauthorized' | 'error'

const SPECIALIST_LOGIN_NAME = 'Uzman'

interface DutyCellEntry {
  label: string
  kind: 'assistant' | 'specialist'
}

interface SessionInfo {
  role: 'admin' | 'assistant'
  username?: string
  assistantName?: string
}

interface DayInfo {
  key: string
  label: string
  shortLabel: string
}

interface CalendarCellInfo {
  key: string
  inMonth: boolean
  weekend: boolean
  officialHoliday: boolean
}

interface OfficialHolidayEntry {
  date: string
  reason: string
}

interface DutyTableRow {
  dayKey: string
  bySite: Record<DutySite, DutyCellEntry[]>
  weekend: boolean
  holidayReason: string | null
}

interface DutyTableModel {
  rows: DutyTableRow[]
}

interface MyWeeklyBriefNormalAssignment {
  id: string
  label: string
  specialists: string[]
  rotators: string[]
  source?: 'assigned' | 'own-room-fallback'
}

interface MyWeeklyBriefDutyInfo {
  site: DutySite
  specialists: SpecialistDutyAssignment[]
  assistants: string[]
}

interface MyWeeklyBriefDay {
  day: DayInfo
  weekdayLabel: string
  normalAssignments: MyWeeklyBriefNormalAssignment[]
  leaveLabels: string[]
  postDutySite: DutySite | null
  dutyInfo: MyWeeklyBriefDutyInfo | null
  dayTypeLabel: string | null
}

interface Notice {
  type: 'ok' | 'warn'
  text: string
}

interface AdminLoginGuardState {
  failedAttempts: number
  blockedUntil: number
  rememberedAdmin: boolean
}

interface AssistantAccessVerificationRow {
  success?: unknown
  access_token?: unknown
  blocked_until?: unknown
  attempts_remaining?: unknown
  status_message?: unknown
}

interface LoginEventEntry {
  id: number
  personName: string
  createdAt: string
  ipHash: string | null
}

interface LoginEventRawRow {
  id?: unknown
  person_name?: unknown
  created_at?: unknown
  ip_hash?: unknown
}

interface LoginConnectionGroup {
  connectionHash: string
  assistantNames: string[]
  loginCount: number
}

interface LoginEventStats {
  totalCount: number
  todayTotalCount: number
  todayDistinctNames: string[]
  todayConnectionGroups: LoginConnectionGroup[]
  lastEntries: LoginEventEntry[]
}

interface BackupEntry {
  id: number
  savedAt: string
  source: string
  payload: RemotePortalPayload
  assistantCount: number
  locationCount: number
  dutyDayCount: number
  assignmentDayCount: number
}

interface BackupInsertResult {
  ok: boolean
  skipped: boolean
  missingTable: boolean
}

interface AssistantAccount {
  assistantName: string
  username: string
}

interface RemotePortalPayload {
  plannerState?: unknown
  userBindings?: unknown
}

const STORAGE_KEY = 'assistant-scheduler-v1'
const USER_BINDING_KEY = 'assistant-user-binding-v1'
const LAST_ASSISTANT_USER_KEY = 'assistant-last-user-v1'
const LOGIN_EVENT_CLEANUP_KEY = 'assistant-login-event-cleanup-v1'
const ADMIN_LOGIN_GUARD_KEY = 'assistant-admin-login-guard-v1'
const ADMIN_AUTH_EMAIL_KEY = 'assistant-admin-auth-email-v1'
const ASSISTANT_ACCESS_DEVICE_KEY = 'assistant-access-device-v1'
const ASSISTANT_ACCESS_TOKEN_KEY = 'assistant-access-token-v1'
const CLOUD_READ_ONLY_TEXT = 'Bulut salt-okunur modda (yerelden buluta yazma kapalı).'
const CLOUD_AUTH_LOCKED_TEXT = 'Bulut yazma kilitli: güvenli admin girişi gerekli.'
const CLOUD_CONFLICT_TEXT =
  'Bulutta daha yeni bir kayıt var. Güvenlik için üzerine yazma engellendi; sayfayı yenileyip tekrar dene.'
const APP_PASSWORD_HASH = '37db5704c214af212d89246fd809bac16bc924bab57601ed34078ff1625e8f43'
const ADMIN_BLOCK_STEP = 5
const ADMIN_FIRST_BLOCK_MS = 60 * 60 * 1000
const ADMIN_SECOND_BLOCK_MS = 24 * 60 * 60 * 1000
const LOGIN_EVENT_RETENTION_DAYS = 14
const LOGIN_EVENT_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000
const EMPTY_LOGIN_EVENT_STATS: LoginEventStats = {
  totalCount: 0,
  todayTotalCount: 0,
  todayDistinctNames: [],
  todayConnectionGroups: [],
  lastEntries: [],
}
const DUTY_SITES: DutySite[] = ['Sancaktepe', 'Feriha Öz', 'Çekmeköy']
const SPECIALIST_DUTY_SITES: SpecialistDutySite[] = [
  'Sancaktepe',
  'Çekmeköy',
  'Feriha C123',
  'Feriha C456',
  'Feriha G123',
]
const REMOTE_SAVE_DEBOUNCE_MS = 900
const PRE_CHANGE_BACKUP_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000
const DUTY_SITE_ORDER = new Map<DutySite, number>(
  DUTY_SITES.map((site, index) => [site, index]),
)
const SPECIALIST_DUTY_SITE_ORDER = new Map<SpecialistDutySite, number>(
  SPECIALIST_DUTY_SITES.map((site, index) => [site, index]),
)
const SPECIALIST_DUTY_SITE_LABELS: Record<SpecialistDutySite, string> = {
  Sancaktepe: 'Sancaktepe',
  Çekmeköy: 'Çekmeköy',
  'Feriha C123': 'C1-2-3',
  'Feriha C456': 'C4-5-6',
  'Feriha G123': 'G1-2-3',
}
const DUTY_SITE_SHORT_LABELS: Record<DutySite, string> = {
  Sancaktepe: 's',
  'Feriha Öz': 'f',
  Çekmeköy: 'ç',
}
const LOCATION_SITE_ID_PREFIX: Record<DutySite, string> = {
  Sancaktepe: 'sancak',
  'Feriha Öz': 'feriha-oz',
  Çekmeköy: 'cekmekoy',
}
const LEAVE_LOCATION_IDS = {
  excuse: 'mazeret-izni',
  annual: 'yillik-izin',
  rotation: 'rotasyon',
} as const
const BASE_SENIORITY_LEVEL_COUNT = 4
const LEGACY_LEAVE_LOCATION_ID = 'izinli'
const SITE_DISPLAY_ORDER = ['Sancaktepe', 'Çekmeköy', 'Feriha Öz', 'Diğer']
const GENERIC_DAY_ROTATOR_LABEL = 'Gündüz rotasyoneri'
const ROTATOR_LOCATION_IDS = new Set([
  'sancak-ybu',
  'cekmekoy-ybu',
  'feriha-oz-c1',
  'feriha-oz-c2',
  'feriha-oz-c3',
  'feriha-oz-c4',
  'feriha-oz-c5',
  'feriha-oz-c6',
  'feriha-oz-g1',
  'feriha-oz-g2',
  'feriha-oz-g3',
])

const LOCATION_KIND_LABELS: Record<LocationKind, string> = {
  normal: 'Normal Alan',
  leave: 'İzin/Serbest',
  duty: 'Nöbet',
  postDuty: 'Nöbet Ertesi',
}

const EDITABLE_KINDS = new Set<LocationKind>(['normal', 'leave'])

const FIXED_OFFICIAL_HOLIDAYS = [
  { mmdd: '01-01', reason: 'Yılbaşı' },
  { mmdd: '04-23', reason: 'Ulusal Egemenlik ve Çocuk Bayramı' },
  { mmdd: '05-01', reason: 'Emek ve Dayanışma Günü' },
  { mmdd: '05-19', reason: 'Atatürk’ü Anma, Gençlik ve Spor Bayramı' },
  { mmdd: '07-15', reason: 'Demokrasi ve Millî Birlik Günü' },
  { mmdd: '08-30', reason: 'Zafer Bayramı' },
  { mmdd: '10-28', reason: 'Cumhuriyet Bayramı Arifesi (Yarım Gün)' },
  { mmdd: '10-29', reason: 'Cumhuriyet Bayramı' },
] as const

const MOVABLE_OFFICIAL_HOLIDAYS_BY_YEAR: Record<number, OfficialHolidayEntry[]> = {
  2025: [
    { date: '2025-03-29', reason: 'Ramazan Bayramı Arifesi (Yarım Gün)' },
    { date: '2025-03-30', reason: 'Ramazan Bayramı 1. Gün' },
    { date: '2025-03-31', reason: 'Ramazan Bayramı 2. Gün' },
    { date: '2025-04-01', reason: 'Ramazan Bayramı 3. Gün' },
    { date: '2025-06-05', reason: 'Kurban Bayramı Arifesi (Yarım Gün)' },
    { date: '2025-06-06', reason: 'Kurban Bayramı 1. Gün' },
    { date: '2025-06-07', reason: 'Kurban Bayramı 2. Gün' },
    { date: '2025-06-08', reason: 'Kurban Bayramı 3. Gün' },
    { date: '2025-06-09', reason: 'Kurban Bayramı 4. Gün' },
  ],
  2026: [
    { date: '2026-03-19', reason: 'Ramazan Bayramı Arifesi (Yarım Gün)' },
    { date: '2026-03-20', reason: 'Ramazan Bayramı 1. Gün' },
    { date: '2026-03-21', reason: 'Ramazan Bayramı 2. Gün' },
    { date: '2026-03-22', reason: 'Ramazan Bayramı 3. Gün' },
    { date: '2026-05-25', reason: 'Kurban Bayramı İdari Tatili' },
    { date: '2026-05-26', reason: 'Kurban Bayramı Arifesi' },
    { date: '2026-05-27', reason: 'Kurban Bayramı 1. Gün' },
    { date: '2026-05-28', reason: 'Kurban Bayramı 2. Gün' },
    { date: '2026-05-29', reason: 'Kurban Bayramı 3. Gün' },
    { date: '2026-05-30', reason: 'Kurban Bayramı 4. Gün' },
  ],
}

const OFFICIAL_HOLIDAY_REASON_CACHE = new Map<number, Map<string, string>>()

function resolveLocationTone(kind: LocationKind, name: string, site: string): LocationTone {
  if (kind === 'leave') {
    return 'sky'
  }
  if (kind === 'duty' || kind === 'postDuty') {
    return 'rose'
  }

  const siteToken = site.toLocaleLowerCase('tr')
  if (siteToken.includes('sancaktepe')) {
    return 'sand'
  }
  if (siteToken.includes('çekmeköy') || siteToken.includes('cekmekoy')) {
    return 'sage'
  }
  if (siteToken.includes('feriha')) {
    return 'amber'
  }

  const nameToken = name.toLocaleLowerCase('tr')
  if (
    nameToken.includes('izinli') ||
    nameToken.includes('rotasyon') ||
    nameToken.includes('dış anestezi') ||
    nameToken.includes('dis anestezi')
  ) {
    return 'sky'
  }

  return 'sand'
}

function withResolvedTone(location: WorkLocation): WorkLocation {
  return {
    ...location,
    tone: resolveLocationTone(location.kind, location.name, location.site),
  }
}

function renderLocationWeekdayFeature(location: WorkLocation, dayKey: string) {
  const feature = getLocationWeekdayFeature(location, dayKey)
  return feature ? <em className="location-weekday-feature"> / {feature}</em> : null
}

function getSiteDisplayRank(site: string): number {
  const index = SITE_DISPLAY_ORDER.indexOf(site)
  return index === -1 ? 99 : index
}

function normalizeOrderHistory(
  history: WorkLocation['orderHistory'],
): Array<{ from: string; value: number }> {
  if (!Array.isArray(history)) {
    return []
  }

  const shape = /^\d{4}-\d{2}-\d{2}$/
  const map = new Map<string, number>()
  history.forEach((entry) => {
    if (!entry || typeof entry !== 'object') {
      return
    }
    const from = typeof entry.from === 'string' ? entry.from : ''
    const value = Math.floor(Number(entry.value))
    if (!shape.test(from) || !Number.isFinite(value) || value < 1) {
      return
    }
    map.set(from, value)
  })

  return [...map.entries()]
    .map(([from, value]) => ({ from, value }))
    .sort((a, b) => a.from.localeCompare(b.from))
}

function getLocationOrderForDay(location: WorkLocation, dayKey: string): number {
  const history = normalizeOrderHistory(location.orderHistory)
  if (history.length) {
    const activeEntry = [...history].reverse().find((entry) => entry.from <= dayKey)
    if (activeEntry) {
      return activeEntry.value
    }
  }
  return Number.isFinite(location.order) && Number(location.order) > 0 ? Math.floor(Number(location.order)) : 1
}

function setLocationOrderFromDay(location: WorkLocation, fromDay: string, value: number): WorkLocation {
  const safeValue = Math.max(1, Math.floor(value))
  const nextHistory = normalizeOrderHistory([
    ...(location.orderHistory ?? []),
    {
      from: fromDay,
      value: safeValue,
    },
  ])

  return {
    ...location,
    order: safeValue,
    orderHistory: nextHistory,
  }
}

function isLocationActiveOnDay(location: WorkLocation, dayKey: string): boolean {
  const fromDay = location.activeFrom && hasIsoShape(location.activeFrom) ? location.activeFrom : '1900-01-01'
  const untilDay =
    location.activeUntil && hasIsoShape(location.activeUntil) ? location.activeUntil : null
  if (dayKey < fromDay) {
    return false
  }
  if (untilDay && dayKey >= untilDay) {
    return false
  }
  return true
}

function getLocationsForDay(state: PlannerState, dayKey: string): WorkLocation[] {
  return sortLocationsForState(
    state.locations.filter((location) => isLocationActiveOnDay(location, dayKey)),
    dayKey,
  )
}

function normalizeNormalLocationOrders(locations: WorkLocation[]): WorkLocation[] {
  const withIndex = locations.map((location, index) => ({ location, index }))
  const nextOrders = new Map<string, number>()

  SITE_DISPLAY_ORDER.forEach((siteName) => {
    const siteNormals = withIndex
      .filter(({ location }) => location.kind === 'normal' && location.site === siteName)
      .sort((a, b) => {
        const orderA = getLocationOrderForDay(a.location, '9999-12-31') || a.index + 1
        const orderB = getLocationOrderForDay(b.location, '9999-12-31') || b.index + 1
        return (
          orderA - orderB ||
          a.location.name.localeCompare(b.location.name, 'tr') ||
          a.index - b.index
        )
      })

    siteNormals.forEach(({ location }, position) => {
      nextOrders.set(location.id, position + 1)
    })
  })

  return locations.map((location) =>
    location.kind === 'normal'
      ? {
          ...location,
          order: nextOrders.get(location.id) ?? 1,
        }
      : location,
  )
}

function sortLocationsForState(locations: WorkLocation[], dayKey = toISODate(new Date())): WorkLocation[] {
  const kindRank: Record<LocationKind, number> = {
    normal: 0,
    leave: 1,
    duty: 2,
    postDuty: 3,
  }

  return [...locations].sort((a, b) => {
    const siteDelta = getSiteDisplayRank(a.site) - getSiteDisplayRank(b.site)
    if (siteDelta !== 0) {
      return siteDelta
    }

    if (a.kind === 'normal' && b.kind === 'normal') {
      return (
        getLocationOrderForDay(a, dayKey) - getLocationOrderForDay(b, dayKey) ||
        a.name.localeCompare(b.name, 'tr') ||
        a.id.localeCompare(b.id, 'tr')
      )
    }

    return (
      kindRank[a.kind] - kindRank[b.kind] ||
      a.name.localeCompare(b.name, 'tr') ||
      a.id.localeCompare(b.id, 'tr')
    )
  })
}

function normalizeAndSortLocations(locations: WorkLocation[]): WorkLocation[] {
  return sortLocationsForState(normalizeNormalLocationOrders(locations))
}

const DEFAULT_LOCATIONS: WorkLocation[] = normalizeAndSortLocations(([
  { id: 'sancak-ameliyathane-1', site: 'Sancaktepe', name: 'Ameliyathane 1', kind: 'normal', tone: 'sand' },
  { id: 'sancak-ameliyathane-2', site: 'Sancaktepe', name: 'Ameliyathane 2', kind: 'normal', tone: 'sand' },
  { id: 'sancak-ameliyathane-3', site: 'Sancaktepe', name: 'Ameliyathane 3', kind: 'normal', tone: 'sand' },
  { id: 'sancak-ameliyathane-4', site: 'Sancaktepe', name: 'Ameliyathane 4', kind: 'normal', tone: 'sand' },
  { id: 'sancak-ameliyathane-5', site: 'Sancaktepe', name: 'Ameliyathane 5', kind: 'normal', tone: 'sand' },
  { id: 'sancak-ameliyathane-6', site: 'Sancaktepe', name: 'Ameliyathane 6', kind: 'normal', tone: 'sand' },
  { id: 'sancak-ameliyathane-7', site: 'Sancaktepe', name: 'Ameliyathane 7', kind: 'normal', tone: 'sand' },
  { id: 'sancak-ameliyathane-8', site: 'Sancaktepe', name: 'Ameliyathane 8', kind: 'normal', tone: 'sand' },
  { id: 'sancak-ameliyathane-9', site: 'Sancaktepe', name: 'Ameliyathane 9', kind: 'normal', tone: 'sand' },
  { id: 'sancak-dis-anestezi', site: 'Sancaktepe', name: 'Dış Anestezi', kind: 'normal', tone: 'sand' },
  { id: 'sancak-ybu', site: 'Sancaktepe', name: 'Yoğun Bakım Ünitesi', kind: 'normal', tone: 'sand' },
  { id: 'sancak-poliklinik', site: 'Sancaktepe', name: 'Poliklinik', kind: 'normal', tone: 'sand' },

  { id: 'cekmekoy-ameliyathane', site: 'Çekmeköy', name: 'Ameliyathane', kind: 'normal', tone: 'sage' },
  { id: 'cekmekoy-ybu', site: 'Çekmeköy', name: 'Yoğun Bakım Ünitesi', kind: 'normal', tone: 'sage' },
  { id: 'cekmekoy-poliklinik', site: 'Çekmeköy', name: 'Poliklinik', kind: 'normal', tone: 'sage' },

  { id: 'feriha-oz-ameliyathane', site: 'Feriha Öz', name: 'Ameliyathane', kind: 'normal', tone: 'amber' },
  { id: 'feriha-oz-c1', site: 'Feriha Öz', name: 'C1 Yoğun Bakım Ünitesi', kind: 'normal', tone: 'amber' },
  { id: 'feriha-oz-c2', site: 'Feriha Öz', name: 'C2 Yoğun Bakım Ünitesi', kind: 'normal', tone: 'amber' },
  { id: 'feriha-oz-c3', site: 'Feriha Öz', name: 'C3 Yoğun Bakım Ünitesi', kind: 'normal', tone: 'amber' },
  { id: 'feriha-oz-c4', site: 'Feriha Öz', name: 'C4 Yoğun Bakım Ünitesi', kind: 'normal', tone: 'amber' },
  { id: 'feriha-oz-c5', site: 'Feriha Öz', name: 'C5 Yoğun Bakım Ünitesi', kind: 'normal', tone: 'amber' },
  { id: 'feriha-oz-c6', site: 'Feriha Öz', name: 'C6 Yoğun Bakım Ünitesi', kind: 'normal', tone: 'amber' },
  { id: 'feriha-oz-g1', site: 'Feriha Öz', name: 'G1 Yoğun Bakım Ünitesi', kind: 'normal', tone: 'amber' },
  { id: 'feriha-oz-g2', site: 'Feriha Öz', name: 'G2 Yoğun Bakım Ünitesi', kind: 'normal', tone: 'amber' },
  { id: 'feriha-oz-g3', site: 'Feriha Öz', name: 'G3 Yoğun Bakım Ünitesi', kind: 'normal', tone: 'amber' },
  { id: 'feriha-oz-poliklinik', site: 'Feriha Öz', name: 'Poliklinik', kind: 'normal', tone: 'amber' },
  { id: 'feriha-oz-dis-anestezi', site: 'Feriha Öz', name: 'Dış Anestezi', kind: 'normal', tone: 'amber' },

  { id: LEAVE_LOCATION_IDS.excuse, site: 'Diğer', name: 'Mazeret İzni', kind: 'leave', tone: 'sky' },
  { id: LEAVE_LOCATION_IDS.annual, site: 'Diğer', name: 'Yıllık İzin', kind: 'leave', tone: 'sky' },
  { id: LEAVE_LOCATION_IDS.rotation, site: 'Diğer', name: 'Rotasyon', kind: 'leave', tone: 'sky' },
  { id: 'nobet', site: 'Diğer', name: 'Nöbet', kind: 'duty', tone: 'rose' },
  { id: 'nobet-ertesi', site: 'Diğer', name: 'Nöbet Ertesi', kind: 'postDuty', tone: 'rose' },
] as WorkLocation[]).map(withResolvedTone))

const DEFAULT_ASSISTANTS = [
  'Hilal',
  'Aslınur',
  'Gamze',
  'Ersin',
  'Ezgi',
  'Kıymet',
  'İlker',
  'Rana',
  'Özge',
  'Seyhan',
  'Tuğana',
  'Bilal',
]

function toISODate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function fromISODate(isoDate: string): Date {
  const [year, month, day] = isoDate.split('-').map(Number)
  return new Date(year, (month ?? 1) - 1, day ?? 1)
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

function buildOfficialHolidayReasonMapForYear(year: number): Map<string, string> {
  const cached = OFFICIAL_HOLIDAY_REASON_CACHE.get(year)
  if (cached) {
    return cached
  }

  const fixedDates = FIXED_OFFICIAL_HOLIDAYS.map(({ mmdd, reason }) => [`${year}-${mmdd}`, reason] as const)
  const movableDates = (MOVABLE_OFFICIAL_HOLIDAYS_BY_YEAR[year] ?? []).map(({ date, reason }) => [date, reason] as const)
  const nextMap = new Map<string, string>([...fixedDates, ...movableDates])
  OFFICIAL_HOLIDAY_REASON_CACHE.set(year, nextMap)
  return nextMap
}

function getOfficialHolidayReason(dayKey: string): string | null {
  const year = Number(dayKey.slice(0, 4))
  if (Number.isNaN(year)) {
    return null
  }
  return buildOfficialHolidayReasonMapForYear(year).get(dayKey) ?? null
}

function isWeekend(date: Date): boolean {
  const day = date.getDay()
  return day === 0 || day === 6
}

function isOfficialHoliday(date: Date): boolean {
  const isoDate = toISODate(date)
  return getOfficialHolidayReason(isoDate) !== null
}

function isHalfDayHolidayReason(reason: string | null): boolean {
  if (!reason) {
    return false
  }
  return reason.toLocaleLowerCase('tr').includes('yarım gün')
}

function isHalfDayOfficialHoliday(date: Date): boolean {
  const reason = getOfficialHolidayReason(toISODate(date))
  return isHalfDayHolidayReason(reason)
}

function isFullOfficialHoliday(date: Date): boolean {
  if (!isOfficialHoliday(date)) {
    return false
  }
  return !isHalfDayOfficialHoliday(date)
}

function isFullNonWorkingDay(date: Date): boolean {
  return isWeekend(date) || isFullOfficialHoliday(date)
}

function isRoomAssignableDay(date: Date): boolean {
  return !isFullNonWorkingDay(date)
}

function startOfISOWeek(date: Date): Date {
  const current = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const day = current.getDay() === 0 ? 7 : current.getDay()
  current.setDate(current.getDate() - day + 1)
  return current
}

function uniqueSortedNames(names: string[]): string[] {
  return [...new Set(names.map((name) => name.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'tr'),
  )
}

function formatConnectionHashLabel(ipHash: string | null): string {
  return ipHash ? `Bağlantı ${ipHash.slice(0, 8).toLocaleUpperCase('tr')}` : '-'
}

function normalizeAssistantName(rawName: string): string {
  const normalizedSpace = rawName.trim().replace(/\s+/g, ' ')
  if (!normalizedSpace) {
    return ''
  }

  const capitalizeToken = (token: string): string => {
    const lower = token.toLocaleLowerCase('tr')
    if (!lower) {
      return ''
    }
    const [first, ...rest] = [...lower]
    return `${first.toLocaleUpperCase('tr')}${rest.join('')}`
  }

  const separators = /([-'’])/g
  return normalizedSpace
    .split(' ')
    .map((word) =>
      word
        .split(separators)
        .map((piece) =>
          piece === '-' || piece === "'" || piece === '’' ? piece : capitalizeToken(piece),
        )
        .join(''),
    )
    .join(' ')
}

function buildAssistantAccounts(assistants: string[]): AssistantAccount[] {
  const specialistLoginName = SPECIALIST_LOGIN_NAME.toLocaleLowerCase('tr')
  return uniqueSortedNames(assistants)
    .filter((assistantName) => {
      const normalizedName = assistantName.toLocaleLowerCase('tr')
      return normalizedName !== specialistLoginName
    })
    .map((assistantName) => ({
      assistantName,
      username: assistantName.toLocaleLowerCase('tr'),
    }))
}

function shuffledCopy<T>(items: T[]): T[] {
  const shuffled = [...items]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1))
    ;[shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]]
  }
  return shuffled
}

function hashString(value: string): number {
  let hash = 2166136261
  for (const char of value) {
    hash ^= char.codePointAt(0) ?? 0
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash)
}

function getCurrentMaxSeniorityLevel(assistants: string[], ranks: AssistantRanks): number {
  const fromRanks = assistants.reduce((maxLevel, assistant) => {
    const level = Math.floor(Number(ranks[assistant] ?? 0))
    if (!Number.isFinite(level) || level < 1) {
      return maxLevel
    }
    return Math.max(maxLevel, level)
  }, 0)
  return Math.max(BASE_SENIORITY_LEVEL_COUNT, fromRanks)
}

function buildSeniorityLevels(
  assistants: string[],
  ranks: AssistantRanks,
  includeNextLevel = false,
): SeniorityLevel[] {
  const maxLevel = getCurrentMaxSeniorityLevel(assistants, ranks) + (includeNextLevel ? 1 : 0)
  return Array.from({ length: Math.max(1, maxLevel) }, (_, index) => index + 1)
}

function toSafeSeniorityLevel(value: number, fallback = 1): SeniorityLevel {
  const normalized = Math.floor(Number(value))
  if (!Number.isFinite(normalized) || normalized < 1) {
    return Math.max(1, Math.floor(fallback))
  }
  return normalized
}

function buildRandomAssistantRanks(assistants: string[]): AssistantRanks {
  if (!assistants.length) {
    return {}
  }

  const shuffled = [...assistants].sort((a, b) => {
    const hashDiff = hashString(a) - hashString(b)
    if (hashDiff !== 0) {
      return hashDiff
    }
    return a.localeCompare(b, 'tr')
  })
  const baseLevels = Array.from({ length: BASE_SENIORITY_LEVEL_COUNT }, (_, index) => index + 1)

  return Object.fromEntries(
    shuffled.map((assistant, index) => [assistant, baseLevels[index % baseLevels.length]]),
  ) as AssistantRanks
}

function normalizeAssistantRanks(raw: unknown, assistants: string[]): AssistantRanks {
  const parsedRanks: Partial<Record<string, SeniorityLevel>> = {}
  if (raw && typeof raw === 'object') {
    Object.entries(raw as Record<string, unknown>).forEach(([assistant, level]) => {
      const numeric = Number(level)
      if (Number.isFinite(numeric) && numeric >= 1) {
        parsedRanks[assistant] = toSafeSeniorityLevel(numeric)
      }
    })
  }

  const missingAssistants = assistants.filter((assistant) => !parsedRanks[assistant])
  const randomForMissing = buildRandomAssistantRanks(missingAssistants)

  const merged: AssistantRanks = Object.fromEntries(
    assistants.map((assistant) => [
      assistant,
      toSafeSeniorityLevel(parsedRanks[assistant] ?? randomForMissing[assistant] ?? 1),
    ]),
  ) as AssistantRanks

  return retainAssistantRanks(assistants, merged)
}

function normalizeDutySite(rawSite: string): DutySite | null {
  const token = rawSite.trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ')
  if (token === 'sancaktepe' || token === 'sancak') {
    return 'Sancaktepe'
  }
  if (token === 'feriha öz' || token === 'feriha oz' || token === 'feriha') {
    return 'Feriha Öz'
  }
  if (token === 'çekmeköy' || token === 'cekmekoy' || token === 'çekmekoy') {
    return 'Çekmeköy'
  }
  return null
}

function normalizeLooseToken(value: string): string {
  return normalizeTrToken(value)
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function resolveAssistantNameFromLooseToken(
  rawName: string,
  assistants: string[],
): { name: string | null; reason?: string } {
  const normalizedName = normalizeAssistantName(rawName)
  if (assistants.includes(normalizedName)) {
    return { name: normalizedName }
  }

  const looseName = normalizeLooseToken(rawName)
  if (!looseName) {
    return { name: null, reason: 'Asistan adı boş.' }
  }

  const matches = assistants.filter((assistant) => normalizeLooseToken(assistant) === looseName)
  if (matches.length === 1) {
    return { name: matches[0] }
  }
  if (matches.length > 1) {
    return { name: null, reason: `Asistan adı birden fazla kişiyle eşleşti (${matches.join(', ')}).` }
  }

  return { name: null, reason: `Asistan listesinde "${rawName}" bulunamadı.` }
}

function normalizeSpecialistDutySite(rawSite: string): SpecialistDutySite | null {
  const token = normalizeLooseToken(rawSite).replace(/\s+/g, '')
  if (!token) {
    return null
  }

  if (token === 'sancaktepe' || token === 'sancak') {
    return 'Sancaktepe'
  }
  if (token === 'cekmekoy' || token === 'cekmekoyhastanesi') {
    return 'Çekmeköy'
  }

  const isFeriha = token.includes('feriha') || token.startsWith('c') || token.startsWith('g')
  if (!isFeriha) {
    return null
  }

  if (/(c123|c1-2-3|c1_2_3|c1\/2\/3|c12?3)/.test(token)) {
    return 'Feriha C123'
  }
  if (/(c456|c4-5-6|c4_5_6|c4\/5\/6|c45?6)/.test(token)) {
    return 'Feriha C456'
  }
  if (/(g123|g1-2-3|g1_2_3|g1\/2\/3|g12?3)/.test(token)) {
    return 'Feriha G123'
  }

  return null
}

function sortSpecialistDutyAssignments(
  assignments: SpecialistDutyAssignment[],
): SpecialistDutyAssignment[] {
  return [...assignments].sort(
    (left, right) =>
      (SPECIALIST_DUTY_SITE_ORDER.get(left.site) ?? 99) -
        (SPECIALIST_DUTY_SITE_ORDER.get(right.site) ?? 99) ||
      left.name.localeCompare(right.name, 'tr'),
  )
}

function uniqueSpecialistDutyAssignments(
  assignments: SpecialistDutyAssignment[],
): SpecialistDutyAssignment[] {
  const uniqueMap = new Map<string, SpecialistDutyAssignment>()

  assignments.forEach((assignment) => {
    const name = assignment.name.trim()
    if (!name) {
      return
    }
    const key = `${name}::${assignment.site}`
    if (uniqueMap.has(key)) {
      return
    }
    uniqueMap.set(key, { name, site: assignment.site })
  })

  return sortSpecialistDutyAssignments([...uniqueMap.values()])
}

function mapSpecialistDutySiteToDutySite(site: SpecialistDutySite): DutySite {
  if (site === 'Sancaktepe') {
    return 'Sancaktepe'
  }
  if (site === 'Çekmeköy') {
    return 'Çekmeköy'
  }
  return 'Feriha Öz'
}

function formatSpecialistDutyLabel(entry: SpecialistDutyAssignment): string {
  if (entry.site === 'Sancaktepe' || entry.site === 'Çekmeköy') {
    return `Uzm: ${entry.name}`
  }
  return `Uzm: ${entry.name} (${SPECIALIST_DUTY_SITE_LABELS[entry.site]})`
}

function slugifyLocationName(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase('tr')
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ü/g, 'u')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function buildUniqueLocationId(
  site: DutySite,
  locationName: string,
  existingLocations: WorkLocation[],
): string {
  const sitePrefix = LOCATION_SITE_ID_PREFIX[site]
  const locationToken = slugifyLocationName(locationName) || 'alan'
  const baseId = `${sitePrefix}-${locationToken}`
  const takenIds = new Set(existingLocations.map((location) => location.id))
  if (!takenIds.has(baseId)) {
    return baseId
  }

  let serial = 2
  while (takenIds.has(`${baseId}-${serial}`)) {
    serial += 1
  }
  return `${baseId}-${serial}`
}

function compareAssistantNamesByRank(
  leftName: string,
  rightName: string,
  assistantRanks?: AssistantRanks,
): number {
  const leftRankRaw = Number(assistantRanks?.[leftName])
  const rightRankRaw = Number(assistantRanks?.[rightName])
  const leftRank = Number.isFinite(leftRankRaw) && leftRankRaw >= 1 ? Math.floor(leftRankRaw) : 999
  const rightRank = Number.isFinite(rightRankRaw) && rightRankRaw >= 1 ? Math.floor(rightRankRaw) : 999

  return leftRank - rightRank || leftName.localeCompare(rightName, 'tr')
}

function sortAssistantNamesByRank(
  assistantNames: string[],
  assistantRanks?: AssistantRanks,
): string[] {
  return [...assistantNames].sort((left, right) =>
    compareAssistantNamesByRank(left, right, assistantRanks),
  )
}

function sortDutyAssignments(
  assignments: DutyAssignment[],
  assistantRanks?: AssistantRanks,
): DutyAssignment[] {
  return [...assignments].sort(
    (a, b) =>
      (DUTY_SITE_ORDER.get(a.site) ?? 99) - (DUTY_SITE_ORDER.get(b.site) ?? 99) ||
      compareAssistantNamesByRank(a.name, b.name, assistantRanks),
  )
}

function uniqueDutyAssignments(assignments: DutyAssignment[]): DutyAssignment[] {
  const byName = new Map<string, DutyAssignment>()
  assignments.forEach((assignment) => {
    const key = assignment.name.trim()
    if (!key) {
      return
    }
    if (!byName.has(key)) {
      byName.set(key, { name: key, site: assignment.site })
    }
  })
  return sortDutyAssignments([...byName.values()])
}

function dutyAssignmentsToNames(assignments: DutyAssignment[]): string[] {
  return uniqueSortedNames(assignments.map((assignment) => assignment.name))
}

function dutySiteClassName(site: DutySite): string {
  if (site === 'Sancaktepe') {
    return 'sancaktepe'
  }
  if (site === 'Feriha Öz') {
    return 'feriha-oz'
  }
  return 'cekmekoy'
}

function normalizeTrToken(value: string): string {
  return value
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ç/g, 'c')
}

function getSpecialistsForLocation(state: PlannerState, dayKey: string, locationId: string): string[] {
  return sortAssistantNamesByRank(
    uniqueSortedNames(state.specialistWorkAssignments[dayKey]?.[locationId] ?? []),
    undefined,
  )
}

function formatSpecialistWorkLabel(names: string[]): string | null {
  return names.length ? `Uzm: ${names.join(', ')}` : null
}

function isRotatorEligibleLocation(location: WorkLocation): boolean {
  return location.kind === 'normal' && ROTATOR_LOCATION_IDS.has(location.id)
}

function sortRotatorNames(names: string[]): string[] {
  return uniqueSortedNames(names).sort((left, right) => {
    if (left === GENERIC_DAY_ROTATOR_LABEL && right !== GENERIC_DAY_ROTATOR_LABEL) {
      return 1
    }
    if (right === GENERIC_DAY_ROTATOR_LABEL && left !== GENERIC_DAY_ROTATOR_LABEL) {
      return -1
    }
    return left.localeCompare(right, 'tr')
  })
}

function getRotatorRosterForDay(state: PlannerState, dayKey: string): string[] {
  return sortRotatorNames(state.rotatorRoster[dayKey] ?? [])
}

function getRotatorsForLocation(state: PlannerState, dayKey: string, location: WorkLocation): string[] {
  if (!isRotatorEligibleLocation(location) || !isLocationActiveOnDay(location, dayKey)) {
    return []
  }
  return sortRotatorNames(state.rotatorAssignments[dayKey]?.[location.id] ?? [])
}

function formatRotatorLabel(name: string): string {
  return name === GENERIC_DAY_ROTATOR_LABEL ? name : `Rot: ${name}`
}

function getWeeklyExportUnitLabel(location: WorkLocation): string {
  const name = location.name.trim()
  const normalizedName = normalizeTrToken(name)

  if (location.kind === 'leave') {
    if (location.id === LEAVE_LOCATION_IDS.rotation || normalizedName.includes('rotasyon')) {
      return 'ROT'
    }
    if (location.id === LEAVE_LOCATION_IDS.annual || normalizedName.includes('yillik')) {
      return 'YILLIK'
    }
    return 'İZİNLİ'
  }

  if (location.site === 'Sancaktepe') {
    const sancakRoomMatch = name.match(/ameliyathane\s*(\d+)/iu)
    if (sancakRoomMatch) {
      return sancakRoomMatch[1]
    }
  }

  const unitCodeMatch = name.match(/^(C\d+|G\d+)/iu)
  if (unitCodeMatch) {
    return unitCodeMatch[1].toLocaleUpperCase('tr')
  }

  if (normalizedName.includes('ameliyathane')) {
    return 'AML'
  }
  if (normalizedName.includes('yogun bakim')) {
    return 'YBU'
  }
  if (normalizedName.includes('poliklinik')) {
    return 'POL'
  }
  if (normalizedName.includes('dis anestezi')) {
    return 'DIŞ'
  }

  return name
}

function buildWeek(weekStartISO: string): DayInfo[] {
  const start = startOfISOWeek(fromISODate(weekStartISO))
  return Array.from({ length: 7 }, (_, index) => addDays(start, index))
    .map((day) => ({
      key: toISODate(day),
      label: day.toLocaleDateString('tr-TR', {
        day: '2-digit',
        month: '2-digit',
        weekday: 'long',
      }),
      shortLabel: day.toLocaleDateString('tr-TR', {
        day: '2-digit',
        month: '2-digit',
      }),
    }))
}

function weekStartFromDayKey(dayKey: string): string {
  return toISODate(startOfISOWeek(fromISODate(dayKey)))
}

function formatDayMonthLabel(isoDate: string): string {
  return fromISODate(isoDate).toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
  })
}

function formatWeekSelectLabel(weekStartISO: string): string {
  const days = buildWeek(weekStartISO)
  const firstDay = days[0]?.key ?? weekStartISO
  const lastDay = days[6]?.key ?? weekStartISO
  const firstYear = fromISODate(firstDay).getFullYear()
  const lastYear = fromISODate(lastDay).getFullYear()
  const yearLabel = firstYear === lastYear ? String(firstYear) : `${firstYear}/${lastYear}`
  return `${formatDayMonthLabel(firstDay)} - ${formatDayMonthLabel(lastDay)} ${yearLabel}`
}

function getDayTypeLabel(dayKey: string): string | null {
  const date = fromISODate(dayKey)
  const weekend = isWeekend(date)
  const officialHoliday = isOfficialHoliday(date)
  const halfDayHoliday = isHalfDayOfficialHoliday(date)
  const fullHoliday = officialHoliday && !halfDayHoliday

  if (weekend && fullHoliday) {
    return 'Hafta sonu ve resmi tatil'
  }
  if (fullHoliday) {
    return 'Resmi tatil'
  }
  if (weekend) {
    return 'Hafta sonu'
  }
  if (halfDayHoliday) {
    return 'Yarım gün resmi tatil (4 saat mesai)'
  }
  return null
}

function getAssignmentsForLocation(
  state: PlannerState,
  dayKey: string,
  location: WorkLocation,
): string[] {
  if (!isLocationActiveOnDay(location, dayKey)) {
    return []
  }

  const dayDate = fromISODate(dayKey)
  if ((location.kind === 'normal' || location.kind === 'leave') && !isRoomAssignableDay(dayDate)) {
    return []
  }

  if (location.kind === 'duty') {
    return dutyAssignmentsToNames(state.dutyRoster[dayKey] ?? [])
  }
  if (location.kind === 'postDuty') {
    const previousDay = toISODate(addDays(fromISODate(dayKey), -1))
    return dutyAssignmentsToNames(state.dutyRoster[previousDay] ?? [])
  }
  return state.manualAssignments[dayKey]?.[location.id] ?? []
}

function createSampleDuty(weekStartISO: string): DutyRoster {
  const monday = fromISODate(weekStartISO)
  const tuesday = toISODate(addDays(monday, 1))
  const thursday = toISODate(addDays(monday, 3))

  return {
    [tuesday]: [
      { name: 'Hilal', site: 'Sancaktepe' },
      { name: 'Tuğana', site: 'Feriha Öz' },
    ],
    [thursday]: [
      { name: 'Gamze', site: 'Çekmeköy' },
      { name: 'Bilal', site: 'Sancaktepe' },
    ],
  }
}

function createDefaultLocationOwners(
  locations: WorkLocation[],
  assistants: string[],
): LocationOwners {
  const normalLocations = locations.filter((location) => location.kind === 'normal')
  if (!assistants.length) {
    return {}
  }

  return Object.fromEntries(
    normalLocations.map((location, index) => [location.id, [assistants[index % assistants.length]]]),
  )
}

function isValidMonthISO(value: string): boolean {
  const match = value.match(/^(\d{4})-(\d{2})$/)
  if (!match) {
    return false
  }
  const month = Number(match[2])
  return month >= 1 && month <= 12
}

function parseMonthISO(monthISO: string): { year: number; monthIndex: number } | null {
  const match = monthISO.match(/^(\d{4})-(\d{2})$/)
  if (!match) {
    return null
  }
  const year = Number(match[1])
  const monthIndex = Number(match[2]) - 1
  if (Number.isNaN(year) || Number.isNaN(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    return null
  }
  return { year, monthIndex }
}

function shiftMonthISO(monthISO: string, delta: number): string {
  const parsed = parseMonthISO(monthISO)
  if (!parsed) {
    return monthISO
  }
  const shifted = new Date(parsed.year, parsed.monthIndex + delta, 1)
  return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, '0')}`
}

function monthFromDayKey(dayKey: string): string {
  return dayKey.slice(0, 7)
}

function normalizeLocationOwnersByScope(
  rawOwners: Record<string, unknown>,
  locations: WorkLocation[],
  assistants: string[],
  fallbackOwners?: LocationOwners,
  fillMissingWithDefault = true,
): LocationOwners {
  const normalLocations = locations.filter((location) => location.kind === 'normal')

  return Object.fromEntries(
    normalLocations.map((location, index) => {
      const rawValue = rawOwners[location.id]
      const normalizedOwners = Array.isArray(rawValue)
        ? uniqueSortedNames(rawValue.filter((item): item is string => typeof item === 'string'))
        : typeof rawValue === 'string'
          ? uniqueSortedNames([rawValue])
          : []
      const filteredOwners = normalizedOwners.filter((owner) => assistants.includes(owner))
      if (filteredOwners.length) {
        return [location.id, filteredOwners]
      }

      const fallback = uniqueSortedNames((fallbackOwners?.[location.id] ?? []).filter((owner) => assistants.includes(owner)))
      if (fallback.length) {
        return [location.id, fallback]
      }

      if (!fillMissingWithDefault) {
        return [location.id, []]
      }

      const defaultOwner = assistants[index % (assistants.length || 1)]
      return [location.id, defaultOwner ? [defaultOwner] : []]
    }),
  )
}

function getLocationOwnersForMonth(state: PlannerState, monthISO: string): LocationOwners {
  return state.locationOwnersByMonth[monthISO] ?? {}
}

function getLocationOwnersForDay(state: PlannerState, dayKey: string): LocationOwners {
  return getLocationOwnersForMonth(state, monthFromDayKey(dayKey))
}

function getPostDutyPoolForMonth(state: PlannerState, monthISO: string): string[] {
  return uniqueSortedNames(
    (state.postDutyPoolByMonth[monthISO] ?? []).filter((name) => state.assistants.includes(name)),
  )
}

function getPostDutyPoolForDay(state: PlannerState, dayKey: string): string[] {
  return getPostDutyPoolForMonth(state, monthFromDayKey(dayKey))
}

function cloneOwnersForNormalLocations(
  owners: LocationOwners,
  locations: WorkLocation[],
  assistants: string[],
): LocationOwners {
  return Object.fromEntries(
    locations
      .filter((location) => location.kind === 'normal')
      .map((location) => [
        location.id,
        uniqueSortedNames((owners[location.id] ?? []).filter((owner) => assistants.includes(owner))),
      ]),
  )
}

function findClosestOwnersMonth(monthMap: LocationOwnersByMonth, monthISO: string): string | null {
  const months = Object.keys(monthMap).filter(isValidMonthISO).sort()
  if (!months.length) {
    return null
  }
  const previousOrEqual = [...months].reverse().find((month) => month <= monthISO)
  return previousOrEqual ?? months[months.length - 1]
}

function createSampleManual(
  weekStartISO: string,
  locations: WorkLocation[],
  locationOwners: Record<string, string[]>,
): ManualAssignments {
  const monday = fromISODate(weekStartISO)
  const mondayKey = toISODate(monday)
  const tuesdayKey = toISODate(addDays(monday, 1))
  const normalLocations = locations.filter((location) => location.kind === 'normal')

  const mondayAssignments: Record<string, string[]> = {}
  const tuesdayAssignments: Record<string, string[]> = {}

  normalLocations.slice(0, 4).forEach((location) => {
    const owner = locationOwners[location.id]?.[0]
    if (owner) {
      mondayAssignments[location.id] = [owner]
    }
  })

  normalLocations.slice(4, 8).forEach((location) => {
    const owner = locationOwners[location.id]?.[0]
    if (owner) {
      tuesdayAssignments[location.id] = [owner]
    }
  })

  return {
    [mondayKey]: mondayAssignments,
    [tuesdayKey]: tuesdayAssignments,
  }
}

function hasIsoShape(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
}

function normalizeDateToken(raw: string): string | null {
  const value = raw.trim()

  if (hasIsoShape(value)) {
    const parsed = fromISODate(value)
    return toISODate(parsed) === value ? value : null
  }

  const trMatch = value.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/)
  if (!trMatch) {
    return null
  }

  const day = Number(trMatch[1])
  const month = Number(trMatch[2])
  const year = Number(trMatch[3])
  const parsed = new Date(year, month - 1, day)
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null
  }

  return toISODate(parsed)
}

function listMonthDays(monthISO: string): string[] {
  const match = monthISO.match(/^(\d{4})-(\d{2})$/)
  if (!match) {
    return []
  }

  const year = Number(match[1])
  const monthIndex = Number(match[2]) - 1
  if (Number.isNaN(year) || Number.isNaN(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    return []
  }

  const first = new Date(year, monthIndex, 1)
  const last = new Date(year, monthIndex + 1, 0)
  const days: string[] = []

  for (let cursor = new Date(first); cursor <= last; cursor = addDays(cursor, 1)) {
    days.push(toISODate(cursor))
  }
  return days
}

function buildMonthCalendarGrid(monthISO: string): CalendarCellInfo[][] {
  const monthDays = listMonthDays(monthISO)
  if (!monthDays.length) {
    return []
  }

  const firstDay = fromISODate(monthDays[0])
  const lastDay = fromISODate(monthDays[monthDays.length - 1])
  const gridStart = startOfISOWeek(firstDay)
  const gridEnd = addDays(startOfISOWeek(lastDay), 6)
  const gridDays: CalendarCellInfo[] = []

  for (let cursor = new Date(gridStart); cursor <= gridEnd; cursor = addDays(cursor, 1)) {
    const dayKey = toISODate(cursor)
    gridDays.push({
      key: dayKey,
      inMonth: dayKey.startsWith(`${monthISO}-`),
      weekend: isWeekend(cursor),
      officialHoliday: isOfficialHoliday(cursor),
    })
  }

  const weeks: CalendarCellInfo[][] = []
  for (let index = 0; index < gridDays.length; index += 7) {
    weeks.push(gridDays.slice(index, index + 7))
  }

  return weeks
}

function buildDutyTableModel(
  dutyRoster: DutyRoster,
  specialistDutyRoster: SpecialistDutyRoster,
  monthISO: string,
  assistantRanks?: AssistantRanks,
): DutyTableModel {
  const rows: DutyTableRow[] = listMonthDays(monthISO).map((dayKey) => {
    const entries = sortDutyAssignments(dutyRoster[dayKey] ?? [], assistantRanks)
    const specialistEntries = sortSpecialistDutyAssignments(specialistDutyRoster[dayKey] ?? [])
    const bySite: Record<DutySite, DutyCellEntry[]> = {
      Sancaktepe: [],
      'Feriha Öz': [],
      Çekmeköy: [],
    }
    entries.forEach((entry) => {
      bySite[entry.site].push({
        label: entry.name,
        kind: 'assistant',
      })
    })
    specialistEntries.forEach((entry) => {
      const site = mapSpecialistDutySiteToDutySite(entry.site)
      bySite[site].push({
        label: formatSpecialistDutyLabel(entry),
        kind: 'specialist',
      })
    })

    return {
      dayKey,
      bySite,
      weekend: isWeekend(fromISODate(dayKey)),
      holidayReason: getOfficialHolidayReason(dayKey),
    }
  })

  return { rows }
}

function formatMonthSelectLabel(monthISO: string, selectedYear?: number): string {
  const match = monthISO.match(/^(\d{4})-(\d{2})$/)
  if (!match) {
    return monthISO
  }

  const year = Number(match[1])
  const month = Number(match[2])
  if (Number.isNaN(year) || Number.isNaN(month) || month < 1 || month > 12) {
    return monthISO
  }

  const monthName = new Date(year, month - 1, 1).toLocaleDateString('tr-TR', { month: 'long' })
  if (selectedYear && year !== selectedYear) {
    return `${monthName} ${year}`
  }
  return monthName
}

function resolvePlannerStatusSuffix(
  rawRest: string,
): { locationId: string; locationLabel: string; rawName: string } | null {
  const normalizedRest = normalizeLooseToken(rawRest)
  const suffixes = [
    { token: 'mazeret izni', locationId: LEAVE_LOCATION_IDS.excuse, locationLabel: 'Mazeret İzni' },
    { token: 'mazeret', locationId: LEAVE_LOCATION_IDS.excuse, locationLabel: 'Mazeret İzni' },
    { token: 'yillik izin', locationId: LEAVE_LOCATION_IDS.annual, locationLabel: 'Yıllık İzin' },
    { token: 'yillik', locationId: LEAVE_LOCATION_IDS.annual, locationLabel: 'Yıllık İzin' },
    { token: 'rotasyon', locationId: LEAVE_LOCATION_IDS.rotation, locationLabel: 'Rotasyon' },
    { token: 'rot', locationId: LEAVE_LOCATION_IDS.rotation, locationLabel: 'Rotasyon' },
  ]

  const suffix = suffixes.find(
    (item) => normalizedRest === item.token || normalizedRest.endsWith(` ${item.token}`),
  )
  if (!suffix) {
    return null
  }

  const rawNameToken = normalizedRest.slice(0, normalizedRest.length - suffix.token.length).trim()
  return {
    locationId: suffix.locationId,
    locationLabel: suffix.locationLabel,
    rawName: rawNameToken,
  }
}

function cloneRotatorDayAssignments(assignments?: RotatorDayAssignments): RotatorDayAssignments {
  if (!assignments) {
    return {}
  }
  return Object.fromEntries(
    Object.entries(assignments).map(([locationId, names]) => [locationId, sortRotatorNames(names)]),
  )
}

function sanitizeManualAssignments(
  manualAssignments: ManualAssignments,
  dutyRoster: DutyRoster,
  locations: WorkLocation[],
): { manualAssignments: ManualAssignments; removedCount: number } {
  const locationMap = new Map(locations.map((location) => [location.id, location]))
  const next: ManualAssignments = {}
  let removedCount = 0

  Object.entries(manualAssignments).forEach(([dayKey, locationAssignments]) => {
    const prevDay = toISODate(addDays(fromISODate(dayKey), -1))
    const workingDay = isRoomAssignableDay(fromISODate(dayKey))
    const blockedForNormal = new Set([...dutyAssignmentsToNames(dutyRoster[prevDay] ?? [])])

    const normalizedLocationAssignments: Record<string, string[]> = {}

    Object.entries(locationAssignments).forEach(([locationId, names]) => {
      const location = locationMap.get(locationId)
      if (!location) {
        return
      }

      const normalizedNames = uniqueSortedNames(names)
      if (location.kind === 'normal') {
        if (!workingDay) {
          removedCount += normalizedNames.length
          normalizedLocationAssignments[locationId] = []
          return
        }
        const filtered = normalizedNames.filter((name) => !blockedForNormal.has(name))
        removedCount += normalizedNames.length - filtered.length
        normalizedLocationAssignments[locationId] = filtered
        return
      }

      if (location.kind === 'leave' && !workingDay) {
        removedCount += normalizedNames.length
        normalizedLocationAssignments[locationId] = []
        return
      }

      normalizedLocationAssignments[locationId] = normalizedNames
    })

    next[dayKey] = normalizedLocationAssignments
  })

  return { manualAssignments: next, removedCount }
}

function sanitizeSpecialistWorkAssignments(
  specialistWorkAssignments: unknown,
  locations: WorkLocation[],
): SpecialistWorkAssignments {
  if (!specialistWorkAssignments || typeof specialistWorkAssignments !== 'object') {
    return {}
  }

  const normalLocationIds = new Set(
    locations.filter((location) => location.kind === 'normal').map((location) => location.id),
  )

  return Object.fromEntries(
    Object.entries(specialistWorkAssignments as Record<string, unknown>)
      .filter(([dayKey, dayMap]) => hasIsoShape(dayKey) && dayMap && typeof dayMap === 'object')
      .map(([dayKey, dayMap]) => {
        const normalizedDayMap = Object.fromEntries(
          Object.entries(dayMap as Record<string, unknown>)
            .filter(([locationId, names]) => normalLocationIds.has(locationId) && Array.isArray(names))
            .map(([locationId, names]) => [
              locationId,
              uniqueSortedNames(
                (names as unknown[])
                  .filter((name): name is string => typeof name === 'string')
                  .map((name) => normalizeAssistantName(name))
                  .filter(Boolean),
              ),
            ]),
        )

        return [dayKey, normalizedDayMap]
      }),
  )
}

function sanitizeSpecialistDutyRoster(raw: unknown): SpecialistDutyRoster {
  if (!raw || typeof raw !== 'object') {
    return {}
  }

  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .filter(([dayKey, entries]) => hasIsoShape(dayKey) && Array.isArray(entries))
      .map(([dayKey, entries]) => {
        const normalizedEntries = (entries as unknown[])
          .map((entry) => {
            if (typeof entry !== 'object' || entry === null) {
              return null
            }

            const name = normalizeAssistantName(String((entry as { name?: unknown }).name ?? ''))
            const site = normalizeSpecialistDutySite(String((entry as { site?: unknown }).site ?? ''))
            if (!name || !site) {
              return null
            }
            return { name, site }
          })
          .filter((entry): entry is SpecialistDutyAssignment => Boolean(entry))

        return [dayKey, uniqueSpecialistDutyAssignments(normalizedEntries)]
      }),
  )
}

function sanitizeRotatorRoster(raw: unknown): RotatorRoster {
  if (!raw || typeof raw !== 'object') {
    return {}
  }

  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .filter(([dayKey, names]) => hasIsoShape(dayKey) && Array.isArray(names))
      .map(([dayKey, names]) => [
        dayKey,
        sortRotatorNames(
          (names as unknown[])
            .filter((name): name is string => typeof name === 'string')
            .map((name) => normalizeAssistantName(name))
            .filter(Boolean)
            .filter((name) => name !== GENERIC_DAY_ROTATOR_LABEL),
        ),
      ]),
  )
}

function sanitizeRotatorAssignments(raw: unknown, locations: WorkLocation[]): RotatorAssignments {
  if (!raw || typeof raw !== 'object') {
    return {}
  }

  const eligibleLocationIds = new Set(
    locations.filter(isRotatorEligibleLocation).map((location) => location.id),
  )

  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .filter(([dayKey, dayMap]) => hasIsoShape(dayKey) && dayMap && typeof dayMap === 'object')
      .map(([dayKey, dayMap]) => {
        const normalizedDayMap = Object.fromEntries(
          Object.entries(dayMap as Record<string, unknown>)
            .filter(([locationId, names]) => eligibleLocationIds.has(locationId) && Array.isArray(names))
            .map(([locationId, names]) => [
              locationId,
              sortRotatorNames(
                (names as unknown[])
                  .filter((name): name is string => typeof name === 'string')
                  .map((name) =>
                    name.trim() === GENERIC_DAY_ROTATOR_LABEL
                      ? GENERIC_DAY_ROTATOR_LABEL
                      : normalizeAssistantName(name),
                  )
                  .filter(Boolean),
              ),
            ]),
        )

        return [dayKey, normalizedDayMap]
      }),
  )
}

function removeNameFromManual(
  manualAssignments: ManualAssignments,
  nameToRemove: string,
): ManualAssignments {
  return Object.fromEntries(
    Object.entries(manualAssignments).map(([day, assignments]) => {
      const nextLocations = Object.fromEntries(
        Object.entries(assignments).map(([locationId, names]) => [
          locationId,
          names.filter((name) => name !== nameToRemove),
        ]),
      )
      return [day, nextLocations]
    }),
  )
}

function removeNameFromDuty(dutyRoster: DutyRoster, nameToRemove: string): DutyRoster {
  return Object.fromEntries(
    Object.entries(dutyRoster).map(([day, entries]) => [
      day,
      entries.filter((entry) => entry.name !== nameToRemove),
    ]),
  )
}

function cloneDayLocationAssignments(
  assignments: Record<string, string[]> | undefined,
): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(assignments ?? {}).map(([locationId, names]) => [
      locationId,
      uniqueSortedNames(names),
    ]),
  )
}

function remapLegacyLeaveAssignments(manualAssignments: ManualAssignments): ManualAssignments {
  return Object.fromEntries(
    Object.entries(manualAssignments).map(([dayKey, assignments]) => {
      const nextAssignments: Record<string, string[]> = {}

      Object.entries(assignments).forEach(([locationId, names]) => {
        const normalized = uniqueSortedNames(names)
        if (!normalized.length) {
          return
        }

        const targetId = locationId === LEGACY_LEAVE_LOCATION_ID ? LEAVE_LOCATION_IDS.excuse : locationId
        const merged = uniqueSortedNames([...(nextAssignments[targetId] ?? []), ...normalized])
        nextAssignments[targetId] = merged
      })

      return [dayKey, nextAssignments]
    }),
  )
}

function ensureCoreLocations(locations: WorkLocation[]): WorkLocation[] {
  const hasDuty = locations.some((location) => location.kind === 'duty')
  const hasPostDuty = locations.some((location) => location.kind === 'postDuty')
  const cleaned = locations.filter(
    (location) =>
      !(
        location.kind === 'leave' &&
        (location.id === LEGACY_LEAVE_LOCATION_ID ||
          location.name.trim().toLocaleLowerCase('tr') === 'izinli')
      ),
  )
  const hasExcuseLeave = cleaned.some(
    (location) =>
      location.kind === 'leave' &&
      (location.id === LEAVE_LOCATION_IDS.excuse ||
        location.name.trim().toLocaleLowerCase('tr').includes('mazeret')),
  )
  const hasAnnualLeave = cleaned.some(
    (location) =>
      location.kind === 'leave' &&
      (location.id === LEAVE_LOCATION_IDS.annual ||
        location.name
          .trim()
          .toLocaleLowerCase('tr')
          .replace(/ı/g, 'i')
          .includes('yillik')),
  )
  const hasRotation = cleaned.some(
    (location) =>
      location.kind === 'leave' &&
      (location.id === LEAVE_LOCATION_IDS.rotation ||
        location.name.trim().toLocaleLowerCase('tr').includes('rotasyon')),
  )

  const next = [...cleaned]
  if (!hasExcuseLeave) {
    next.push({
      id: LEAVE_LOCATION_IDS.excuse,
      site: 'Diğer',
      name: 'Mazeret İzni',
      kind: 'leave',
      tone: 'sky',
    })
  }
  if (!hasAnnualLeave) {
    next.push({
      id: LEAVE_LOCATION_IDS.annual,
      site: 'Diğer',
      name: 'Yıllık İzin',
      kind: 'leave',
      tone: 'sky',
    })
  }
  if (!hasRotation) {
    next.push({
      id: LEAVE_LOCATION_IDS.rotation,
      site: 'Diğer',
      name: 'Rotasyon',
      kind: 'leave',
      tone: 'sky',
    })
  }
  if (!hasDuty) {
    next.push({
      id: 'nobet',
      site: 'Diğer',
      name: 'Nöbet',
      kind: 'duty',
      tone: 'rose',
    })
  }
  if (!hasPostDuty) {
    next.push({
      id: 'nobet-ertesi',
      site: 'Diğer',
      name: 'Nöbet Ertesi',
      kind: 'postDuty',
      tone: 'rose',
    })
  }
  return normalizeAndSortLocations(next.map(withResolvedTone))
}

function buildFallbackState(): PlannerState {
  const now = new Date()
  const weekStartISO = toISODate(startOfISOWeek(now))
  const currentMonthISO = toISODate(now).slice(0, 7)
  const fallbackLocationOwners = createDefaultLocationOwners(DEFAULT_LOCATIONS, DEFAULT_ASSISTANTS)
  const fallbackAssistantRanks = buildRandomAssistantRanks(DEFAULT_ASSISTANTS)
  return {
    assistants: DEFAULT_ASSISTANTS,
    assistantRanks: fallbackAssistantRanks,
    locations: DEFAULT_LOCATIONS,
    locationOwners: fallbackLocationOwners,
    locationOwnersByMonth: {
      [currentMonthISO]: fallbackLocationOwners,
    },
    postDutyPoolByMonth: {
      [currentMonthISO]: [],
    },
    manualAssignments: createSampleManual(weekStartISO, DEFAULT_LOCATIONS, fallbackLocationOwners),
    dutyRoster: createSampleDuty(weekStartISO),
    specialistWorkAssignments: {},
    specialistDutyRoster: {},
    rotatorRoster: {},
    rotatorAssignments: {},
    weekStartISO,
  }
}

function sanitizePlannerState(parsed: Partial<PlannerState>, fallback: PlannerState): PlannerState {
  const currentMonthISO = toISODate(new Date()).slice(0, 7)

  const assistants = Array.isArray(parsed.assistants)
    ? uniqueSortedNames(parsed.assistants.filter((item): item is string => typeof item === 'string'))
    : fallback.assistants
  const assistantRanks = normalizeAssistantRanks(
    (parsed as { assistantRanks?: unknown }).assistantRanks,
    assistants,
  )

  const locations = Array.isArray(parsed.locations)
    ? ensureCoreLocations(
        parsed.locations
          .filter(
            (item): item is WorkLocation =>
              typeof item === 'object' &&
              typeof item?.id === 'string' &&
              typeof item?.site === 'string' &&
              typeof item?.name === 'string' &&
              typeof item?.kind === 'string',
          )
          .map((location) => {
            const parsedOrder = Number(location.order)
            const weekdayFeatures = sanitizeWeekdayFeatures(location.weekdayFeatures)
            return withResolvedTone({
              ...location,
              weekdayFeatures: Object.keys(weekdayFeatures).length ? weekdayFeatures : undefined,
              order: Number.isFinite(parsedOrder) && parsedOrder > 0 ? Math.floor(parsedOrder) : undefined,
              orderHistory: normalizeOrderHistory(location.orderHistory),
              activeFrom:
                typeof location.activeFrom === 'string' && hasIsoShape(location.activeFrom)
                  ? location.activeFrom
                  : undefined,
              activeUntil:
                typeof location.activeUntil === 'string' && hasIsoShape(location.activeUntil)
                  ? location.activeUntil
                  : null,
            })
          }),
      )
    : normalizeAndSortLocations(fallback.locations.map(withResolvedTone))

  const rawLocationOwners = (parsed as { locationOwners?: Record<string, unknown> }).locationOwners
  const legacyOwnersSource =
    rawLocationOwners && typeof rawLocationOwners === 'object'
      ? rawLocationOwners
      : createDefaultLocationOwners(locations, dailyAssignableAssistants({ assistants, assistantRegistry: parsed.assistantRegistry }))
  const normalizedLocationOwners = normalizeLocationOwnersByScope(
    legacyOwnersSource,
    locations,
    assistants,
    undefined,
    false,
  )

  const rawLocationOwnersByMonth = (parsed as { locationOwnersByMonth?: Record<string, unknown> })
    .locationOwnersByMonth
  const normalizedLocationOwnersByMonth: LocationOwnersByMonth =
    rawLocationOwnersByMonth && typeof rawLocationOwnersByMonth === 'object'
      ? Object.fromEntries(
          Object.entries(rawLocationOwnersByMonth)
            .filter(
              ([monthISO, scopedOwners]) =>
                isValidMonthISO(monthISO) && scopedOwners && typeof scopedOwners === 'object',
            )
            .map(([monthISO, scopedOwners]) => [
              monthISO,
              normalizeLocationOwnersByScope(
                scopedOwners as Record<string, unknown>,
                locations,
                assistants,
                undefined,
                false,
              ),
            ]),
        )
      : {}
  if (!Object.keys(normalizedLocationOwnersByMonth).length) {
    normalizedLocationOwnersByMonth[currentMonthISO] = normalizedLocationOwners
  }

  const rawPostDutyPoolByMonth = (parsed as { postDutyPoolByMonth?: Record<string, unknown> })
    .postDutyPoolByMonth
  const normalizedPostDutyPoolByMonth: PostDutyPoolByMonth =
    rawPostDutyPoolByMonth && typeof rawPostDutyPoolByMonth === 'object'
      ? Object.fromEntries(
          Object.entries(rawPostDutyPoolByMonth)
            .filter(([monthISO, names]) => isValidMonthISO(monthISO) && Array.isArray(names))
            .map(([monthISO, names]) => [
              monthISO,
              uniqueSortedNames(
                (names as unknown[])
                  .filter((name): name is string => typeof name === 'string')
                  .map((name) => normalizeAssistantName(name))
                  .filter((name) => assistants.includes(name)),
              ),
            ]),
        )
      : {}
  if (!Object.keys(normalizedPostDutyPoolByMonth).length) {
    normalizedPostDutyPoolByMonth[currentMonthISO] = []
  }

  const rawManualAssignments: ManualAssignments =
    parsed.manualAssignments && typeof parsed.manualAssignments === 'object'
      ? Object.fromEntries(
          Object.entries(parsed.manualAssignments).map(([day, locationAssignments]) => [
            day,
            Object.fromEntries(
              Object.entries(locationAssignments ?? {}).map(([locationId, names]) => [
                locationId,
                Array.isArray(names)
                  ? uniqueSortedNames(names.filter((name): name is string => typeof name === 'string'))
                  : [],
              ]),
            ),
          ]),
        )
      : fallback.manualAssignments
  const manualAssignments = remapLegacyLeaveAssignments(rawManualAssignments)

  const dutyRoster: DutyRoster =
    parsed.dutyRoster && typeof parsed.dutyRoster === 'object'
      ? Object.fromEntries(
          Object.entries(parsed.dutyRoster).map(([day, entries]) => {
            if (!Array.isArray(entries)) {
              return [day, []]
            }

            const rawEntries = entries as unknown[]
            const normalizedEntries: DutyAssignment[] = rawEntries
              .map((rawEntry) => {
                if (typeof rawEntry === 'string') {
                  return {
                    name: rawEntry.trim(),
                    site: 'Sancaktepe' as DutySite,
                  }
                }

                if (typeof rawEntry !== 'object' || rawEntry === null) {
                  return null
                }

                const rawName = 'name' in rawEntry ? String(rawEntry.name ?? '').trim() : ''
                const rawSite = 'site' in rawEntry ? normalizeDutySite(String(rawEntry.site ?? '')) : null
                if (!rawName || !rawSite) {
                  return null
                }

                return { name: rawName, site: rawSite }
              })
              .filter((entry): entry is DutyAssignment => Boolean(entry))

            return [day, uniqueDutyAssignments(normalizedEntries)]
          }),
        )
      : fallback.dutyRoster

  const specialistWorkAssignments = sanitizeSpecialistWorkAssignments(
    (parsed as { specialistWorkAssignments?: unknown }).specialistWorkAssignments,
    locations,
  )
  const specialistDutyRoster = sanitizeSpecialistDutyRoster(
    (parsed as { specialistDutyRoster?: unknown }).specialistDutyRoster,
  )
  const rotatorRoster = sanitizeRotatorRoster(
    (parsed as { rotatorRoster?: unknown }).rotatorRoster,
  )
  const rotatorAssignments = sanitizeRotatorAssignments(
    (parsed as { rotatorAssignments?: unknown }).rotatorAssignments,
    locations,
  )

  const candidateWeekStart = typeof parsed.weekStartISO === 'string' ? parsed.weekStartISO : ''
  const normalizedWeekStart = normalizeDateToken(candidateWeekStart)

  const sanitized = sanitizeManualAssignments(manualAssignments, dutyRoster, locations)

  return {
    assistants,
    assistantRanks,
    assistantRegistry: ensureAssistantRegistry(assistants, parsed.assistantRegistry, undefined, currentMonthISO).registry,
    locations,
    locationOwners: normalizedLocationOwners,
    locationOwnersByMonth: normalizedLocationOwnersByMonth,
    postDutyPoolByMonth: normalizedPostDutyPoolByMonth,
    manualAssignments: sanitized.manualAssignments,
    dutyRoster,
    specialistWorkAssignments,
    specialistDutyRoster,
    rotatorRoster,
    rotatorAssignments,
    weekStartISO: normalizedWeekStart ?? fallback.weekStartISO,
  }
}

function safeReadState(): PlannerState {
  const fallback = buildFallbackState()
  if (typeof window === 'undefined') {
    return fallback
  }

  const raw = safeStorageGetItem(STORAGE_KEY)
  if (!raw) {
    return fallback
  }

  try {
    const parsed = JSON.parse(raw) as Partial<PlannerState>
    return sanitizePlannerState(parsed, fallback)
  } catch {
    return fallback
  }
}

function sanitizeUserBindings(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') {
    return {}
  }

  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .filter(([username, assistantName]) => {
        return (
          username.trim().length > 0 &&
          typeof assistantName === 'string' &&
          assistantName.trim().length > 0
        )
      })
      .map(([username, assistantName]) => [username.trim().toLocaleLowerCase('tr'), String(assistantName).trim()]),
  )
}

function safeReadUserBindings(): Record<string, string> {
  if (typeof window === 'undefined') {
    return {}
  }

  const raw = safeStorageGetItem(USER_BINDING_KEY)
  if (!raw) {
    return {}
  }

  try {
    const parsed = JSON.parse(raw) as unknown
    return sanitizeUserBindings(parsed)
  } catch {
    return {}
  }
}

function sanitizeAdminLoginGuard(raw: unknown): AdminLoginGuardState {
  if (!raw || typeof raw !== 'object') {
    return {
      failedAttempts: 0,
      blockedUntil: 0,
      rememberedAdmin: false,
    }
  }
  const record = raw as Partial<AdminLoginGuardState> & { rememberedPassword?: unknown }
  const failedAttempts =
    typeof record.failedAttempts === 'number' && Number.isFinite(record.failedAttempts) && record.failedAttempts > 0
      ? Math.floor(record.failedAttempts)
      : 0
  const blockedUntil =
    typeof record.blockedUntil === 'number' && Number.isFinite(record.blockedUntil) && record.blockedUntil > 0
      ? Math.floor(record.blockedUntil)
      : 0
  const rememberedAdmin =
    record.rememberedAdmin === true || record.rememberedPassword === 'a.918273'
  return {
    failedAttempts: Math.min(failedAttempts, 500),
    blockedUntil,
    rememberedAdmin,
  }
}

function safeReadAdminLoginGuard(): AdminLoginGuardState {
  if (typeof window === 'undefined') {
    return {
      failedAttempts: 0,
      blockedUntil: 0,
      rememberedAdmin: false,
    }
  }
  const raw = safeStorageGetItem(ADMIN_LOGIN_GUARD_KEY)
  if (!raw) {
    return {
      failedAttempts: 0,
      blockedUntil: 0,
      rememberedAdmin: false,
    }
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    return sanitizeAdminLoginGuard(parsed)
  } catch {
    return {
      failedAttempts: 0,
      blockedUntil: 0,
      rememberedAdmin: false,
    }
  }
}

function safeReadAdminAuthEmail() {
  if (typeof window === 'undefined') {
    return ''
  }
  return safeStorageGetItem(ADMIN_AUTH_EMAIL_KEY) ?? ''
}

function getOrCreateAssistantAccessDeviceId(): string {
  if (typeof window === 'undefined') {
    return ''
  }

  const storedDeviceId = safeStorageGetItem(ASSISTANT_ACCESS_DEVICE_KEY)
  if (storedDeviceId) {
    return storedDeviceId
  }

  const deviceId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
  safeStorageSetItem(ASSISTANT_ACCESS_DEVICE_KEY, deviceId)
  return deviceId
}

function safeReadAssistantAccessToken(): string {
  if (typeof window === 'undefined') {
    return ''
  }
  return safeStorageGetItem(ASSISTANT_ACCESS_TOKEN_KEY) ?? ''
}

function storeAssistantAccessToken(token: string) {
  if (typeof window === 'undefined') {
    return
  }
  if (token) {
    safeStorageSetItem(ASSISTANT_ACCESS_TOKEN_KEY, token)
  } else {
    safeStorageRemoveItem(ASSISTANT_ACCESS_TOKEN_KEY)
  }
}

async function sha256Hex(value: string): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return ''
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function buildRemotePayload(plannerState: PlannerState, bindings: Record<string, string>): RemotePortalPayload {
  return {
    plannerState,
    userBindings: bindings,
  }
}

function summarizeBackupRow(row: unknown): BackupEntry | null {
  if (!row || typeof row !== 'object') {
    return null
  }
  const record = row as {
    id?: unknown
    saved_at?: unknown
    source?: unknown
    payload?: unknown
  }
  if (typeof record.id !== 'number' || typeof record.saved_at !== 'string') {
    return null
  }

  const payload =
    record.payload && typeof record.payload === 'object'
      ? (record.payload as RemotePortalPayload)
      : {}
  const fallback = buildFallbackState()
  const plannerState =
    payload.plannerState && typeof payload.plannerState === 'object'
      ? sanitizePlannerState(payload.plannerState as Partial<PlannerState>, fallback)
      : fallback

  return {
    id: record.id,
    savedAt: record.saved_at,
    source: typeof record.source === 'string' ? record.source : 'auto-save',
    payload,
    assistantCount: plannerState.assistants.length,
    locationCount: plannerState.locations.filter((location) => location.kind === 'normal').length,
    dutyDayCount: Object.keys(plannerState.dutyRoster).filter(
      (dayKey) => (plannerState.dutyRoster[dayKey] ?? []).length > 0,
    ).length,
    assignmentDayCount: Object.keys(plannerState.manualAssignments).filter(
      (dayKey) => Object.values(plannerState.manualAssignments[dayKey] ?? {}).some((names) => names.length > 0),
    ).length,
  }
}

function formatRemainingBlock(ms: number): string {
  const totalSeconds = Math.max(1, Math.ceil(ms / 1000))
  const days = Math.floor(totalSeconds / 86400)
  const hours = Math.floor((totalSeconds % 86400) / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60

  if (days > 0) {
    return `${days} gün ${hours} saat`
  }
  if (hours > 0) {
    return `${hours} saat ${minutes} dk`
  }
  if (minutes > 0) {
    return `${minutes} dk ${seconds} sn`
  }
  return `${seconds} sn`
}

const DutyPlannerPortal = lazy(() => import('./DutyPlannerPortal'))

function App() {
  const [today, setToday] = useState(() => new Date())
  const todayISO = toISODate(today)
  const currentWeekStartISO = toISODate(startOfISOWeek(today))
  const currentMonthISO = todayISO.slice(0, 7)

  const [mode, setMode] = useState<PanelMode>('admin')
  const [adminSection, setAdminSection] = useState<AdminSection>('assistants')
  const [observerSection, setObserverSection] = useState<ObserverSection>('myPanel')
  const [plannerView, setPlannerView] = useState<PlannerView>('rooms')
  const [session, setSession] = useState<SessionInfo | null>(null)
  const [personalActor, setPersonalActor] = useState<PersonalActor | null>(null)
  const [personalRestoring, setPersonalRestoring] = useState(() => Boolean(getPersonalToken()))
  const [personalDirectory, setPersonalDirectory] = useState<Array<{ id: string; name: string }>>([])
  const [personalDirectoryError, setPersonalDirectoryError] = useState('')
  const [personalPin, setPersonalPin] = useState('')
  const [newCredentials, setNewCredentials] = useState<TemporaryCredential[]>([])
  const [openedRevisionId, setOpenedRevisionId] = useState<string | undefined>()
  const [openedSwapId, setOpenedSwapId] = useState<string | null>(null)
  const [openedDutyPreferenceId, setOpenedDutyPreferenceId] = useState<string | null>(null)
  const [notificationPageOpen, setNotificationPageOpen] = useState(false)
  const [notificationNavigationNonce, setNotificationNavigationNonce] = useState(0)
  const personalReady = Boolean(personalActor && !personalActor.must_change_password)
  const canManageAll = session?.role === 'admin' || Boolean(personalReady && personalActor?.permissions.full)
  const canManageDaily = canManageAll || Boolean(personalReady && personalActor?.permissions.daily)
  const canManageDuty = canManageAll || Boolean(personalReady && personalActor?.permissions.duty)
  const canManageLibrary = canManageAll || Boolean(personalReady && personalActor?.permissions.library)
  const canManageAny = canManageDaily || canManageDuty || canManageLibrary
  const canWritePlanning = canManageDaily || canManageDuty
  const [dutyPlannerOpen, setDutyPlannerOpen] = useState(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('module') === 'nobet',
  )
  const [loginView, setLoginView] = useState<LoginView>('choose')
  const [assistantAccessTarget, setAssistantAccessTarget] =
    useState<AssistantAccessTarget>('assistant')
  const [blockClockMs, setBlockClockMs] = useState(() => Date.now())
  const initialAdminLoginGuard = useMemo(() => safeReadAdminLoginGuard(), [])
  const [adminLoginGuard, setAdminLoginGuard] = useState<AdminLoginGuardState>(initialAdminLoginGuard)
  const [passwordInput, setPasswordInput] = useState('')
  const [adminCloudAuthEmail, setAdminCloudAuthEmail] = useState(() => safeReadAdminAuthEmail())
  const [adminCloudAuthPassword, setAdminCloudAuthPassword] = useState('')
  const [adminCloudAuthStatus, setAdminCloudAuthStatus] = useState<AdminCloudAuthStatus>(
    isSupabaseAdminAuthRequired ? 'checking' : 'disabled',
  )
  const [adminCloudAuthMessage, setAdminCloudAuthMessage] = useState(
    isSupabaseAdminAuthRequired
      ? 'Güvenli admin oturumu kontrol ediliyor...'
      : 'Güvenli admin modu kapalı.',
  )
  const [isAdminCloudAuthVerified, setIsAdminCloudAuthVerified] = useState(!isSupabaseAdminAuthRequired)
  const notificationSessionKey = personalReady ? personalActor?.id ?? null : session?.role === 'admin' && isAdminCloudAuthVerified ? `admin:${adminCloudAuthEmail.trim().toLocaleLowerCase('en-US')}` : null
  const notifications = useNotifications(notificationSessionKey)
  const [assistantUsernameInput, setAssistantUsernameInput] = useState('')
  const [assistantUserPickerOpen, setAssistantUserPickerOpen] = useState(false)
  const [assistantLoginShuffleSeed, setAssistantLoginShuffleSeed] = useState(0)
  const [assistantAccessPassword, setAssistantAccessPassword] = useState('')
  const [assistantAccessChecking, setAssistantAccessChecking] = useState(false)
  const [assistantAccessRemembered, setAssistantAccessRemembered] = useState(false)
  const [registryMonth, setRegistryMonth] = useState(() => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit' }).format(new Date()))
  const [assistantAccessBlockedUntil, setAssistantAccessBlockedUntil] = useState(0)
  const [assistantPasswordNew, setAssistantPasswordNew] = useState('')
  const [assistantPasswordConfirm, setAssistantPasswordConfirm] = useState('')
  const [assistantPasswordSaving, setAssistantPasswordSaving] = useState(false)
  const assistantLoginManuallyClearedRef = useRef(false)
  const portalEditVersionRef = useRef(0)
  const [data, setDataState] = useState<PlannerState>(() => safeReadState())
  const setData = useCallback<typeof setDataState>((update) => { portalEditVersionRef.current++; setDataState(update) }, [])
  const latestDataRef = useRef(data)
  const bulkImportBusyRef = useRef(false)
  const [bulkRecordBusy, setBulkRecordBusy] = useState(false)
  const libraryBusyRef = useRef(false)
  const libraryDirtyRef = useRef(false)
  const requestEditorRefs = useRef({ swaps: { busy: false, dirty: false }, preferences: { busy: false, dirty: false } })
  const onSwapBusyChange = useCallback((busy: boolean) => { requestEditorRefs.current.swaps.busy = busy }, [])
  const onSwapDirtyChange = useCallback((dirty: boolean) => { requestEditorRefs.current.swaps.dirty = dirty }, [])
  const onPreferenceBusyChange = useCallback((busy: boolean) => { requestEditorRefs.current.preferences.busy = busy }, [])
  const onPreferenceDirtyChange = useCallback((dirty: boolean) => { requestEditorRefs.current.preferences.dirty = dirty }, [])
  const [libraryAdminOpened, setLibraryAdminOpened] = useState(false)
  const [mcqOpened, setMcqOpened] = useState(false)
  const onLibraryBusyChange = useCallback((busy: boolean) => { libraryBusyRef.current = busy }, [])
  const onLibraryDirtyChange = useCallback((dirty: boolean) => { libraryDirtyRef.current = dirty }, [])
  useEffect(() => { latestDataRef.current = data }, [data])
  const [userBindings, setUserBindingsState] = useState<Record<string, string>>(() => safeReadUserBindings())
  const setUserBindings = useCallback<typeof setUserBindingsState>((update) => { portalEditVersionRef.current++; setUserBindingsState(update) }, [])
  const [notice, setNotice] = useState<Notice | null>(null)
  const [cloudState, setCloudState] = useState<'checking' | 'ready' | 'offline' | 'error'>(
    isSupabaseConfigured ? 'checking' : 'offline',
  )
  const [cloudStateText, setCloudStateText] = useState(
    isSupabaseConfigured
      ? 'Bulut bağlantısı kontrol ediliyor...'
      : 'Bulut kaydı kapalı',
  )
  const [isCloudSaving, setIsCloudSavingState] = useState(false)
  const cloudSavingRef = useRef(false)
  const setIsCloudSaving = useCallback((saving: boolean) => { cloudSavingRef.current = saving; setIsCloudSavingState(saving) }, [])
  const [portalHasSnapshot, setPortalHasSnapshot] = useState(false)
  const [portalReadPending, setPortalReadPending] = useState(false)
  const [portalLastCheckedAt, setPortalLastCheckedAt] = useState<string | null>(null)
  const [portalRefreshError, setPortalRefreshError] = useState('')
  const [portalRefreshNonce, setPortalRefreshNonce] = useState(0)
  const portalRefreshPromise = useRef<Promise<boolean> | null>(null)
  const portalAuthExpiredRef = useRef(false)
  const [cloudLastSavedAt, setCloudLastSavedAt] = useState<string | null>(null)
  const cloudHydratedRef = useRef(false)
  const cloudPayloadRef = useRef('')
  const cloudRawPayloadRef = useRef<RemotePortalPayload | null>(null)
  const cloudCanWriteRef = useRef(false)
  const adminCloudWriteUnlockedRef = useRef(!isSupabaseAdminAuthRequired)
  const cloudRevisionRef = useRef<string | null>(null)
  const cloudSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const preChangeBackupLastAtRef = useRef<Record<string, number>>({})
  const observerWeeklyScrollerRef = useRef<HTMLDivElement | null>(null)
  const observerDailyWeekScrollerRef = useRef<HTMLDivElement | null>(null)
  const observerDailyDayScrollerRef = useRef<HTMLDivElement | null>(null)
  const plannerMonthDayScrollerRef = useRef<HTMLDivElement | null>(null)
  const [backupEntries, setBackupEntries] = useState<BackupEntry[]>([])
  const [isBackupLoading, setIsBackupLoading] = useState(false)
  const [backupStatusText, setBackupStatusText] = useState('')
  const [loginEventStats, setLoginEventStats] = useState<LoginEventStats>(EMPTY_LOGIN_EVENT_STATS)
  const [isLoginEventsLoading, setIsLoginEventsLoading] = useState(false)
  const [loginEventsStatusText, setLoginEventsStatusText] = useState('')

  const [assistantInput, setAssistantInput] = useState('')
  const [assistantRankInput, setAssistantRankInput] = useState<SeniorityLevel>(1)
  const [newLocationSite, setNewLocationSite] = useState<DutySite>('Sancaktepe')
  const [newLocationName, setNewLocationName] = useState('')

  const [ownersMonth, setOwnersMonth] = useState(currentMonthISO)
  const [ownersEditMode, setOwnersEditModeState] = useState(false)
  const setOwnersEditMode = useCallback<typeof setOwnersEditModeState>((update) => { portalEditVersionRef.current++; setOwnersEditModeState(update) }, [])
  const [ownersWorking, setOwnersWorking] = useState<LocationOwners>({})
  const [postDutyPoolWorking, setPostDutyPoolWorking] = useState<string[]>([])
  const [postDutyPoolDraft, setPostDutyPoolDraft] = useState('')
  const [ownerDrafts, setOwnerDrafts] = useState<Record<string, string>>({})
  const [ownerSelectionDrafts, setOwnerSelectionDrafts] = useState<Record<string, string[]>>({})

  const [dutyMonth, setDutyMonth] = useState(currentMonthISO)
  const [dutyImportIssues, setDutyImportIssues] = useState<string[]>([])
  const [dutyDeleteMonth, setDutyDeleteMonth] = useState(currentMonthISO)
  const [assistantToRemove, setAssistantToRemove] = useState('')
  const [assistantRemovalTarget, setAssistantRemovalTarget] = useState<string | null>(null)
  const [assistantEditingId, setAssistantEditingId] = useState<string | null>(null)
  const editingAssistant = assistantEditingId ? data.assistantRegistry?.[assistantEditingId] : undefined
  const [locationToRemove, setLocationToRemove] = useState('')
  const [manualCleanupDay, setManualCleanupDay] = useState(todayISO)
  const [cellDrafts, setCellDrafts] = useState<Record<string, string>>({})
  const [dutyDrafts, setDutyDrafts] = useState<Record<string, string>>({})
  const [dutySiteDrafts, setDutySiteDrafts] = useState<Record<string, DutySite | ''>>({})
  const [specialistWorkIssues, setSpecialistWorkIssues] = useState<string[]>([])
  const [specialistDutyIssues, setSpecialistDutyIssues] = useState<string[]>([])
  const [rotatorIssues, setRotatorIssues] = useState<string[]>([])
  const [specialistWorkDeleteWeek, setSpecialistWorkDeleteWeek] = useState(currentWeekStartISO)
  const [specialistDutyDeleteMonth, setSpecialistDutyDeleteMonth] = useState(currentMonthISO)
  const [rotatorDeleteWeek, setRotatorDeleteWeek] = useState(currentWeekStartISO)

  const [observerAssistant, setObserverAssistant] = useState('')
  const [observerMonth, setObserverMonth] = useState(currentMonthISO)
  const [assistantTableMonthDraft, setAssistantTableMonthDraft] = useState(currentMonthISO)
  const [assistantTableMonthActive, setAssistantTableMonthActive] = useState(currentMonthISO)
  const [assistantMonthlyTableOpen, setAssistantMonthlyTableOpen] = useState(false)
  const [assistantWeeklyExportOpen, setAssistantWeeklyExportOpen] = useState(false)
  const [assistantWeeklyExportWeekDraft, setAssistantWeeklyExportWeekDraft] = useState(currentWeekStartISO)
  const [observerDutyMonthDraft, setObserverDutyMonthDraft] = useState(currentMonthISO)
  const [observerDutyMonthActive, setObserverDutyMonthActive] = useState(currentMonthISO)
  const [observerDutyListOpen, setObserverDutyListOpen] = useState(false)
  const [observerWeeklyWeekStart, setObserverWeeklyWeekStart] = useState(currentWeekStartISO)
  const [observerDailyWeekStart, setObserverDailyWeekStart] = useState(currentWeekStartISO)
  const [observerDay, setObserverDay] = useState(todayISO)
  const [observerPersonShuffleSeed, setObserverPersonShuffleSeed] = useState(0)
  const [observerWeekSpecialist, setObserverWeekSpecialist] = useState('')
  const [observerWeekRoom, setObserverWeekRoom] = useState('')
  const [observerWeekDutySite, setObserverWeekDutySite] = useState<DutySite>('Sancaktepe')
  const [observerWeekDetailView, setObserverWeekDetailView] =
    useState<ObserverWeekDetailView>('specialist')
  const [plannerMonth, setPlannerMonth] = useState(currentMonthISO)
  const [activePlannerDay, setActivePlannerDay] = useState(todayISO)
  const [plannerWeeklyExportOpen, setPlannerWeeklyExportOpen] = useState(false)
  const [plannerWeeklyExportWeekStartISO, setPlannerWeeklyExportWeekStartISO] = useState(
    currentWeekStartISO,
  )
  const [plannerDraftAssignments, setPlannerDraftAssignments] = useState<ManualAssignments>({})
  const [plannerDraftRotatorAssignments, setPlannerDraftRotatorAssignments] =
    useState<RotatorAssignments>({})
  const [plannerEditModes, setPlannerEditModesState] = useState<Record<string, boolean>>({})
  const setPlannerEditModes = useCallback<typeof setPlannerEditModesState>((update) => { portalEditVersionRef.current++; setPlannerEditModesState(update) }, [])
  const [rotatorDrafts, setRotatorDrafts] = useState<Record<string, string>>({})

  useEffect(() => {
    const refreshToday = () => setToday(new Date())
    const intervalId = window.setInterval(refreshToday, 60_000)
    return () => window.clearInterval(intervalId)
  }, [])

  const myWeeklyBriefWeekStartISO = useMemo(() => {
    const currentDayIndex = today.getDay()
    const shouldPreviewNextWeek = currentDayIndex === 0 || currentDayIndex === 6
    return shouldPreviewNextWeek
      ? toISODate(addDays(fromISODate(currentWeekStartISO), 7))
      : currentWeekStartISO
  }, [currentWeekStartISO, today])
  const myWeeklyBriefWeekDays = useMemo(
    () => buildWeek(myWeeklyBriefWeekStartISO),
    [myWeeklyBriefWeekStartISO],
  )
  const plannerMonthDays = useMemo(() => listMonthDays(plannerMonth), [plannerMonth])
  const dutyMonthDays = useMemo(() => listMonthDays(dutyMonth), [dutyMonth])
  const observerRollingWeekOptions = useMemo(
    () =>
      Array.from({ length: 7 }, (_, index) => {
        const offset = index - 2
        const weekStart = toISODate(addDays(fromISODate(currentWeekStartISO), offset * 7))
        const days = buildWeek(weekStart)
        const firstDay = days[0]?.key ?? weekStart
        const lastDay = days[6]?.key ?? weekStart
        const label =
          offset === -2
            ? '2 hafta önce'
            : offset === -1
              ? 'Geçen hafta'
              : offset === 0
                ? 'Bu hafta'
                : offset === 1
                  ? 'Gelecek hafta'
                  : `${offset} hafta sonra`

        return {
          weekStartISO: weekStart,
          label,
          rangeLabel: `${formatDayMonthLabel(firstDay)} - ${formatDayMonthLabel(lastDay)}`,
          days,
        }
      }),
    [currentWeekStartISO],
  )
  const observerDailyWeekDays = useMemo(
    () =>
      observerRollingWeekOptions.find((week) => week.weekStartISO === observerDailyWeekStart)?.days ??
      buildWeek(observerDailyWeekStart),
    [observerDailyWeekStart, observerRollingWeekOptions],
  )
  const observerWeeklyDays = useMemo(() => buildWeek(observerWeeklyWeekStart), [observerWeeklyWeekStart])
  const observerWeekSpecialistOptions = useMemo(
    () =>
      uniqueSortedNames(
        observerWeeklyDays.flatMap((day) =>
          Object.values(data.specialistWorkAssignments[day.key] ?? {}).flat(),
        ),
      ),
    [data.specialistWorkAssignments, observerWeeklyDays],
  )
  const sortedLocations = useMemo(() => sortLocationsForState(data.locations, todayISO), [data.locations, todayISO])
  const roomLocations = useMemo(
    () =>
      sortLocationsForState(
        data.locations.filter(
          (location) => location.kind === 'normal' && isLocationActiveOnDay(location, todayISO),
        ),
        todayISO,
      ),
    [data.locations, todayISO],
  )
  const plannerReferenceDay = activePlannerDay || todayISO
  const plannerLocations = useMemo(
    () => getLocationsForDay(data, plannerReferenceDay),
    [data, plannerReferenceDay],
  )
  const plannerRoomLocations = useMemo(
    () => plannerLocations.filter((location) => location.kind === 'normal'),
    [plannerLocations],
  )
  const plannerStatusLocations = useMemo(
    () => plannerLocations.filter((location) => location.kind === 'leave'),
    [plannerLocations],
  )

  const groupBySite = useCallback((locations: WorkLocation[], dayKey = todayISO) => {
    const orderedLocations = sortLocationsForState(locations, dayKey)
    const map = new Map<string, WorkLocation[]>()
    orderedLocations.forEach((location) => {
      map.set(location.site, [...(map.get(location.site) ?? []), location])
    })
    return [...map.entries()].sort(
      (a, b) => getSiteDisplayRank(a[0]) - getSiteDisplayRank(b[0]) || a[0].localeCompare(b[0], 'tr'),
    )
  }, [todayISO])

  const buildRelativeMonthOptions = useCallback((anchorMonth: string, extraMonths: string[]) => {
    const months = new Set<string>()
    const normalizedAnchor = isValidMonthISO(anchorMonth) ? anchorMonth : currentMonthISO
    for (let offset = -3; offset <= 3; offset += 1) {
      months.add(shiftMonthISO(normalizedAnchor, offset))
    }
    months.add(currentMonthISO)
    extraMonths.filter(isValidMonthISO).forEach((monthISO) => months.add(monthISO))

    const selectedYear = Number(normalizedAnchor.slice(0, 4))
    return [...months]
      .sort()
      .map((monthISO) => ({
        value: monthISO,
        label: formatMonthSelectLabel(monthISO, Number.isNaN(selectedYear) ? undefined : selectedYear),
      }))
  }, [currentMonthISO])
  const buildWeekDeleteOptions = useCallback((anchorWeek: string, extraDayKeys: string[]) => {
    const weeks = new Set<string>()
    const normalizedAnchor = hasIsoShape(anchorWeek) ? weekStartFromDayKey(anchorWeek) : currentWeekStartISO
    const addRelativeWeeks = (baseWeekStartISO: string, startOffset: number, endOffset: number) => {
      for (let offset = startOffset; offset <= endOffset; offset += 1) {
        weeks.add(toISODate(addDays(fromISODate(baseWeekStartISO), offset * 7)))
      }
    }

    addRelativeWeeks(currentWeekStartISO, -4, 12)
    addRelativeWeeks(normalizedAnchor, -2, 8)
    weeks.add(normalizedAnchor)
    extraDayKeys
      .filter(hasIsoShape)
      .forEach((dayKey) => weeks.add(weekStartFromDayKey(dayKey)))

    return [...weeks]
      .sort()
      .map((weekStartISO) => ({
        value: weekStartISO,
        label: formatWeekSelectLabel(weekStartISO),
      }))
  }, [currentWeekStartISO])

  const groupedRoomLocations = useMemo(() => groupBySite(roomLocations, todayISO), [groupBySite, roomLocations, todayISO])
  const groupedPlannerRoomLocations = useMemo(
    () => groupBySite(plannerRoomLocations, plannerReferenceDay),
    [groupBySite, plannerReferenceDay, plannerRoomLocations],
  )
  const groupedStatusLocations = useMemo(
    () => groupBySite(plannerStatusLocations, plannerReferenceDay),
    [groupBySite, plannerReferenceDay, plannerStatusLocations],
  )
  const groupedObserverDailyLocations = useMemo(
    () => groupBySite(getLocationsForDay(data, observerDay), observerDay),
    [data, groupBySite, observerDay],
  )
  const observerWeekRoomOptions = useMemo(
    () => sortedLocations.filter((location) => location.kind === 'normal'),
    [sortedLocations],
  )
  const assistantGroupLevels = useMemo(
    () => buildSeniorityLevels(data.assistants, data.assistantRanks, false),
    [data.assistantRanks, data.assistants],
  )
  const assistantInputLevels = useMemo(
    () => buildSeniorityLevels(data.assistants, data.assistantRanks, true),
    [data.assistantRanks, data.assistants],
  )
  const assistantsBySeniority = useMemo(
    () =>
      assistantGroupLevels.map((level) => ({
        level,
        names: data.assistants.filter((assistant) => data.assistantRanks[assistant] === level),
      })).filter(group => group.names.length > 0),
    [assistantGroupLevels, data.assistantRanks, data.assistants],
  )
  useEffect(() => {
    if (!getPersonalToken()) { setPersonalRestoring(false); return }
    let active = true
    void getPersonalActor().then(actor => {
      if (!active) return
      if (!actor) { setPersonalToken(''); return }
      setPersonalActor(actor)
      setSession({ role: 'assistant', username: actor.id, assistantName: actor.name })
      setObserverAssistant(actor.name)
    }).catch(() => {
      if (active) setNotice({ type: 'warn', text: 'Kayıtlı oturum doğrulanamadı. Bağlantını kontrol edip tekrar giriş yap.' })
    }).finally(() => { if (active) setPersonalRestoring(false) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (loginView !== 'assistant' || session) return
    let active = true
    setPersonalDirectoryError('')
    void loginDirectory().then(accounts => { if (active) setPersonalDirectory(accounts) }).catch(cause => { if (active) setPersonalDirectoryError(cause instanceof Error ? cause.message : 'Asistan listesi yüklenemedi.') })
    return () => { active = false }
  }, [loginView, session, portalRefreshNonce])
  useEffect(() => {
    if (!personalActor || !getPersonalToken()) return
    let active = true
    const refresh = async () => {
      try {
        const actor = await getPersonalActor()
        if (!active) return
        if (!actor) {
          setPersonalToken(''); setPersonalActor(null); setSession(null); setLoginView('assistant')
          setNotice({ type: 'warn', text: 'Oturumun kapatıldı. Güncel kişisel şifrenle yeniden giriş yap.' })
        } else setPersonalActor(previous => JSON.stringify(previous) === JSON.stringify(actor) ? previous : actor)
      } catch { /* A temporary connection error does not discard unsaved work; server checks every write. */ }
    }
    const check = () => { void refresh() }
    const timer = window.setInterval(check, 30000)
    window.addEventListener('focus', check); window.addEventListener('portal-access-changed', check)
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', check); window.removeEventListener('portal-access-changed', check) }
  }, [personalActor])
  useEffect(() => {
    if (!personalActor || mode !== 'admin') return
    const permitted = canManageAll || adminSection === 'library' && canManageLibrary || adminSection === 'planner' && canManageDaily || (adminSection === 'duty' || adminSection === 'dutyPreferences') && canManageDuty || adminSection === 'bulkImport' && canWritePlanning
    if (!permitted) setMode('observer')
  }, [personalActor, mode, adminSection, canManageAll, canManageLibrary, canManageDaily, canManageDuty, canWritePlanning])
  const assistantAccounts = useMemo(() => buildAssistantAccounts(!session && loginView === 'assistant' ? personalDirectory.map(account => account.name) : data.assistants), [data.assistants, personalDirectory, session, loginView])
  const dailyAssistantNames = useMemo(() => dailyAssignableAssistants({ assistants: data.assistants, assistantRegistry: data.assistantRegistry }), [data.assistants, data.assistantRegistry])
  const shuffledAssistantAccounts = useMemo(() => {
    void assistantLoginShuffleSeed
    return shuffledCopy(assistantAccounts)
  }, [assistantAccounts, assistantLoginShuffleSeed])
  const observerPersonOptions = useMemo(() => {
    void observerPersonShuffleSeed
    return shuffledCopy(assistantAccounts.map((account) => account.assistantName))
  }, [assistantAccounts, observerPersonShuffleSeed])
  const assistantLoginQuery = assistantUsernameInput.trim().toLocaleLowerCase('tr')
  const assistantLoginQueryCanonical = normalizeAssistantName(assistantUsernameInput).toLocaleLowerCase('tr')
  const filteredAssistantAccounts = useMemo(() => {
    if (!assistantLoginQuery) {
      return shuffledAssistantAccounts
    }
    return shuffledAssistantAccounts.filter((account) => {
      const name = account.assistantName.toLocaleLowerCase('tr')
      return name.includes(assistantLoginQuery)
    })
  }, [assistantLoginQuery, shuffledAssistantAccounts])
  const matchedAssistantAccount = useMemo(
    () =>
      assistantAccounts.find((account) => {
        const lowerName = account.assistantName.toLocaleLowerCase('tr')
        return lowerName === assistantLoginQuery || lowerName === assistantLoginQueryCanonical
      }) ?? null,
    [assistantAccounts, assistantLoginQuery, assistantLoginQueryCanonical],
  )
  const ownersForSelectedMonth = useMemo(
    () => getLocationOwnersForMonth(data, ownersMonth),
    [data, ownersMonth],
  )
  const postDutyPoolForSelectedMonth = useMemo(
    () => getPostDutyPoolForMonth(data, ownersMonth),
    [data, ownersMonth],
  )
  const visibleOwnersForMonth = ownersEditMode ? ownersWorking : ownersForSelectedMonth
  const visiblePostDutyPoolForMonth = ownersEditMode
    ? postDutyPoolWorking
    : postDutyPoolForSelectedMonth
  const ownersMonthOptions = useMemo(() => {
    return buildRelativeMonthOptions(ownersMonth, [
      ...Object.keys(data.locationOwnersByMonth),
      ...Object.keys(data.postDutyPoolByMonth),
    ])
  }, [buildRelativeMonthOptions, data.locationOwnersByMonth, data.postDutyPoolByMonth, ownersMonth])
  const dutyMonthOptions = useMemo(() => {
    const dutyMonths = Object.keys(data.dutyRoster)
      .filter((dayKey) => /^\d{4}-\d{2}-\d{2}$/.test(dayKey))
      .map((dayKey) => dayKey.slice(0, 7))
    return buildRelativeMonthOptions(dutyMonth, dutyMonths)
  }, [buildRelativeMonthOptions, data.dutyRoster, dutyMonth])
  const plannerMonthOptions = useMemo(() => {
    const plannerMonths = [
      ...Object.keys(data.manualAssignments)
        .filter((dayKey) => /^\d{4}-\d{2}-\d{2}$/.test(dayKey))
        .map((dayKey) => dayKey.slice(0, 7)),
      ...Object.keys(data.dutyRoster)
        .filter((dayKey) => /^\d{4}-\d{2}-\d{2}$/.test(dayKey))
        .map((dayKey) => dayKey.slice(0, 7)),
      ...Object.keys(data.rotatorRoster)
        .filter((dayKey) => /^\d{4}-\d{2}-\d{2}$/.test(dayKey))
        .map((dayKey) => dayKey.slice(0, 7)),
      ...Object.keys(data.rotatorAssignments)
        .filter((dayKey) => /^\d{4}-\d{2}-\d{2}$/.test(dayKey))
        .map((dayKey) => dayKey.slice(0, 7)),
    ]
    return buildRelativeMonthOptions(plannerMonth, plannerMonths)
  }, [
    buildRelativeMonthOptions,
    data.dutyRoster,
    data.manualAssignments,
    data.rotatorAssignments,
    data.rotatorRoster,
    plannerMonth,
  ])
  const dutyDeleteMonthOptions = useMemo(() => {
    const months = Object.keys(data.dutyRoster).filter(hasIsoShape).map((day) => day.slice(0, 7))
    return buildRelativeMonthOptions(dutyDeleteMonth, months)
  }, [buildRelativeMonthOptions, data.dutyRoster, dutyDeleteMonth])
  const closableLocations = sortedLocations.filter((location) =>
    location.kind === 'normal' && (!location.activeUntil || location.activeUntil > todayISO),
  )

  const specialistWorkWeekOptions = useMemo(
    () =>
      buildWeekDeleteOptions(specialistWorkDeleteWeek, [
        ...Object.keys(data.specialistWorkAssignments),
      ]),
    [buildWeekDeleteOptions, data.specialistWorkAssignments, specialistWorkDeleteWeek],
  )
  const specialistDutyMonthOptions = useMemo(() => {
    const dutyMonths = Object.keys(data.specialistDutyRoster)
      .filter(hasIsoShape)
      .map((dayKey) => dayKey.slice(0, 7))
    return buildRelativeMonthOptions(specialistDutyDeleteMonth, dutyMonths)
  }, [buildRelativeMonthOptions, data.specialistDutyRoster, specialistDutyDeleteMonth])
  const rotatorWeekOptions = useMemo(
    () =>
      buildWeekDeleteOptions(rotatorDeleteWeek, [
        ...Object.keys(data.rotatorRoster),
        ...Object.keys(data.rotatorAssignments),
      ]),
    [buildWeekDeleteOptions, data.rotatorAssignments, data.rotatorRoster, rotatorDeleteWeek],
  )
  const roomLeftGroups = useMemo(
    () => groupedPlannerRoomLocations.filter(([siteName]) => siteName === 'Sancaktepe'),
    [groupedPlannerRoomLocations],
  )
  const roomMiddleGroups = useMemo(
    () => groupedPlannerRoomLocations.filter(([siteName]) => siteName === 'Çekmeköy'),
    [groupedPlannerRoomLocations],
  )
  const roomRightGroups = useMemo(
    () => groupedPlannerRoomLocations.filter(([siteName]) => siteName === 'Feriha Öz'),
    [groupedPlannerRoomLocations],
  )
  const plannerDayOptions = useMemo(
    () =>
      plannerMonthDays.map((dayKey) => {
        const date = fromISODate(dayKey)
        const compactDate = date.toLocaleDateString('tr-TR', {
          day: '2-digit',
          month: '2-digit',
        })
        const weekdayLabel = date
          .toLocaleDateString('tr-TR', {
            weekday: 'short',
          })
          .replace('.', '')
        return {
          key: dayKey,
          label: date.toLocaleDateString('tr-TR', {
            day: '2-digit',
            month: '2-digit',
            weekday: 'short',
          }),
          compactDate,
          weekdayLabel,
          dayTypeLabel: getDayTypeLabel(dayKey),
          roomAssignmentBlocked: !isRoomAssignableDay(date),
        }
      }),
    [plannerMonthDays],
  )
  const cloudPayload = useMemo(
    () => JSON.stringify(buildRemotePayload(data, userBindings)),
    [data, userBindings],
  )
  const isTableLikeFullscreenOpen =
    (canManageDaily && plannerWeeklyExportOpen) ||
    (session?.role === 'assistant' &&
      (assistantMonthlyTableOpen || assistantWeeklyExportOpen || observerDutyListOpen))
  const adminBlockRemainingMs = Math.max(0, adminLoginGuard.blockedUntil - blockClockMs)
  const assistantAccessBlockRemainingMs = Math.max(
    0,
    assistantAccessBlockedUntil - blockClockMs,
  )
  const isSecureCloudWriteUnlocked = !isSupabaseAdminAuthRequired || isAdminCloudAuthVerified || personalReady && canManageAny

  const portalAccessMode = personalReady ? 'assistant' : personalActor ? '' : isAdminCloudAuthVerified ? 'admin' : assistantAccessRemembered ? 'assistant' : ''
  const portalViewRef = useRef<PortalRefreshContext>({ accessMode: '', role: '', hydrated: false, revision: null, payload: '', savedPayload: '', editVersion: 0, visible: true, saving: false, dutyPlannerOpen: false, ownersEditMode: false, plannerEditing: false, bulkBusy: false, libraryBusy: false })
  useLayoutEffect(() => {
    adminCloudWriteUnlockedRef.current = isSecureCloudWriteUnlocked && canWritePlanning
    portalViewRef.current = { accessMode: portalAccessMode, role: canWritePlanning ? 'admin' : session?.role ?? '', hydrated: cloudHydratedRef.current, revision: cloudRevisionRef.current, payload: cloudPayload, savedPayload: cloudPayloadRef.current, editVersion: portalEditVersionRef.current, visible: true, saving: isCloudSaving, dutyPlannerOpen, ownersEditMode, plannerEditing: Boolean(assistantEditingId) || Object.values(plannerEditModes).some(Boolean), bulkBusy: bulkImportBusyRef.current, libraryBusy: libraryBusyRef.current }
  }, [portalAccessMode, session, cloudPayload, isCloudSaving, dutyPlannerOpen, ownersEditMode, plannerEditModes, assistantEditingId, canWritePlanning, isSecureCloudWriteUnlocked])
  const portalRefreshContext = useCallback((): PortalRefreshContext => ({
    ...portalViewRef.current, hydrated: cloudHydratedRef.current, revision: cloudRevisionRef.current,
    savedPayload: cloudPayloadRef.current, editVersion: portalEditVersionRef.current,
    saving: cloudSavingRef.current, bulkBusy: bulkImportBusyRef.current, libraryBusy: libraryBusyRef.current,
    visible: document.visibilityState === 'visible',
  }), [])
  const applyPortalSnapshot = useCallback((snapshot: PortalCloudSnapshot<RemotePortalPayload>) => {
    const payload = snapshot.payload
    cloudRawPayloadRef.current = structuredClone(payload)
    if (!payload.plannerState || typeof payload.plannerState !== 'object') throw new Error('Çevrimiçi liste kaydı okunamadı. Yerel kayıtla değiştirilmedi.')
    const nextPlannerState = sanitizePlannerState(payload.plannerState as Partial<PlannerState>, buildFallbackState())
    const nextBindings = sanitizeUserBindings(payload.userBindings)
    cloudPayloadRef.current = JSON.stringify(buildRemotePayload(nextPlannerState, nextBindings))
    cloudRevisionRef.current = snapshot.updatedAt
    cloudHydratedRef.current = true
    cloudCanWriteRef.current = isCloudWriteEnabled && adminCloudWriteUnlockedRef.current && portalViewRef.current.role === 'admin'
    latestDataRef.current = nextPlannerState
    setDataState(nextPlannerState)
    setUserBindingsState(nextBindings)
    setPortalHasSnapshot(true)
    setCloudLastSavedAt(snapshot.updatedAt)
    setCloudState('ready')
    setCloudStateText(isCloudWriteEnabled ? adminCloudWriteUnlockedRef.current ? 'Bulut kaydı aktif.' : CLOUD_AUTH_LOCKED_TEXT : CLOUD_READ_ONLY_TEXT)
  }, [])
  const acceptPortalSave = useCallback((snapshot: PortalCloudSnapshot<RemotePortalPayload>, submitted: RemotePortalPayload) => {
    const plannerState = sanitizePlannerState(snapshot.payload.plannerState as Partial<PlannerState>, buildFallbackState())
    const bindings = sanitizeUserBindings(snapshot.payload.userBindings)
    const savedView = buildRemotePayload(plannerState, bindings)
    const currentView = JSON.parse(portalViewRef.current.payload) as RemotePortalPayload
    const nextView = mergeSavedScheduleView(submitted, savedView, currentView)
    cloudRawPayloadRef.current = structuredClone(snapshot.payload)
    cloudPayloadRef.current = JSON.stringify(savedView)
    cloudRevisionRef.current = snapshot.updatedAt
    latestDataRef.current = nextView.plannerState as PlannerState
    setDataState(nextView.plannerState as PlannerState)
    setUserBindingsState(sanitizeUserBindings(nextView.userBindings))
    setCloudState('ready')
    setCloudStateText('Bulut kaydı aktif.')
    setCloudLastSavedAt(snapshot.updatedAt)
  }, [])
  const refreshPublishedPortal = useCallback(async (initial = false): Promise<boolean> => {
    if (portalRefreshPromise.current) {
      const result = await portalRefreshPromise.current
      if (cloudHydratedRef.current || !portalRefreshContext().accessMode) return result
    }
    const start = portalRefreshContext()
    if (!isSupabaseConfigured || !canStartPortalRefresh(start)) return false
    const token = start.accessMode === 'assistant' ? getPersonalToken() || safeReadAssistantAccessToken() : ''
    if (!start.hydrated) { setPortalReadPending(true); setPortalRefreshError(''); setCloudState('checking'); setCloudStateText('Çevrimiçi liste yükleniyor…') }
    const run = async () => {
      try {
        if (start.hydrated && !initial) {
          const revision = await readPortalRevision(token)
          if (!canAdoptPortalRefresh(start, portalRefreshContext())) return false
          if (revision?.updatedAt === start.revision) {
            setPortalLastCheckedAt(new Date().toISOString()); setPortalRefreshError('')
            setCloudState('ready')
            setCloudStateText(isCloudWriteEnabled ? adminCloudWriteUnlockedRef.current ? 'Bulut kaydı aktif.' : CLOUD_AUTH_LOCKED_TEXT : CLOUD_READ_ONLY_TEXT)
            return true
          }
        }
        const snapshot = await readPortalState<RemotePortalPayload>(token)
        if (!canAdoptPortalRefresh(start, portalRefreshContext())) return false
        if (!snapshot) throw new Error('Çevrimiçi liste bulunamadı. Yerel örnek veriyle değiştirilmedi.')
        applyPortalSnapshot(snapshot)
        setPortalLastCheckedAt(new Date().toISOString())
        setPortalRefreshError('')
        return true
      } catch (error) {
        const current = portalRefreshContext()
        if (start.accessMode !== current.accessMode || token !== (current.accessMode === 'assistant' ? getPersonalToken() || safeReadAssistantAccessToken() : '')) return false
        const message = error instanceof Error ? error.message : 'Liste yenilenemedi.'
        setPortalRefreshError(message)
        if (isPortalAccessError(error)) {
          cloudCanWriteRef.current = false
          setCloudState('error'); setCloudStateText('Liste erişimi için yeniden giriş gerekli.')
          if (start.accessMode === 'assistant') {
            const wasPersonal = Boolean(getPersonalToken())
            setPersonalToken(''); setPersonalActor(null); storeAssistantAccessToken(''); setAssistantAccessRemembered(false); setSession(null); setLoginView(wasPersonal ? 'assistant' : 'assistant-password'); setAssistantUserPickerOpen(false)
            setNotice({ type: 'warn', text: 'Oturumun sona erdi. Şifrenle yeniden giriş yap.' })
          } else {
            portalAuthExpiredRef.current = true
            adminCloudWriteUnlockedRef.current = false; setIsAdminCloudAuthVerified(false); setAdminCloudAuthStatus('signed-out'); setAdminCloudAuthMessage('Admin oturumunu yeniden doğrula. Kaydedilmemiş düzenlemelerin korunuyor.')
          }
        } else if (!current.hydrated) { setCloudState('error'); setCloudStateText(message) }
        return false
      } finally { setPortalReadPending(false); portalRefreshPromise.current = null }
    }
    const pending = run()
    portalRefreshPromise.current = pending
    return pending
  }, [applyPortalSnapshot, portalRefreshContext])

  const handleDutyPlannerPublished = useCallback((payload: PublishedPortalPayload, revision: string) => {
    cloudRawPayloadRef.current = structuredClone(payload)
    const nextPlannerState = payload.plannerState as PlannerState
    const nextBindings = sanitizeUserBindings(payload.userBindings)
    // The RPC returned the committed snapshot. Keep the portal's autosave CAS in step with it.
    cloudPayloadRef.current = JSON.stringify(buildRemotePayload(nextPlannerState, nextBindings))
    cloudRevisionRef.current = revision
    cloudCanWriteRef.current = isCloudWriteEnabled && adminCloudWriteUnlockedRef.current
    if (cloudSaveTimerRef.current) clearTimeout(cloudSaveTimerRef.current)
    cloudSaveTimerRef.current = null
    latestDataRef.current = nextPlannerState
    setDataState(nextPlannerState)
    setUserBindingsState(nextBindings)
    setPortalHasSnapshot(true)
    setPortalLastCheckedAt(new Date().toISOString())
    setPortalRefreshError('')
    setCloudLastSavedAt(revision)
    setCloudState('ready')
    setCloudStateText(isCloudWriteEnabled ? 'Bulut kaydı aktif.' : CLOUD_READ_ONLY_TEXT)
  }, [])

  const closeDutyPlanner = useCallback(() => {
    setDutyPlannerOpen(false)
    setPortalRefreshNonce(value => value + 1)
    const url = new URL(window.location.href)
    url.searchParams.delete('module')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  }, [])

  const confirmLeaveRequestEditor = () => {
    if (Object.values(requestEditorRefs.current).some(editor => editor.busy)) { showWarning('İstek kaydı devam ediyor; tamamlanmasını bekle.'); return false }
    return !Object.values(requestEditorRefs.current).some(editor => editor.dirty) || window.confirm('İstek ekranında gönderilmemiş değişiklikler var. Kaydetmeden bu bölümden çıkılsın mı?')
  }
  const confirmLeaveLibrary = () => {
    if (libraryBusyRef.current) { showWarning('İçerik kaydı devam ediyor; tamamlanmasını bekle.'); return false }
    return !libraryDirtyRef.current || window.confirm('Rehberde kaydedilmemiş değişiklikler var. Kaydetmeden bu bölümden çıkılsın mı?')
  }

  const openDutyPlanner = () => {
    if (!isSupabaseConfigured || !isSecureCloudWriteUnlocked || !canManageDuty) {
      showWarning('Çevrimiçi nöbet planlamak için güvenli admin girişi gerekli.')
      return
    }
    if (cloudState !== 'ready' || isCloudSaving || cloudPayload !== cloudPayloadRef.current) {
      showWarning('Önce çalışma listesindeki değişikliklerin kaydedilmesini bekle.')
      return
    }
    if (!confirmLeaveLibrary() || !confirmLeaveRequestEditor()) return
    const url = new URL(window.location.href)
    url.searchParams.set('module', 'nobet')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    setDutyPlannerOpen(true)
  }

  useEffect(() => {
    if (typeof document === 'undefined') {
      return
    }
    document.body.classList.toggle('table-pan-unlocked', isTableLikeFullscreenOpen)
    return () => {
      document.body.classList.remove('table-pan-unlocked')
    }
  }, [isTableLikeFullscreenOpen])

  useEffect(() => {
    safeStorageSetItem(STORAGE_KEY, JSON.stringify(data))
  }, [data])

  useEffect(() => {
    if (typeof window !== 'undefined') {
      safeStorageSetItem(USER_BINDING_KEY, JSON.stringify(userBindings))
    }
  }, [userBindings])

  useEffect(() => {
    if (typeof window !== 'undefined') {
      safeStorageSetItem(ADMIN_LOGIN_GUARD_KEY, JSON.stringify(adminLoginGuard))
    }
  }, [adminLoginGuard])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }
    const normalizedEmail = adminCloudAuthEmail.trim()
    if (normalizedEmail) {
      safeStorageSetItem(ADMIN_AUTH_EMAIL_KEY, normalizedEmail)
    } else {
      safeStorageRemoveItem(ADMIN_AUTH_EMAIL_KEY)
    }
  }, [adminCloudAuthEmail])

  useEffect(() => {
    if (!isSupabaseAdminAuthRequired) {
      adminCloudWriteUnlockedRef.current = true
      setIsAdminCloudAuthVerified(true)
      setAdminCloudAuthStatus('disabled')
      setAdminCloudAuthMessage('Güvenli admin modu kapalı.')
      return
    }

    if (!isSupabaseConfigured || !supabase) {
      adminCloudWriteUnlockedRef.current = false
      cloudCanWriteRef.current = false
      setIsAdminCloudAuthVerified(false)
      setAdminCloudAuthStatus('error')
      setAdminCloudAuthMessage('Güvenli admin girişi için Supabase bağlantısı gerekli.')
      return
    }

    const client = supabase
    let cancelled = false
    let authRevision = 0
    let authTimer: ReturnType<typeof setTimeout> | undefined

    const lockCloudWrite = () => {
      adminCloudWriteUnlockedRef.current = false
      cloudCanWriteRef.current = false
      setIsAdminCloudAuthVerified(false)
    }

    const verifyPortalAdmin = async (userId: string, email: string | null | undefined, revision: number) => {
      setAdminCloudAuthStatus('checking')
      setAdminCloudAuthMessage('Güvenli admin yetkisi kontrol ediliyor...')

      const { data: adminRow, error } = await withPortalReadTimeout(signal => client
        .from('portal_admins')
        .select('user_id')
        .eq('user_id', userId)
        .abortSignal(signal).maybeSingle())

      if (cancelled || revision !== authRevision) {
        return false
      }

      if (error) {
        lockCloudWrite()
        setAdminCloudAuthStatus('error')
        setAdminCloudAuthMessage('portal_admins tablosu veya RLS kurulumu hazır değil.')
        return false
      }

      if (!adminRow) {
        lockCloudWrite()
        setAdminCloudAuthStatus('unauthorized')
        setAdminCloudAuthMessage('Bu Supabase kullanıcısı portal admini olarak yetkili değil.')
        return false
      }

      adminCloudWriteUnlockedRef.current = true
      cloudCanWriteRef.current = cloudHydratedRef.current && isCloudWriteEnabled
      setIsAdminCloudAuthVerified(true)
      setAdminCloudAuthStatus('signed-in')
      setAdminCloudAuthMessage('Güvenli admin oturumu aktif.')
      if (portalAuthExpiredRef.current) { portalAuthExpiredRef.current = false; setCloudState('ready') }
      if (email) {
        setAdminCloudAuthEmail(email)
      }
      if (cloudHydratedRef.current) {
        setCloudStateText(isCloudWriteEnabled ? 'Bulut kaydı aktif.' : CLOUD_READ_ONLY_TEXT)
      }
      return true
    }

    // INITIAL_SESSION also covers restored logins. Defer queries until the auth callback
    // has returned so they cannot wait on the session lock that invoked this callback.
    const { data: authListener } = client.auth.onAuthStateChange((_event, nextSession) => {
      const revision = ++authRevision
      clearTimeout(authTimer)
      if (!nextSession?.user) {
        lockCloudWrite()
        setAdminCloudAuthStatus('signed-out')
        setAdminCloudAuthMessage('Güvenli admin girişi gerekli.')
        return
      }
      authTimer = setTimeout(() => {
        if (cancelled || revision !== authRevision) return
        void verifyPortalAdmin(nextSession.user.id, nextSession.user.email, revision).catch(() => {
          if (cancelled || revision !== authRevision) return
          lockCloudWrite()
          setAdminCloudAuthStatus('error')
          setAdminCloudAuthMessage('Admin yetkisi doğrulanamadı. Bağlantını kontrol edip yeniden giriş yap.')
        })
      }, 0)
    })

    return () => {
      cancelled = true
      clearTimeout(authTimer)
      authListener.subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    setBlockClockMs(Date.now())
    const nextBlockedUntil = Math.max(
      adminLoginGuard.blockedUntil,
      assistantAccessBlockedUntil,
    )
    if (nextBlockedUntil <= Date.now()) {
      return
    }
    const timer = window.setInterval(() => {
      setBlockClockMs(Date.now())
    }, 1000)
    return () => {
      window.clearInterval(timer)
    }
  }, [adminLoginGuard.blockedUntil, assistantAccessBlockedUntil])

  useEffect(() => {
    if (!adminLoginGuard.blockedUntil || adminBlockRemainingMs > 0) {
      return
    }
    setAdminLoginGuard((previous) =>
      previous.blockedUntil
        ? {
            ...previous,
            blockedUntil: 0,
          }
      : previous,
    )
  }, [adminBlockRemainingMs, adminLoginGuard.blockedUntil])

  useEffect(() => {
    if (!assistantAccessBlockedUntil || assistantAccessBlockRemainingMs > 0) {
      return
    }
    setAssistantAccessBlockedUntil(0)
  }, [assistantAccessBlockRemainingMs, assistantAccessBlockedUntil])

  useEffect(() => {
    const scroller = plannerMonthDayScrollerRef.current
    if (!scroller) {
      return
    }

    const activeButton = scroller.querySelector<HTMLButtonElement>(
      `[data-planner-day="${activePlannerDay}"]`,
    )
    if (!activeButton) {
      return
    }

    window.requestAnimationFrame(() => {
      const left = activeButton.offsetLeft - scroller.clientWidth * 0.12
      scroller.scrollTo({
        left: Math.max(0, left),
        behavior: 'smooth',
      })
    })
  }, [activePlannerDay, plannerMonth])

  useEffect(() => {
    if (!isSupabaseConfigured) {
      cloudHydratedRef.current = true; cloudCanWriteRef.current = false
      setCloudState('offline'); setCloudStateText('Bulut kaydı kapalı (Supabase ayarı eksik).')
      return
    }
    if (!portalAccessMode) {
      cloudCanWriteRef.current = false
      if (!cloudHydratedRef.current) { setCloudState('checking'); setCloudStateText('Liste için giriş gerekli.') }
      return
    }
    const refresh = () => { void refreshPublishedPortal(!cloudHydratedRef.current) }
    refresh()
    const timer = window.setInterval(refresh, 30_000)
    window.addEventListener('focus', refresh)
    const visible = () => { if (document.visibilityState === 'visible') refresh() }
    document.addEventListener('visibilitychange', visible)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', visible) }
  }, [portalAccessMode, portalRefreshNonce, refreshPublishedPortal])

  useEffect(() => {
    if (!canWritePlanning) cloudCanWriteRef.current = false
    else if (portalHasSnapshot && isSecureCloudWriteUnlocked && cloudState === 'ready') cloudCanWriteRef.current = isCloudWriteEnabled && adminCloudWriteUnlockedRef.current
  }, [session, portalHasSnapshot, isSecureCloudWriteUnlocked, cloudState, canWritePlanning])

  useEffect(() => {
    if (
      dutyPlannerOpen ||
      isCloudSaving ||
      !canWritePlanning ||
      !isSupabaseConfigured ||
      !supabase ||
      !cloudHydratedRef.current ||
      !isCloudWriteEnabled ||
      !cloudCanWriteRef.current
    ) {
      return
    }
    if (cloudPayload === cloudPayloadRef.current) {
      return
    }

    if (cloudSaveTimerRef.current) {
      clearTimeout(cloudSaveTimerRef.current)
      cloudSaveTimerRef.current = null
    }

    cloudSaveTimerRef.current = setTimeout(() => {
      const persistCloudState = async () => {
        if (!supabase) {
          return
        }
        setIsCloudSaving(true)
        const payloadObject = JSON.parse(cloudPayload) as {
          plannerState: PlannerState
          userBindings: Record<string, string>
        }

        try {
          const permittedPayload = scopedSchedulePayload(cloudRawPayloadRef.current, payloadObject, { full: canManageAll, daily: canManageDaily, duty: canManageDuty })
          const saved = await savePortalState(permittedPayload, cloudRevisionRef.current, 'auto-save')
          acceptPortalSave(saved, payloadObject)
          if (canManageAll) {
            try {
              const provisioned = await provisionPersonalAccounts()
              if (provisioned.credentials.length) setNewCredentials(previous => [...previous.filter(existing => !provisioned.credentials.some(item => item.id === existing.id)), ...provisioned.credentials])
              if (provisioned.incomplete) setNotice({ type: 'warn', text: 'Oluşturulan şifreleri aşağıdan alabilirsin. Kalan hesaplar için Yetkilendirme → Eksik hesapları tamamla seçeneğini kullan. Şifresi görünmeyen oluşturulmuş hesapları Şifreler bölümünden sıfırla.' })
            } catch { setNotice({type:'warn',text:'Liste kaydedildi; yeni şifrelerin tamamı alınamadı. Yetkilendirme bölümünden eksik hesapları tamamla. Hesap hazırsa ama şifresi görünmüyorsa Şifreler bölümünden sıfırla.'}) }
          }
        } catch (cause) {
          cloudCanWriteRef.current = false
          setCloudState('error')
          setCloudStateText(cause instanceof Error ? cause.message : CLOUD_CONFLICT_TEXT)
        } finally { setIsCloudSaving(false) }
      }

      void persistCloudState()
    }, REMOTE_SAVE_DEBOUNCE_MS)

    return () => {
      if (cloudSaveTimerRef.current) {
        clearTimeout(cloudSaveTimerRef.current)
        cloudSaveTimerRef.current = null
      }
    }
  }, [cloudPayload, dutyPlannerOpen, isAdminCloudAuthVerified, session, cloudState, isCloudSaving, setIsCloudSaving, canWritePlanning, canManageAll, canManageDaily, canManageDuty, acceptPortalSave])

  useEffect(() => {
    if (
      (loginView !== 'assistant' && loginView !== 'choose') ||
      assistantUsernameInput.trim() ||
      assistantLoginManuallyClearedRef.current
    ) {
      return
    }
    if (typeof window === 'undefined') {
      return
    }

    const lastUser = safeStorageGetItem(LAST_ASSISTANT_USER_KEY)?.trim() ?? ''
    if (!lastUser) {
      return
    }
    const lowerLastUser = lastUser.toLocaleLowerCase('tr')
    const matchingAccount = assistantAccounts.find(
      (account) =>
        account.assistantName.toLocaleLowerCase('tr') === lowerLastUser ||
        account.username === lowerLastUser,
    )
    if (matchingAccount) {
      setAssistantUsernameInput(matchingAccount.assistantName)
    }
  }, [assistantAccounts, assistantUsernameInput, loginView])

  useEffect(() => {
    // Initial hydration must not be invalidated by a no-op binding cleanup.
    if (!canManageAll || !portalHasSnapshot) return
    const validNameByKey = new Map(
      data.assistants.map((assistant) => [assistant.toLocaleLowerCase('tr'), assistant] as const),
    )
    const next = Object.fromEntries(
      Object.entries(userBindings).flatMap(([rawKey, rawValue]) => {
        const key = rawKey.trim().toLocaleLowerCase('tr')
        const value = normalizeAssistantName(String(rawValue))
        if (!value) return []
        const validName = validNameByKey.get(value.toLocaleLowerCase('tr'))
        if (!validName || key !== validName.toLocaleLowerCase('tr')) return []
        return [[validName.toLocaleLowerCase('tr'), validName] as const]
      }),
    ) as Record<string, string>
    const previousKeys = Object.keys(userBindings)
    if (previousKeys.length === Object.keys(next).length && previousKeys.every((key) => userBindings[key] === next[key])) return
    setUserBindings(next)
  }, [data.assistants, userBindings, setUserBindings, canManageAll, portalHasSnapshot])

  useEffect(() => {
    if (loginView !== 'assistant' && assistantUserPickerOpen) {
      setAssistantUserPickerOpen(false)
    }
  }, [assistantUserPickerOpen, loginView])

  useEffect(() => {
    if (!canManageDaily || dutyPlannerOpen || !cloudHydratedRef.current || portalRefreshPromise.current || latestDataRef.current.weekStartISO === currentWeekStartISO) return
    setData((previous) =>
      previous.weekStartISO === currentWeekStartISO
        ? previous
        : {
            ...previous,
            weekStartISO: currentWeekStartISO,
          },
    )
  }, [currentWeekStartISO, dutyPlannerOpen, cloudLastSavedAt, portalReadPending, portalLastCheckedAt, setData, canManageDaily])

  useEffect(() => {
    if (!session) {
      return
    }

    setMode(session.role === 'admin' ? 'admin' : 'observer')
    if (session.role === 'assistant') {
      setObserverSection('myPanel')
      setAssistantMonthlyTableOpen(false)
      setObserverDutyListOpen(false)
      setAssistantTableMonthDraft(observerMonth)
      setAssistantTableMonthActive(observerMonth)
      setObserverDutyMonthDraft(observerMonth)
      setObserverDutyMonthActive(observerMonth)
      if (session.assistantName) {
        setObserverAssistant(session.assistantName)
      }
    }
  }, [observerMonth, session])

  useEffect(() => {
    if (
      !observerAssistant &&
      session?.role === 'assistant' &&
      session.assistantName &&
      data.assistants.includes(session.assistantName)
    ) {
      setObserverAssistant(session.assistantName)
      return
    }

    if (!observerPersonOptions.includes(observerAssistant)) {
      setObserverAssistant(observerPersonOptions[0] ?? '')
    }
  }, [data.assistants, observerAssistant, observerPersonOptions, session])

  useEffect(() => {
    if (
      observerRollingWeekOptions.length &&
      !observerRollingWeekOptions.some((week) => week.weekStartISO === observerWeeklyWeekStart)
    ) {
      setObserverWeeklyWeekStart(currentWeekStartISO)
    }
  }, [currentWeekStartISO, observerRollingWeekOptions, observerWeeklyWeekStart])

  useEffect(() => {
    if (
      observerRollingWeekOptions.length &&
      !observerRollingWeekOptions.some((week) => week.weekStartISO === observerDailyWeekStart)
    ) {
      setObserverDailyWeekStart(currentWeekStartISO)
      setObserverDay(todayISO)
      return
    }

    if (!observerDailyWeekDays.some((day) => day.key === observerDay)) {
      const preferredDay = observerDailyWeekDays.find((day) => day.key === todayISO)
      setObserverDay(preferredDay?.key ?? observerDailyWeekDays[0]?.key ?? todayISO)
    }
  }, [
    currentWeekStartISO,
    observerDailyWeekDays,
    observerDailyWeekStart,
    observerDay,
    observerRollingWeekOptions,
    todayISO,
  ])

  useEffect(() => {
    if (!observerWeekSpecialistOptions.includes(observerWeekSpecialist)) {
      setObserverWeekSpecialist(observerWeekSpecialistOptions[0] ?? '')
    }
  }, [observerWeekSpecialist, observerWeekSpecialistOptions])

  useEffect(() => {
    const scrollItemToStart = (container: HTMLDivElement | null, selector: string) => {
      if (!container) {
        return
      }

      const target = container.querySelector<HTMLElement>(selector)
      if (!target) {
        return
      }

      const scrollToTarget = () => {
        const containerRect = container.getBoundingClientRect()
        const targetRect = target.getBoundingClientRect()
        const left = Math.max(0, targetRect.left - containerRect.left + container.scrollLeft)
        container.scrollTo({ left, behavior: 'auto' })
      }

      window.requestAnimationFrame(scrollToTarget)
      window.setTimeout(scrollToTarget, 80)
    }

    if (observerSection === 'personWeek') {
      scrollItemToStart(observerWeeklyScrollerRef.current, `[data-week-start="${currentWeekStartISO}"]`)
    }

    if (observerSection === 'dailyMap') {
      scrollItemToStart(
        observerDailyWeekScrollerRef.current,
        `[data-week-start="${observerDailyWeekStart}"]`,
      )
      scrollItemToStart(observerDailyDayScrollerRef.current, `[data-day-key="${observerDay}"]`)
    }
  }, [
    currentWeekStartISO,
    observerDailyWeekStart,
    observerDay,
    observerRollingWeekOptions,
    observerSection,
  ])

  useEffect(() => {
    if (!plannerMonthDays.length) {
      if (activePlannerDay) {
        setActivePlannerDay('')
      }
      return
    }

    if (!plannerMonthDays.includes(activePlannerDay)) {
      const preferredDay = plannerMonthDays.includes(todayISO) ? todayISO : plannerMonthDays[0]
      setActivePlannerDay(preferredDay)
    }
  }, [activePlannerDay, plannerMonthDays, todayISO])

  useEffect(() => {
    if (!observerWeekRoomOptions.length) {
      if (observerWeekRoom) {
        setObserverWeekRoom('')
      }
      return
    }

    if (!observerWeekRoomOptions.some((location) => location.id === observerWeekRoom)) {
      setObserverWeekRoom(observerWeekRoomOptions[0]?.id ?? '')
    }
  }, [observerWeekRoom, observerWeekRoomOptions])

  useEffect(() => {
    if (!assistantInputLevels.length) {
      if (assistantRankInput !== 1) {
        setAssistantRankInput(1)
      }
      return
    }

    if (!assistantInputLevels.includes(assistantRankInput)) {
      setAssistantRankInput(assistantInputLevels[assistantInputLevels.length - 1] ?? 1)
    }
  }, [assistantInputLevels, assistantRankInput])

  const showWarning = (text: string) => setNotice({ type: 'warn', text })
  const showSuccess = (text: string) => setNotice({ type: 'ok', text })
  const isPlannerDayInEditMode = (dayKey: string): boolean => Boolean(plannerEditModes[dayKey])
  const ensurePlannerDayInEditMode = (dayKey: string): boolean => {
    if (isPlannerDayInEditMode(dayKey)) {
      return true
    }
    showWarning(`${dayKey} için önce "Değiştir" butonuna bas.`)
    return false
  }
  const getPlannerStateForDay = (dayKey: string): PlannerState => {
    if (!isPlannerDayInEditMode(dayKey)) {
      return data
    }
    const dayDraftAssignments = cloneDayLocationAssignments(
      plannerDraftAssignments[dayKey] ?? data.manualAssignments[dayKey],
    )
    const dayDraftRotatorAssignments = cloneRotatorDayAssignments(
      plannerDraftRotatorAssignments[dayKey] ?? data.rotatorAssignments[dayKey],
    )
    return {
      ...data,
      manualAssignments: {
        ...data.manualAssignments,
        [dayKey]: dayDraftAssignments,
      },
      rotatorAssignments: {
        ...data.rotatorAssignments,
        [dayKey]: dayDraftRotatorAssignments,
      },
    }
  }

  const openAssistantAccess = async (target: AssistantAccessTarget) => {
    setNotice(null)
    setAssistantAccessTarget(target)
    if (target === 'assistant') { setPersonalPin(''); setLoginView('assistant'); return }
    const rememberedToken = safeReadAssistantAccessToken()
    if (!rememberedToken) {
      setAssistantAccessRemembered(false)
      setLoginView('assistant-password')
      return
    }

    if (!isSupabaseConfigured || !supabase) {
      storeAssistantAccessToken('')
      setAssistantAccessRemembered(false)
      setLoginView('assistant-password')
      showWarning('Asistan şifresini doğrulamak için Supabase bağlantısı gerekli.')
      return
    }

    setAssistantAccessChecking(true)
    try {
      const { data: isValid, error } = await supabase.rpc(
        VALIDATE_ASSISTANT_ACCESS_RPC,
        { p_access_token: rememberedToken },
      )

      if (error) {
        storeAssistantAccessToken('')
        setAssistantAccessRemembered(false)
        setLoginView('assistant-password')
        showWarning(
          'Asistan şifre sistemi hazır değil. Supabase üzerinde 005 SQL dosyasını çalıştır.',
        )
        return
      }

      if (isValid === true) {
        setAssistantAccessRemembered(true)
        if (target === 'specialist') {
          loginAsSpecialist()
        } else {
          setLoginView('assistant')
        }
        return
      }

      storeAssistantAccessToken('')
      setAssistantAccessRemembered(false)
      setLoginView('assistant-password')
      showWarning('Şifre değişti veya cihaz doğrulaması iptal edildi. Lütfen tekrar şifre gir.')
    } finally {
      setAssistantAccessChecking(false)
    }
  }

  const verifyAssistantAccessPassword = async () => {
    if (assistantAccessBlockRemainingMs > 0) {
      showWarning(
        `Bu cihazda asistan girişi geçici olarak bloke. ${formatRemainingBlock(
          assistantAccessBlockRemainingMs,
        )} sonra tekrar dene.`,
      )
      return
    }

    if (!assistantAccessPassword) {
      showWarning('Asistan giriş şifresini yaz.')
      return
    }

    if (!isSupabaseConfigured || !supabase) {
      showWarning('Asistan şifresini doğrulamak için Supabase bağlantısı gerekli.')
      return
    }

    const deviceId = getOrCreateAssistantAccessDeviceId()
    const deviceHash = await sha256Hex(deviceId)
    if (!deviceHash) {
      showWarning('Bu tarayıcı güvenli cihaz doğrulamasını desteklemiyor.')
      return
    }

    setAssistantAccessChecking(true)
    try {
      const { data: verificationData, error } = await supabase.rpc(
        VERIFY_ASSISTANT_ACCESS_RPC,
        {
          p_password: assistantAccessPassword,
          p_device_hash: deviceHash,
        },
      )

      if (error) {
        showWarning(
          'Asistan şifre sistemi hazır değil. Supabase üzerinde 005 SQL dosyasını çalıştır.',
        )
        return
      }

      const row = (
        Array.isArray(verificationData) ? verificationData[0] : verificationData
      ) as AssistantAccessVerificationRow | null
      const blockedUntil =
        typeof row?.blocked_until === 'string'
          ? Date.parse(row.blocked_until)
          : 0

      if (row?.success === true && typeof row.access_token === 'string') {
        storeAssistantAccessToken(row.access_token)
        setAssistantAccessPassword('')
        setAssistantAccessBlockedUntil(0)
        setAssistantAccessRemembered(true)
        if (assistantAccessTarget === 'specialist') {
          loginAsSpecialist()
        } else {
          setLoginView('assistant')
          showSuccess('Bu cihaz, uzman şifresi değişene kadar hatırlandı.')
        }
        return
      }

      if (Number.isFinite(blockedUntil) && blockedUntil > Date.now()) {
        setAssistantAccessBlockedUntil(blockedUntil)
        showWarning(
          `5 yanlış deneme yapıldı. Bu cihazda asistan girişi ${formatRemainingBlock(
            blockedUntil - Date.now(),
          )} bloke edildi.`,
        )
        return
      }

      const attemptsRemaining =
        typeof row?.attempts_remaining === 'number'
          ? Math.max(0, Math.floor(row.attempts_remaining))
          : null
      showWarning(
        attemptsRemaining === null
          ? 'Asistan giriş şifresi hatalı.'
          : `Asistan giriş şifresi hatalı. Blok uygulanmadan önce ${attemptsRemaining} deneme kaldı.`,
      )
    } finally {
      setAssistantAccessChecking(false)
    }
  }

  const changeAssistantAccessPassword = async () => {
    if (!assistantPasswordNew || !assistantPasswordConfirm) {
      showWarning('Yeni şifreyi iki kutuya da yaz.')
      return
    }
    if (assistantPasswordNew !== assistantPasswordConfirm) {
      showWarning('Yeni şifreler birbiriyle eşleşmiyor.')
      return
    }
    if (assistantPasswordNew.length < 8 || assistantPasswordNew.length > 128) {
      showWarning('Asistan şifresi 8 ile 128 karakter arasında olmalı.')
      return
    }
    if (!isSupabaseConfigured || !supabase) {
      showWarning('Şifreyi değiştirmek için Supabase bağlantısı gerekli.')
      return
    }

    setAssistantPasswordSaving(true)
    try {
      if (!canManageAll) { showWarning('Şifre ayarı için tam yönetim yetkisi gerekli.'); return }

      const { error } = await supabase.rpc(CHANGE_ASSISTANT_ACCESS_PASSWORD_RPC, {
        p_new_password: assistantPasswordNew,
      })
      if (error) {
        showWarning(
          error.code === '42501'
            ? 'Bu Supabase hesabı portal admini olarak yetkili değil.'
            : 'Şifre değiştirilemedi. 005 SQL dosyasının Supabase üzerinde çalıştırıldığını kontrol et.',
        )
        return
      }

      storeAssistantAccessToken('')
      setAssistantAccessRemembered(false)
      setAssistantPasswordNew('')
      setAssistantPasswordConfirm('')
      showSuccess(
        'Asistan giriş şifresi değiştirildi. Daha önce hatırlanan tüm cihazlar yeniden şifre isteyecek.',
      )
    } finally {
      setAssistantPasswordSaving(false)
    }
  }

  const loginAsAdmin = async () => {
    if (getPersonalToken()) { await logoutPersonal(); setPersonalActor(null) }
    // Event handler: read the clock when the admin presses Giriş, never during render.
    // eslint-disable-next-line react-hooks/purity
    const now = Date.now()
    if (adminLoginGuard.blockedUntil > now) {
      showWarning(`Çok fazla yanlış deneme. ${formatRemainingBlock(adminLoginGuard.blockedUntil - now)} sonra tekrar dene.`)
      return
    }

    const passwordCandidate = passwordInput.trim()
    const passwordAccepted =
      adminLoginGuard.rememberedAdmin && !passwordCandidate
        ? true
        : (await sha256Hex(passwordCandidate)) === APP_PASSWORD_HASH

    if (!passwordAccepted) {
      const nextFailedAttempts = adminLoginGuard.failedAttempts + 1
      let blockedUntil = 0
      let blockDurationMs = 0

      if (nextFailedAttempts % ADMIN_BLOCK_STEP === 0) {
        blockDurationMs = nextFailedAttempts >= ADMIN_BLOCK_STEP * 2 ? ADMIN_SECOND_BLOCK_MS : ADMIN_FIRST_BLOCK_MS
        blockedUntil = now + blockDurationMs
      }

      setAdminLoginGuard((previous) => ({
        ...previous,
        failedAttempts: nextFailedAttempts,
        blockedUntil,
      }))

      if (blockedUntil > 0) {
        showWarning(
          `Şifre hatalı. ${nextFailedAttempts}. yanlış deneme sonrası giriş ${formatRemainingBlock(blockDurationMs)} bloke edildi.`,
        )
      } else {
        const remainingToBlock = ADMIN_BLOCK_STEP - (nextFailedAttempts % ADMIN_BLOCK_STEP)
        showWarning(
          `Şifre hatalı. Lütfen tekrar dene.${remainingToBlock > 0 ? ` ${remainingToBlock} yanlış sonra blok uygulanır.` : ''}`,
        )
      }
      return
    }

    if (isSupabaseAdminAuthRequired) {
      if (!isSupabaseConfigured || !supabase) {
        showWarning('Güvenli admin girişi için Supabase bağlantısı gerekli.')
        return
      }

      if (!isAdminCloudAuthVerified) {
        const email = adminCloudAuthEmail.trim()
        const cloudPassword = adminCloudAuthPassword.trim()

        if (!email || !cloudPassword) {
          showWarning('Güvenli modda Supabase admin e-posta ve şifresi de gerekli.')
          return
        }

        setAdminCloudAuthStatus('checking')
        setAdminCloudAuthMessage('Supabase admin girişi yapılıyor...')

        const { data: authData, error: signInError } = await supabase.auth.signInWithPassword({
          email,
          password: cloudPassword,
        })

        if (signInError || !authData.user) {
          adminCloudWriteUnlockedRef.current = false
          cloudCanWriteRef.current = false
          setIsAdminCloudAuthVerified(false)
          setAdminCloudAuthStatus('signed-out')
          setAdminCloudAuthMessage('Supabase admin girişi başarısız.')
          showWarning('Supabase admin e-posta veya şifresi hatalı.')
          return
        }

        const { data: adminRow, error: adminError } = await supabase
          .from('portal_admins')
          .select('user_id')
          .eq('user_id', authData.user.id)
          .maybeSingle()

        if (adminError || !adminRow) {
          await supabase.auth.signOut()
          adminCloudWriteUnlockedRef.current = false
          cloudCanWriteRef.current = false
          setIsAdminCloudAuthVerified(false)
          setAdminCloudAuthStatus(adminError ? 'error' : 'unauthorized')
          setAdminCloudAuthMessage(
            adminError
              ? 'portal_admins tablosu veya RLS kurulumu hazır değil.'
              : 'Bu Supabase kullanıcısı portal admini olarak yetkili değil.',
          )
          showWarning(
            adminError
              ? 'Güvenli admin tablosu hazır değil. 003 SQL dosyası uygulanmalı.'
              : 'Bu Supabase kullanıcısı portal admini olarak yetkilendirilmemiş.',
          )
          return
        }

        adminCloudWriteUnlockedRef.current = true
        cloudCanWriteRef.current = cloudHydratedRef.current && isCloudWriteEnabled
        setIsAdminCloudAuthVerified(true)
        setAdminCloudAuthStatus('signed-in')
        setAdminCloudAuthMessage('Güvenli admin oturumu aktif.')
        if (portalAuthExpiredRef.current) { portalAuthExpiredRef.current = false; setCloudState('ready') }
        setAdminCloudAuthEmail(email)
      }
    }

    setAdminLoginGuard({
      failedAttempts: 0,
      blockedUntil: 0,
      rememberedAdmin: true,
    })
    setSession({ role: 'admin' })
    setPasswordInput('')
    setAdminCloudAuthPassword('')
    setNotice(null)
  }

  const recordAssistantLoginEvent = useCallback(async (personName: string) => {
    if (!isSupabaseConfigured || !supabase) {
      return
    }

    if (typeof window !== 'undefined') {
      try {
        const response = await fetch('/api/login-event', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ personName }),
        })
        const contentType = response.headers.get('content-type') ?? ''
        if (response.ok && contentType.includes('application/json')) {
          const result = (await response.json()) as { ok?: boolean }
          if (result.ok) {
            return
          }
        }
      } catch (error) {
        console.warn('Sunucu giriş kaydı denenemedi, doğrudan Supabase kaydı deneniyor.', error)
      }
    }

    const now = Date.now()
    const lastCleanup =
      typeof window === 'undefined'
        ? 0
        : Number(safeStorageGetItem(LOGIN_EVENT_CLEANUP_KEY) ?? '0')
    const shouldCleanup = !lastCleanup || now - lastCleanup > LOGIN_EVENT_CLEANUP_INTERVAL_MS

    if (shouldCleanup) {
      const cutoff = new Date(now - LOGIN_EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
      const { error: cleanupError } = await supabase
        .from(LOGIN_EVENTS_TABLE)
        .delete()
        .lt('created_at', cutoff)

      if (cleanupError) {
        console.warn('Eski giriş kayıtları temizlenemedi:', cleanupError.message)
      } else if (typeof window !== 'undefined') {
        safeStorageSetItem(LOGIN_EVENT_CLEANUP_KEY, String(now))
      }
    }

    const { error } = await supabase.from(LOGIN_EVENTS_TABLE).insert({
      person_name: personName,
      created_at: new Date().toISOString(),
    })

    if (error) {
      console.warn('Asistan giriş kaydı tutulamadı:', error.message)
    }
  }, [])

  function loginAsSpecialist() {
    setSession({
      role: 'assistant',
      username: SPECIALIST_LOGIN_NAME.toLocaleLowerCase('tr'),
      assistantName: SPECIALIST_LOGIN_NAME,
    })
    void recordAssistantLoginEvent(SPECIALIST_LOGIN_NAME)
    setNotice(null)
    setObserverAssistant(observerPersonOptions[0] ?? '')
    setAssistantTableMonthDraft(observerMonth)
    setAssistantTableMonthActive(observerMonth)
    setAssistantMonthlyTableOpen(false)
    setAssistantUserPickerOpen(false)
  }

  const loginAsAssistant = async () => {
    if (!matchedAssistantAccount) {
      showWarning('Lütfen listede bulunan bir asistan ismi seç.')
      return
    }

    const account = personalDirectory.find(item => item.name === matchedAssistantAccount.assistantName)
    if (!account) { showWarning('Asistan hesabı bulunamadı. Listeyi yenileyip tekrar dene.'); return }
    if (!/^\d{4}$/.test(personalPin)) { showWarning('Dört haneli kişisel şifreni gir.'); return }
    if (assistantAccessChecking) return
    setAssistantAccessChecking(true)
    try {
      const result = await loginPersonal(account.id, personalPin)
      setPersonalActor(result.actor)
      setPersonalPin('')
      setSession({role:'assistant', username:account.id, assistantName:result.actor.name})
      safeStorageSetItem(LAST_ASSISTANT_USER_KEY, result.actor.name)
      setObserverAssistant(result.actor.name)
      setAssistantAccessRemembered(false)
      setIsAdminCloudAuthVerified(false)
      setNotice(null)
      setAssistantUserPickerOpen(false)
      setAssistantMonthlyTableOpen(false)
      cloudHydratedRef.current = false
      cloudRevisionRef.current = null
      setPortalHasSnapshot(false)
      setPortalRefreshNonce(value => value + 1)
    } catch (cause) { showWarning(cause instanceof Error ? cause.message : 'Giriş yapılamadı.') }
    finally { setAssistantAccessChecking(false) }
  }

  const logout = () => {
    if (!confirmLeaveLibrary() || !confirmLeaveRequestEditor()) return
    if (bulkImportBusyRef.current) {
      showWarning('Toplu kayıt tamamlandıktan sonra çıkış yapabilirsin.')
      return
    }
    if (getPersonalToken()) { void logoutPersonal(); setPersonalToken('') }
    setPersonalActor(null)
    setPersonalPin('')
    setNewCredentials([])
    setOpenedSwapId(null)
    setOpenedDutyPreferenceId(null)
    setOpenedRevisionId(undefined)
    setNotificationPageOpen(false)
    setLibraryAdminOpened(false)
    setMcqOpened(false)
    if (session?.role === 'admin' && supabase) {
      void supabase.auth.signOut()
    }
    setSession(null)
    setLoginView('choose')
    setPlannerWeeklyExportOpen(false)
    setAssistantMonthlyTableOpen(false)
    setObserverDutyListOpen(false)
    setMode('admin')
    assistantLoginManuallyClearedRef.current = false
    setPasswordInput('')
    setAdminCloudAuthPassword('')
    setAssistantAccessPassword('')
    setAssistantAccessChecking(false)
    setAssistantAccessRemembered(false)
    setAssistantAccessBlockedUntil(0)
    setAssistantAccessTarget('assistant')
    setAssistantUsernameInput('')
    setAssistantUserPickerOpen(false)
    if (isSupabaseAdminAuthRequired) {
      adminCloudWriteUnlockedRef.current = false
      cloudCanWriteRef.current = false
      setIsAdminCloudAuthVerified(false)
      setAdminCloudAuthStatus('signed-out')
      setAdminCloudAuthMessage('Güvenli admin girişi gerekli.')
    }
    setNotice(null)
  }

  const selectAdminSection = (section: AdminSection, editorsConfirmed = false) => {
    if (libraryBusyRef.current) { showWarning('İçerik kaydı devam ediyor; tamamlanmasını bekle.'); return }
    if (bulkImportBusyRef.current) {
      showWarning('Toplu kayıt devam ediyor; tamamlanmasını bekle.')
      return
    }
    if (!canManageAll && !(section === 'library' && canManageLibrary) && !(section === 'planner' && canManageDaily) && !((section === 'duty' || section === 'dutyPreferences') && canManageDuty) && !(section === 'bulkImport' && canWritePlanning)) { showWarning('Bu bölüm için yetkin yok.'); return }
    if (!editorsConfirmed && ((mode === 'observer' && !confirmLeaveLibrary()) || ((mode !== 'admin' || adminSection !== section) && !confirmLeaveRequestEditor()))) return
    if (section === 'library') setLibraryAdminOpened(true)
    if (section === 'mcq') setMcqOpened(true)
    setNotificationPageOpen(false)
    setAdminSection(section)
    setMode('admin')
    if (section === 'backups') {
      void refreshBackups()
    }
    if (section === 'loginEvents') {
      void refreshLoginEvents()
    }
  }

  const randomizeObserverPersonList = () => {
    const randomizedAssistants = shuffledCopy(
      assistantAccounts.map((account) => account.assistantName),
    )
    setObserverPersonShuffleSeed((previous) => previous + 1)
    setObserverAssistant(randomizedAssistants[0] ?? '')
  }

  const selectObserverSection = (section: ObserverSection, editorsConfirmed = false) => {
    if (bulkImportBusyRef.current) { showWarning('Toplu kayıt devam ediyor; tamamlanmasını bekle.'); return }
    if (!editorsConfirmed && (mode === 'admin' || observerSection !== section) && (!confirmLeaveLibrary() || !confirmLeaveRequestEditor())) return
    setNotificationPageOpen(false)
    if (section === 'mcq') setMcqOpened(true)
    if (section === 'personWeek') {
      randomizeObserverPersonList()
    }
    setObserverSection(section)
    setMode('observer')
  }

  const openAssistantUserPicker = () => {
    if (!assistantUserPickerOpen) {
      setAssistantLoginShuffleSeed((previous) => previous + 1)
    }
    setAssistantUserPickerOpen(true)
  }

  useEffect(() => {
    if (session?.role !== 'assistant' || !portalHasSnapshot || personalActor?.must_change_password) {
      return
    }

    if (
      !session.assistantName ||
      (session.assistantName !== SPECIALIST_LOGIN_NAME &&
        !data.assistants.includes(session.assistantName))
    ) {
      showWarning('Asistan eşleşmesi bulunamadı. Lütfen tekrar giriş yapıp asistan seç.')
      setSession(null)
      setLoginView('assistant')
      setAssistantUsernameInput(session.assistantName ?? '')
      setAssistantUserPickerOpen(false)
    }
  }, [data.assistants, session, portalHasSnapshot, personalActor])

  const findAssignedLocationForPerson = (
    state: PlannerState,
    dayKey: string,
    person: string,
    excludeLocationId?: string,
    includeDuty = true,
  ) =>
    state.locations.find((location) => {
      if (excludeLocationId && location.id === excludeLocationId) {
        return false
      }
      if (!includeDuty && (location.kind === 'duty' || location.kind === 'postDuty')) {
        return false
      }
      return getAssignmentsForLocation(state, dayKey, location).includes(person)
    })

  const getDutyAssignments = (state: PlannerState, dayKey: string): DutyAssignment[] =>
    state.dutyRoster[dayKey] ?? []

  const getDutyAssignmentForPerson = (
    state: PlannerState,
    dayKey: string,
    person: string,
  ): DutyAssignment | null => getDutyAssignments(state, dayKey).find((entry) => entry.name === person) ?? null

  const getAssistantPlacementDetail = (
    state: PlannerState,
    dayKey: string,
    assistant: string,
  ): string => {
    const normalLocation = state.locations.find(
      (location) =>
        location.kind === 'normal' &&
        getAssignmentsForLocation(state, dayKey, location).includes(assistant),
    )
    if (normalLocation) {
      return `${normalLocation.site} / ${normalLocation.name}`
    }

    const dutyAssignment = getDutyAssignmentForPerson(state, dayKey, assistant)
    if (dutyAssignment) {
      return `Nöbet (${dutyAssignment.site})`
    }

    const previousDay = toISODate(addDays(fromISODate(dayKey), -1))
    const postDutyAssignment = (state.dutyRoster[previousDay] ?? []).find(
      (entry) => entry.name === assistant,
    )
    if (postDutyAssignment) {
      return `Nöbet Ertesi (${postDutyAssignment.site})`
    }

    const leaveLocation = state.locations.find(
      (location) =>
        location.kind === 'leave' &&
        getAssignmentsForLocation(state, dayKey, location).includes(assistant),
    )
    if (leaveLocation) {
      return leaveLocation.name
    }

    return 'Atama yok'
  }

  const getAssistantOwnerSectionsForDay = (
    state: PlannerState,
    dayKey: string,
    assistant: string,
  ): DutySite[] => {
    const ownersForDay = getLocationOwnersForDay(state, dayKey)
    const ownedSites = new Set<DutySite>()

    state.locations.forEach((location) => {
      if (location.kind !== 'normal' || !isLocationActiveOnDay(location, dayKey)) {
        return
      }
      const isOwner = (ownersForDay[location.id] ?? []).includes(assistant)
      if (!isOwner) {
        return
      }
      const normalizedSite = normalizeDutySite(location.site)
      if (normalizedSite) {
        ownedSites.add(normalizedSite)
      }
    })

    return [...ownedSites]
  }

  const getAssistantOwnerSectionForPlannerList = (
    state: PlannerState,
    dayKey: string,
    assistant: string,
    sectionOrder: Array<DutySite | 'Diğer'>,
  ): DutySite | 'Diğer' => {
    const ownedSites = getAssistantOwnerSectionsForDay(state, dayKey, assistant)
    if (!ownedSites.length) {
      return 'Diğer'
    }

    const preferredByOrder = sectionOrder.find(
      (section): section is DutySite => section !== 'Diğer' && ownedSites.includes(section),
    )
    if (preferredByOrder) {
      return preferredByOrder
    }

    return ownedSites[0] ?? 'Diğer'
  }

  const getPlannerAssistantSectionOrder = (locationSite: string): Array<DutySite | 'Diğer'> => {
    if (locationSite === 'Çekmeköy') {
      return ['Çekmeköy', 'Sancaktepe', 'Feriha Öz', 'Diğer']
    }
    if (locationSite === 'Feriha Öz') {
      return ['Feriha Öz', 'Sancaktepe', 'Çekmeköy', 'Diğer']
    }
    return ['Sancaktepe', 'Feriha Öz', 'Çekmeköy', 'Diğer']
  }

  const getAssistantOptionLabelForState = (
    state: PlannerState,
    assistant: string,
    dayKey: string,
  ): string => {
    const detail = getAssistantPlacementDetail(state, dayKey, assistant)
    if (detail === 'Atama yok') {
      return assistant
    }
    return `${assistant} - ${detail}`
  }

  const getDisplayAssignmentsForLocation = (
    state: PlannerState,
    dayKey: string,
    location: WorkLocation,
  ): string[] => {
    if (location.kind === 'duty') {
      return sortDutyAssignments(state.dutyRoster[dayKey] ?? [], state.assistantRanks).map(
        (entry) => `${entry.name} (${entry.site})`,
      )
    }
    if (location.kind === 'postDuty') {
      const previousDay = toISODate(addDays(fromISODate(dayKey), -1))
      return sortDutyAssignments(state.dutyRoster[previousDay] ?? [], state.assistantRanks).map(
        (entry) => `${entry.name} (${entry.site})`,
      )
    }
    return sortAssistantNamesByRank(
      getAssignmentsForLocation(state, dayKey, location),
      state.assistantRanks,
    )
  }

  const getSpecialistNamesForLocation = useCallback((
    state: PlannerState,
    dayKey: string,
    location: WorkLocation,
  ): string[] => {
    if (location.kind !== 'normal') {
      return []
    }
    return getSpecialistsForLocation(state, dayKey, location.id)
  }, [])

  const getSpecialistLabelForLocation = useCallback((
    state: PlannerState,
    dayKey: string,
    location: WorkLocation,
  ): string | null => {
    const names = getSpecialistNamesForLocation(state, dayKey, location)
    return formatSpecialistWorkLabel(names)
  }, [getSpecialistNamesForLocation])

  const getWeeklyPersonLocationLabel = useCallback((
    state: PlannerState,
    dayKey: string,
    assistant: string,
    location: WorkLocation,
  ): string => {
    if (location.kind === 'duty') {
      const dutyAssignment = (state.dutyRoster[dayKey] ?? []).find((entry) => entry.name === assistant)
      return dutyAssignment ? `${dutyAssignment.site} Nöbet` : 'Nöbet'
    }

    if (location.kind === 'postDuty') {
      return 'Nöbet Ertesi'
    }

    if (location.kind === 'leave') {
      return location.name
    }

    return `${location.site} / ${location.name}`
  }, [])

  const startOwnersEdit = () => {
    if (!isValidMonthISO(ownersMonth)) {
      showWarning('Önce geçerli bir ay seçmelisin.')
      return
    }

    const currentMonthOwners = getLocationOwnersForMonth(data, ownersMonth)
    const hasMonthRecord = Object.prototype.hasOwnProperty.call(data.locationOwnersByMonth, ownersMonth)
    const baseOwners =
      hasMonthRecord && Object.keys(currentMonthOwners).length
        ? currentMonthOwners
        : (() => {
            const closestMonth = findClosestOwnersMonth(data.locationOwnersByMonth, ownersMonth)
            if (closestMonth) {
              return getLocationOwnersForMonth(data, closestMonth)
            }
            return data.locationOwners
          })()

    const draftOwners = cloneOwnersForNormalLocations(baseOwners, data.locations, data.assistants)
    setOwnersWorking(Object.fromEntries(Object.entries(draftOwners).map(([id, names]) =>
      [id, retainDailyNames(data, names, currentMonthOwners[id] ?? [])],
    )))
    setPostDutyPoolWorking(getPostDutyPoolForMonth(data, ownersMonth))
    setOwnersEditMode(true)
    showSuccess(`${ownersMonth} ayı oda asistanları düzenleme modunda.`)
  }

  const cancelOwnersEdit = () => {
    setOwnersEditMode(false)
    setOwnersWorking({})
    setPostDutyPoolWorking([])
    setPostDutyPoolDraft('')
    setOwnerDrafts({})
    showWarning('Aylık oda asistanı değişiklikleri iptal edildi.')
  }

  const goOwnersMonth = (delta: number) => {
    if (ownersEditMode) {
      showWarning('Ay değiştirmek için önce Kaydet veya İptal etmelisin.')
      return
    }
    if (!isValidMonthISO(ownersMonth)) {
      setOwnersMonth(currentMonthISO)
      return
    }
    setOwnersMonth(shiftMonthISO(ownersMonth, delta))
  }

  const copyPreviousOwnersMonth = async () => {
    if (ownersEditMode) {
      showWarning('Geçen ayı kopyalamak için önce Kaydet veya İptal etmelisin.')
      return
    }
    if (!isValidMonthISO(ownersMonth)) {
      showWarning('Kopyalama için geçerli bir ay seçmelisin.')
      return
    }

    const sourceMonth = shiftMonthISO(ownersMonth, -1)
    const hasSourceOwners = Object.prototype.hasOwnProperty.call(data.locationOwnersByMonth, sourceMonth)
    const hasSourcePostDutyPool = Object.prototype.hasOwnProperty.call(data.postDutyPoolByMonth, sourceMonth)
    if (!hasSourceOwners && !hasSourcePostDutyPool) {
      showWarning(`${sourceMonth} ayına ait kopyalanacak oda asistanı veya nöbet ertesici kaydı yok.`)
      return
    }

    if (!(await createPreChangeBackup(`before-owners-copy-${ownersMonth}`, 'owners-copy'))) {
      return
    }

    setData((previous) => {
      const copiedOwners = cloneOwnersForNormalLocations(
        getLocationOwnersForMonth(previous, sourceMonth),
        previous.locations,
        previous.assistants,
      )
      const targetOwners = getLocationOwnersForMonth(previous, ownersMonth)
      Object.keys(copiedOwners).forEach(id => {
        copiedOwners[id] = retainDailyNames(previous, copiedOwners[id], targetOwners[id] ?? [])
      })
      const copiedPostDutyPool = uniqueSortedNames(retainDailyNames(
        previous,
        getPostDutyPoolForMonth(previous, sourceMonth),
        getPostDutyPoolForMonth(previous, ownersMonth),
      ))

      showSuccess(`${sourceMonth} ayındaki oda asistanları ${ownersMonth} ayına kopyalandı.`)
      return {
        ...previous,
        locationOwners: copiedOwners,
        locationOwnersByMonth: {
          ...previous.locationOwnersByMonth,
          [ownersMonth]: copiedOwners,
        },
        postDutyPoolByMonth: {
          ...previous.postDutyPoolByMonth,
          [ownersMonth]: copiedPostDutyPool,
        },
      }
    })

    setOwnersWorking({})
    setPostDutyPoolWorking([])
    setPostDutyPoolDraft('')
    setOwnerDrafts({})
  }

  const openPlannerWeeklyExport = () => {
    const anchorDay = hasIsoShape(activePlannerDay) ? activePlannerDay : todayISO
    const weekStart = toISODate(startOfISOWeek(fromISODate(anchorDay)))
    setPlannerWeeklyExportWeekStartISO(weekStart)
    setPlannerWeeklyExportOpen(true)
  }

  const closePlannerWeeklyExport = () => {
    setPlannerWeeklyExportOpen(false)
  }

  const shiftPlannerWeeklyExportWeek = (deltaWeeks: number) => {
    setPlannerWeeklyExportWeekStartISO((previous) =>
      toISODate(addDays(fromISODate(previous), deltaWeeks * 7)),
    )
  }

  const openAssistantMonthlyTable = () => {
    if (!isValidMonthISO(assistantTableMonthDraft)) {
      showWarning('Önce geçerli bir ay seçmelisin.')
      return
    }
    setAssistantTableMonthActive(assistantTableMonthDraft)
    setAssistantMonthlyTableOpen(true)
  }

  const applyAssistantMonthlyTableMonth = () => {
    if (!isValidMonthISO(assistantTableMonthDraft)) {
      showWarning('Geçerli bir ay seçmeden görüntüleyemezsin.')
      return
    }
    setAssistantTableMonthActive(assistantTableMonthDraft)
  }

  const closeAssistantMonthlyTable = () => {
    setAssistantMonthlyTableOpen(false)
  }

  const openAssistantWeeklyExport = () => {
    const weekStart = hasIsoShape(assistantWeeklyExportWeekDraft)
      ? toISODate(startOfISOWeek(fromISODate(assistantWeeklyExportWeekDraft)))
      : currentWeekStartISO
    setPlannerWeeklyExportWeekStartISO(weekStart)
    setAssistantWeeklyExportOpen(true)
  }

  const closeAssistantWeeklyExport = () => {
    setAssistantWeeklyExportWeekDraft(plannerWeeklyExportWeekStartISO)
    setAssistantWeeklyExportOpen(false)
  }

  const openObserverDutyList = () => {
    if (!isValidMonthISO(observerDutyMonthDraft)) {
      showWarning('Önce geçerli bir ay seçmelisin.')
      return
    }
    setObserverDutyMonthActive(observerDutyMonthDraft)
    setObserverDutyListOpen(true)
  }

  const applyObserverDutyMonth = () => {
    if (!isValidMonthISO(observerDutyMonthDraft)) {
      showWarning('Geçerli bir ay seçmeden görüntüleyemezsin.')
      return
    }
    setObserverDutyMonthActive(observerDutyMonthDraft)
  }

  const closeObserverDutyList = () => {
    setObserverDutyListOpen(false)
  }

  const refreshLoginEvents = async () => {
    if (!isSupabaseConfigured || !supabase) {
      setLoginEventStats(EMPTY_LOGIN_EVENT_STATS)
      setLoginEventsStatusText('Bulut bağlantısı olmadığı için giriş kayıtları okunamadı.')
      showWarning('Giriş kayıtlarını görmek için Supabase bağlantısı gerekli.')
      return
    }
    const loginEventsClient = supabase
    if (isSupabaseAdminAuthRequired && !isSecureCloudWriteUnlocked) {
      setLoginEventStats(EMPTY_LOGIN_EVENT_STATS)
      setLoginEventsStatusText('Giriş kayıtlarını görmek için güvenli admin girişi gerekli.')
      showWarning('Giriş kayıtları güvenli modda sadece Supabase admin oturumu ile okunabilir.')
      return
    }

    const todayStart = new Date()
    todayStart.setHours(0, 0, 0, 0)
    const tomorrowStart = new Date(todayStart)
    tomorrowStart.setDate(tomorrowStart.getDate() + 1)

    setIsLoginEventsLoading(true)
    setLoginEventsStatusText('Giriş kayıtları yükleniyor...')

    const [lastEntriesResult, totalCountResult, todayRowsResult, todayCountResult] = await Promise.all([
      loginEventsClient
        .from(LOGIN_EVENTS_TABLE)
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50),
      loginEventsClient.from(LOGIN_EVENTS_TABLE).select('id', { count: 'exact', head: true }),
      loginEventsClient
        .from(LOGIN_EVENTS_TABLE)
        .select('*')
        .gte('created_at', todayStart.toISOString())
        .lt('created_at', tomorrowStart.toISOString())
        .order('created_at', { ascending: false })
        .limit(500),
      loginEventsClient
        .from(LOGIN_EVENTS_TABLE)
        .select('id', { count: 'exact', head: true })
        .gte('created_at', todayStart.toISOString())
        .lt('created_at', tomorrowStart.toISOString()),
    ])

    const readError =
      lastEntriesResult.error ?? totalCountResult.error ?? todayRowsResult.error ?? todayCountResult.error
    if (readError) {
      setIsLoginEventsLoading(false)
      setLoginEventStats(EMPTY_LOGIN_EVENT_STATS)
      setLoginEventsStatusText(`Giriş kayıtları okunamadı: ${readError.message}`)
      showWarning('Giriş kayıtları okunamadı. Supabase login_events tablosu ve izinlerini kontrol et.')
      return
    }

    const lastRows = (lastEntriesResult.data ?? []) as LoginEventRawRow[]
    const todayRows = (todayRowsResult.data ?? []) as LoginEventRawRow[]
    const connectionColumnVisible = [...lastRows, ...todayRows].some((row) =>
      Object.prototype.hasOwnProperty.call(row, 'ip_hash'),
    )
    const lastEntries = lastRows
      .map((row) => ({
        id: Number(row.id),
        personName: String(row.person_name ?? '').trim(),
        createdAt: String(row.created_at ?? ''),
        ipHash: typeof row.ip_hash === 'string' && row.ip_hash ? row.ip_hash : null,
      }))
      .filter((entry) => entry.personName && entry.createdAt)

    const todayDistinctNames = uniqueSortedNames(todayRows.map((row) => String(row.person_name ?? '')))
    const todayConnectionMap = new Map<string, { names: string[]; loginCount: number }>()
    todayRows.forEach((row) => {
      const ipHash = typeof row.ip_hash === 'string' ? row.ip_hash : ''
      const personName = String(row.person_name ?? '').trim()
      if (!ipHash || !personName) {
        return
      }
      const current = todayConnectionMap.get(ipHash) ?? { names: [], loginCount: 0 }
      current.names.push(personName)
      current.loginCount += 1
      todayConnectionMap.set(ipHash, current)
    })
    const todayConnectionGroups = [...todayConnectionMap.entries()]
      .map(([connectionHash, value]) => ({
        connectionHash,
        assistantNames: uniqueSortedNames(value.names),
        loginCount: value.loginCount,
      }))
      .filter((group) => group.assistantNames.length > 1)
      .sort((a, b) => b.assistantNames.length - a.assistantNames.length || b.loginCount - a.loginCount)

    setLoginEventStats({
      totalCount: totalCountResult.count ?? lastEntries.length,
      todayTotalCount: todayCountResult.count ?? todayRows.length,
      todayDistinctNames,
      todayConnectionGroups,
      lastEntries,
    })
    setLoginEventsStatusText(
      !connectionColumnVisible && (lastRows.length > 0 || todayRows.length > 0)
        ? 'Giriş kayıtları okundu. Aynı bağlantı analizi için Supabase SQL içinde ip_hash kolonu eklenmeli.'
        : 'Giriş kayıtları güncellendi.',
    )
    setIsLoginEventsLoading(false)
  }

  const refreshBackups = async () => {
    if (!isSupabaseConfigured || !supabase) {
      setBackupEntries([])
      setBackupStatusText('Bulut bağlantısı olmadığı için yedekler okunamadı.')
      showWarning('Yedekleri görmek için Supabase bağlantısı gerekli.')
      return
    }
    if (!isSecureCloudWriteUnlocked) {
      setBackupEntries([])
      setBackupStatusText('Yedekleri görmek için güvenli admin girişi gerekli.')
      showWarning('Yedekler güvenli modda sadece Supabase admin oturumu ile okunabilir.')
      return
    }

    setIsBackupLoading(true)
    setBackupStatusText('Yedekler yükleniyor...')
    const { data: rows, error } = await supabase
      .from(REMOTE_STATE_HISTORY_TABLE)
      .select('id, saved_at, source, payload')
      .order('saved_at', { ascending: false })
      .limit(30)

    if (error) {
      setIsBackupLoading(false)
      setBackupStatusText('Yedek listesi okunamadı.')
      showWarning('Yedek listesi okunamadı. Supabase history tablosu ve izinlerini kontrol et.')
      return
    }

    const entries = (rows ?? [])
      .map((row) => summarizeBackupRow(row))
      .filter((entry): entry is BackupEntry => Boolean(entry))
    setBackupEntries(entries)
    setBackupStatusText(entries.length ? `${entries.length} yedek listelendi.` : 'Henüz yedek kaydı yok.')
    setIsBackupLoading(false)
  }

  const insertBackupSnapshot = async (
    source: string,
    payload: RemotePortalPayload = buildRemotePayload(data, userBindings),
  ): Promise<BackupInsertResult> => {
    if (!isSupabaseConfigured || !supabase) {
      return { ok: false, skipped: true, missingTable: false }
    }
    if (!isSecureCloudWriteUnlocked) {
      return { ok: false, skipped: true, missingTable: false }
    }

    const { error } = await supabase.from(REMOTE_STATE_HISTORY_TABLE).insert({
      state_id: REMOTE_STATE_ROW_ID,
      payload,
      saved_at: new Date().toISOString(),
      source,
    })

    if (error) {
      const message = `${error.message ?? ''} ${error.details ?? ''}`.toLocaleLowerCase('tr')
      return {
        ok: false,
        skipped: false,
        missingTable: message.includes('portal_state_history') || message.includes('schema cache'),
      }
    }

    return { ok: true, skipped: false, missingTable: false }
  }

  const createPreChangeBackup = async (source: string, throttleKey = source, force = false) => {
    if (!isSupabaseConfigured || !supabase || !cloudCanWriteRef.current || !canManageAll) {
      // Scoped writes receive their backup atomically inside portal_save_state.
      return true
    }

    const nowMs = Date.now()
    const lastBackupAt = preChangeBackupLastAtRef.current[throttleKey] ?? 0
    if (!force && nowMs - lastBackupAt < PRE_CHANGE_BACKUP_MIN_INTERVAL_MS) {
      return true
    }

    const result = await insertBackupSnapshot(source)
    if (!result.ok) {
      if (result.missingTable) {
        showWarning('Yedek tablosu henüz kurulu değil. Kayıt devam edecek; yedek sistemi için Supabase SQL kurulumu gerekli.')
        return true
      }
      showWarning('Otomatik güvenlik yedeği alınamadı. Kayıt devam edecek ama Yedekler modülünü kontrol et.')
      return true
    }

    preChangeBackupLastAtRef.current = {
      ...preChangeBackupLastAtRef.current,
      [throttleKey]: nowMs,
    }

    return true
  }

  const persistPlannerStateNow = async (
    nextPlannerState: PlannerState,
    sourceLabel: string,
  ): Promise<PlannerState | null> => {
    if (
      !isSupabaseConfigured ||
      !supabase ||
      !isCloudWriteEnabled ||
      !cloudCanWriteRef.current
    ) {
      showWarning(`${sourceLabel} yerelde işlendi ancak buluta yazılamadı. Üstteki Bulut Senkron uyarısını kontrol et.`)
      return null
    }

    setIsCloudSaving(true)
    const payloadObject = buildRemotePayload(nextPlannerState, userBindings)

    try {
      const permittedPayload = scopedSchedulePayload(cloudRawPayloadRef.current, payloadObject, { full: canManageAll, daily: canManageDaily, duty: canManageDuty })
      const saved = await savePortalState(permittedPayload, cloudRevisionRef.current, sourceLabel)
      const savedState = sanitizePlannerState(saved.payload.plannerState as Partial<PlannerState>, buildFallbackState())
      cloudRawPayloadRef.current = structuredClone(saved.payload)
      cloudPayloadRef.current = JSON.stringify(buildRemotePayload(savedState, sanitizeUserBindings(saved.payload.userBindings)))
      cloudRevisionRef.current = saved.updatedAt
      setCloudState('ready')
      setCloudStateText('Bulut kaydı aktif.')
      setCloudLastSavedAt(saved.updatedAt)
      return savedState
    } catch (cause) {
      cloudCanWriteRef.current = false
      setCloudState('error')
      setCloudStateText(cause instanceof Error ? cause.message : CLOUD_CONFLICT_TEXT)
      showWarning(`${sourceLabel}: ${cause instanceof Error ? cause.message : 'Kayıt tamamlanamadı.'}`)
      return null
    } finally { setIsCloudSaving(false) }
  }

  const createManualBackup = async () => {
    if (!isSupabaseConfigured || !supabase) {
      showWarning('Manuel yedek için Supabase bağlantısı gerekli.')
      return
    }
    if (!isSecureCloudWriteUnlocked) {
      showWarning('Manuel yedek almak için güvenli Supabase admin girişi gerekli.')
      return
    }

    setIsBackupLoading(true)
    const result = await insertBackupSnapshot('manual-backup')

    if (!result.ok) {
      setIsBackupLoading(false)
      showWarning(
        result.missingTable
          ? 'Manuel yedek alınamadı. Supabase SQL ekranında portal_state_history tablosunu kurmalısın.'
          : 'Manuel yedek alınamadı. Supabase history tablosunu kontrol et.',
      )
      return
    }

    showSuccess('Manuel yedek alındı.')
    await refreshBackups()
  }

  const restoreBackup = async (backupId: number) => {
    if (!isSupabaseConfigured || !supabase) {
      showWarning('Geri yükleme için Supabase bağlantısı gerekli.')
      return
    }
    if (!isSecureCloudWriteUnlocked || !canManageAll) {
      showWarning('Yedek geri yüklemek için güvenli Supabase admin girişi gerekli.')
      return
    }
    const backup = backupEntries.find((entry) => entry.id === backupId)
    if (!backup) {
      showWarning('Geri yüklenecek yedek bulunamadı.')
      return
    }
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        `${new Date(backup.savedAt).toLocaleString('tr-TR')} tarihli yedeği geri yüklemek istediğine emin misin? Mevcut yayın verisi bu yedekle değişir. İşlem öncesi mevcut online verinin ayrı yedeği alınacak.`,
      )
    ) {
      return
    }
    if (typeof window !== 'undefined') {
      const typedApproval = window.prompt(
        'Yanlış tıklamayı önlemek için devam etmek istiyorsan YEDEGE DON yaz.',
      )
      if (typedApproval?.trim().toLocaleUpperCase('tr') !== 'YEDEGE DON') {
        showWarning('Yedek geri yükleme iptal edildi.')
        return
      }
    }

    const fallback = buildFallbackState()
    const restoredState =
      backup.payload.plannerState && typeof backup.payload.plannerState === 'object'
        ? sanitizePlannerState(backup.payload.plannerState as Partial<PlannerState>, fallback)
        : fallback
    const restoredBindings = sanitizeUserBindings(backup.payload.userBindings)
    const restoredPayload = buildRemotePayload(restoredState, restoredBindings)
    if (cloudSavingRef.current || bulkImportBusyRef.current || cloudPayload !== cloudPayloadRef.current || ownersEditMode || Object.values(plannerEditModes).some(Boolean)) {
      showWarning('Geri yüklemeden önce açık düzenlemeleri bitir ve kayıt işleminin tamamlanmasını bekle.')
      return
    }
    setIsBackupLoading(true)
    setIsCloudSaving(true)
    bulkImportBusyRef.current = true
    try {
      let remoteRow: PortalCloudSnapshot<RemotePortalPayload> | null
      try { remoteRow = await readPortalState<RemotePortalPayload>(getPersonalToken()) }
      catch { setIsBackupLoading(false); showWarning('Geri yükleme durduruldu. Mevcut online veri okunamadı.'); return }
      if (!remoteRow) { setIsBackupLoading(false); showWarning('Geri yükleme durduruldu. Mevcut online veri bulunamadı.'); return }

      const remoteUpdatedAt = remoteRow.updatedAt
      const knownRevision = cloudRevisionRef.current
      if (knownRevision && remoteUpdatedAt && knownRevision !== remoteUpdatedAt) {
        cloudCanWriteRef.current = false
        setCloudState('error')
        setCloudStateText(CLOUD_CONFLICT_TEXT)
        setIsBackupLoading(false)
        showWarning('Online veri bu ekrandan sonra değişmiş. Geri yükleme durduruldu; sayfayı yenileyip tekrar dene.')
        return
      }

      const currentRemotePayload =
        remoteRow.payload && typeof remoteRow.payload === 'object'
          ? (remoteRow.payload as RemotePortalPayload)
          : buildRemotePayload(data, userBindings)
      const preRestoreBackup = await insertBackupSnapshot(`before-restore-${backup.id}`, currentRemotePayload)
      if (!preRestoreBackup.ok) {
        setIsBackupLoading(false)
        showWarning(
          preRestoreBackup.missingTable
            ? 'Geri yükleme durduruldu. Önce Supabase SQL ekranında portal_state_history tablosunu kurmalısın.'
            : 'Geri yükleme öncesi güvenlik yedeği alınamadı. İşlem durduruldu.',
        )
        return
      }

      try {
        const saved = await savePortalState(restoredPayload, remoteUpdatedAt, `restore-${backup.id}`)
        // Adopt the committed snapshot: server guards can retain current identity/eligibility fields.
        applyPortalSnapshot(saved)
      } catch (cause) {
        setIsBackupLoading(false)
        showWarning(`Yedek geri yüklenemedi: ${cause instanceof Error ? cause.message : 'Bulut kaydı doğrulanamadı.'}`)
        return
      }

      setIsBackupLoading(false)
      showSuccess('Seçilen yedek geri yüklendi.')
      await refreshBackups()
    } finally { setIsBackupLoading(false); setIsCloudSaving(false); bulkImportBusyRef.current = false }
  }

  const saveOwnersMonth = async () => {
    if (!ownersEditMode) {
      return
    }
    if (!isValidMonthISO(ownersMonth)) {
      showWarning('Kaydetmek için geçerli bir ay seçmelisin.')
      return
    }
    const blocked = [
      ...blockedDailyAdditions(data, ownersWorking, getLocationOwnersForMonth(data, ownersMonth)),
      ...blockedDailyAdditions(data, { pool: postDutyPoolWorking }, { pool: getPostDutyPoolForMonth(data, ownersMonth) }),
    ]
    if (blocked.length) {
      showWarning(`${uniqueSortedNames(blocked).join(', ')} günlük listeye dahil değil. Bu kişilerin yeni atamalarını kaldırıp tekrar kaydet.`)
      return
    }
    if (!(await createPreChangeBackup(`before-owners-save-${ownersMonth}`, 'owners-save'))) {
      return
    }

    setData((previous) => {
      const normalizedForMonth = cloneOwnersForNormalLocations(
        ownersWorking,
        previous.locations,
        previous.assistants,
      )

      showSuccess(`${ownersMonth} ayı oda asistanları kaydedildi.`)
      return {
        ...previous,
        locationOwners: normalizedForMonth,
        locationOwnersByMonth: {
          ...previous.locationOwnersByMonth,
          [ownersMonth]: normalizedForMonth,
        },
        postDutyPoolByMonth: {
          ...previous.postDutyPoolByMonth,
          [ownersMonth]: uniqueSortedNames(
            postDutyPoolWorking.filter((name) => previous.assistants.includes(name)),
          ),
        },
      }
    })

    setOwnersEditMode(false)
    setPostDutyPoolDraft('')
    setOwnerDrafts({})
  }

  const addLocationOwner = (locationId: string) => {
    if (!ownersEditMode) {
      showWarning('Değiştirmek için önce "Değiştir" butonuna bas.')
      return
    }

    const location = data.locations.find((item) => item.id === locationId)
    if (!location || location.kind !== 'normal') {
      showWarning('Sadece normal odalar için oda asistanı tanımlanabilir.')
      return
    }

    const candidate = (ownerDrafts[locationId] ?? '').trim()
    if (!candidate) {
      showWarning('Oda asistanı için bir kişi seç.')
      return
    }

    if (!canAddDailyAssistant(data, candidate)) {
      showWarning(`${candidate} günlük listeye dahil değil; oda asistanı olarak eklenemez.`)
      return
    }

    const currentOwners = ownersWorking[locationId] ?? []
    if (currentOwners.includes(candidate)) {
      showWarning(`${candidate} ${ownersMonth} ayında bu odanın asistanları arasında.`)
      return
    }

    setOwnersWorking((previous) => ({
      ...previous,
      [locationId]: uniqueSortedNames([...(previous[locationId] ?? []), candidate]),
    }))
    showSuccess(`${location.site} / ${location.name} (${ownersMonth}) taslağına ${candidate} eklendi.`)

    setOwnerDrafts((previous) => ({
      ...previous,
      [locationId]: '',
    }))
  }

  const removeLocationOwner = (locationId: string, ownerName: string) => {
    if (!ownersEditMode) {
      showWarning('Silmek için önce "Değiştir" butonuna bas.')
      return
    }

    const location = data.locations.find((item) => item.id === locationId)
    if (!location || location.kind !== 'normal') {
      return
    }

    setOwnersWorking((previous) => ({
      ...previous,
      [locationId]: (previous[locationId] ?? []).filter((owner) => owner !== ownerName),
    }))
    showSuccess(
      `${location.site} / ${location.name} (${ownersMonth}) taslağından ${ownerName} çıkarıldı.`,
    )
  }

  const addPostDutyPoolAssistant = () => {
    if (!ownersEditMode) {
      showWarning('Nöbet ertesiciler listesini değiştirmek için önce "Değiştir" butonuna bas.')
      return
    }

    const candidate = postDutyPoolDraft.trim()
    if (!candidate) {
      showWarning('Nöbet ertesiciler listesi için bir kişi seç.')
      return
    }
    if (!data.assistants.includes(candidate)) {
      showWarning(`${candidate} asistan listesinde yok.`)
      return
    }
    if (!canAddDailyAssistant(data, candidate)) {
      showWarning(`${candidate} günlük listeye dahil değil; dağıtım havuzuna eklenemez.`)
      return
    }
    if (postDutyPoolWorking.includes(candidate)) {
      showWarning(`${candidate} zaten ${ownersMonth} ayı nöbet ertesiciler listesinde.`)
      return
    }

    setPostDutyPoolWorking((previous) => uniqueSortedNames([...previous, candidate]))
    setPostDutyPoolDraft('')
    showSuccess(`${candidate} ${ownersMonth} ayı nöbet ertesiciler listesine eklendi.`)
  }

  const removePostDutyPoolAssistant = (assistantName: string) => {
    if (!ownersEditMode) {
      showWarning('Silmek için önce "Değiştir" butonuna bas.')
      return
    }

    setPostDutyPoolWorking((previous) => previous.filter((name) => name !== assistantName))
    showSuccess(`${assistantName} ${ownersMonth} ayı nöbet ertesiciler listesinden çıkarıldı.`)
  }

  const addAssistant = () => {
    const candidate = normalizeAssistantName(assistantInput)
    if (!candidate) {
      showWarning('Lütfen eklenecek asistan adını gir.')
      return
    }

    setData((previous) => {
      const hasDuplicate = previous.assistants.some(
        (assistant) => assistant.toLocaleLowerCase('tr') === candidate.toLocaleLowerCase('tr'),
      )
      if (hasDuplicate) {
        showWarning(`${candidate} zaten listede var.`)
        return previous
      }

      const nextAssistants = uniqueSortedNames([...previous.assistants, candidate])
      const nextAssistantRanks = retainAssistantRanks(nextAssistants, {
        ...previous.assistantRanks,
        [candidate]: toSafeSeniorityLevel(assistantRankInput, 1),
      })

      const registry = ensureAssistantRegistry(nextAssistants, previous.assistantRegistry, undefined, currentMonthISO).registry
      const identity = assistantIdentityForName(registry, candidate)
      const nextRegistry = identity?.archived ? setAssistantArchived(registry, identity.id, false, currentMonthISO) : registry

      showSuccess(`${candidate} ${nextAssistantRanks[candidate]}. kıdem olarak eklendi.`)
      return {
        ...previous,
        assistants: nextAssistants,
        assistantRanks: nextAssistantRanks,
        assistantRegistry: nextRegistry,
      }
    })

    setAssistantInput('')
    setAssistantRankInput(1)
  }

  const addLocation = () => {
    const candidateName = newLocationName.trim()
    if (!DUTY_SITES.includes(newLocationSite)) {
      showWarning('Alan sadece Sancaktepe, Feriha Öz veya Çekmeköy için eklenebilir.')
      return
    }
    if (!candidateName) {
      showWarning('Lütfen alan adını gir.')
      return
    }
    if (ownersEditMode) {
      showWarning('Alan eklemek için önce oda asistanı düzenlemesini Kaydet veya İptal et.')
      return
    }

    setData((previous) => {
      const hasSameLocation = previous.locations.some(
        (location) =>
          location.kind === 'normal' &&
          location.site === newLocationSite &&
          location.name.trim().toLocaleLowerCase('tr') === candidateName.toLocaleLowerCase('tr'),
      )
      if (hasSameLocation) {
        showWarning(`${newLocationSite} için "${candidateName}" zaten mevcut.`)
        return previous
      }

      const nextLocation: WorkLocation = withResolvedTone({
        id: buildUniqueLocationId(newLocationSite, candidateName, previous.locations),
        site: newLocationSite,
        name: candidateName,
        kind: 'normal',
        tone: 'sand',
        order:
          previous.locations.filter(
            (location) =>
              location.kind === 'normal' &&
              location.site === newLocationSite &&
              isLocationActiveOnDay(location, todayISO),
          ).length + 1,
        orderHistory: [
          {
            from: todayISO,
            value:
              previous.locations.filter(
                (location) =>
                  location.kind === 'normal' &&
                  location.site === newLocationSite &&
                  isLocationActiveOnDay(location, todayISO),
              ).length + 1,
          },
        ],
        activeFrom: todayISO,
        activeUntil: null,
      })

      const nextLocations = normalizeAndSortLocations([...previous.locations, nextLocation])
      const nextLocationOwners = {
        ...previous.locationOwners,
        [nextLocation.id]: [],
      }

      const months = Object.keys(previous.locationOwnersByMonth).length
        ? previous.locationOwnersByMonth
        : { [currentMonthISO]: previous.locationOwners }
      const nextLocationOwnersByMonth = Object.fromEntries(
        Object.entries(months).map(([monthISO, owners]) => [
          monthISO,
          {
            ...owners,
            [nextLocation.id]: owners[nextLocation.id] ?? [],
          },
        ]),
      )

      showSuccess(`${newLocationSite} / ${candidateName} alanı eklendi.`)
      return {
        ...previous,
        locations: nextLocations,
        locationOwners: nextLocationOwners,
        locationOwnersByMonth: nextLocationOwnersByMonth,
      }
    })

    setNewLocationName('')
  }

  const removeLocation = (locationId: string) => {
    if (ownersEditMode) {
      showWarning('Alan silmek için önce oda asistanı düzenlemesini Kaydet veya İptal et.')
      return
    }

    setData((previous) => {
      const target = previous.locations.find((location) => location.id === locationId)
      if (!target || target.kind !== 'normal') {
        return previous
      }

      if (
        typeof window !== 'undefined' &&
        !window.confirm(
          `${target.site} / ${target.name} alanını ${todayISO} ve sonrası için kapatmak istediğine emin misin?`,
        )
      ) {
        return previous
      }

      if (
        target.activeUntil &&
        hasIsoShape(target.activeUntil) &&
        target.activeUntil <= todayISO
      ) {
        showWarning(`${target.site} / ${target.name} alanı zaten kapatılmış.`)
        return previous
      }

      const nextLocations = normalizeAndSortLocations(
        previous.locations.map((location) =>
          location.id === locationId
            ? {
                ...location,
                activeUntil: todayISO,
              }
            : location,
        ),
      )

      showSuccess(
        `${target.site} / ${target.name} alanı ${todayISO} ve sonrasına kapatıldı. Önceki tarihlerde görünmeye devam eder.`,
      )
      return {
        ...previous,
        locations: nextLocations,
      }
    })

    setOwnerSelectionDrafts((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([draftKey]) => !draftKey.endsWith(`-${locationId}`)),
      ),
    )
    setCellDrafts((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([draftKey]) => !draftKey.endsWith(`-${locationId}`)),
      ),
    )
  }

  const saveLocationWeekdayFeature = async (locationId: string, days: string[], text: string) => {
    if (!canManageAll || !isSecureCloudWriteUnlocked || cloudSavingRef.current || bulkImportBusyRef.current || portalRefreshPromise.current || (isSupabaseConfigured && cloudState !== 'ready')) throw new Error('Kayıt bağlantısı hazır değil. Biraz bekleyip tekrar dene.')
    if (ownersEditMode || Object.values(plannerEditModes).some(Boolean)) throw new Error('Önce açık oda asistanı veya planlama düzenlemesini kaydet ya da iptal et.')
    const current = latestDataRef.current
    const target = current.locations.find(location => location.id === locationId && location.kind === 'normal')
    if (!target) throw new Error('Oda / birim bulunamadı. Sayfayı yenile.')
    const updated = withLocationWeekdayFeatures(target, days, text)
    if (JSON.stringify(updated) === JSON.stringify(target)) return
    const next = { ...current, locations: current.locations.map(location => location.id === locationId ? updated : location) }
    if (!isSupabaseConfigured) { setData(next); return }
    if (!isCloudWriteEnabled || !cloudCanWriteRef.current) throw new Error('Buluta kayıt şu anda açık değil. Yazdığın metin korundu.')
    if (JSON.stringify(buildRemotePayload(current, userBindings)) !== cloudPayloadRef.current) throw new Error('Diğer değişikliklerin kaydı sürüyor. Biraz bekleyip tekrar kaydet.')
    bulkImportBusyRef.current = true
    try {
      const saved = await persistPlannerStateNow(next, 'Oda günlük özelliği')
      if (!saved) throw new Error('Özellik buluta kaydedilemedi. Yazdığın metin korundu; bağlantıyı kontrol et.')
      // Keep unrelated edits made while saving, then apply the selected days together.
      const merged = mergeSavedScheduleView({ plannerState: current }, { plannerState: saved }, { plannerState: latestDataRef.current }).plannerState as PlannerState
      setData({ ...merged, locations: merged.locations.map(location => location.id === locationId ? withLocationWeekdayFeatures(location, days, text) : location) })
    } finally { bulkImportBusyRef.current = false }
  }

  const updateLocationOrder = (locationId: string, rawOrder: string) => {
    const parsedOrder = Math.floor(Number(rawOrder))
    if (!Number.isFinite(parsedOrder) || parsedOrder < 1) {
      showWarning('Sıra numarası 1 veya daha büyük olmalı.')
      return
    }

    setData((previous) => {
      const target = previous.locations.find((location) => location.id === locationId)
      if (!target || target.kind !== 'normal') {
        return previous
      }

      const siteLocations = sortLocationsForState(previous.locations).filter(
        (location) =>
          location.kind === 'normal' &&
          location.site === target.site &&
          isLocationActiveOnDay(location, todayISO),
      )
      const currentIndex = siteLocations.findIndex((location) => location.id === locationId)
      if (currentIndex === -1) {
        return previous
      }

      const clampedOrder = Math.min(parsedOrder, siteLocations.length)
      const targetIndex = clampedOrder - 1
      if (currentIndex === targetIndex) {
        return previous
      }

      const reorderedSiteLocations = [...siteLocations]
      const [moved] = reorderedSiteLocations.splice(currentIndex, 1)
      reorderedSiteLocations.splice(targetIndex, 0, moved)

      const siteOrderMap = new Map(
        reorderedSiteLocations.map((location, index) => [location.id, index + 1]),
      )
      const nextLocations = normalizeAndSortLocations(
        previous.locations.map((location) =>
          location.kind === 'normal' &&
          location.site === target.site &&
          isLocationActiveOnDay(location, todayISO)
            ? setLocationOrderFromDay(location, todayISO, siteOrderMap.get(location.id) ?? location.order ?? 1)
            : location,
        ),
      )

      showSuccess(`${target.site} alan sırası ${todayISO} ve sonrasına güncellendi.`)
      return {
        ...previous,
        locations: nextLocations,
      }
    })
  }

  const removeAssistant = (name: string) => {
    setData((previous) => {
      const registry = ensureAssistantRegistry(previous.assistants, previous.assistantRegistry, undefined, currentMonthISO).registry
      const identity = assistantIdentityForName(registry, name)
      const remainingAssistants = previous.assistants.filter((assistant) => assistant !== name)
      const nextAssistantRanks = retainAssistantRanks(
        remainingAssistants,
        Object.fromEntries(
          Object.entries(previous.assistantRanks).filter(([assistantName]) => assistantName !== name),
        ) as AssistantRanks,
      )
      const nextOwners = Object.fromEntries(
        Object.entries(previous.locationOwners).map(([locationId, owners]) => [
          locationId,
          uniqueSortedNames((owners ?? []).filter((owner) => owner !== name)),
        ]),
      )
      const nextOwnersByMonth = Object.fromEntries(
        Object.entries(previous.locationOwnersByMonth).map(([monthISO, monthOwners]) => [
          monthISO,
          Object.fromEntries(
            Object.entries(monthOwners).map(([locationId, owners]) => [
              locationId,
              uniqueSortedNames((owners ?? []).filter((owner) => owner !== name)),
            ]),
          ),
        ]),
      )
      const nextPostDutyPoolByMonth = Object.fromEntries(
        Object.entries(previous.postDutyPoolByMonth).map(([monthISO, names]) => [
          monthISO,
          uniqueSortedNames((names ?? []).filter((assistantName) => assistantName !== name)),
        ]),
      )

      showSuccess(`${name} listeden çıkarıldı.`)
      return {
        ...previous,
        assistants: remainingAssistants,
        assistantRegistry: identity ? setAssistantArchived(registry, identity.id, true, currentMonthISO) : registry,
        assistantRanks: nextAssistantRanks,
        locationOwners: nextOwners,
        locationOwnersByMonth: nextOwnersByMonth,
        postDutyPoolByMonth: nextPostDutyPoolByMonth,
        manualAssignments: removeNameFromManual(previous.manualAssignments, name),
        dutyRoster: removeNameFromDuty(previous.dutyRoster, name),
      }
    })

    setUserBindings((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([, assistantName]) => assistantName !== name),
      ),
    )
  }

  const changeAssistantDuty = (identityId: string, enabled: boolean) => {
    const registry = ensureAssistantRegistry(data.assistants, data.assistantRegistry, undefined, currentMonthISO).registry
    const nextRegistry = setAssistantDutyEnabled(registry, identityId, enabled, registryMonth)
    setData(previous => ({ ...previous, assistantRegistry: nextRegistry }))
    showSuccess(`${registry[identityId].name} · ${registryMonth} için ${enabled ? 'nöbete dahil edildi' : 'nöbet listesinden çıkarıldı'}. Önceki kayıtlar korundu.`)
  }

  const changeAssistantDaily = (identityId: string, excluded: boolean) => {
    if (!canManageAll || !isSecureCloudWriteUnlocked || isCloudSaving || bulkImportBusyRef.current || (isSupabaseConfigured && cloudState !== 'ready')) throw new Error('Kayıt bağlantısı hazır değil. Tekrar dene.')
    if (ownersEditMode || Object.values(plannerEditModes).some(Boolean)) throw new Error('Önce açık planlama veya alan taslağını kaydet ya da iptal et.')
    const current = latestDataRef.current
    const registry = ensureAssistantRegistry(current.assistants, current.assistantRegistry, undefined, currentMonthISO).registry
    const nextRegistry = setAssistantDailyExcluded(registry, identityId, excluded)
    setData(previous => ({ ...previous, assistantRegistry: setAssistantDailyExcluded(previous.assistantRegistry ?? nextRegistry, identityId, excluded) }))
    showSuccess(`${registry[identityId].name} ${excluded ? 'günlük listeye yeni atamalardan çıkarıldı' : 'günlük listeye yeniden dahil edildi'}.`)
  }

  const saveAssistantProfile = async (identityId: string, name: string, rank: number) => {
    if (bulkImportBusyRef.current || isCloudSaving || !isSecureCloudWriteUnlocked || (isSupabaseConfigured && cloudState !== 'ready')) throw new Error('Kayıt bağlantısı hazır değil. Devam eden işlemin bitmesini bekleyip tekrar dene.')
    if (ownersEditMode || Object.values(plannerEditModes).some(Boolean)) throw new Error('Önce açık planlama veya alan taslağını kaydet ya da iptal et.')
    // Validate before taking a backup, then apply both changes to the latest snapshot together.
    updateAssistantProfileInPlanner(latestDataRef.current, identityId, name, rank)
    bulkImportBusyRef.current = true
    setBulkRecordBusy(true)
    try {
      if (!(await createPreChangeBackup('before-assistant-edit', 'assistant-edit'))) throw new Error('Asistan düzenlemesi öncesinde yedek alınamadı.')
      const current = latestDataRef.current
      const next = updateAssistantProfileInPlanner(current, identityId, name, rank)
      const oldName = current.assistantRegistry![identityId].name
      const nextName = next.assistantRegistry![identityId].name
      setData(next)
      if (oldName !== nextName) setUserBindings(previous => renameAssistantBindings(previous, oldName, nextName))
      showSuccess(`${nextName} bilgileri güncellendi · ${next.assistantRanks[nextName]}. kıdem.`)
    } finally {
      bulkImportBusyRef.current = false
      setBulkRecordBusy(false)
    }
  }

  const addDutyPerson = (dayKey: string) => {
    const draftKey = `duty-${dayKey}`
    const candidate = cellDrafts[draftKey] || dutyDrafts[dayKey] || ''
    const selectedSite = dutySiteDrafts[dayKey]

    if (!candidate) {
      showWarning('Nöbet için bir kişi seçmelisin.')
      return
    }
    if (!selectedSite) {
      showWarning('Nöbet eklemek için önce nöbet yerini seçmelisin.')
      return
    }
    if (!data.assistants.includes(candidate)) {
      showWarning(`${candidate} asistan listesinde yok. Lütfen önce asistan havuzuna ekle.`)
      return
    }

    setData((previous) => {
      const currentDay = previous.dutyRoster[dayKey] ?? []
      if (currentDay.some((entry) => entry.name === candidate)) {
        showWarning(`${candidate} zaten ${dayKey} nöbetinde.`)
        return previous
      }

      const leaveOrRotation = previous.locations.find((location) => {
        if (location.kind !== 'leave') {
          return false
        }
        return getAssignmentsForLocation(previous, dayKey, location).includes(candidate)
      })
      if (leaveOrRotation) {
        showWarning(
          `${candidate} ${dayKey} için ${leaveOrRotation.site} / ${leaveOrRotation.name} alanında görünüyor. Önce bu atamayı kaldır.`,
        )
        return previous
      }

      const previousDay = toISODate(addDays(fromISODate(dayKey), -1))
      const nextDay = toISODate(addDays(fromISODate(dayKey), 1))
      const wasOnDutyYesterday = (previous.dutyRoster[previousDay] ?? []).some(
        (entry) => entry.name === candidate,
      )
      const alreadyOnDutyTomorrow = (previous.dutyRoster[nextDay] ?? []).some(
        (entry) => entry.name === candidate,
      )
      if (wasOnDutyYesterday || alreadyOnDutyTomorrow) {
        showWarning(`${candidate} üst üste iki gün nöbetçi olamaz.`)
        return previous
      }

      const nextDutyRoster: DutyRoster = {
        ...previous.dutyRoster,
        [dayKey]: uniqueDutyAssignments([...currentDay, { name: candidate, site: selectedSite }]),
      }

      const sanitized = sanitizeManualAssignments(
        previous.manualAssignments,
        nextDutyRoster,
        previous.locations,
      )

      if (sanitized.removedCount > 0) {
        showWarning(
          `${candidate} nöbete eklendi. Kural nedeniyle ${sanitized.removedCount} normal atama temizlendi.`,
        )
      } else {
        showSuccess(`${candidate} ${dayKey} için nöbete eklendi.`)
      }

      return {
        ...previous,
        dutyRoster: nextDutyRoster,
        manualAssignments: sanitized.manualAssignments,
      }
    })

    setDutyDrafts((previous) => ({ ...previous, [dayKey]: '' }))
    setDutySiteDrafts((previous) => ({ ...previous, [dayKey]: '' }))
    setCellDrafts((previous) => ({ ...previous, [draftKey]: '' }))
  }

  const removeDutyPerson = (dayKey: string, name: string) => {
    setData((previous) => {
      const filtered = (previous.dutyRoster[dayKey] ?? []).filter((entry) => entry.name !== name)
      const nextDutyRoster = { ...previous.dutyRoster, [dayKey]: filtered }

      showSuccess(`${name} ${dayKey} nöbetinden çıkarıldı.`)
      return {
        ...previous,
        dutyRoster: nextDutyRoster,
      }
    })
  }

  const bulkImportRules: ImportRules = {
    resolveAssistant: (value) => resolveAssistantNameFromLooseToken(value, data.assistants),
    normalizeName: normalizeAssistantName,
    dutySite: normalizeDutySite,
    specialistDutySite: normalizeSpecialistDutySite,
    workLocations: (day, value) => {
      const resolved = resolveSpecialistWorkLocations(data.locations, day, value)
      return {
        locations: resolved.locations.map((location) => ({ id: location.id, label: `${location.site} ${location.name}` })),
        reason: resolved.reason,
      }
    },
    statusLocation: (value) => {
      const status = resolvePlannerStatusSuffix(value)
      return status && !status.rawName ? { id: status.locationId, label: status.locationLabel } : null
    },
    statusDayError: (day, id) => {
      const location = data.locations.find((item) => item.id === id && item.kind === 'leave')
      if (!location || !isLocationActiveOnDay(location, day)) return 'İzin / rotasyon alanı bu tarihte aktif değil.'
      if (!isRoomAssignableDay(fromISODate(day))) return 'Hafta sonu veya tam gün resmi tatilde izin / rotasyon eklenemez.'
      return null
    },
  }

  const applyBulkImport = async (text: string, baseState: PlannerState) => {
    if (bulkImportBusyRef.current) return { ok: false, message: 'Toplu kayıt devam ediyor.' }
    if (baseState !== latestDataRef.current) return { ok: false, message: 'Kayıtlar değişti. Yeniden önizle.' }
    if (ownersEditMode || Object.values(plannerEditModes).some(Boolean)) {
      return { ok: false, message: 'Önce açık planlama / alan taslaklarını kaydet veya iptal et.' }
    }
    if (isCloudSaving) return { ok: false, message: 'Devam eden bulut kaydının bitmesini bekleyip tekrar dene.' }
    const result = prepareBulkImport(text, data, bulkImportRules)
    if (!result.nextState) return { ok: false, message: 'Kayıt uygulanmadı. Önizlemedeki sorunları düzelt.' }
    if (isSupabaseConfigured && (!isCloudWriteEnabled || !cloudCanWriteRef.current)) {
      return { ok: false, message: 'Buluta yazma hazır değil. Üstteki Bulut Senkron durumunu kontrol et; metin korundu.' }
    }
    bulkImportBusyRef.current = true
    try {
      await createPreChangeBackup('before-bulk-import', 'bulk-import', true)
      if (baseState !== latestDataRef.current) return { ok: false, message: 'Yedek alınırken kayıtlar değişti. Yeniden önizle.' }
      let committedState = result.nextState
      if (isSupabaseConfigured) {
        // Persist first: an unsuccessful cloud write must not look like a completed import.
        const saved = await persistPlannerStateNow(result.nextState, 'Toplu veri girişi')
        if (!saved) {
          const message = 'Toplu kayıt buluta yazılamadı; aktarım uygulanmadı ve metin korundu. Bulut durumunu kontrol et.'
          showWarning(message)
          return { ok: false, message }
        }
        committedState = saved
      }
      setData(committedState)
      const message = `${result.rows.length} kayıt ${isSupabaseConfigured ? 'buluta' : 'bu cihazda'} kaydedildi.`
      showSuccess(message)
      return { ok: true, message }
    } catch {
      setIsCloudSaving(false)
      const message = 'Toplu kayıt doğrulanamadı. Metin korundu; bulut durumunu kontrol edip yeniden önizle.'
      showWarning(message)
      return { ok: false, message }
    } finally {
      bulkImportBusyRef.current = false
    }
  }

  const deleteDutyMonth = async () => {
    if (!isValidMonthISO(dutyDeleteMonth)) {
      showWarning('Sıfırlanacak ay seçimi geçersiz.')
      return
    }

    const dayKeys = listMonthDays(dutyDeleteMonth)
    const totalRecords = dayKeys.reduce(
      (total, dayKey) => total + (data.dutyRoster[dayKey] ?? []).length,
      0,
    )

    if (!totalRecords) {
      showWarning(`${formatMonthSelectLabel(dutyDeleteMonth)} için silinecek nöbet kaydı yok.`)
      return
    }

    const approved = window.confirm(
      `${formatMonthSelectLabel(dutyDeleteMonth)} ayındaki ${totalRecords} asistan nöbet kaydı silinecek. Onaylıyor musun?`,
    )
    if (!approved) {
      showWarning('Nöbet ayı sıfırlanmadı.')
      return
    }

    if (!(await createPreChangeBackup(`before-duty-month-delete-${dutyDeleteMonth}`, 'duty-month-delete', true))) {
      return
    }

    const nextDutyRoster = { ...data.dutyRoster }
    dayKeys.forEach((dayKey) => {
      delete nextDutyRoster[dayKey]
    })

    const nextPlannerState = {
      ...data,
      dutyRoster: nextDutyRoster,
    }
    setData(nextPlannerState)
    setDutyDrafts((previous) =>
      Object.fromEntries(Object.entries(previous).filter(([dayKey]) => !dayKeys.includes(dayKey))),
    )
    setDutySiteDrafts((previous) =>
      Object.fromEntries(Object.entries(previous).filter(([dayKey]) => !dayKeys.includes(dayKey))),
    )
    setCellDrafts((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([draftKey]) => !dayKeys.some((dayKey) => draftKey === `duty-${dayKey}`)),
      ),
    )

    const persisted = await persistPlannerStateNow(nextPlannerState, 'Aylık nöbet sıfırlama')
    if (!persisted) {
      setDutyImportIssues([
        'Aylık nöbet bu cihazda sıfırlandı; ancak online kayıt doğrulanamadı. Bulut senkron durumunu kontrol et.',
      ])
      return
    }

    setDutyImportIssues([])
    showSuccess(`${formatMonthSelectLabel(dutyDeleteMonth)} ayındaki nöbet kayıtları sıfırlandı.`)
  }

  const runBulkRecordChange = async (change: () => void | Promise<void>) => {
    if (bulkImportBusyRef.current || isCloudSaving) {
      showWarning('Devam eden kayıt işlemi tamamlandıktan sonra tekrar dene.')
      return
    }
    bulkImportBusyRef.current = true
    setBulkRecordBusy(true)
    try {
      await change()
    } catch {
      showWarning('İşlem tamamlanamadı. Bulut senkron durumunu kontrol edip yeniden dene.')
    } finally {
      bulkImportBusyRef.current = false
      setBulkRecordBusy(false)
    }
  }

  const deleteSpecialistWorkWeek = async () => {
    const weekStart = weekStartFromDayKey(specialistWorkDeleteWeek)
    const dayKeys = buildWeek(weekStart).map((day) => day.key)
    const totalRecords = dayKeys.reduce((total, dayKey) => {
      const dayAssignments = data.specialistWorkAssignments[dayKey] ?? {}
      return total + Object.values(dayAssignments).reduce((dayTotal, names) => dayTotal + names.length, 0)
    }, 0)

    if (!totalRecords) {
      showWarning(`${formatWeekSelectLabel(weekStart)} içinde silinecek günlük çalışma uzman kaydı yok.`)
      return
    }

    const approved = window.confirm(
      `${formatWeekSelectLabel(weekStart)} haftasındaki ${totalRecords} günlük çalışma uzman kaydı silinecek. Onaylıyor musun?`,
    )
    if (!approved) {
      showWarning('Günlük çalışma uzman haftası silinmedi.')
      return
    }

    if (!(await createPreChangeBackup(`before-specialist-work-week-delete-${weekStart}`, 'specialist-work-delete', true))) {
      return
    }

    const nextWorkAssignments = { ...data.specialistWorkAssignments }
    dayKeys.forEach((dayKey) => {
      delete nextWorkAssignments[dayKey]
    })

    const nextPlannerState = {
      ...data,
      specialistWorkAssignments: nextWorkAssignments,
    }
    setData(nextPlannerState)
    const persisted = await persistPlannerStateNow(nextPlannerState, 'Günlük çalışma uzman haftası silme')
    if (!persisted) {
      setSpecialistWorkIssues([
        'Günlük çalışma uzman haftası bu cihazda silindi; ancak online kayıt doğrulanamadı. Bulut senkron durumunu kontrol et.',
      ])
      return
    }

    setSpecialistWorkIssues([])
    showSuccess(`${formatWeekSelectLabel(weekStart)} haftasındaki günlük çalışma uzman kayıtları silindi.`)
  }

  const deleteSpecialistDutyMonth = async () => {
    if (!isValidMonthISO(specialistDutyDeleteMonth)) {
      showWarning('Silinecek ay seçimi geçersiz.')
      return
    }

    const dayKeys = listMonthDays(specialistDutyDeleteMonth)
    const totalRecords = dayKeys.reduce(
      (total, dayKey) => total + (data.specialistDutyRoster[dayKey] ?? []).length,
      0,
    )

    if (!totalRecords) {
      showWarning(`${formatMonthSelectLabel(specialistDutyDeleteMonth)} için silinecek nöbetçi uzman kaydı yok.`)
      return
    }

    const approved = window.confirm(
      `${formatMonthSelectLabel(specialistDutyDeleteMonth)} ayındaki ${totalRecords} nöbetçi uzman kaydı silinecek. Onaylıyor musun?`,
    )
    if (!approved) {
      showWarning('Nöbetçi uzman ayı silinmedi.')
      return
    }

    if (!(await createPreChangeBackup(`before-specialist-duty-month-delete-${specialistDutyDeleteMonth}`, 'specialist-duty-delete', true))) {
      return
    }

    const nextDutyRoster = { ...data.specialistDutyRoster }
    dayKeys.forEach((dayKey) => {
      delete nextDutyRoster[dayKey]
    })

    const nextPlannerState = {
      ...data,
      specialistDutyRoster: nextDutyRoster,
    }
    setData(nextPlannerState)
    const persisted = await persistPlannerStateNow(nextPlannerState, 'Nöbetçi uzman ayı silme')
    if (!persisted) {
      setSpecialistDutyIssues([
        'Nöbetçi uzman ayı bu cihazda silindi; ancak online kayıt doğrulanamadı. Bulut senkron durumunu kontrol et.',
      ])
      return
    }

    setSpecialistDutyIssues([])
    showSuccess(`${formatMonthSelectLabel(specialistDutyDeleteMonth)} ayındaki nöbetçi uzman kayıtları silindi.`)
  }

  const deleteRotatorWeek = async () => {
    const weekStart = weekStartFromDayKey(rotatorDeleteWeek)
    const dayKeys = buildWeek(weekStart).map((day) => day.key)
    const rosterCount = dayKeys.reduce((total, dayKey) => total + (data.rotatorRoster[dayKey] ?? []).length, 0)
    const assignmentCount = dayKeys.reduce((total, dayKey) => {
      const dayAssignments = data.rotatorAssignments[dayKey] ?? {}
      return total + Object.values(dayAssignments).reduce((dayTotal, names) => dayTotal + names.length, 0)
    }, 0)
    const totalRecords = rosterCount + assignmentCount

    if (!totalRecords) {
      showWarning(`${formatWeekSelectLabel(weekStart)} içinde silinecek rotasyoner kaydı yok.`)
      return
    }

    const approved = window.confirm(
      `${formatWeekSelectLabel(weekStart)} haftasındaki ${rosterCount} rotasyoner liste kaydı ve ${assignmentCount} rotasyoner oda ataması silinecek. Onaylıyor musun?`,
    )
    if (!approved) {
      showWarning('Rotasyoner haftası silinmedi.')
      return
    }

    if (!(await createPreChangeBackup(`before-rotator-week-delete-${weekStart}`, 'rotator-delete', true))) {
      return
    }

    const nextRotatorRoster = { ...data.rotatorRoster }
    const nextRotatorAssignments = { ...data.rotatorAssignments }
    dayKeys.forEach((dayKey) => {
      delete nextRotatorRoster[dayKey]
      delete nextRotatorAssignments[dayKey]
    })

    const nextPlannerState = {
      ...data,
      rotatorRoster: nextRotatorRoster,
      rotatorAssignments: nextRotatorAssignments,
    }
    setData(nextPlannerState)
    setPlannerDraftRotatorAssignments((previous) => {
      const next = { ...previous }
      dayKeys.forEach((dayKey) => {
        delete next[dayKey]
      })
      return next
    })
    setRotatorDrafts((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([draftKey]) => !dayKeys.some((dayKey) => draftKey.startsWith(`${dayKey}-`))),
      ),
    )

    const persisted = await persistPlannerStateNow(nextPlannerState, 'Rotasyoner haftası silme')
    if (!persisted) {
      setRotatorIssues([
        'Rotasyoner haftası bu cihazda silindi; ancak online kayıt doğrulanamadı. Bulut senkron durumunu kontrol et.',
      ])
      return
    }

    setRotatorIssues([])
    showSuccess(`${formatWeekSelectLabel(weekStart)} haftasındaki rotasyoner kayıtları silindi.`)
  }

  const startPlannerDayEdit = (dayKey: string) => {
    setPlannerDraftAssignments((previous) => ({
      ...previous,
      [dayKey]: cloneDayLocationAssignments(
        previous[dayKey] ?? data.manualAssignments[dayKey],
      ),
    }))
    setPlannerDraftRotatorAssignments((previous) => ({
      ...previous,
      [dayKey]: cloneRotatorDayAssignments(
        previous[dayKey] ?? data.rotatorAssignments[dayKey],
      ),
    }))
    setPlannerEditModes((previous) => ({
      ...previous,
      [dayKey]: true,
    }))
    showSuccess(`${dayKey} planı düzenlemeye açıldı.`)
  }

  const cancelPlannerDayEdit = (dayKey: string) => {
    setPlannerEditModes((previous) => {
      const next = { ...previous }
      delete next[dayKey]
      return next
    })
    setPlannerDraftAssignments((previous) => {
      const next = { ...previous }
      delete next[dayKey]
      return next
    })
    setPlannerDraftRotatorAssignments((previous) => {
      const next = { ...previous }
      delete next[dayKey]
      return next
    })
    setOwnerSelectionDrafts((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([draftKey]) => !draftKey.startsWith(`${dayKey}-`)),
      ),
    )
    setRotatorDrafts((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([draftKey]) => !draftKey.startsWith(`${dayKey}-`)),
      ),
    )
    showWarning(`${dayKey} için taslak değişiklikler iptal edildi.`)
  }

  const savePlannerDay = async (dayKey: string) => {
    if (!isPlannerDayInEditMode(dayKey)) {
      showWarning('Kaydetmek için önce Değiştir ile düzenlemeyi aç.')
      return
    }

    const dayDraftAssignments = cloneDayLocationAssignments(
      plannerDraftAssignments[dayKey] ?? data.manualAssignments[dayKey],
    )
    const dayDraftRotatorAssignments = cloneRotatorDayAssignments(
      plannerDraftRotatorAssignments[dayKey] ?? data.rotatorAssignments[dayKey],
    )
    const blocked = blockedDailyAdditions(data, dayDraftAssignments, data.manualAssignments[dayKey])
    if (blocked.length) {
      showWarning(`${blocked.join(', ')} günlük listeye dahil değil. Bu kişilerin yeni atamalarını kaldırıp tekrar kaydet.`)
      return
    }
    if (!(await createPreChangeBackup(`before-planner-day-save-${dayKey}`, 'planner-day-save'))) {
      return
    }

    setData((previous) => {
      const nextManualAssignments = {
        ...previous.manualAssignments,
        [dayKey]: dayDraftAssignments,
      }
      const nextRotatorAssignments = {
        ...previous.rotatorAssignments,
        [dayKey]: dayDraftRotatorAssignments,
      }
      const sanitized = sanitizeManualAssignments(
        nextManualAssignments,
        previous.dutyRoster,
        previous.locations,
      )

      if (sanitized.removedCount > 0) {
        showWarning(
          `${dayKey} kaydedildi. Kural nedeniyle ${sanitized.removedCount} atama temizlendi.`,
        )
      } else {
        showSuccess(`${dayKey} kaydedildi ve sisteme yayınlandı.`)
      }

      return {
        ...previous,
        manualAssignments: sanitized.manualAssignments,
        rotatorAssignments: nextRotatorAssignments,
      }
    })

    setPlannerEditModes((previous) => {
      const next = { ...previous }
      delete next[dayKey]
      return next
    })
    setPlannerDraftAssignments((previous) => {
      const next = { ...previous }
      delete next[dayKey]
      return next
    })
    setPlannerDraftRotatorAssignments((previous) => {
      const next = { ...previous }
      delete next[dayKey]
      return next
    })
    setOwnerSelectionDrafts((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([draftKey]) => !draftKey.startsWith(`${dayKey}-`)),
      ),
    )
    setRotatorDrafts((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([draftKey]) => !draftKey.startsWith(`${dayKey}-`)),
      ),
    )
  }

  const addAssignment = (dayKey: string, locationId: string) => {
    if (!ensurePlannerDayInEditMode(dayKey)) {
      return
    }

    const draftKey = `${dayKey}-${locationId}`
    const candidate = cellDrafts[draftKey]

    if (!candidate) {
      showWarning('Atama yapmak için bir kişi seç.')
      return
    }
    if (!data.assistants.includes(candidate)) {
      showWarning(`${candidate} asistan listesinde yok.`)
      return
    }

    if (!canAddDailyAssistant(data, candidate)) {
      showWarning(`${candidate} günlük listeye dahil değil; günlük atama yapılamaz.`)
      return
    }

    const plannerState = getPlannerStateForDay(dayKey)
    const location = plannerState.locations.find((item) => item.id === locationId)
    if (!location) {
      return
    }
    const workingDay = isRoomAssignableDay(fromISODate(dayKey))

    if (!EDITABLE_KINDS.has(location.kind)) {
      showWarning(`${location.name} alanı otomatik yönetiliyor, manuel atama kapalı.`)
      return
    }
    if (!workingDay && (location.kind === 'normal' || location.kind === 'leave')) {
      showWarning(
        `${location.site} / ${location.name} sadece hafta içi veya yarım gün resmi tatillerde atanabilir.`,
      )
      return
    }

    const dayAssignments = cloneDayLocationAssignments(plannerState.manualAssignments[dayKey])
    const currentNames = dayAssignments[locationId] ?? []
    if (currentNames.includes(candidate)) {
      showWarning(`${candidate} zaten bu alanda görünüyor.`)
      return
    }

    if (location.kind === 'normal') {
      const blockedStatusLocation = plannerState.locations.find((item) => {
        if (item.kind === 'normal' || item.kind === 'duty') {
          return false
        }
        return getAssignmentsForLocation(plannerState, dayKey, item).includes(candidate)
      })
      if (blockedStatusLocation) {
        showWarning(
          `${candidate} ${blockedStatusLocation.site} / ${blockedStatusLocation.name} durumunda olduğu için odaya yazılamaz.`,
        )
        return
      }

      const occupiedNormalLocation = plannerState.locations.find((item) => {
        if (item.kind !== 'normal' || item.id === location.id) {
          return false
        }
        return getAssignmentsForLocation(plannerState, dayKey, item).includes(candidate)
      })
      if (occupiedNormalLocation) {
        const confirmed =
          typeof window !== 'undefined' &&
          window.confirm(
            `${candidate} bugün zaten ${occupiedNormalLocation.site} / ${occupiedNormalLocation.name} alanında görünüyor.\n\n` +
              `${location.site} / ${location.name} alanına ikinci oda olarak da eklemek istiyor musun?`,
          )
        if (!confirmed) {
          showWarning(`${candidate} ikinci odaya eklenmedi.`)
          return
        }
      }
    } else {
      const existing = findAssignedLocationForPerson(plannerState, dayKey, candidate, locationId)
      if (existing) {
        showWarning(
          `${candidate} aynı gün sadece bir yerde olabilir. Şu an: ${existing.site} / ${existing.name}`,
        )
        return
      }
    }

    dayAssignments[locationId] = uniqueSortedNames([...currentNames, candidate])
    setPlannerDraftAssignments((previous) => ({
      ...previous,
      [dayKey]: dayAssignments,
    }))
    showSuccess(
      `${candidate} -> ${location.site} / ${location.name} (${dayKey}) taslağa eklendi. Kaydet ile yayınla.`,
    )

    setCellDrafts((previous) => ({
      ...previous,
      [draftKey]: '',
    }))
  }

  const addRotatorAssignment = (dayKey: string, locationId: string) => {
    if (!ensurePlannerDayInEditMode(dayKey)) {
      return
    }

    const draftKey = `${dayKey}-${locationId}`
    const candidate = rotatorDrafts[draftKey]
    if (!candidate) {
      showWarning('Rotasyoner eklemek için bir kişi veya Gündüz rotasyoneri seç.')
      return
    }

    const plannerState = getPlannerStateForDay(dayKey)
    const location = plannerState.locations.find((item) => item.id === locationId)
    if (!location || !isRotatorEligibleLocation(location)) {
      showWarning('Rotasyoner sadece C1-G3, Sancaktepe YBÜ ve Çekmeköy YBÜ alanlarına eklenebilir.')
      return
    }
    if (!isRoomAssignableDay(fromISODate(dayKey))) {
      showWarning(`${location.site} / ${location.name} hafta sonu veya tam gün resmi tatilde planlanamaz.`)
      return
    }

    const isGenericRotator = candidate === GENERIC_DAY_ROTATOR_LABEL
    const dayRotatorRoster = getRotatorRosterForDay(plannerState, dayKey)
    if (!isGenericRotator && !dayRotatorRoster.includes(candidate)) {
      showWarning(`${candidate} ${dayKey} rotasyoner listesinde yok.`)
      return
    }

    const dayAssignments = cloneRotatorDayAssignments(plannerState.rotatorAssignments[dayKey])
    const currentNames = dayAssignments[locationId] ?? []
    if (currentNames.includes(candidate)) {
      showWarning(`${candidate} zaten bu alanda görünüyor.`)
      return
    }

    if (!isGenericRotator) {
      const occupiedEntry = plannerState.locations.find((item) => {
        if (!isRotatorEligibleLocation(item) || item.id === location.id) {
          return false
        }
        return getRotatorsForLocation(plannerState, dayKey, item).includes(candidate)
      })
      if (occupiedEntry) {
        showWarning(
          `${candidate} bugün zaten ${occupiedEntry.site} / ${occupiedEntry.name} alanında rotasyoner görünüyor.`,
        )
        return
      }
    }

    dayAssignments[locationId] = sortRotatorNames([...currentNames, candidate])
    setPlannerDraftRotatorAssignments((previous) => ({
      ...previous,
      [dayKey]: dayAssignments,
    }))
    showSuccess(
      `${candidate} -> ${location.site} / ${location.name} (${dayKey}) rotasyoner taslağına eklendi. Kaydet ile yayınla.`,
    )

    setRotatorDrafts((previous) => ({
      ...previous,
      [draftKey]: '',
    }))
  }

  const toggleOwnerSelection = (dayKey: string, locationId: string, ownerName: string) => {
    const draftKey = `${dayKey}-${locationId}`
    setOwnerSelectionDrafts((previous) => {
      const current = previous[draftKey] ?? []
      const next = current.includes(ownerName)
        ? current.filter((name) => name !== ownerName)
        : [...current, ownerName]

      return {
        ...previous,
        [draftKey]: next,
      }
    })
  }

  const applyOwnerSelections = (dayKey: string, locationId: string) => {
    if (!ensurePlannerDayInEditMode(dayKey)) {
      return
    }

    const draftKey = `${dayKey}-${locationId}`
    const selectedOwners = uniqueSortedNames((ownerSelectionDrafts[draftKey] ?? []).filter(name => canAddDailyAssistant(data, name)))
    if (!selectedOwners.length) {
      showWarning('Önce oda asistanı seçeneklerinden en az bir kişi seç.')
      return
    }

    const plannerState = getPlannerStateForDay(dayKey)
    const location = plannerState.locations.find((item) => item.id === locationId)
    if (!location || location.kind !== 'normal') {
      return
    }
    if (!isRoomAssignableDay(fromISODate(dayKey))) {
      showWarning(`${location.site} / ${location.name} hafta sonu veya tam gün resmi tatilde planlanamaz.`)
      return
    }

    const dayAssignments = cloneDayLocationAssignments(plannerState.manualAssignments[dayKey])
    const currentNames = dayAssignments[locationId] ?? []
    const nextNames = [...currentNames]
    const blockedByStatus: string[] = []
    const blockedByRoom: string[] = []
    let addedCount = 0

    selectedOwners.forEach((owner) => {
      if (nextNames.includes(owner)) {
        return
      }

      const blockedStatusLocation = plannerState.locations.find((item) => {
        if (item.kind === 'normal' || item.kind === 'duty') {
          return false
        }
        return getAssignmentsForLocation(plannerState, dayKey, item).includes(owner)
      })
      if (blockedStatusLocation) {
        blockedByStatus.push(owner)
        return
      }

      const occupiedRoom = plannerState.locations.find((item) => {
        if (item.kind !== 'normal' || item.id === locationId) {
          return false
        }
        return getAssignmentsForLocation(plannerState, dayKey, item).includes(owner)
      })
      if (occupiedRoom) {
        blockedByRoom.push(owner)
        return
      }

      nextNames.push(owner)
      addedCount += 1
    })

    if (!addedCount) {
      showWarning('Seçilen oda asistanları bu gün için uygun değil.')
      return
    }

    dayAssignments[locationId] = uniqueSortedNames(nextNames)
    setPlannerDraftAssignments((previous) => ({
      ...previous,
      [dayKey]: dayAssignments,
    }))

    if (blockedByStatus.length || blockedByRoom.length) {
      showWarning(
        `${dayKey} taslağına ${addedCount} kişi eklendi. Atlananlar: ${
          blockedByStatus.length ? `durum engeli ${blockedByStatus.join(', ')}` : ''
        } ${blockedByRoom.length ? `oda çakışması ${blockedByRoom.join(', ')}` : ''}`.trim(),
      )
    } else {
      showSuccess(`${dayKey} taslağına ${addedCount} oda asistanı eklendi. Kaydet ile yayınla.`)
    }

    setOwnerSelectionDrafts((previous) => ({
      ...previous,
      [draftKey]: [],
    }))
  }

  const removeAssignment = (dayKey: string, locationId: string, name: string) => {
    if (!ensurePlannerDayInEditMode(dayKey)) {
      return
    }

    const plannerState = getPlannerStateForDay(dayKey)
    const dayAssignments = cloneDayLocationAssignments(plannerState.manualAssignments[dayKey])
    dayAssignments[locationId] = (dayAssignments[locationId] ?? []).filter((item) => item !== name)
    setPlannerDraftAssignments((previous) => ({
      ...previous,
      [dayKey]: dayAssignments,
    }))
    showSuccess(`${name} atamadan çıkarıldı. Kaydet ile yayınla.`)
  }

  const removeRotatorAssignment = (dayKey: string, locationId: string, name: string) => {
    if (!ensurePlannerDayInEditMode(dayKey)) {
      return
    }

    const plannerState = getPlannerStateForDay(dayKey)
    const dayAssignments = cloneRotatorDayAssignments(plannerState.rotatorAssignments[dayKey])
    dayAssignments[locationId] = (dayAssignments[locationId] ?? []).filter((item) => item !== name)
    setPlannerDraftRotatorAssignments((previous) => ({
      ...previous,
      [dayKey]: dayAssignments,
    }))
    showSuccess(`${name} rotasyoner atamasından çıkarıldı. Kaydet ile yayınla.`)
  }

  const autoFillDay = (dayKey: string) => {
    if (!ensurePlannerDayInEditMode(dayKey)) {
      return
    }

    if (!isRoomAssignableDay(fromISODate(dayKey))) {
      showWarning('Bu gün hafta sonu veya tam gün resmi tatil. Oda varsayılanı yazılamaz.')
      return
    }

    const nextOwnerDrafts: Record<string, string[]> = {}
    const plannerState = getPlannerStateForDay(dayKey)
    const dayAssignments = cloneDayLocationAssignments(plannerState.manualAssignments[dayKey])
    const previousDay = toISODate(addDays(fromISODate(dayKey), -1))
    const monthOwners = getLocationOwnersForDay(plannerState, dayKey)

    const blocked = new Set<string>([
      ...dutyAssignmentsToNames(plannerState.dutyRoster[previousDay] ?? []),
    ])

    const normalLocations = plannerState.locations.filter((location) => location.kind === 'normal')
    const assignedToday = new Set<string>()

    plannerState.locations.forEach((location) => {
      if (location.kind === 'duty') {
        return
      }
      getAssignmentsForLocation(plannerState, dayKey, location).forEach((name) =>
        assignedToday.add(name),
      )
    })

    let updatedCount = 0
    let skippedNoOwner = 0
    let skippedBlocked = 0
    let skippedAssigned = 0
    let promptedRoomCount = 0

    normalLocations.forEach((location) => {
      const current = uniqueSortedNames(dayAssignments[location.id] ?? [])
      const owners = (monthOwners[location.id] ?? [])
        .map((owner) => owner.trim())
        .filter(owner => canAddDailyAssistant(plannerState, owner))

      if (!owners.length) {
        skippedNoOwner += 1
        return
      }

      if (owners.length > 1) {
        nextOwnerDrafts[`${dayKey}-${location.id}`] = owners
        promptedRoomCount += 1
        return
      }

      const nextRoomNames = [...current]
      owners.forEach((owner) => {
        if (nextRoomNames.includes(owner)) {
          return
        }
        if (blocked.has(owner)) {
          skippedBlocked += 1
          return
        }
        const assignedLocation = findAssignedLocationForPerson(
          plannerState,
          dayKey,
          owner,
          location.id,
          false,
        )
        if (assignedLocation || assignedToday.has(owner)) {
          skippedAssigned += 1
          return
        }
        nextRoomNames.push(owner)
        assignedToday.add(owner)
        updatedCount += 1
      })

      const ownerSet = new Set(owners)
      const ownerFirst = owners.filter((owner) => nextRoomNames.includes(owner))
      const others = nextRoomNames.filter((name) => !ownerSet.has(name))
      dayAssignments[location.id] = [...ownerFirst, ...others]
    })

    if (!updatedCount && !promptedRoomCount) {
      showWarning(
        'Varsayılan oda ataması yapılamadı. Oda asistanı eksik veya kişi uygun olmayabilir.',
      )
      return
    }

    setPlannerDraftAssignments((previous) => ({
      ...previous,
      [dayKey]: dayAssignments,
    }))

    if (promptedRoomCount) {
      showSuccess(
        `${dayKey} taslağı için ${updatedCount} otomatik atama yapıldı. ${promptedRoomCount} odada birden fazla oda asistanı var; alttaki seçeneklerden işaretleyip onaylayabilirsin.`,
      )
    } else {
      showSuccess(
        `${dayKey} taslağı için ${updatedCount} odada varsayılan asistan yazıldı. Atlanan: oda asistanı yok ${skippedNoOwner}, müsait değil ${skippedBlocked}, başka yerde atanmış ${skippedAssigned}.`,
      )
    }

    if (Object.keys(nextOwnerDrafts).length) {
      setOwnerSelectionDrafts((previous) => ({
        ...previous,
        ...nextOwnerDrafts,
      }))
    }
  }

  const clearDayAssignments = (dayKey: string) => {
    if (!ensurePlannerDayInEditMode(dayKey)) {
      return
    }

    const plannerState = getPlannerStateForDay(dayKey)
    const dayAssignments = cloneDayLocationAssignments(plannerState.manualAssignments[dayKey])
    const dayRotatorAssignments = cloneRotatorDayAssignments(plannerState.rotatorAssignments[dayKey])
    plannerState.locations
      .filter((location) => EDITABLE_KINDS.has(location.kind))
      .forEach((location) => {
        dayAssignments[location.id] = []
      })
    plannerState.locations
      .filter(isRotatorEligibleLocation)
      .forEach((location) => {
        dayRotatorAssignments[location.id] = []
      })

    setPlannerDraftAssignments((previous) => ({
      ...previous,
      [dayKey]: dayAssignments,
    }))
    setPlannerDraftRotatorAssignments((previous) => ({
      ...previous,
      [dayKey]: dayRotatorAssignments,
    }))
    showSuccess(`${dayKey} için taslak manuel atamalar temizlendi. Kaydet ile yayınla.`)
  }

  const weekAssignmentsForSpecialist = useMemo(() => {
    if (!observerWeekSpecialist) {
      return []
    }

    return observerWeeklyDays.map((day) => {
      const assignments = getLocationsForDay(data, day.key)
        .filter(
          (location) =>
            location.kind === 'normal' &&
            (data.specialistWorkAssignments[day.key]?.[location.id] ?? []).includes(
              observerWeekSpecialist,
            ),
        )
        .map((location) => ({
          location,
          locationLabel: `${location.site} / ${location.name}`,
        }))

      return {
        day,
        assignments,
        dayTypeLabel: getDayTypeLabel(day.key),
      }
    })
  }, [data, observerWeekSpecialist, observerWeeklyDays])

  const weekAssignmentsForAssistant = useMemo(() => {
    if (!observerAssistant) {
      return []
    }

    return observerWeeklyDays.map((day) => {
      const locations = sortedLocations.filter((location) =>
        getAssignmentsForLocation(data, day.key, location).includes(observerAssistant),
      )
      const assignments = locations.map((location) => ({
        location,
        locationLabel: getWeeklyPersonLocationLabel(data, day.key, observerAssistant, location),
        specialistLabel: getSpecialistLabelForLocation(data, day.key, location),
      }))
      const dayTypeLabel = getDayTypeLabel(day.key)

      return {
        day,
        assignments,
        dayTypeLabel,
      }
    })
  }, [
    data,
    getSpecialistLabelForLocation,
    getWeeklyPersonLocationLabel,
    observerAssistant,
    observerWeeklyDays,
    sortedLocations,
  ])

  const weekAssignmentsForRoom = useMemo(() => {
    const room = sortedLocations.find((location) => location.id === observerWeekRoom)
    if (!room) {
      return []
    }

    return observerWeeklyDays.map((day) => {
      const names = getDisplayAssignmentsForLocation(data, day.key, room)
      const specialistNames = getSpecialistNamesForLocation(data, day.key, room)
      const specialistLabel = formatSpecialistWorkLabel(specialistNames)
      const dayTypeLabel = getDayTypeLabel(day.key)
      return {
        day,
        names,
        specialistLabel,
        dayTypeLabel,
      }
    })
  }, [data, getSpecialistNamesForLocation, observerWeekRoom, observerWeeklyDays, sortedLocations])

  const weekDutyAssignmentsForSite = useMemo(() => {
    return observerWeeklyDays.map((day) => {
      const specialistNames = sortSpecialistDutyAssignments(
        (data.specialistDutyRoster[day.key] ?? []).filter(
          (entry) => mapSpecialistDutySiteToDutySite(entry.site) === observerWeekDutySite,
        ),
      ).map(formatSpecialistDutyLabel)
      const names = sortDutyAssignments(
        (data.dutyRoster[day.key] ?? []).filter((entry) => entry.site === observerWeekDutySite),
        data.assistantRanks,
      ).map((entry) => entry.name)
      return {
        day,
        specialistNames,
        names,
      }
    })
  }, [data.assistantRanks, data.dutyRoster, data.specialistDutyRoster, observerWeekDutySite, observerWeeklyDays])

  const loggedAssistantName = session?.role === 'assistant' ? session.assistantName ?? '' : ''
  const myWeeklyBriefDays = useMemo<MyWeeklyBriefDay[]>(() => {
    if (!loggedAssistantName) {
      return []
    }

    return myWeeklyBriefWeekDays.map((day) => {
      const assignedLocations = sortedLocations.filter((location) =>
        getAssignmentsForLocation(data, day.key, location).includes(loggedAssistantName),
      )
      const normalAssignments = assignedLocations
        .filter((location) => location.kind === 'normal')
        .map((location) => ({
          id: location.id,
          label: `${location.site} / ${location.name}`,
          specialists: getSpecialistNamesForLocation(data, day.key, location),
          rotators: getRotatorsForLocation(data, day.key, location),
          source: 'assigned' as const,
        }))
      const leaveLabels = assignedLocations
        .filter((location) => location.kind === 'leave')
        .map((location) => location.name)
      const dutyAssignment =
        (data.dutyRoster[day.key] ?? []).find((entry) => entry.name === loggedAssistantName) ?? null
      const dutyInfo = dutyAssignment
        ? {
            site: dutyAssignment.site,
            specialists: sortSpecialistDutyAssignments(
              (data.specialistDutyRoster[day.key] ?? []).filter(
                (entry) => mapSpecialistDutySiteToDutySite(entry.site) === dutyAssignment.site,
              ),
            ),
            assistants: sortDutyAssignments(
              (data.dutyRoster[day.key] ?? []).filter(
                (entry) => entry.site === dutyAssignment.site && entry.name !== loggedAssistantName,
              ),
              data.assistantRanks,
            ).map((entry) => entry.name),
          }
        : null
      const previousDayKey = toISODate(addDays(fromISODate(day.key), -1))
      const postDutySite =
        (data.dutyRoster[previousDayKey] ?? []).find((entry) => entry.name === loggedAssistantName)?.site ??
        null
      const ownersForDay = getLocationOwnersForDay(data, day.key)
      const canUseOwnRoomFallback =
        !normalAssignments.length &&
        !leaveLabels.length &&
        !postDutySite &&
        isRoomAssignableDay(fromISODate(day.key))
      const ownRoomFallbackAssignments = canUseOwnRoomFallback
        ? sortedLocations
            .filter((location) => {
              if (location.kind !== 'normal') {
                return false
              }
              if (!isLocationActiveOnDay(location, day.key)) {
                return false
              }
              if (!(ownersForDay[location.id] ?? []).includes(loggedAssistantName)) {
                return false
              }

              const ownRoomAssignments = getAssignmentsForLocation(data, day.key, location)
              if (ownRoomAssignments.length) {
                return false
              }

              return sortedLocations.some(
                (siteLocation) =>
                  siteLocation.kind === 'normal' &&
                  siteLocation.site === location.site &&
                  getAssignmentsForLocation(data, day.key, siteLocation).length > 0,
              )
            })
            .map((location) => ({
              id: location.id,
              label: `${location.site} / ${location.name}`,
              specialists: getSpecialistNamesForLocation(data, day.key, location),
              rotators: getRotatorsForLocation(data, day.key, location),
              source: 'own-room-fallback' as const,
            }))
        : []

      return {
        day,
        weekdayLabel: fromISODate(day.key).toLocaleDateString('tr-TR', { weekday: 'long' }),
        normalAssignments: normalAssignments.length ? normalAssignments : ownRoomFallbackAssignments,
        leaveLabels,
        postDutySite,
        dutyInfo,
        dayTypeLabel: getDayTypeLabel(day.key),
      }
    })
  }, [
    data,
    getSpecialistNamesForLocation,
    loggedAssistantName,
    myWeeklyBriefWeekDays,
    sortedLocations,
  ])

  const myWeeklyBriefRangeLabel = useMemo(() => {
    const firstDay = myWeeklyBriefWeekDays[0]?.key
    const lastDay = myWeeklyBriefWeekDays[6]?.key
    if (!firstDay || !lastDay) {
      return 'Bu hafta'
    }
    return `${formatDayMonthLabel(firstDay)} - ${formatDayMonthLabel(lastDay)}`
  }, [myWeeklyBriefWeekDays])

  const myWeeklyBriefPeriodLabel =
    myWeeklyBriefWeekStartISO === currentWeekStartISO ? 'bu hafta' : 'gelecek hafta'

  const assistantTableMonthTitle = useMemo(() => {
    const [yearRaw, monthRaw] = assistantTableMonthActive.split('-')
    const year = Number(yearRaw)
    const month = Number(monthRaw)
    if (Number.isNaN(year) || Number.isNaN(month) || month < 1 || month > 12) {
      return assistantTableMonthActive
    }
    return new Date(year, month - 1, 1).toLocaleDateString('tr-TR', {
      month: 'long',
      year: 'numeric',
    })
  }, [assistantTableMonthActive])
  const observerDutyMonthTitle = useMemo(() => {
    const [yearRaw, monthRaw] = observerDutyMonthActive.split('-')
    const year = Number(yearRaw)
    const month = Number(monthRaw)
    if (Number.isNaN(year) || Number.isNaN(month) || month < 1 || month > 12) {
      return observerDutyMonthActive
    }
    return new Date(year, month - 1, 1).toLocaleDateString('tr-TR', {
      month: 'long',
      year: 'numeric',
    })
  }, [observerDutyMonthActive])
  const myCalendarSelectedYear = useMemo(() => Number(observerMonth.slice(0, 4)), [observerMonth])
  const myCalendarMonthOptions = useMemo(() => {
    const months = new Set<string>()

    Object.keys(data.manualAssignments).forEach((dayKey) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
        months.add(dayKey.slice(0, 7))
      }
    })
    Object.keys(data.dutyRoster).forEach((dayKey) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
        months.add(dayKey.slice(0, 7))
      }
    })
    Object.keys(data.locationOwnersByMonth).forEach((monthISO) => {
      if (isValidMonthISO(monthISO)) {
        months.add(monthISO)
      }
    })
    Object.keys(data.specialistWorkAssignments).forEach((dayKey) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
        months.add(dayKey.slice(0, 7))
      }
    })
    Object.keys(data.specialistDutyRoster).forEach((dayKey) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
        months.add(dayKey.slice(0, 7))
      }
    })
    Object.keys(data.rotatorRoster).forEach((dayKey) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
        months.add(dayKey.slice(0, 7))
      }
    })
    Object.keys(data.rotatorAssignments).forEach((dayKey) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
        months.add(dayKey.slice(0, 7))
      }
    })

    if (!months.size) {
      months.add(currentMonthISO)
    }

    return [...months]
      .sort()
      .map((value) => ({
        value,
        label: formatMonthSelectLabel(value, Number.isNaN(myCalendarSelectedYear) ? undefined : myCalendarSelectedYear),
      }))
  }, [
    currentMonthISO,
    data.dutyRoster,
    data.locationOwnersByMonth,
    data.manualAssignments,
    data.rotatorAssignments,
    data.rotatorRoster,
    data.specialistDutyRoster,
    data.specialistWorkAssignments,
    myCalendarSelectedYear,
  ])

  useEffect(() => {
    if (!myCalendarMonthOptions.length) {
      return
    }
    const availableMonths = myCalendarMonthOptions.map((option) => option.value)
    if (!availableMonths.includes(observerMonth)) {
      setObserverMonth(availableMonths[availableMonths.length - 1] ?? currentMonthISO)
    }
  }, [currentMonthISO, myCalendarMonthOptions, observerMonth])

  useEffect(() => {
    if (!myCalendarMonthOptions.length) {
      return
    }
    const availableMonths = myCalendarMonthOptions.map((option) => option.value)
    if (!availableMonths.includes(assistantTableMonthDraft)) {
      const fallback = availableMonths[availableMonths.length - 1] ?? currentMonthISO
      setAssistantTableMonthDraft(fallback)
    }
    if (!availableMonths.includes(assistantTableMonthActive)) {
      const fallback = availableMonths[availableMonths.length - 1] ?? currentMonthISO
      setAssistantTableMonthActive(fallback)
    }
    if (!availableMonths.includes(observerDutyMonthDraft)) {
      const fallback = availableMonths[availableMonths.length - 1] ?? currentMonthISO
      setObserverDutyMonthDraft(fallback)
    }
    if (!availableMonths.includes(observerDutyMonthActive)) {
      const fallback = availableMonths[availableMonths.length - 1] ?? currentMonthISO
      setObserverDutyMonthActive(fallback)
    }
  }, [
    assistantTableMonthActive,
    assistantTableMonthDraft,
    currentMonthISO,
    myCalendarMonthOptions,
    observerDutyMonthActive,
    observerDutyMonthDraft,
  ])

  const assistantTableCalendarWeeks = useMemo<AssistantMonthlyCalendarCell[][]>(
    () => buildMonthCalendarGrid(assistantTableMonthActive),
    [assistantTableMonthActive],
  )
  const assistantTableCalendarDayMap = useMemo<Record<string, AssistantMonthlyCalendarDayData>>(() => {
    if (!loggedAssistantName) {
      return {}
    }

    const entries: Record<string, AssistantMonthlyCalendarDayData> = {}
    assistantTableCalendarWeeks.flat().forEach((cell) => {
      const dayKey = cell.key
      const locations = sortedLocations
        .filter(
          (location) =>
            location.kind !== 'duty' &&
            location.kind !== 'postDuty' &&
            getAssignmentsForLocation(data, dayKey, location).includes(loggedAssistantName),
        )
        .map((location) => ({
          label: `${location.site} / ${location.name}`,
          specialistLabel: getSpecialistLabelForLocation(data, dayKey, location),
          rotators: getRotatorsForLocation(data, dayKey, location),
        }))
      const duty = (data.dutyRoster[dayKey] ?? []).find((entry) => entry.name === loggedAssistantName) ?? null
      const previousDayKey = toISODate(addDays(fromISODate(dayKey), -1))
      const postDuty =
        (data.dutyRoster[previousDayKey] ?? []).find((entry) => entry.name === loggedAssistantName) ?? null
      entries[dayKey] = {
        dayTypeLabel: getDayTypeLabel(dayKey),
        holidayReason: getOfficialHolidayReason(dayKey),
        locations,
        dutySite: duty?.site ?? null,
        postDutySite: postDuty?.site ?? null,
      }
    })
    return entries
  }, [assistantTableCalendarWeeks, data, getSpecialistLabelForLocation, loggedAssistantName, sortedLocations])

  const adminDutyTableModel = useMemo(
    () =>
      buildDutyTableModel(
        data.dutyRoster,
        data.specialistDutyRoster,
        dutyMonth,
        data.assistantRanks,
      ),
    [data.assistantRanks, data.dutyRoster, data.specialistDutyRoster, dutyMonth],
  )
  const observerDutyTableModel = useMemo(
    () =>
      buildDutyTableModel(
        data.dutyRoster,
        data.specialistDutyRoster,
        observerDutyMonthActive,
        data.assistantRanks,
      ),
    [data.assistantRanks, data.dutyRoster, data.specialistDutyRoster, observerDutyMonthActive],
  )
  const selectedPlannerDay = useMemo(() => {
    if (!activePlannerDay) {
      return null
    }
    const date = fromISODate(activePlannerDay)
    return {
      key: activePlannerDay,
      label: date.toLocaleDateString('tr-TR', {
        day: '2-digit',
        month: '2-digit',
        weekday: 'long',
      }),
      dayTypeLabel: getDayTypeLabel(activePlannerDay),
      roomAssignmentBlocked: !isRoomAssignableDay(date),
    }
  }, [activePlannerDay])
  const plannerWeeklyExportDays = useMemo<WeeklyRotaExportDay[]>(() => {
    const fullWeek = buildWeek(plannerWeeklyExportWeekStartISO)
    const workingDays = fullWeek.filter((day) => isRoomAssignableDay(fromISODate(day.key)))
    const daysForExport = workingDays.length ? workingDays : fullWeek
    return daysForExport.map((day) => ({
      key: day.key,
      label: fromISODate(day.key).toLocaleDateString('tr-TR', { weekday: 'short' }),
      shortDate: fromISODate(day.key).toLocaleDateString('tr-TR', {
        day: '2-digit',
        month: '2-digit',
      }),
    }))
  }, [plannerWeeklyExportWeekStartISO])

  const plannerWeeklyExportWeekLabel = useMemo(() => {
    if (!plannerWeeklyExportDays.length) {
      return plannerWeeklyExportWeekStartISO
    }
    const firstDay = fromISODate(plannerWeeklyExportDays[0].key)
    const lastDay = fromISODate(plannerWeeklyExportDays[plannerWeeklyExportDays.length - 1].key)
    const firstLabel = firstDay.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })
    const lastLabel = lastDay.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })
    return `${firstLabel} - ${lastLabel} haftası`
  }, [plannerWeeklyExportDays, plannerWeeklyExportWeekStartISO])

  const plannerWeeklyExportGroups = useMemo<WeeklyRotaExportGroup[]>(() => {
    const dayKeys = plannerWeeklyExportDays.map((day) => day.key)
    const isActiveAnyDay = (location: WorkLocation) =>
      dayKeys.some((dayKey) => isLocationActiveOnDay(location, dayKey))

    const buildRowModel = (location: WorkLocation): WeeklyRotaExportRow => ({
      id: location.id,
      unitLabel: getWeeklyExportUnitLabel(location),
      unitName: location.name,
      cells: plannerWeeklyExportDays.map((day) => ({
        feature: isLocationActiveOnDay(location, day.key) ? getLocationWeekdayFeature(location, day.key) : '',
        names: sortAssistantNamesByRank(
          getAssignmentsForLocation(data, day.key, location),
          data.assistantRanks,
        ),
        specialists: getSpecialistNamesForLocation(data, day.key, location).map(
          (specialistName) => `Uzm: ${specialistName}`,
        ),
        rotators: getRotatorsForLocation(data, day.key, location).map(formatRotatorLabel),
      })),
    })

    const normalLocationsBySite = (site: string) =>
      sortLocationsForState(
        data.locations.filter(
          (location) => location.kind === 'normal' && location.site === site && isActiveAnyDay(location),
        ),
        plannerWeeklyExportWeekStartISO,
      )

    const groups: WeeklyRotaExportGroup[] = [
      {
        id: 'sancaktepe',
        title: 'SANCAKTEPE',
        tone: 'sancak',
        rows: normalLocationsBySite('Sancaktepe').map(buildRowModel),
      },
      {
        id: 'cekmekoy',
        title: 'ÇEKMEKÖY',
        tone: 'cekmekoy',
        rows: normalLocationsBySite('Çekmeköy').map(buildRowModel),
      },
      {
        id: 'feriha-oz',
        title: 'FERİHA ÖZ',
        tone: 'feriha',
        rows: normalLocationsBySite('Feriha Öz').map(buildRowModel),
      },
    ]

    const leaveOrder = new Map<string, number>([
      [LEAVE_LOCATION_IDS.excuse, 1],
      [LEAVE_LOCATION_IDS.annual, 2],
      [LEAVE_LOCATION_IDS.rotation, 3],
    ])
    const leaveRows = data.locations
      .filter((location) => location.kind === 'leave' && isActiveAnyDay(location))
      .sort(
        (left, right) =>
          (leaveOrder.get(left.id) ?? 99) - (leaveOrder.get(right.id) ?? 99) ||
          left.name.localeCompare(right.name, 'tr'),
      )
      .map(buildRowModel)
    if (leaveRows.length) {
      groups.push({
        id: 'diger',
        title: 'İZİNLİ / ROT',
        tone: 'diger',
        rows: leaveRows,
      })
    }

    return groups.filter((group) => group.rows.length > 0)
  }, [data, getSpecialistNamesForLocation, plannerWeeklyExportDays, plannerWeeklyExportWeekStartISO])

  const renderDutyListTable = (tableModel: DutyTableModel, keyPrefix: string) => (
    <div className="duty-list-table-wrap">
      <table className="duty-list-table">
        <colgroup>
          <col className="duty-col-day" />
          <col className="duty-col-sancaktepe" />
          <col className="duty-col-feriha-oz" />
          <col className="duty-col-cekmekoy" />
        </colgroup>
        <thead>
          <tr>
            <th className="day-col">
              Gün
            </th>
            {DUTY_SITES.map((site) => (
              <th
                key={`${keyPrefix}-site-${site}`}
                className={`site-col-head site-col-${dutySiteClassName(site)}`}
              >
                {site}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {tableModel.rows.map((row) => (
            <tr
              key={`${keyPrefix}-row-${row.dayKey}`}
              className={row.holidayReason ? 'holiday-row' : row.weekend ? 'weekend-row' : ''}
            >
              <td className="day-col">
                <div className="day-col-main">
                  <strong>{fromISODate(row.dayKey).toLocaleDateString('tr-TR', { day: 'numeric' })}</strong>
                  <span>
                    {fromISODate(row.dayKey).toLocaleDateString('tr-TR', {
                      month: 'short',
                      weekday: 'short',
                    })}
                  </span>
                </div>
                {row.holidayReason ? (
                  <small className="holiday-reason-inline">{row.holidayReason}</small>
                ) : null}
              </td>

              {DUTY_SITES.map((site) => {
                const specialistNames = row.bySite[site].filter((entry) => entry.kind === 'specialist')
                const assistantNames = row.bySite[site].filter((entry) => entry.kind === 'assistant')

                return (
                  <td
                    key={`${keyPrefix}-cell-${row.dayKey}-${site}`}
                    className={`site-col-cell site-col-${dutySiteClassName(site)}`}
                  >
                    {specialistNames.length || assistantNames.length ? (
                      <div className="duty-name-stack">
                        {specialistNames.length ? (
                          <div className="duty-specialist-row" aria-label={`${site} nöbetçi uzmanları`}>
                            {specialistNames.map((entry) => (
                              <span
                                key={`${keyPrefix}-specialist-${row.dayKey}-${site}-${entry.label}`}
                                className="duty-name-line specialist-duty-name-line"
                              >
                                {entry.label}
                              </span>
                            ))}
                          </div>
                        ) : null}

                        {assistantNames.length ? (
                          <div className="duty-assistant-row" aria-label={`${site} nöbetçi asistanları`}>
                            {assistantNames.map((entry) => (
                              <span
                                key={`${keyPrefix}-assistant-${row.dayKey}-${site}-${entry.label}`}
                                className="duty-name-line"
                              >
                                {entry.label}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <span className="empty tiny">-</span>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  const renderPlannerGroups = (dayKey: string, groups: Array<[string, WorkLocation[]]>) => {
    const plannerState = getPlannerStateForDay(dayKey)
    const isEditableDay = isPlannerDayInEditMode(dayKey)
    const ownersForDay = getLocationOwnersForDay(plannerState, dayKey)
    const dutySiteByAssistant = new Map(
      (plannerState.dutyRoster[dayKey] ?? []).map((entry) => [entry.name, entry.site]),
    )
    const getPlannerAssignedChipLabel = (assistantName: string) => {
      const dutySite = dutySiteByAssistant.get(assistantName)
      return dutySite ? `${assistantName}(${DUTY_SITE_SHORT_LABELS[dutySite]})` : assistantName
    }
    return groups.map(([siteName, locations]) => (
      <div className="site-block" key={`${dayKey}-${siteName}-${plannerView}`}>
        <h4>{siteName}</h4>
        {locations.map((location) => {
          const names = getDisplayAssignmentsForLocation(plannerState, dayKey, location)
          const specialistLabel = getSpecialistLabelForLocation(plannerState, dayKey, location)
          const rotatorNames = getRotatorsForLocation(plannerState, dayKey, location)
          const draftKey = `${dayKey}-${location.id}`
          const owners = location.kind === 'normal' ? ownersForDay[location.id] ?? [] : []
          const uniqueOwners = [...new Set(owners)]
          const selectableOwners = uniqueOwners.filter(name => canAddDailyAssistant(plannerState, name))
          const rotatorEligible = isRotatorEligibleLocation(location)
          const sectionOrder = getPlannerAssistantSectionOrder(location.site)
          const previousDayKeyForOptions = toISODate(addDays(fromISODate(dayKey), -1))
          const blockedPostDutyNames = new Set(
            dutyAssignmentsToNames(plannerState.dutyRoster[previousDayKeyForOptions] ?? []),
          )
          const blockedLeaveNames = new Set(
            plannerState.locations
              .filter((item) => {
                if (item.kind !== 'leave') {
                  return false
                }
                const normalizedLeaveName = normalizeTrToken(item.name)
                return (
                  item.id === LEAVE_LOCATION_IDS.excuse ||
                  item.id === LEAVE_LOCATION_IDS.annual ||
                  item.id === LEAVE_LOCATION_IDS.rotation ||
                  normalizedLeaveName.includes('mazeret') ||
                  normalizedLeaveName.includes('yillik') ||
                  normalizedLeaveName.includes('rotasyon')
                )
              })
              .flatMap((leaveLocation) => getAssignmentsForLocation(plannerState, dayKey, leaveLocation)),
          )
          const assignedInRoomNames = new Set<string>()
          plannerState.locations
            .filter((item) => item.kind === 'normal')
            .forEach((normalLocation) => {
              getAssignmentsForLocation(plannerState, dayKey, normalLocation).forEach((name) =>
                assignedInRoomNames.add(name),
              )
            })
          const postDutyPoolSet = new Set(getPostDutyPoolForDay(plannerState, dayKey))

          const postDutyPoolGroup = {
            key: 'nobet-ertesiciler',
            label: 'Nöbet Ertesiciler',
            items: [] as Array<{ assistant: string; label: string; isOwner: boolean }>,
          }
          const hospitalGroups = sectionOrder.map((section) => ({
            key: `section-${section}`,
            section,
            label: section === 'Diğer' ? 'Diğer / Ataması Olmayan' : section,
            items: [] as Array<{ assistant: string; label: string; isOwner: boolean }>,
          }))
          const placedGroup = {
            key: 'yerlestirilenler',
            label: 'Yerleştirilenler',
            items: [] as Array<{ assistant: string; label: string; isOwner: boolean }>,
          }
          const sectionMap = new Map(hospitalGroups.map((group) => [group.section, group.items]))

          dailyAssistantNames.forEach((assistant) => {
            if (blockedLeaveNames.has(assistant)) {
              return
            }
            if (blockedPostDutyNames.has(assistant)) {
              return
            }
            const ownerSection = getAssistantOwnerSectionForPlannerList(
              plannerState,
              dayKey,
              assistant,
              sectionOrder,
            )
            const isOwner = uniqueOwners.includes(assistant)
            const baseLabel = isOwner
              ? `${getAssistantOptionLabelForState(plannerState, assistant, dayKey)} (odanın asistanı)`
              : getAssistantOptionLabelForState(plannerState, assistant, dayKey)

            if (assignedInRoomNames.has(assistant)) {
              placedGroup.items.push({
                assistant,
                label: `x ${baseLabel}`,
                isOwner,
              })
              return
            }

            if (postDutyPoolSet.has(assistant)) {
              postDutyPoolGroup.items.push({
                assistant,
                label: baseLabel,
                isOwner,
              })
              return
            }

            const section = sectionMap.has(ownerSection) ? ownerSection : ('Diğer' as const)
            sectionMap.get(section)?.push({
              assistant,
              label: baseLabel,
              isOwner,
            })
          })

          const allGroupsForSort = [postDutyPoolGroup, ...hospitalGroups, placedGroup]
          allGroupsForSort.forEach((group) => {
            group.items.sort(
              (a, b) =>
                Number(b.isOwner) - Number(a.isOwner) ||
                compareAssistantNamesByRank(
                  a.assistant,
                  b.assistant,
                  plannerState.assistantRanks,
                ),
            )
          })
          const groupedAssistantOptions = allGroupsForSort.filter((group) => group.items.length)
          const dayRotatorNames = getRotatorRosterForDay(plannerState, dayKey)
          const assignedRotatorLocationByName = new Map<string, WorkLocation>()
          plannerState.locations.filter(isRotatorEligibleLocation).forEach((rotatorLocation) => {
            getRotatorsForLocation(plannerState, dayKey, rotatorLocation).forEach((rotatorName) => {
              if (rotatorName !== GENERIC_DAY_ROTATOR_LABEL && !assignedRotatorLocationByName.has(rotatorName)) {
                assignedRotatorLocationByName.set(rotatorName, rotatorLocation)
              }
            })
          })
          const availableRotatorOptions = dayRotatorNames.filter((name) => {
            if (rotatorNames.includes(name)) {
              return false
            }
            const assignedLocation = assignedRotatorLocationByName.get(name)
            return !assignedLocation || assignedLocation.id === location.id
          })
          const placedRotatorOptions = dayRotatorNames
            .map((name) => ({ name, assignedLocation: assignedRotatorLocationByName.get(name) }))
            .filter((item): item is { name: string; assignedLocation: WorkLocation } => {
              const assignedLocation = item.assignedLocation
              if (!assignedLocation) {
                return false
              }
              return assignedLocation.id !== location.id
            })

          return (
            <div
              className={`location-row tone-${location.tone} kind-${location.kind}`}
              key={`${dayKey}-${location.id}`}
            >
              <div className="location-meta">
                <strong>
                  {location.name}
                  {renderLocationWeekdayFeature(location, dayKey)}
                  {location.kind === 'normal' && uniqueOwners.length > 0 ? (
                    <span className="owner-inline">
                      {' '}
                      ({uniqueOwners.join(', ')} -{' '}
                      {uniqueOwners.length > 1 ? 'bu odanın asistanları' : 'bu odanın asistanı'})
                    </span>
                  ) : null}
                </strong>
                <span>{LOCATION_KIND_LABELS[location.kind]}</span>
              </div>
              {specialistLabel ? <p className="planner-specialist-inline">{specialistLabel}</p> : null}

              <div className="chip-wrap">
                {names.length || rotatorNames.length ? (
                  <>
                  {names.map((name) => (
                    <button
                      key={`${dayKey}-${location.id}-${name}`}
                      type="button"
                      className="chip removable"
                      disabled={!isEditableDay}
                      onClick={() => removeAssignment(dayKey, location.id, name)}
                    >
                      {getPlannerAssignedChipLabel(name)}
                    </button>
                  ))}
                  {rotatorNames.map((name) => (
                    <button
                      key={`${dayKey}-${location.id}-rotator-${name}`}
                      type="button"
                      className="chip removable rotator-chip"
                      disabled={!isEditableDay}
                      onClick={() => removeRotatorAssignment(dayKey, location.id, name)}
                    >
                      {formatRotatorLabel(name)}
                    </button>
                  ))}
                  </>
                ) : (
                  <span className="empty">Atama yok</span>
                )}
              </div>

              <div className="form-row compact">
                <select
                  disabled={!isEditableDay}
                  value={cellDrafts[draftKey] ?? ''}
                  onChange={(event) =>
                    setCellDrafts((previous) => ({
                      ...previous,
                      [draftKey]: event.target.value,
                    }))
                  }
                >
                  <option value="">Kişi seç</option>
                  {groupedAssistantOptions.map((group) => {
                    if (!group.items.length) {
                      return null
                    }
                    return (
                      <optgroup
                        key={`${dayKey}-${location.id}-group-${group.key}`}
                        label={group.label}
                      >
                        {group.items.map((item) => (
                          <option
                            key={`${dayKey}-${location.id}-${group.key}-${item.assistant}`}
                            value={item.assistant}
                          >
                            {item.label}
                          </option>
                        ))}
                      </optgroup>
                    )
                  })}
                </select>
                <button
                  type="button"
                  className="secondary"
                  disabled={!isEditableDay}
                  onClick={() => addAssignment(dayKey, location.id)}
                >
                  Ekle
                </button>
              </div>

              {rotatorEligible ? (
                <div className="form-row compact rotator-planner-row">
                  <select
                    disabled={!isEditableDay}
                    value={rotatorDrafts[draftKey] ?? ''}
                    onChange={(event) =>
                      setRotatorDrafts((previous) => ({
                        ...previous,
                        [draftKey]: event.target.value,
                      }))
                    }
                  >
                    <option value="">Rotasyoner seç</option>
                    <option value={GENERIC_DAY_ROTATOR_LABEL}>{GENERIC_DAY_ROTATOR_LABEL}</option>
                    {availableRotatorOptions.length ? (
                      <optgroup label="O günkü rotasyonerler">
                        {availableRotatorOptions.map((name) => (
                          <option key={`${dayKey}-${location.id}-rotator-available-${name}`} value={name}>
                            {name}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {placedRotatorOptions.length ? (
                      <optgroup label="Yerleştirilen rotasyonerler">
                        {placedRotatorOptions.map(({ name, assignedLocation }) => (
                          <option
                            key={`${dayKey}-${location.id}-rotator-placed-${name}`}
                            value={name}
                            disabled
                          >
                            x {name} - {assignedLocation.site} / {assignedLocation.name}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                  <button
                    type="button"
                    className="secondary rotator-add-button"
                    disabled={!isEditableDay}
                    onClick={() => addRotatorAssignment(dayKey, location.id)}
                  >
                    Rot. Ekle
                  </button>
                </div>
              ) : null}

              {location.kind === 'normal' &&
              selectableOwners.length > 0 &&
              ownerSelectionDrafts[draftKey] ? (
                <div className="owner-choice-box">
                  <p className="hint-text">
                    Günlük listeye uygun oda asistanlarını seçip onayla.
                  </p>
                  <div className="owner-choice-grid">
                    {selectableOwners.map((ownerName) => {
                      const selectedOwners = ownerSelectionDrafts[draftKey] ?? []
                      const isSelected = selectedOwners.includes(ownerName)
                      return (
                        <button
                          key={`${draftKey}-owner-choice-${ownerName}`}
                          type="button"
                          className={`owner-choice-chip ${isSelected ? 'selected' : ''}`}
                          aria-pressed={isSelected}
                          disabled={!isEditableDay}
                          onClick={() => toggleOwnerSelection(dayKey, location.id, ownerName)}
                        >
                          <span className="owner-choice-chip-check">{isSelected ? '✓' : ''}</span>
                          <span>
                            {getAssistantOptionLabelForState(plannerState, ownerName, dayKey)}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    disabled={!isEditableDay}
                    onClick={() => applyOwnerSelections(dayKey, location.id)}
                  >
                    Seçilenleri Onayla
                  </button>
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    ))
  }

  const renderPlannerSidePanel = (dayKey: string) => {
    const plannerState = getPlannerStateForDay(dayKey)
    const previousDayKey = toISODate(addDays(fromISODate(dayKey), -1))
    const dutyEntries = sortDutyAssignments(
      plannerState.dutyRoster[dayKey] ?? [],
      plannerState.assistantRanks,
    )
    const postDutyEntries = sortDutyAssignments(
      plannerState.dutyRoster[previousDayKey] ?? [],
      plannerState.assistantRanks,
    )
    const normalLocations = plannerState.locations.filter((location) => location.kind === 'normal')
    const leaveLocations = plannerState.locations.filter((location) => location.kind === 'leave')
    const excuseLeaveNames = sortAssistantNamesByRank(
      uniqueSortedNames(
      leaveLocations
        .filter(
          (location) =>
            location.id === LEAVE_LOCATION_IDS.excuse ||
            location.name.toLocaleLowerCase('tr').includes('mazeret') ||
            location.id === LEGACY_LEAVE_LOCATION_ID ||
            location.name.toLocaleLowerCase('tr').includes('izinli'),
        )
        .flatMap((location) => getAssignmentsForLocation(plannerState, dayKey, location)),
      ),
      plannerState.assistantRanks,
    )
    const annualLeaveNames = sortAssistantNamesByRank(
      uniqueSortedNames(
      leaveLocations
        .filter(
          (location) =>
            location.id === LEAVE_LOCATION_IDS.annual ||
            location.name
              .toLocaleLowerCase('tr')
              .replace(/ı/g, 'i')
              .includes('yillik'),
        )
        .flatMap((location) => getAssignmentsForLocation(plannerState, dayKey, location)),
      ),
      plannerState.assistantRanks,
    )
    const rotationNames = sortAssistantNamesByRank(
      uniqueSortedNames(
      leaveLocations
        .filter(
          (location) =>
            location.id === LEAVE_LOCATION_IDS.rotation ||
            location.name.toLocaleLowerCase('tr').includes('rotasyon'),
        )
        .flatMap((location) => getAssignmentsForLocation(plannerState, dayKey, location)),
      ),
      plannerState.assistantRanks,
    )
    const blockedStatusLocations = plannerState.locations.filter(
      (location) => location.kind === 'leave' || location.kind === 'postDuty',
    )
    const unplacedAssignableNames = sortAssistantNamesByRank(
      uniqueSortedNames(
      dailyAssistantNames.filter((assistant) => {
        const alreadyInRoom = normalLocations.some((location) =>
          getAssignmentsForLocation(plannerState, dayKey, location).includes(assistant),
        )
        if (alreadyInRoom) {
          return false
        }

        const blockedByStatus = blockedStatusLocations.some((location) =>
          getAssignmentsForLocation(plannerState, dayKey, location).includes(assistant),
        )
        if (blockedByStatus) {
          return false
        }

        return true
      }),
      ),
      plannerState.assistantRanks,
    )

    return (
      <>
        <h4>Nöbetçiler</h4>
        <div className="chip-wrap">
          {dutyEntries.length ? (
            dutyEntries.map((entry) => (
              <span
                key={`planner-duty-${dayKey}-${entry.name}-${entry.site}`}
                className={`chip duty-site-chip duty-site-${dutySiteClassName(entry.site)}`}
              >
                {entry.name} ({entry.site})
              </span>
            ))
          ) : (
            <span className="empty">Nöbetçi yok</span>
          )}
        </div>

        <h4>Nöbet Ertesiler</h4>
        <div className="chip-wrap">
          {postDutyEntries.length ? (
            postDutyEntries.map((entry) => (
              <span
                key={`planner-post-duty-${dayKey}-${entry.name}-${entry.site}`}
                className={`chip duty-site-chip duty-site-${dutySiteClassName(entry.site)}`}
              >
                {entry.name} ({entry.site})
              </span>
            ))
          ) : (
            <span className="empty">Nöbet ertesi yok</span>
          )}
        </div>

        <h4>Mazeret İznindekiler</h4>
        <div className="stack-list">
          {excuseLeaveNames.length ? (
            excuseLeaveNames.map((name) => (
              <span key={`planner-excuse-leave-${dayKey}-${name}`} className="chip">
                {name}
              </span>
            ))
          ) : (
            <span className="empty">Mazeret izninde kimse yok</span>
          )}
        </div>

        <h4>Yıllık İznindekiler</h4>
        <div className="stack-list">
          {annualLeaveNames.length ? (
            annualLeaveNames.map((name) => (
              <span key={`planner-annual-leave-${dayKey}-${name}`} className="chip">
                {name}
              </span>
            ))
          ) : (
            <span className="empty">Yıllık izinde kimse yok</span>
          )}
        </div>

        <h4>Rotasyondakiler</h4>
        <div className="stack-list">
          {rotationNames.length ? (
            rotationNames.map((name) => (
              <span key={`planner-rotation-${dayKey}-${name}`} className="chip">
                {name}
              </span>
            ))
          ) : (
            <span className="empty">Rotasyonda kimse yok</span>
          )}
        </div>

        <h4>Yerleştirilmeyenler (Odaya Yazılabilir)</h4>
        <div className="chip-wrap">
          {unplacedAssignableNames.length ? (
            unplacedAssignableNames.map((assistantName) => {
              const dutyEntry = dutyEntries.find((entry) => entry.name === assistantName)
              return (
                <span
                  key={`planner-unplaced-assignable-${dayKey}-${assistantName}`}
                  className={`chip ${
                    dutyEntry ? `duty-site-chip duty-site-${dutySiteClassName(dutyEntry.site)}` : ''
                  }`}
                >
                  {dutyEntry
                    ? `${assistantName} (nöbet: ${dutyEntry.site})`
                    : assistantName}
                </span>
              )
            })
          ) : (
            <span className="empty">Yerleştirilmeyen uygun kişi yok</span>
          )}
        </div>
      </>
    )
  }

  const appFooter = (
    <footer className="app-credit no-print">
      © 2026 Anestezi Asistanları Portalı · Developed by Ahmet Özdemir
    </footer>
  )

  if (personalRestoring) return <section className="page-shell card" role="status"><h1>Oturum kontrol ediliyor…</h1></section>
  if (personalActor?.must_change_password) return <ChangePin name={personalActor.name} onLogout={logout} onChanged={actor => { setPersonalActor(actor); setPortalRefreshNonce(value => value + 1) }} />

  if (!session) {
    return (
      <div className="page-shell login-shell">
        <div className="login-portal-layout">
          <figure className="login-hero fade-up" aria-hidden="true">
            <div className="login-hero-glow" />
            <img
              src="/assets/anesthesia-hero.png"
              alt=""
              width="800"
              height="593"
              decoding="async"
              fetchPriority="high"
            />
          </figure>

          <section className="card login-card fade-up">
          <p className="eyebrow">Giriş</p>
          <h1>Asistan Sistemi</h1>
          <p className="subtext">Giriş türünü seçip devam et.</p>

          <div className="login-actions login-role-actions">
            <button
              type="button"
              className={loginView === 'admin' ? 'active' : ''}
              onClick={() => {
                setLoginView('admin')
                setNotice(null)
              }}
            >
              Admin
            </button>
            <button
              type="button"
              className={
                assistantAccessTarget === 'assistant' &&
                (loginView === 'assistant' || loginView === 'assistant-password')
                  ? 'secondary active'
                  : 'secondary'
              }
              disabled={assistantAccessChecking}
              onClick={() => {
                void openAssistantAccess('assistant')
              }}
            >
              {assistantAccessChecking && assistantAccessTarget === 'assistant'
                ? 'Kontrol ediliyor...'
                : 'Asistan Hekim'}
            </button>
            <button
              type="button"
              className={`specialist-login-button${
                assistantAccessTarget === 'specialist' && loginView === 'assistant-password'
                  ? ' active'
                  : ''
              }`}
              disabled={assistantAccessChecking}
              onClick={() => {
                void openAssistantAccess('specialist')
              }}
            >
              {assistantAccessChecking && assistantAccessTarget === 'specialist'
                ? 'Kontrol ediliyor...'
                : 'Uzman'}
            </button>
          </div>

          {loginView === 'admin' ? (
            <>
              <div className="date-control">
                <label htmlFor="app-password">Admin Şifresi</label>
                <input
                  id="app-password"
                  type="password"
                  value={passwordInput}
                  onChange={(event) => setPasswordInput(event.target.value)}
                  placeholder="Şifreyi gir"
                />
                {adminBlockRemainingMs > 0 ? (
                  <p className="hint-text">
                    Geçici bloke aktif. Kalan süre: {formatRemainingBlock(adminBlockRemainingMs)}
                  </p>
                ) : adminLoginGuard.rememberedAdmin && !passwordInput ? (
                  <p className="hint-text">
                    Bu cihazda admin girişi hatırlanıyor. Giriş'e basman yeterli.
                  </p>
                ) : (
                  <p className="hint-text">Doğru girişten sonra bu cihazda admin oturumu hatırlanır.</p>
                )}
              </div>
              {isSupabaseAdminAuthRequired ? (
                <div className={`secure-login-panel secure-login-${adminCloudAuthStatus}`}>
                  <div>
                    <span>Güvenli Supabase Admin</span>
                    <strong>
                      {isAdminCloudAuthVerified ? 'Oturum doğrulandı' : adminCloudAuthMessage}
                    </strong>
                  </div>
                  {!isAdminCloudAuthVerified ? (
                    <>
                      <label htmlFor="admin-cloud-email">Supabase Admin E-posta</label>
                      <input
                        id="admin-cloud-email"
                        type="email"
                        value={adminCloudAuthEmail}
                        onChange={(event) => setAdminCloudAuthEmail(event.target.value)}
                        autoComplete="username"
                        placeholder="admin e-posta"
                      />
                      <label htmlFor="admin-cloud-password">Supabase Admin Şifresi</label>
                      <input
                        id="admin-cloud-password"
                        type="password"
                        value={adminCloudAuthPassword}
                        onChange={(event) => setAdminCloudAuthPassword(event.target.value)}
                        autoComplete="current-password"
                        placeholder="Supabase şifresi"
                      />
                    </>
                  ) : (
                    <p className="hint-text">
                      Bu cihazdaki güvenli Supabase oturumu aktif. Yerel admin şifresiyle devam edebilirsin.
                    </p>
                  )}
                </div>
              ) : null}
              <div className="login-actions">
                <button type="button" onClick={loginAsAdmin} disabled={adminBlockRemainingMs > 0}>
                  {adminBlockRemainingMs > 0 ? 'Bloklu' : 'Giriş'}
                </button>
              </div>
            </>
          ) : null}

          {loginView === 'assistant-password' ? (
            <div className="assistant-access-panel">
              <div className="assistant-access-heading">
                <span>
                  {assistantAccessTarget === 'specialist' ? 'Uzman Girişi' : 'Asistan Girişi'}
                </span>
                <strong>Cihazını doğrula</strong>
              </div>
              <div className="date-control">
                <label htmlFor="assistant-access-password">Ortak Giriş Şifresi</label>
                <input
                  id="assistant-access-password"
                  type="password"
                  value={assistantAccessPassword}
                  onChange={(event) => setAssistantAccessPassword(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      void verifyAssistantAccessPassword()
                    }
                  }}
                  placeholder="Şifreyi gir"
                  autoComplete="current-password"
                  disabled={
                    assistantAccessChecking ||
                    assistantAccessBlockRemainingMs > 0
                  }
                />
              </div>
              <p className="assistant-access-security-note">
                Şifre Anestezi Asistanları ekibi tarafından belirlenmektedir. Veri güvenliği
                amacıyla şifrelenmektedir.
              </p>
              {assistantAccessBlockRemainingMs > 0 ? (
                <p className="hint-text assistant-access-block-note">
                  Bu cihazda 5 yanlış deneme yapıldı. Kalan bloke süresi:{' '}
                  {formatRemainingBlock(assistantAccessBlockRemainingMs)}
                </p>
              ) : (
                <p className="hint-text">
                  Doğru girişten sonra bu cihaz güvenli bir doğrulama anahtarıyla hatırlanır;
                  gerçek şifre cihazda saklanmaz.
                </p>
              )}
              <button
                type="button"
                onClick={() => {
                  void verifyAssistantAccessPassword()
                }}
                disabled={
                  assistantAccessChecking ||
                  assistantAccessBlockRemainingMs > 0
                }
              >
                {assistantAccessChecking
                  ? 'Doğrulanıyor...'
                  : assistantAccessBlockRemainingMs > 0
                    ? 'Geçici Olarak Bloklu'
                    : 'Şifreyi Doğrula'}
              </button>
            </div>
          ) : null}

          {loginView === 'assistant' ? (
            <>
              <p className="hint-text">İsmini seç, ardından dört haneli kişisel şifreni gir.</p>
              {personalDirectoryError ? <div className="notice warning" role="alert">{personalDirectoryError}<button type="button" className="ghost-button" onClick={() => setPortalRefreshNonce(value => value + 1)}>Yeniden dene</button></div> : null}
              <div className="date-control">
                <label htmlFor="assistant-picker-search">Asistan Seç</label>
                <div className="assistant-user-picker">
                  <input
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      opacity: 0,
                      pointerEvents: 'none',
                      width: 0,
                      height: 0,
                      border: 0,
                      padding: 0,
                    }}
                  />
                  <input
                    id="assistant-picker-search"
                    name="assistant-picker-search"
                    type="search"
                    value={assistantUsernameInput}
                    onFocus={openAssistantUserPicker}
                    onBlur={() => {
                      setTimeout(() => setAssistantUserPickerOpen(false), 120)
                    }}
                    onChange={(event) => {
                      const nextValue = event.target.value
                      assistantLoginManuallyClearedRef.current = !nextValue.trim()
                      setAssistantUsernameInput(nextValue)
                      setAssistantUserPickerOpen(true)
                    }}
                    placeholder="İsim ara"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    autoCapitalize="none"
                    inputMode="search"
                    enterKeyHint="search"
                    data-form-type="other"
                    data-lpignore="true"
                  />
                  {assistantUserPickerOpen ? (
                    <div className="assistant-user-picker-list">
                      {filteredAssistantAccounts.length ? (
                        filteredAssistantAccounts.map((account) => (
                          <button
                            key={`assistant-user-option-${account.username}`}
                            type="button"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => {
                              assistantLoginManuallyClearedRef.current = false
                              setAssistantUsernameInput(account.assistantName)
                              setAssistantUserPickerOpen(false)
                            }}
                          >
                            <strong>{account.assistantName}</strong>
                          </button>
                        ))
                      ) : (
                        <span className="empty">Eşleşen kullanıcı yok.</span>
                      )}
                    </div>
                  ) : null}
                </div>
                <p className="hint-text">
                  Boşken tıklarsan tüm kullanıcıları görürsün. Harf yazdıkça liste otomatik filtrelenir.
                </p>
              </div>

              {matchedAssistantAccount ? (
                <p className="hint-text">
                  Seçilen asistan: {matchedAssistantAccount.assistantName}
                </p>
              ) : null}

              <label className="access-login-pin" htmlFor="personal-login-pin">Kişisel şifren
                <input id="personal-login-pin" type="password" inputMode="numeric" autoComplete="current-password" maxLength={4} pattern="[0-9]{4}" value={personalPin} onChange={event => setPersonalPin(event.target.value.replace(/\D/g, '').slice(0, 4))} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void loginAsAssistant() } }} placeholder="4 haneli şifre" />
              </label>
              <div className="login-actions">
                <button
                  type="button"
                  onClick={() => {
                    void loginAsAssistant()
                  }}
                  disabled={assistantAccessChecking}
                >
                  {assistantAccessChecking ? 'Doğrulanıyor...' : 'Giriş'}
                </button>
              </div>
            </>
          ) : null}

          {notice ? (
            <div className={`notice ${notice.type === 'ok' ? 'success' : 'warning'}`}>
              {notice.text}
            </div>
          ) : null}
          </section>
        </div>
        {appFooter}
      </div>
    )
  }

  if (canManageDuty && dutyPlannerOpen && portalHasSnapshot) {
    // Keep the frame and any pending planner edits mounted during background/auth changes.
    return <Suspense fallback={<section className="page-shell card"><p>Nöbet planlayıcı açılıyor…</p></section>}><DutyPlannerPortal onClose={closeDutyPlanner} onPublished={handleDutyPlannerPublished} /></Suspense>
  }

  if (isSupabaseConfigured && (!portalHasSnapshot || !portalAccessMode || canManageAny && !isSecureCloudWriteUnlocked)) {
    return <section className="page-shell card" aria-live="polite"><h1>Çalışma listesi</h1><p>{portalRefreshError || (!portalAccessMode ? 'Liste için girişini yeniden doğrulamalısın.' : 'Çevrimiçi liste yükleniyor…')}</p><div className="login-actions"><button type="button" disabled={portalReadPending} onClick={() => { void refreshPublishedPortal(true) }}>{portalReadPending ? 'Yükleniyor…' : 'Yeniden dene'}</button>{session.role === 'admin' ? <button type="button" className="secondary" onClick={() => { setSession(null); setLoginView('admin') }}>Admin girişini yenile</button> : null}{portalHasSnapshot && session.role === 'admin' ? <button type="button" className="secondary" onClick={() => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(buildRemotePayload(data, userBindings), null, 2)], { type: 'application/json' }))
      const link = document.createElement('a'); link.href = url; link.download = 'calisma-listesi-kaydedilmemis-yedek.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    }}>Yerel düzenlemeyi yedekle</button> : null}</div><p className="hint-text">Kaydedilmemiş düzenlemelerin bu pencerede korunur.</p>{appFooter}</section>
  }

  if (canManageDaily && plannerWeeklyExportOpen) {
    return (
      <div className="page-shell weekly-export-shell">
        <WeeklyRotaExportView
          title="HAFTALIK ASİSTAN ÇALIŞMA LİSTESİ"
          weekRangeLabel={plannerWeeklyExportWeekLabel}
          days={plannerWeeklyExportDays}
          groups={plannerWeeklyExportGroups}
          onClose={closePlannerWeeklyExport}
          onPrevWeek={() => shiftPlannerWeeklyExportWeek(-1)}
          onNextWeek={() => shiftPlannerWeeklyExportWeek(1)}
          onPrint={() => window.print()}
        />
        {appFooter}
      </div>
    )
  }

  if (session.role === 'assistant' && assistantMonthlyTableOpen) {
    return (
      <div className="page-shell weekly-export-shell">
        <AssistantMonthlyTableView
          assistantName={session.assistantName ?? loggedAssistantName}
          monthOptions={myCalendarMonthOptions}
          selectedMonth={assistantTableMonthDraft}
          displayMonthLabel={assistantTableMonthTitle}
          weeks={assistantTableCalendarWeeks}
          dayDataMap={assistantTableCalendarDayMap}
          todayISO={todayISO}
          onSelectMonth={setAssistantTableMonthDraft}
          onApplyMonth={applyAssistantMonthlyTableMonth}
          onClose={closeAssistantMonthlyTable}
        />
        {appFooter}
      </div>
    )
  }

  if (session.role === 'assistant' && assistantWeeklyExportOpen) {
    return (
      <div className="page-shell weekly-export-shell">
        <WeeklyRotaExportView
          title="HAFTALIK ASİSTAN ÇALIŞMA LİSTESİ"
          weekRangeLabel={plannerWeeklyExportWeekLabel}
          days={plannerWeeklyExportDays}
          groups={plannerWeeklyExportGroups}
          closeLabel="Geri Dön"
          onClose={closeAssistantWeeklyExport}
          onPrevWeek={() => shiftPlannerWeeklyExportWeek(-1)}
          onNextWeek={() => shiftPlannerWeeklyExportWeek(1)}
          onPrint={() => window.print()}
        />
        {appFooter}
      </div>
    )
  }

  if (session.role === 'assistant' && observerDutyListOpen) {
    return (
      <div className="page-shell weekly-export-shell">
        <div className="assistant-monthly-table-page">
          <div className="assistant-monthly-table-toolbar no-print">
            <button type="button" className="ghost-button" onClick={closeObserverDutyList}>
              Geri Dön
            </button>
            <select
              className="my-calendar-month-select"
              value={observerDutyMonthDraft}
              onChange={(event) => setObserverDutyMonthDraft(event.target.value)}
            >
              {myCalendarMonthOptions.map((option) => (
                <option key={`observer-duty-page-month-${option.value}`} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <button type="button" className="secondary" onClick={applyObserverDutyMonth}>
              Görüntüle
            </button>
          </div>

          <section className="assistant-monthly-table-sheet duty-list-module">
            <h1>Aylık Nöbet Listesi</h1>
            <p>{observerDutyMonthTitle}</p>
            {renderDutyListTable(observerDutyTableModel, 'observer-duty-page')}
          </section>
        </div>
        {appFooter}
      </div>
    )
  }

  return (
    <div className="page-shell app-shell">
      <header className="topbar card fade-up">
        <div className="topbar-title">
          <div className="portal-brand">
            <img className="portal-brand-mark" src={portalMark} width="144" height="144" alt="" />
            <div className="portal-brand-copy">
              <p className="eyebrow">Planlama</p>
              <h1>Çalışma Listesi Portalı</h1>
            </div>
          </div>
          {canManageDuty ? (
            <button
              type="button"
              className="duty-planner-link"
              onClick={openDutyPlanner}
              title="Çevrimiçi nöbet planlayıcıyı aç"
            >
              Nöbet listesi yap <span aria-hidden="true">↗</span>
            </button>
          ) : null}
        </div>

        <div className="top-controls">
          {isSupabaseConfigured ? <div className={`portal-read-status${portalRefreshError ? ' has-error' : ''}`} role="status" title={portalRefreshError || 'Yayınlanan liste açıkken otomatik kontrol edilir.'}>
            <span>{portalRefreshError ? 'Yenileme bekliyor' : portalLastCheckedAt ? `Son kontrol: ${new Date(portalLastCheckedAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}` : 'Liste kontrol ediliyor…'}</span>
            <button type="button" onClick={() => { void refreshPublishedPortal().then(ok => { if (!ok && !canStartPortalRefresh(portalRefreshContext())) setPortalRefreshError('Açık düzenleme veya kayıt tamamlandığında liste yeniden kontrol edilecek.') }) }} aria-label="Yayınlanan listeyi yeniden kontrol et">Yenile</button>
          </div> : null}
          {canManageAll ? (
            <>
              <div className="session-role">
                <span>Aktif Giriş</span>
                <strong>{personalActor ? `${personalActor.name} · Tüm yetkiler` : 'Admin'}</strong>
              </div>

              <div className={`session-role cloud-sync cloud-${cloudState}`}>
                <span>Bulut Senkron</span>
                <strong>{isCloudSaving ? 'Kaydediliyor...' : cloudStateText}</strong>
                {cloudLastSavedAt ? (
                  <small>
                    Son kayıt:{' '}
                    {new Date(cloudLastSavedAt).toLocaleDateString('tr-TR', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                    })}{' '}
                    {new Date(cloudLastSavedAt).toLocaleTimeString('tr-TR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </small>
                ) : null}
              </div>

              {isSupabaseAdminAuthRequired ? (
                <div className={`session-role cloud-sync cloud-${isSecureCloudWriteUnlocked ? 'ready' : 'error'}`}>
                  <span>Admin Güvenlik</span>
                  <strong>{personalReady ? 'Kişisel yetki doğrulandı' : adminCloudAuthMessage}</strong>
                </div>
              ) : null}
            </>
          ) : null}

          {session.role === 'assistant' && !canManageAll ? (
            <div className="session-role assistant-welcome-card">
              <span>
                {session.assistantName === SPECIALIST_LOGIN_NAME ? 'Uzman' : 'Asistan Hekim'}
              </span>
              <strong className="assistant-welcome-text">
                Hoşgeldiniz Sayın {session.assistantName || observerAssistant || 'Asistan'}
              </strong>
            </div>
          ) : null}

          <div className="header-actions">
            {notificationSessionKey ? <NotificationBell controller={notifications} onOpen={() => { setNotificationPageOpen(true); window.scrollTo({ top: 0 }) }} /> : null}
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                logout()
              }}
            >
              Çıkış Yap
            </button>
          </div>
        </div>
      </header>

      {notice ? (
        <div className={`notice ${notice.type === 'ok' ? 'success' : 'warning'}`}>{notice.text}</div>
      ) : null}

      <CredentialNotice credentials={newCredentials} onClose={() => setNewCredentials([])} />

      {notificationSessionKey ? <NotificationStartupDialog controller={notifications} onOpenInbox={() => { setNotificationPageOpen(true); window.scrollTo({ top: 0 }) }} /> : null}
      {notificationPageOpen && notificationSessionKey ? <NotificationPage controller={notifications} onBack={() => setNotificationPageOpen(false)} onOpenRequest={(kind, id) => {
        if (!confirmLeaveLibrary() || !confirmLeaveRequestEditor()) return
        // A confirmed notification opens a fresh target, even for the same request.
        setNotificationNavigationNonce(value => value + 1)
        if (kind === 'guide') { setOpenedRevisionId(id); selectAdminSection('library', true) }
        else if (kind === 'duty_preference') { setOpenedDutyPreferenceId(id); if (canManageDuty) selectAdminSection('dutyPreferences', true); else selectObserverSection('dutyPreferences', true) }
        else { setOpenedSwapId(id); if (canManageAll) selectAdminSection('swaps', true); else selectObserverSection('swaps', true) }
      }} /> : null}
      <div className="portal-module-surface" hidden={notificationPageOpen && Boolean(notificationSessionKey)}>
      {mode === 'admin' && canManageAny ? (
        <main className="stack-layout">
          <section className="card fade-up delay-2 section-switcher">
            <div className="access-heading"><h2>{canManageAll ? 'Admin Modülleri' : 'Yetkili Olduğun Alanlar'}</h2>{personalActor ? <button type="button" className="ghost-button" onClick={() => selectObserverSection('myPanel')}>← Çalışma listem</button> : null}</div>
            <div className="subpanel-toggle">
              {([
                ['bulkImport', 'Toplu Veri Girişi', canWritePlanning],
                ['assistants', 'Asistanlar', canManageAll],
                ['locations', 'Alanlar', canManageAll],
                ['duty', 'Nöbet', canManageDuty],
                ['planner', 'Planlama', canManageDaily],
                ['library', 'Rehberler', canManageLibrary],
                ['mcq', 'MCQ', canManageAll],
                ['swaps', 'Nöbet Değişikliği', canManageAll],
                ['dutyPreferences', 'Nöbet İstekleri', canManageDuty],
                ['permissions', 'Yetkilendirme', canManageAll],
                ['sendNotification', 'Bildirim Gönder', canManageAll],
                ['backups', 'Yedekler', canManageAll],
                ['loginEvents', 'Girişler', canManageAll],
                ['password', 'Şifreler', canManageAll],
              ] as Array<[AdminSection,string,boolean]>).filter(([, , allowed]) => allowed).map(([section,label]) => <button type="button" key={section} className={adminSection === section ? 'active' : ''} onClick={() => selectAdminSection(section)}>{label}</button>)}
            </div>
          </section>

          {libraryAdminOpened ? <div hidden={adminSection !== 'library'}>
            <Suspense fallback={<section className="card" role="status">Rehberler yükleniyor…</section>}>
              <LibraryPanel key={`admin-library-${notificationSessionKey}-${notificationNavigationNonce}`} access={canManageAll ? 'admin' : 'editor'} openRevisionId={openedRevisionId} active={adminSection === 'library'} onBusyChange={onLibraryBusyChange} onDirtyChange={onLibraryDirtyChange} />
            </Suspense>
          </div> : null}

          {mcqOpened ? <div hidden={adminSection !== 'mcq'}>
            <Suspense fallback={<section className="card" role="status">MCQ yükleniyor…</section>}><McqPanel key="admin-mcq" active={adminSection === 'mcq'} /></Suspense>
          </div> : null}

          {canWritePlanning ? <div hidden={adminSection !== 'bulkImport'}>
            <BulkImportPanel
              data={data}
              rules={bulkImportRules}
              hasDrafts={ownersEditMode || Object.values(plannerEditModes).some(Boolean)}
              onApply={applyBulkImport}
              allowedKinds={canManageAll || canManageDaily && canManageDuty ? undefined : canManageDaily ? ['IZIN_ROTASYON','UZMAN_CALISMA','ROTASYONER'] : ['ASISTAN_NOBET','UZMAN_NOBET']}
            />
          </div> : null}

          {adminSection === 'bulkImport' && canWritePlanning ? (
            <section className="card fade-up delay-5 specialist-admin-card">
              <h2 id="bulk-record-management-title">Kayıt Yönetimi</h2>
              <p className="subtext">
                Yetkili olduğun alanların kayıtlarını buradan yönetebilirsin.
                Yeni kayıtlar için yukarıdaki alanı kullan.
              </p>
              <fieldset className="bulk-record-grid" aria-labelledby="bulk-record-management-title" disabled={bulkRecordBusy || isCloudSaving}>
                {canManageDuty ? <article className="specialist-input-card">
                  <h3>Asistan Nöbetleri</h3>
                  <p className="subtext">Seçilen ayın asistan nöbet kayıtlarını sil.</p>
                  <div className="specialist-delete-row">
                    <select aria-label="Silinecek asistan nöbet ayı" value={dutyDeleteMonth} onChange={(event) => setDutyDeleteMonth(event.target.value)}>
                      {dutyDeleteMonthOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                    <button type="button" className="danger-soft-button" onClick={() => void runBulkRecordChange(deleteDutyMonth)}>Ayı Sil</button>
                  </div>
            {dutyImportIssues.length ? (
              <article className="import-issue-card">
                <h3>Nöbet Silme Uyarıları</h3>
                <ul>
                  {dutyImportIssues.map((issue, index) => (
                    <li key={`duty-issue-${index}`}>{issue}</li>
                  ))}
                </ul>
              </article>
            ) : null}

                </article> : null}

              {canManageDaily ? <article className="specialist-input-card">
                <h3>Uzman Günlük Çalışma</h3>
                <p className="subtext">
                  Seçilen haftanın uzman günlük çalışma kayıtlarını sil.
                </p>
                <div className="specialist-delete-row">
                  <select
                    aria-label="Silinecek günlük çalışma uzman haftası"
                    value={specialistWorkDeleteWeek}
                    onChange={(event) => setSpecialistWorkDeleteWeek(event.target.value)}
                  >
                    {specialistWorkWeekOptions.map((option) => (
                      <option key={`specialist-work-delete-week-${option.value}`} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="danger-soft-button" onClick={() => void runBulkRecordChange(deleteSpecialistWorkWeek)}>
                    Haftayı Sil
                  </button>
                </div>


                {specialistWorkIssues.length ? (
                  <article className="import-issue-card">
                    <h3>Günlük Çalışma Uyarıları</h3>
                    <ul>
                      {specialistWorkIssues.map((issue, index) => (
                        <li key={`specialist-work-issue-${index}`}>{issue}</li>
                      ))}
                    </ul>
                  </article>
                ) : null}
              </article> : null}

              {canManageDuty ? <article className="specialist-input-card">
                <h3>Nöbetçi Uzmanlar</h3>
                <p className="subtext">
                  Seçilen ayın nöbetçi uzman kayıtlarını sil.
                </p>
                <div className="specialist-delete-row">
                  <select
                    aria-label="Silinecek nöbetçi uzman ayı"
                    value={specialistDutyDeleteMonth}
                    onChange={(event) => setSpecialistDutyDeleteMonth(event.target.value)}
                  >
                    {specialistDutyMonthOptions.map((option) => (
                      <option key={`specialist-duty-delete-month-${option.value}`} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="danger-soft-button" onClick={() => void runBulkRecordChange(deleteSpecialistDutyMonth)}>
                    Ayı Sil
                  </button>
                </div>


                {specialistDutyIssues.length ? (
                  <article className="import-issue-card">
                    <h3>Nöbetçi Uzman Uyarıları</h3>
                    <ul>
                      {specialistDutyIssues.map((issue, index) => (
                        <li key={`specialist-duty-issue-${index}`}>{issue}</li>
                      ))}
                    </ul>
                  </article>
                ) : null}
              </article> : null}

              {canManageDaily ? <article className="specialist-input-card rotator-input-card">
                <h3>Rotasyonerler</h3>
                <p className="subtext">
                  Seçilen haftanın rotasyoner listesini ve rotasyoner oda atamalarını sil.
                </p>
                <div className="specialist-delete-row">
                  <select
                    aria-label="Silinecek rotasyoner haftası"
                    value={rotatorDeleteWeek}
                    onChange={(event) => setRotatorDeleteWeek(event.target.value)}
                  >
                    {rotatorWeekOptions.map((option) => (
                      <option key={`rotator-delete-week-${option.value}`} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="danger-soft-button" onClick={() => void runBulkRecordChange(deleteRotatorWeek)}>
                    Haftayı Sil
                  </button>
                </div>


                {rotatorIssues.length ? (
                  <article className="import-issue-card">
                    <h3>Rotasyoner Uyarıları</h3>
                    <ul>
                      {rotatorIssues.map((issue, index) => (
                        <li key={`rotator-issue-${index}`}>{issue}</li>
                      ))}
                    </ul>
                  </article>
                ) : null}
              </article> : null}

                {canManageAll ? <article className="specialist-input-card">
                  <h3>Asistan Kaydı</h3>
                  <p className="subtext">Asistanı havuzdan çıkarır; kişiye ait nöbet ve atama kayıtlarını da temizler.</p>
                  <div className="specialist-delete-row">
                    <select aria-label="Listeden çıkarılacak asistan" value={data.assistants.includes(assistantToRemove) ? assistantToRemove : ''} onChange={(event) => setAssistantToRemove(event.target.value)}>
                      <option value="">Asistan seç</option>
                      {data.assistants.map((name) => <option key={name} value={name}>{name}</option>)}
                    </select>
                    <button type="button" className="danger-soft-button" disabled={!data.assistants.includes(assistantToRemove) || ownersEditMode || Object.values(plannerEditModes).some(Boolean)} onClick={() => setAssistantRemovalTarget(assistantToRemove)}>Asistanı Çıkar</button>
                  </div>
                  {ownersEditMode || Object.values(plannerEditModes).some(Boolean) ? <p className="hint-text">Önce açık alan/planlama taslaklarını kaydet veya iptal et.</p> : null}
                </article> : null}

                {canManageAll ? <article className="specialist-input-card">
                  <h3>Alan Kaydı</h3>
                  <p className="subtext">Seçilen alanı bugünden itibaren kapatır. Geçmiş tarihlerdeki kayıtları korunur.</p>
                  <div className="specialist-delete-row">
                    <select aria-label="Kapatılacak alan" value={closableLocations.some((location) => location.id === locationToRemove) ? locationToRemove : ''} onChange={(event) => setLocationToRemove(event.target.value)}>
                      <option value="">Alan seç</option>
                      {closableLocations.map((location) => <option key={location.id} value={location.id}>{location.site} / {location.name}</option>)}
                    </select>
                    <button type="button" className="danger-soft-button" disabled={!closableLocations.some((location) => location.id === locationToRemove) || ownersEditMode || Object.values(plannerEditModes).some(Boolean)} onClick={() => void runBulkRecordChange(() => removeLocation(locationToRemove))}>Alanı Kapat</button>
                  </div>
                  {ownersEditMode || Object.values(plannerEditModes).some(Boolean) ? <p className="hint-text">Önce açık alan/planlama taslaklarını kaydet veya iptal et.</p> : null}
                </article> : null}

                {canManageDaily ? <article className="specialist-input-card bulk-manual-cleanup">
                  <h3>Günlük Manuel Atamalar</h3>
                  <p className="subtext">Seçilen günün manuel oda, izin/rotasyon ve rotasyoner oda atamalarını temizle. Önce düzenlemeyi aç; temizleme Kaydet ile uygulanır.</p>
                  <div className="bulk-manual-controls">
                    <label>Tarih<input type="date" value={manualCleanupDay} disabled={isPlannerDayInEditMode(manualCleanupDay)} onChange={(event) => { if (hasIsoShape(event.target.value)) setManualCleanupDay(event.target.value) }} /></label>
                    {!isPlannerDayInEditMode(manualCleanupDay) ? <button type="button" className="secondary" onClick={() => startPlannerDayEdit(manualCleanupDay)}>Değiştir</button> : <>
                      <button type="button" className="danger-soft-button" onClick={() => clearDayAssignments(manualCleanupDay)}>Manueli Temizle</button>
                      <button type="button" className="secondary" onClick={() => void runBulkRecordChange(() => savePlannerDay(manualCleanupDay))}>Kaydet</button>
                      <button type="button" className="ghost-button" onClick={() => cancelPlannerDayEdit(manualCleanupDay)}>İptal</button>
                    </>}
                  </div>
                  {isPlannerDayInEditMode(manualCleanupDay) ? <p className="hint-text">Bu günün planlama taslağı açık. Kaydet mevcut taslaktaki tüm değişiklikleri uygular; İptal tümünü geri alır.</p> : null}
                </article> : null}
              </fieldset>
            </section>
          ) : null}

          {adminSection === 'assistants' ? (
            <section className="card fade-up delay-2 assistant-section-card">
              <div className="assistant-section-head">
                <h2>Asistan Havuzu</h2>
                <span className="assistant-count-pill">{data.assistants.length} kişi</span>
              </div>
              <p className="subtext">
                Nöbete katılımı ay bazında, günlük listeye katılımı ise kişi bazında düzenleyebilirsin. Günlük listeden çıkarılan kişiler yeni atamalarda seçilemez; mevcut kayıtlar korunur.
              </p>

              <div className="form-row assistant-add-row">
                <input
                  value={assistantInput}
                  onChange={(event) => setAssistantInput(event.target.value)}
                  placeholder="Yeni asistan adı soyadı"
                />
                <select
                  value={String(assistantRankInput)}
                  onChange={(event) => setAssistantRankInput(toSafeSeniorityLevel(Number(event.target.value), 1))}
                >
                  {assistantInputLevels.map((level) => (
                    <option key={`assistant-rank-option-${level}`} value={String(level)}>
                      {level}. Kıdem
                    </option>
                  ))}
                </select>
                <button type="button" onClick={addAssistant}>
                  Asistan Ekle
                </button>
              </div>

              <p className="hint-text">İsim ve kıdem değişikliği ya da asistanı çıkarma işlemi için Düzenle’yi kullan.</p>
              <label className="registry-month-control"><span>Nöbet listesi ayı</span><input type="month" value={registryMonth} onInput={event => { if (isValidMonthISO(event.currentTarget.value)) setRegistryMonth(event.currentTarget.value) }} onChange={event => { if (isValidMonthISO(event.target.value)) setRegistryMonth(event.target.value) }} /></label>
              {assistantsBySeniority.map((group) => (
                <section key={`assistant-rank-group-${group.level}`} className="assistant-rank-group">
                  <header className="assistant-rank-head">
                    <h3>{group.level}. Kıdem</h3>
                    <span>{group.names.length} kişi</span>
                  </header>
                  {group.names.length ? (
                    <div className="assistant-chip-grid">
                      {group.names.map((assistant) => {
                        const identity = assistantIdentityForName(data.assistantRegistry ?? {}, assistant)
                        return <article key={identity?.id ?? assistant} className="assistant-chip assistant-identity-card">
                          <strong className="assistant-chip-name">{assistant}</strong>
                          <button type="button" className="assistant-card-remove" aria-label={`${assistant} isimli asistanı çıkar`} title="Asistanı çıkar" disabled={!isSecureCloudWriteUnlocked || isCloudSaving || bulkRecordBusy || (isSupabaseConfigured && cloudState !== 'ready') || ownersEditMode || Object.values(plannerEditModes).some(Boolean)} onClick={() => setAssistantRemovalTarget(assistant)}><span aria-hidden="true">×</span></button>
                          {identity ? <AssistantIdentityControls id={identity.id} name={assistant} dutyEnabled={assistantDutyEnabled(identity, registryMonth) ?? false} dailyExcluded={identity.dailyExcluded === true} archived={identity.archived} disabled={!isSecureCloudWriteUnlocked || isCloudSaving || bulkRecordBusy || (isSupabaseConfigured && cloudState !== 'ready') || ownersEditMode || Object.values(plannerEditModes).some(Boolean)} onDutyChange={changeAssistantDuty} onDailyChange={changeAssistantDaily} onEdit={setAssistantEditingId} /> : <span>Kişi kaydı bekleniyor…</span>}
                        </article>
                      })}
                    </div>
                  ) : (
                    <span className="empty">Bu kıdemde kişi yok</span>
                  )}
                </section>
              ))}
            </section>
          ) : null}

          {adminSection === 'locations' ? (
            <section className="card fade-up delay-3">
            <h2>Çalışma Alanları</h2>
            <p className="subtext">
              Sancaktepe, Feriha Öz ve Çekmeköy için yeni alan ekleyebilirsin. Oda asistanlarını
              ay bazlı kaydedebilirsin; planlamada seçilen tarihin ayındaki liste kullanılır.
              Alan ekleme/kapatma ve sıra değişikliği bugünden itibaren geçerli olur, geçmiş
              tarihlerde eski düzen korunur.
            </p>

            <div className="form-row responsive">
              <select
                value={newLocationSite}
                disabled={ownersEditMode}
                onChange={(event) => setNewLocationSite(event.target.value as DutySite)}
              >
                {DUTY_SITES.map((site) => (
                  <option key={`location-site-option-${site}`} value={site}>
                    {site}
                  </option>
                ))}
              </select>
              <input
                value={newLocationName}
                disabled={ownersEditMode}
                onChange={(event) => setNewLocationName(event.target.value)}
                placeholder="Yeni alan adı"
              />
              <button type="button" disabled={ownersEditMode} onClick={addLocation}>
                Alan Ekle
              </button>
            </div>

            <div className="form-row owners-month-row">
              <button
                type="button"
                className="ghost-button"
                disabled={ownersEditMode}
                onClick={() => goOwnersMonth(-1)}
              >
                Önceki Ay
              </button>
              <select
                className="my-calendar-month-select"
                value={ownersMonth}
                disabled={ownersEditMode}
                onChange={(event) => {
                  const nextMonth = event.target.value
                  if (isValidMonthISO(nextMonth)) {
                    setOwnersMonth(nextMonth)
                  }
                }}
              >
                {ownersMonthOptions.map((option) => (
                  <option key={`owners-month-${option.value}`} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="ghost-button"
                disabled={ownersEditMode}
                onClick={() => goOwnersMonth(1)}
              >
                Sonraki Ay
              </button>
              <span className="hint-text owners-month-hint">
                {ownersEditMode
                  ? `${ownersMonth} ayı düzenleme modunda. Bitirince Kaydet veya İptal et.`
                  : `${ownersMonth} ayı oda asistanları görüntüleniyor.`}
              </span>
            </div>
            <div className="form-row owners-action-row">
              {!ownersEditMode ? (
                <button type="button" className="secondary" onClick={startOwnersEdit}>
                  Değiştir
                </button>
              ) : null}
              {ownersEditMode ? (
                <button type="button" className="secondary" onClick={saveOwnersMonth}>
                  Kaydet
                </button>
              ) : null}
              {ownersEditMode ? (
                <button type="button" className="ghost-button" onClick={cancelOwnersEdit}>
                  İptal
                </button>
              ) : null}
              {!ownersEditMode ? (
                <button type="button" className="ghost-button" onClick={copyPreviousOwnersMonth}>
                  Geçen Ayı Kopyala
                </button>
              ) : null}
            </div>

            <p className="hint-text">Alan kapatma işlemi Toplu Veri Girişi → Kayıt Yönetimi bölümündedir.</p>
            {groupedRoomLocations.map(([siteName, locations]) => (
              <section key={`location-group-${siteName}`} className="site-group-card">
                <h3 className="site-group-title">{siteName}</h3>
                <div className="location-chip-grid">
                  {locations.map((location, siteIndex) => (
                    <article
                      key={location.id}
                      className={`location-pill tone-${location.tone} kind-${location.kind}`}
                    >
                      <div className="location-pill-head">
                        <label className="location-order-control">
                          <span>Sıra</span>
                          <input
                            type="number"
                            min={1}
                            max={locations.length}
                            value={siteIndex + 1}
                            disabled={ownersEditMode}
                            onChange={(event) => updateLocationOrder(location.id, event.target.value)}
                          />
                        </label>
                      </div>
                      <div className="location-pill-main">
                        <p>
                          {location.name}
                          {(visibleOwnersForMonth[location.id] ?? []).length > 0 ? (
                            <span className="owner-inline">
                              {' '}
                              (
                              {(visibleOwnersForMonth[location.id] ?? []).join(', ')} -{' '}
                              {(visibleOwnersForMonth[location.id] ?? []).length > 1
                                ? 'bu odanın asistanları'
                                : 'bu odanın asistanı'}
                              )
                            </span>
                          ) : null}
                        </p>
                        <small>{LOCATION_KIND_LABELS[location.kind]}</small>
                      </div>
                      <div className="location-actions">
                        <select
                          disabled={!ownersEditMode}
                          value={ownerDrafts[location.id] ?? ''}
                          onChange={(event) =>
                            setOwnerDrafts((previous) => ({
                              ...previous,
                              [location.id]: event.target.value,
                            }))
                          }
                        >
                          <option value="">Oda asistanı seç</option>
                          {dailyAssistantNames.map((assistant) => (
                            <option key={`${location.id}-owner-${assistant}`} value={assistant}>
                              {assistant}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="secondary"
                          disabled={!ownersEditMode}
                          onClick={() => addLocationOwner(location.id)}
                        >
                          Ekle
                        </button>
                      </div>
                      {(visibleOwnersForMonth[location.id] ?? []).length ? (
                        <div className="chip-wrap">
                          {(visibleOwnersForMonth[location.id] ?? []).map((ownerName) => (
                            <button
                              key={`${location.id}-owner-chip-${ownerName}`}
                              type="button"
                              className="chip removable"
                              disabled={!ownersEditMode}
                              onClick={() => removeLocationOwner(location.id, ownerName)}
                              title="Oda asistanı listesinden çıkar"
                            >
                              {ownerName}
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <LocationWeekdayFeatureEditor location={location} disabled={!canManageAll || !isSecureCloudWriteUnlocked || isCloudSaving || bulkRecordBusy || (isSupabaseConfigured && cloudState !== 'ready') || ownersEditMode || Object.values(plannerEditModes).some(Boolean)} onSave={(days, text) => saveLocationWeekdayFeature(location.id, days, text)} />
                    </article>
                  ))}
                </div>
              </section>
            ))}

            <section className="site-group-card">
              <h3 className="site-group-title">Nöbet Ertesiciler</h3>
              <p className="hint-text">
                Hastaneye bağlı olmayan, planlamada odalara dağıtılacak havuz. Oda kartı oluşturmaz.
              </p>
              <div className="location-actions post-duty-pool-actions">
                <select
                  disabled={!ownersEditMode}
                  value={postDutyPoolDraft}
                  onChange={(event) => setPostDutyPoolDraft(event.target.value)}
                >
                  <option value="">Asistan seç</option>
                  {dailyAssistantNames.map((assistant) => (
                    <option key={`post-duty-pool-option-${assistant}`} value={assistant}>
                      {assistant}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="secondary"
                  disabled={!ownersEditMode}
                  onClick={addPostDutyPoolAssistant}
                >
                  Ekle
                </button>
              </div>
              <div className="chip-wrap">
                {visiblePostDutyPoolForMonth.length ? (
                  visiblePostDutyPoolForMonth.map((assistantName) => (
                    <button
                      key={`post-duty-pool-chip-${assistantName}`}
                      type="button"
                      className="chip removable"
                      disabled={!ownersEditMode}
                      onClick={() => removePostDutyPoolAssistant(assistantName)}
                    >
                      {assistantName}
                    </button>
                  ))
                ) : (
                  <span className="empty">{ownersMonth} ayı için nöbet ertesi havuzu boş.</span>
                )}
              </div>
            </section>
            </section>
          ) : null}

          {adminSection === 'duty' ? (
            <section className="card fade-up delay-4">
            <h2>Aylık Nöbet</h2>
            <p className="subtext">
              Ay seçip nöbetleri günlük kartlardan veya Toplu Veri Girişinden ekle. Nöbetler her gün yazılır;
              hafta sonu ve resmi tatiller dahildir.
            </p>
            <div className="form-row month-only-row">
              <select
                aria-label="Görüntülenecek nöbet ayı"
                className="my-calendar-month-select"
                value={dutyMonth}
                onChange={(event) => {
                  const nextMonth = event.target.value
                  if (isValidMonthISO(nextMonth)) {
                    setDutyMonth(nextMonth)
                  }
                }}
              >
                {dutyMonthOptions.map((option) => (
                  <option key={`duty-month-${option.value}`} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="bulk-import-shortcut"><p>Toplu ekleme ve kayıt temizleme işlemleri Toplu Veri Girişi bölümündedir.</p><button type="button" className="secondary" onClick={() => selectAdminSection('bulkImport')}>Toplu Veri Girişini Aç</button></div>

            <div className="week-duty-grid">
              {dutyMonthDays.map((dayKey) => {
                const dayDate = fromISODate(dayKey)
                const dayLabel = dayDate.toLocaleDateString('tr-TR', {
                  day: '2-digit',
                  month: '2-digit',
                  weekday: 'long',
                })
                const dayDuty = sortDutyAssignments(data.dutyRoster[dayKey] ?? [], data.assistantRanks)
                return (
                  <article key={dayKey} className="duty-day-card">
                    <h3>{dayLabel}</h3>
                    <div className="chip-wrap">
                      {dayDuty.length ? (
                        dayDuty.map((entry) => (
                          <button
                            type="button"
                            key={`${dayKey}-${entry.name}-${entry.site}`}
                            className={`chip removable duty-site-chip duty-site-${dutySiteClassName(
                              entry.site,
                            )}`}
                            onClick={() => removeDutyPerson(dayKey, entry.name)}
                          >
                            {entry.name} ({entry.site})
                          </button>
                        ))
                      ) : (
                        <span className="empty">Nöbet kaydı yok</span>
                      )}
                    </div>

                    <div className="form-row duty-row">
                      <select
                        value={dutySiteDrafts[dayKey] ?? ''}
                        onChange={(event) =>
                          setDutySiteDrafts((previous) => ({
                            ...previous,
                            [dayKey]: normalizeDutySite(event.target.value) ?? '',
                          }))
                        }
                      >
                        <option value="">Nöbet yeri seç</option>
                        {DUTY_SITES.map((site) => (
                          <option key={`site-${dayKey}-${site}`} value={site}>
                            {site}
                          </option>
                        ))}
                      </select>
                      <select
                        value={dutyDrafts[dayKey] ?? ''}
                        onChange={(event) =>
                          setDutyDrafts((previous) => ({
                            ...previous,
                            [dayKey]: event.target.value,
                          }))
                        }
                      >
                        <option value="">Kişi seç</option>
                        {data.assistants.map((assistant) => (
                          <option key={assistant} value={assistant}>
                            {assistant}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => addDutyPerson(dayKey)}
                      >
                        Nöbete Ekle
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>

            <article className="focus-location duty-list-module">
              <h3>Aylık Nöbet Listesi</h3>
              <p className="subtext">Excel benzeri görünüm: günler satır, nöbet yerleri sütun grupları.</p>
              {renderDutyListTable(adminDutyTableModel, 'admin-duty')}
            </article>
            </section>
          ) : null}

          {adminSection === 'planner' ? (
            <section className="card fade-up delay-5">
            <h2>Aylık Atama Editörü</h2>
            <p className="subtext">
              Ay ve tarih seçerek planlamayı yönetebilirsin. İşlem yapılmamış tarihler de görünür.
              Nöbet ertesi, mazeret/yıllık izin ve rotasyondakiler odalara yazılamaz. Nöbetçiler
              aynı gün odaya yazılabilir.
            </p>

            <div className="form-row month-only-row planner-date-controls">
              <select
                className="my-calendar-month-select"
                value={plannerMonth}
                onChange={(event) => {
                  const nextMonth = event.target.value
                  if (!isValidMonthISO(nextMonth)) {
                    return
                  }
                  setPlannerMonth(nextMonth)
                  const nextMonthDays = listMonthDays(nextMonth)
                  if (!nextMonthDays.length) {
                    return
                  }
                  if (!nextMonthDays.includes(activePlannerDay)) {
                    const preferred = nextMonthDays.includes(todayISO) ? todayISO : nextMonthDays[0]
                    setActivePlannerDay(preferred)
                  }
                }}
              >
                {plannerMonthOptions.map((option) => (
                  <option key={`planner-month-${option.value}`} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-row planner-export-row">
              <button
                type="button"
                className="ghost-button planner-export-open"
                onClick={openPlannerWeeklyExport}
              >
                Haftalık Çıktı / Yazdırılabilir Liste
              </button>
            </div>

            <div className="planner-day-tabs planner-month-tabs" ref={plannerMonthDayScrollerRef}>
              {plannerDayOptions.map((day) => (
                <button
                  key={`planner-tab-${day.key}`}
                  type="button"
                  data-planner-day={day.key}
                  className={`${activePlannerDay === day.key ? 'active' : ''}${
                    day.roomAssignmentBlocked ? ' nonworking' : ''
                  }`}
                  onClick={() => setActivePlannerDay(day.key)}
                >
                  <span className="planner-month-tab-date">{day.compactDate}</span>
                  <span className="planner-month-tab-weekday">{day.weekdayLabel}</span>
                </button>
              ))}
            </div>

            {selectedPlannerDay ? (
              (() => {
                const day = selectedPlannerDay
                const isDayEditable = isPlannerDayInEditMode(day.key)
                return (
                  <div className="week-grid">
                    <article key={day.key} className="day-card">
                  <header>
                    <h3>{day.label}</h3>
                    <small>{day.key}</small>
                  </header>

                  {day.dayTypeLabel ? (
                    <p className="hint-text planner-hint">
                      {day.roomAssignmentBlocked
                        ? `${day.dayTypeLabel} günü: normal oda ve mazeret/yıllık izin/rotasyon ataması yapılamaz.`
                        : `${day.dayTypeLabel} günü: normal oda ataması yapılabilir.`}
                    </p>
                  ) : null}

                  <div className="day-tools">
                    {!isDayEditable ? (
                      <>{/* eslint-disable react-hooks/refs -- Native click handler invokes the tracked state setter only after a click. */}
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => { startPlannerDayEdit(day.key) }}
                      >
                        Değiştir
                      </button>
                      {/* eslint-enable react-hooks/refs */}</>
                    ) : null}
                    {isDayEditable ? (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => savePlannerDay(day.key)}
                      >
                        Kaydet
                      </button>
                    ) : null}
                    {isDayEditable ? (
                      <button
                        type="button"
                        className="ghost-button"
                        onClick={() => cancelPlannerDayEdit(day.key)}
                      >
                        İptal
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="ghost-button day-mini-action"
                      disabled={!isDayEditable}
                      onClick={() => autoFillDay(day.key)}
                    >
                      Varsayılanları Yaz
                    </button>
                  </div>
                  <p className="hint-text planner-hint">
                    {isDayEditable
                      ? 'Düzenleme açık. Değişiklikler sadece taslakta; diğer kullanıcılar Kaydet sonrası görür.'
                      : 'Bu gün kilitli. Değişiklik yapmak için önce Değiştir butonuna bas.'}
                  </p>
                  <div className="planner-mode-tabs">
                    <button
                      type="button"
                      className={plannerView === 'rooms' ? 'active' : ''}
                      onClick={() => setPlannerView('rooms')}
                    >
                      Odalar
                    </button>
                    <button
                      type="button"
                      className={plannerView === 'status' ? 'active' : ''}
                      onClick={() => setPlannerView('status')}
                    >
                      İzinler / Rotasyon
                    </button>
                  </div>

                  <div
                    className={`planner-layout ${
                      plannerView === 'rooms' ? 'planner-layout-rooms' : 'planner-layout-status'
                    }`}
                  >
                    {plannerView === 'rooms' ? (
                      <>
                        <div className="planner-main-column">
                          {renderPlannerGroups(day.key, roomLeftGroups)}
                        </div>
                        <div className="planner-main-column planner-middle-column">
                          {renderPlannerGroups(day.key, roomMiddleGroups)}
                          <aside className="planner-side-panel planner-side-panel-under-middle">
                            {renderPlannerSidePanel(day.key)}
                          </aside>
                        </div>
                        <div className="planner-main-column planner-right-column">
                          {renderPlannerGroups(day.key, roomRightGroups)}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="planner-main-column">
                          {renderPlannerGroups(day.key, groupedStatusLocations)}
                        </div>
                        <aside className="planner-side-panel">
                          {renderPlannerSidePanel(day.key)}
                        </aside>
                      </>
                    )}
                  </div>
                    </article>
                  </div>
                )
              })()
            ) : plannerDayOptions.length > 0 ? (
              <p className="hint-text planner-hint">Ayrıntıları görmek için bir tarih seç.</p>
            ) : null}
            {plannerDayOptions.length === 0 ? (
              <p className="hint-text planner-hint">
                Seçilen ay için gün bulunamadı.
              </p>
            ) : null}

            <div className="bulk-import-shortcut"><p>Toplu ekleme ve kayıt temizleme işlemleri Toplu Veri Girişi bölümündedir.</p><button type="button" className="secondary" onClick={() => selectAdminSection('bulkImport')}>Toplu Veri Girişini Aç</button></div>
            </section>
          ) : null}

          {adminSection === 'backups' ? (
            <section className="card fade-up delay-5 backup-admin-card">
              <div className="assistant-section-head">
                <h2>Yedekler</h2>
                <span className="assistant-count-pill">{backupEntries.length} kayıt</span>
              </div>
              <p className="subtext">
                Online verinin yanlışlıkla ezilmesine karşı manuel yedek alabilir ve son kayıt noktalarına
                dönebilirsin. Geri yükleme mevcut yayın verisini seçilen yedekle değiştirir.
              </p>

              <div className="form-row backup-action-row">
                <button type="button" className="secondary" disabled={isBackupLoading} onClick={createManualBackup}>
                  Manuel Yedek Al
                </button>
                <button type="button" className="ghost-button" disabled={isBackupLoading} onClick={refreshBackups}>
                  Yedekleri Yenile
                </button>
              </div>

              {backupStatusText ? <p className="hint-text planner-hint">{backupStatusText}</p> : null}

              <div className="backup-grid">
                {backupEntries.length ? (
                  backupEntries.map((entry) => (
                    <article key={`backup-${entry.id}`} className="backup-card">
                      <header>
                        <strong>{new Date(entry.savedAt).toLocaleString('tr-TR')}</strong>
                        <small>{entry.source}</small>
                      </header>
                      <div className="backup-meta-grid">
                        <span>
                          <strong>{entry.assistantCount}</strong>
                          Asistan
                        </span>
                        <span>
                          <strong>{entry.locationCount}</strong>
                          Alan
                        </span>
                        <span>
                          <strong>{entry.dutyDayCount}</strong>
                          Nöbet günü
                        </span>
                        <span>
                          <strong>{entry.assignmentDayCount}</strong>
                          Planlı gün
                        </span>
                      </div>
                      <button
                        type="button"
                        className="ghost-button"
                        disabled={isBackupLoading}
                        onClick={() => restoreBackup(entry.id)}
                      >
                        Bu Yedeğe Dön
                      </button>
                    </article>
                  ))
                ) : (
                  <span className="empty">Yedek listesi boş. Manuel yedek alarak ilk güvenli noktayı oluştur.</span>
                )}
              </div>
            </section>
          ) : null}

          {adminSection === 'loginEvents' ? (
            <section className="card fade-up delay-5 login-events-admin-card">
              <div className="assistant-section-head">
                <h2>Giriş Kayıtları</h2>
                <button
                  type="button"
                  className="ghost-button compact-action"
                  disabled={isLoginEventsLoading}
                  onClick={refreshLoginEvents}
                >
                  Yenile
                </button>
              </div>
              <p className="subtext">
                Asistan ismiyle yapılan girişler burada ayrı bir kayıt defteri olarak tutulur. Bu bölüm
                planlama verisini değiştirmez; sadece <code>login_events</code> tablosunu okur.
              </p>

              <div className="login-event-summary-grid">
                <article className="my-summary-card login-event-summary-card">
                  <span>Bugün Giriş Yapan Farklı Kişi</span>
                  <strong>{loginEventStats.todayDistinctNames.length}</strong>
                </article>
                <article className="my-summary-card login-event-summary-card">
                  <span>Bugünkü Toplam Giriş</span>
                  <strong>{loginEventStats.todayTotalCount}</strong>
                </article>
                <article className="my-summary-card login-event-summary-card">
                  <span>Toplam Giriş Sayısı</span>
                  <strong>{loginEventStats.totalCount}</strong>
                </article>
                <article className="my-summary-card login-event-summary-card">
                  <span>Bugün Çoklu Asistan Bağlantısı</span>
                  <strong>{loginEventStats.todayConnectionGroups.length}</strong>
                </article>
                <article className="my-summary-card login-event-summary-card">
                  <span>Son Giriş</span>
                  <strong>
                    {loginEventStats.lastEntries[0]
                      ? new Date(loginEventStats.lastEntries[0].createdAt).toLocaleString('tr-TR')
                      : '-'}
                  </strong>
                </article>
              </div>

              {loginEventsStatusText ? (
                <p className="hint-text planner-hint">{loginEventsStatusText}</p>
              ) : null}

              <article className="login-events-today-card">
                <h3>Bugün Giriş Yapan Asistanlar</h3>
                <div className="chip-wrap">
                  {loginEventStats.todayDistinctNames.length ? (
                    loginEventStats.todayDistinctNames.map((name) => (
                      <span key={`login-today-${name}`} className="chip login-name-chip">
                        {name}
                      </span>
                    ))
                  ) : (
                    <span className="empty">Bugün henüz kayıtlı asistan girişi yok.</span>
                  )}
                </div>
              </article>

              <article className="login-events-today-card">
                <h3>Aynı Bağlantıdan Girenler</h3>
                {loginEventStats.todayConnectionGroups.length ? (
                  <div className="login-connection-list">
                    {loginEventStats.todayConnectionGroups.map((group) => (
                      <div key={`login-connection-${group.connectionHash}`} className="login-connection-card">
                        <strong>{formatConnectionHashLabel(group.connectionHash)}</strong>
                        <span>
                          {group.assistantNames.length} farklı asistan, {group.loginCount} giriş
                        </span>
                        <div className="chip-wrap">
                          {group.assistantNames.map((name) => (
                            <span key={`login-connection-${group.connectionHash}-${name}`} className="chip login-name-chip">
                              {name}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <span className="empty">Bugün aynı bağlantıdan birden fazla farklı asistan girişi görünmüyor.</span>
                )}
              </article>

              <article className="login-events-table-card">
                <h3>Son 50 Giriş</h3>
                <div className="login-events-table-wrap">
                  <table className="login-events-table">
                    <thead>
                      <tr>
                        <th>Asistan</th>
                        <th>Bağlantı</th>
                        <th>Tarih</th>
                        <th>Saat</th>
                      </tr>
                    </thead>
                    <tbody>
                      {loginEventStats.lastEntries.length ? (
                        loginEventStats.lastEntries.map((entry) => {
                          const entryDate = new Date(entry.createdAt)
                          return (
                            <tr key={`login-event-${entry.id}`}>
                              <td>{entry.personName}</td>
                              <td>{formatConnectionHashLabel(entry.ipHash)}</td>
                              <td>{entryDate.toLocaleDateString('tr-TR')}</td>
                              <td>
                                {entryDate.toLocaleTimeString('tr-TR', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </td>
                            </tr>
                          )
                        })
                      ) : (
                        <tr>
                          <td colSpan={4}>Giriş kaydı bulunamadı.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </article>
            </section>
          ) : null}

          {adminSection === 'permissions' && canManageAll ? <AccountManagement /> : null}
          {adminSection === 'sendNotification' && canManageAll ? <NotificationComposer /> : null}
          {adminSection === 'swaps' && canManageAll ? <DutySwapPanel key={`swap-${notificationSessionKey}-${notificationNavigationNonce}`} onBusyChange={onSwapBusyChange} onDirtyChange={onSwapDirtyChange} actorId={personalActor?.id} canApprove selectedRequestId={openedSwapId} onChanged={() => { setPortalRefreshNonce(value => value + 1); window.dispatchEvent(new Event('portal-requests-changed')) }} /> : null}
          {adminSection === 'dutyPreferences' && canManageDuty ? <Suspense fallback={<section className="card" role="status">Nöbet istekleri yükleniyor…</section>}><DutyPreferencesPanel key={`manage-${notificationSessionKey}-${notificationNavigationNonce}`} actorId={personalActor?.id} onBusyChange={onPreferenceBusyChange} onDirtyChange={onPreferenceDirtyChange} canManage mode="manage" selectedRequestId={openedDutyPreferenceId} onChanged={() => setPortalRefreshNonce(value => value + 1)} /></Suspense> : null}
          {adminSection === 'password' && canManageAll ? (
            <>
            <section className="card fade-up delay-5 assistant-password-admin-card">
              <div className="assistant-password-admin-heading">
                <div>
                  <p className="eyebrow">Erişim Güvenliği</p>
                  <h2>Uzman Giriş Şifresi</h2>
                  <p className="subtext">
                    Yalnız uzman girişinde kullanılan ortak şifreyi buradan
                    değiştirebilirsin.
                  </p>
                </div>
                <span className="assistant-password-security-badge">Supabase ile şifreli</span>
              </div>

              <div className="assistant-password-info-grid">
                <article>
                  <span>Saklama</span>
                  <strong>Yalnız bcrypt hash</strong>
                  <small>Gerçek şifre veritabanına veya cihazlara kaydedilmez.</small>
                </article>
                <article>
                  <span>Cihazlar</span>
                  <strong>Değişince çıkış yapılır</strong>
                  <small>Hatırlanan tüm cihazlar yeni şifreyi tekrar girmek zorunda kalır.</small>
                </article>
                <article>
                  <span>Koruma</span>
                  <strong>5 deneme / 1 saat</strong>
                  <small>Bir cihaz art arda 5 kez yanılırsa geçici olarak bloke edilir.</small>
                </article>
              </div>

              <div className="assistant-password-form">
                <label htmlFor="assistant-password-new">
                  Yeni Şifre
                  <input
                    id="assistant-password-new"
                    type="password"
                    value={assistantPasswordNew}
                    onChange={(event) => setAssistantPasswordNew(event.target.value)}
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    placeholder="En az 8 karakter"
                  />
                </label>
                <label htmlFor="assistant-password-confirm">
                  Yeni Şifre Tekrarı
                  <input
                    id="assistant-password-confirm"
                    type="password"
                    value={assistantPasswordConfirm}
                    onChange={(event) => setAssistantPasswordConfirm(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void changeAssistantAccessPassword()
                      }
                    }}
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    placeholder="Yeni şifreyi tekrar yaz"
                  />
                </label>
                <p className="assistant-password-form-note">
                  Şifre büyük ve küçük harfe duyarlıdır. Değişiklik yalnız güvenli Supabase
                  portal-admin oturumuyla kaydedilir.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    void changeAssistantAccessPassword()
                  }}
                  disabled={assistantPasswordSaving}
                >
                  {assistantPasswordSaving ? 'Şifre Değiştiriliyor...' : 'Yeni Şifreyi Kaydet'}
                </button>
              </div>
            </section>
            <AccountManagement mode="reset" />
            </>
          ) : null}
        </main>
      ) : (
        <main className="stack-layout">
          <section className="card fade-up delay-2 section-switcher">
            <h2>
              {loggedAssistantName === SPECIALIST_LOGIN_NAME
                ? 'Uzman Modülleri'
                : 'Asistan Hekim Modülleri'}
            </h2>
            <div className="subpanel-toggle observer-toggle">
              <button
                type="button"
                className={observerSection === 'myPanel' ? 'active' : ''}
                onClick={() => selectObserverSection('myPanel')}
              >
                Toplu Görünüm
              </button>
              <button
                type="button"
                className={observerSection === 'personWeek' ? 'active' : ''}
                onClick={() => selectObserverSection('personWeek')}
              >
                Haftalık Görünüm
              </button>
              <button
                type="button"
                className={observerSection === 'dailyMap' ? 'active' : ''}
                onClick={() => selectObserverSection('dailyMap')}
              >
                Günlük Harita
              </button>
              <button type="button" className={observerSection === 'library' ? 'active' : ''} onClick={() => selectObserverSection('library')}>
                Rehberler
              </button>
              <button type="button" className={observerSection === 'mcq' ? 'active' : ''} onClick={() => selectObserverSection('mcq')}>MCQ</button>
              {personalActor ? <button type="button" className={observerSection === 'swaps' ? 'active' : ''} onClick={() => selectObserverSection('swaps')}>Nöbet Değişikliği</button> : null}
              {personalActor ? <button type="button" className={observerSection === 'dutyPreferences' ? 'active' : ''} onClick={() => { setOpenedDutyPreferenceId(null); selectObserverSection('dutyPreferences') }}>Nöbet İstekleri</button> : null}
            </div>
            {canManageAny ? <div className="access-scope-tabs" aria-label="Yönetim yetkilerin">
              {canManageLibrary ? <button type="button" className="secondary" onClick={() => selectAdminSection('library')}>Rehber Yönetimi</button> : null}
              {canManageDaily ? <button type="button" className="secondary" onClick={() => selectAdminSection('planner')}>Günlük Liste Yönetimi</button> : null}
              {canManageDuty ? <button type="button" className="secondary" onClick={() => selectAdminSection('duty')}>Nöbet Listesi Yönetimi</button> : null}
              {canManageDuty ? <button type="button" className="secondary" onClick={() => { setOpenedDutyPreferenceId(null); selectAdminSection('dutyPreferences') }}>Nöbet İstekleri Yönetimi</button> : null}
              {canManageAll ? <button type="button" className="secondary" onClick={() => selectAdminSection('permissions')}>Admin Paneli</button> : null}
            </div> : null}
          </section>
          {observerSection === 'swaps' && personalActor ? <DutySwapPanel key={`swap-${notificationSessionKey}-${notificationNavigationNonce}`} onBusyChange={onSwapBusyChange} onDirtyChange={onSwapDirtyChange} actorId={personalActor.id} canApprove={canManageAll} selectedRequestId={openedSwapId} onChanged={() => { setPortalRefreshNonce(value => value + 1); window.dispatchEvent(new Event('portal-requests-changed')) }} /> : null}
          {observerSection === 'dutyPreferences' && personalActor ? <Suspense fallback={<section className="card" role="status">Nöbet istekleri yükleniyor…</section>}><DutyPreferencesPanel key={`self-${notificationSessionKey}-${notificationNavigationNonce}`} actorId={personalActor.id} onBusyChange={onPreferenceBusyChange} onDirtyChange={onPreferenceDirtyChange} canManage={canManageDuty} mode="self" selectedRequestId={openedDutyPreferenceId} onChanged={() => setPortalRefreshNonce(value => value + 1)} /></Suspense> : null}


          {observerSection === 'library' ? <Suspense fallback={<section className="card" role="status">Rehberler yükleniyor…</section>}>
            <LibraryPanel key={`reader-library-${notificationSessionKey}-${notificationNavigationNonce}`} access={canManageAll ? 'admin' : 'reader'} onBusyChange={onLibraryBusyChange} onDirtyChange={onLibraryDirtyChange} />
          </Suspense> : null}

          {mcqOpened ? <div hidden={observerSection !== 'mcq'}>
            <Suspense fallback={<section className="card" role="status">MCQ yükleniyor…</section>}><McqPanel key={`observer-mcq-${loggedAssistantName}`} active={observerSection === 'mcq'} /></Suspense>
          </div> : null}

          {observerSection === 'myPanel' ? (
            <section className="card fade-up delay-2">
              {loggedAssistantName !== SPECIALIST_LOGIN_NAME ? (
                <article className="weekly-brief-card">
                  <header>
                    <div>
                      <span>Bu Haftanın Özeti</span>
                      <h3>
                        Sayın {loggedAssistantName || 'Asistan'}, {myWeeklyBriefPeriodLabel} planın
                      </h3>
                    </div>
                    <small>{myWeeklyBriefRangeLabel}</small>
                  </header>

                  <ol className="weekly-brief-list">
                    {myWeeklyBriefDays.map((briefDay) => {
                      const hasDailyPlan =
                        briefDay.normalAssignments.length ||
                        briefDay.leaveLabels.length ||
                        briefDay.postDutySite ||
                        briefDay.dutyInfo

                      return (
                        <li key={`my-weekly-brief-${briefDay.day.key}`} className="weekly-brief-item">
                          <div className="weekly-brief-date">
                            <strong>{briefDay.weekdayLabel}</strong>
                            <span>{briefDay.day.shortLabel}</span>
                          </div>

                        <div className="weekly-brief-body">
                          {briefDay.normalAssignments.map((assignment) => (
                            <div key={`${briefDay.day.key}-${assignment.id}`} className="weekly-brief-line">
                              <span className="brief-label">Çalışma yerin</span>
                              <span
                                className={`brief-chip location-chip${
                                  assignment.source === 'own-room-fallback' ? ' fallback-location-chip' : ''
                                }`}
                              >
                                {assignment.label}
                              </span>
                              {assignment.specialists.length ? (
                                <>
                                  <span className="brief-label">Uzmanın</span>
                                  <span className="brief-chip specialist-chip">
                                    {assignment.specialists.join(', ')}
                                  </span>
                                </>
                              ) : (
                                <span className="brief-muted">Uzman kaydı görünmüyor</span>
                              )}
                              {assignment.rotators.length ? (
                                <>
                                  <span className="brief-label">Rotasyoner</span>
                                  <div className="brief-chip-row">
                                    {assignment.rotators.map((rotatorName) => (
                                      <span
                                        key={`${briefDay.day.key}-${assignment.id}-rotator-${rotatorName}`}
                                        className="brief-chip rotator-chip"
                                      >
                                        {formatRotatorLabel(rotatorName)}
                                      </span>
                                    ))}
                                  </div>
                                </>
                              ) : null}
                            </div>
                          ))}

                          {briefDay.dutyInfo ? (
                            <div className="weekly-brief-duty-block">
                              <div className="weekly-brief-line">
                                <span className="brief-label">
                                  {briefDay.normalAssignments.length ? 'Aynı gün' : 'O gün'}
                                </span>
                                <span className="brief-chip duty-chip">
                                  {briefDay.dutyInfo.site} nöbetçisin
                                </span>
                              </div>

                              {briefDay.dutyInfo.specialists.length ? (
                                <div className="weekly-brief-line">
                                  <span className="brief-label">Nöbetçi uzmanlar</span>
                                  <div className="brief-chip-row">
                                    {briefDay.dutyInfo.specialists.map((entry) => (
                                      <span
                                        key={`${briefDay.day.key}-brief-duty-specialist-${entry.site}-${entry.name}`}
                                        className="brief-chip duty-specialist-chip"
                                      >
                                        {entry.site === 'Sancaktepe' || entry.site === 'Çekmeköy'
                                          ? entry.name
                                          : `${SPECIALIST_DUTY_SITE_LABELS[entry.site]}: ${entry.name}`}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              ) : null}

                              {briefDay.dutyInfo.assistants.length ? (
                                <div className="weekly-brief-line">
                                  <span className="brief-label">Birlikte çalışacağın asistanlar</span>
                                  <div className="brief-chip-row">
                                    {briefDay.dutyInfo.assistants.map((name) => (
                                      <span
                                        key={`${briefDay.day.key}-brief-duty-assistant-${name}`}
                                        className="brief-chip assistant-chip"
                                      >
                                        {name}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          ) : null}

                          {briefDay.postDutySite ? (
                            <div className="weekly-brief-line">
                              <span className="brief-chip post-duty-chip">
                                Nöbet ertesisin ({briefDay.postDutySite})
                              </span>
                            </div>
                          ) : null}

                          {briefDay.leaveLabels.map((label) => (
                            <div key={`${briefDay.day.key}-brief-leave-${label}`} className="weekly-brief-line">
                              <span className="brief-chip leave-chip">{label}</span>
                            </div>
                          ))}

                          {!hasDailyPlan ? (
                            <p className="brief-empty-text">
                              {briefDay.dayTypeLabel
                                ? `${briefDay.dayTypeLabel} günü; planlanmış çalışma veya nöbet görünmüyor.`
                                : 'Planlanmış çalışma veya nöbet görünmüyor.'}
                            </p>
                          ) : null}
                        </div>
                      </li>
                    )
                  })}
                  </ol>
                </article>
              ) : null}

              <article className="focus-location my-calendar-export-launch">
                <h3>Takvim Tablosu</h3>
                <p className="subtext">Aylık çalışma takvimini aç.</p>
                <div className="form-row my-calendar-export-row">
                  <select
                    className="my-calendar-month-select"
                    value={assistantTableMonthDraft}
                    onChange={(event) => setAssistantTableMonthDraft(event.target.value)}
                  >
                    {myCalendarMonthOptions.map((option) => (
                      <option key={`my-table-month-launch-${option.value}`} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="secondary" onClick={openAssistantMonthlyTable}>
                    Görüntüle
                  </button>
                </div>
              </article>

              <article className="focus-location my-calendar-export-launch">
                <h3>Nöbet Listesi</h3>
                <p className="subtext">Aylık nöbet listesini aç.</p>
                <div className="form-row duty-list-launch-row">
                  <select
                    className="my-calendar-month-select"
                    value={observerDutyMonthDraft}
                    onChange={(event) => setObserverDutyMonthDraft(event.target.value)}
                  >
                    {myCalendarMonthOptions.map((option) => (
                      <option key={`observer-duty-month-launch-${option.value}`} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="secondary" onClick={openObserverDutyList}>
                    Görüntüle
                  </button>
                </div>
              </article>

              <article className="focus-location my-calendar-export-launch">
                <h3>Haftalık Herkes</h3>
                <p className="subtext">Herkesin haftalık çalışma listesini aç.</p>
                <div className="form-row weekly-everyone-launch-row">
                  <select
                    className="my-calendar-month-select"
                    value={assistantWeeklyExportWeekDraft}
                    onChange={(event) => setAssistantWeeklyExportWeekDraft(event.target.value)}
                  >
                    {observerRollingWeekOptions.map((week) => (
                      <option
                        key={`assistant-weekly-everyone-${week.weekStartISO}`}
                        value={week.weekStartISO}
                      >
                        {week.label} ({week.rangeLabel})
                      </option>
                    ))}
                  </select>
                  <button type="button" className="secondary" onClick={openAssistantWeeklyExport}>
                    Görüntüle
                  </button>
                </div>
              </article>
            </section>
          ) : null}

          {observerSection === 'personWeek' ? (
            <section className="card fade-up delay-2">
              <h2>Haftalık Görünüm</h2>
              <p className="subtext">
                Bu haftayı uzman, asistan, oda veya nöbet bazında tek ekranda takip edebilirsin.
              </p>

              <div
                ref={observerWeeklyScrollerRef}
                className="planner-day-tabs observer-rolling-week-tabs"
                aria-label="Hafta seç"
              >
                {observerRollingWeekOptions.map((week) => (
                  <button
                    key={`observer-rolling-week-${week.weekStartISO}`}
                    type="button"
                    data-week-start={week.weekStartISO}
                    className={observerWeeklyWeekStart === week.weekStartISO ? 'active' : ''}
                    onClick={() => setObserverWeeklyWeekStart(week.weekStartISO)}
                  >
                    <strong>{week.label}</strong>
                    <span>{week.rangeLabel}</span>
                  </button>
                ))}
              </div>

              <div className="subpanel-toggle observer-week-detail-tabs">
                <button
                  type="button"
                  className={observerWeekDetailView === 'specialist' ? 'active' : ''}
                  onClick={() => setObserverWeekDetailView('specialist')}
                >
                  Uzman Bazlı
                </button>
                <button
                  type="button"
                  className={observerWeekDetailView === 'assistant' ? 'active' : ''}
                  onClick={() => {
                    setObserverWeekDetailView('assistant')
                    randomizeObserverPersonList()
                  }}
                >
                  Asistan Bazlı
                </button>
                <button
                  type="button"
                  className={observerWeekDetailView === 'room' ? 'active' : ''}
                  onClick={() => setObserverWeekDetailView('room')}
                >
                  Oda Bazlı
                </button>
                <button
                  type="button"
                  className={observerWeekDetailView === 'duty' ? 'active' : ''}
                  onClick={() => setObserverWeekDetailView('duty')}
                >
                  Nöbet Bazlı
                </button>
              </div>

              {observerWeekDetailView === 'specialist' ? (
                <>
                  <div className="form-row">
                    <select
                      value={observerWeekSpecialist}
                      onChange={(event) => setObserverWeekSpecialist(event.target.value)}
                      disabled={!observerWeekSpecialistOptions.length}
                    >
                      {observerWeekSpecialistOptions.length ? (
                        observerWeekSpecialistOptions.map((specialist) => (
                          <option key={`observer-week-specialist-${specialist}`} value={specialist}>
                            {specialist}
                          </option>
                        ))
                      ) : (
                        <option value="">Bu hafta uzman görevi kaydedilmemiş</option>
                      )}
                    </select>
                  </div>

                  <div className="timeline-grid">
                    {weekAssignmentsForSpecialist.map(({ day, assignments, dayTypeLabel }) => (
                      <article key={`timeline-specialist-${day.key}`} className="timeline-card">
                        <header>
                          <strong>{day.shortLabel}</strong>
                          <small>{day.key}</small>
                        </header>
                        <div className="chip-wrap">
                          {assignments.length ? (
                            assignments.map(({ location, locationLabel }) => (
                              <span
                                key={`${day.key}-${observerWeekSpecialist}-${location.id}`}
                                className="person-week-assignment specialist-week-assignment"
                              >
                                <span className="person-week-location">{locationLabel}</span>
                              </span>
                            ))
                          ) : dayTypeLabel ? (
                            <span className="empty offday-text">{dayTypeLabel} günü</span>
                          ) : (
                            <span className="empty">Uzman görevi görünmüyor</span>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              ) : null}

              {observerWeekDetailView === 'assistant' ? (
                <>
                  <div className="form-row">
                    <select
                      value={observerAssistant}
                      onChange={(event) => setObserverAssistant(event.target.value)}
                    >
                      <option value="">Asistan seç</option>
                      {observerPersonOptions.map((assistant) => (
                        <option key={assistant} value={assistant}>
                          {assistant}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="timeline-grid">
                    {weekAssignmentsForAssistant.map(({ day, assignments, dayTypeLabel }) => (
                      <article key={`timeline-${day.key}`} className="timeline-card">
                        <header>
                          <strong>{day.shortLabel}</strong>
                          <small>{day.key}</small>
                        </header>
                        <div className="chip-wrap">
                          {assignments.length ? (
                            assignments.map(({ location, locationLabel, specialistLabel }) => (
                              <span
                                key={`${day.key}-${location.id}`}
                                className="person-week-assignment"
                              >
                                {specialistLabel ? (
                                  <span className="person-week-specialist">
                                    {specialistLabel}
                                  </span>
                                ) : null}
                                <span className="person-week-location">{locationLabel}</span>
                              </span>
                            ))
                          ) : dayTypeLabel ? (
                            <span className="empty offday-text">{dayTypeLabel} günü</span>
                          ) : (
                            <span className="empty">Atama görünmüyor</span>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              ) : null}

              {observerWeekDetailView === 'room' ? (
                <>
                  <div className="form-row">
                    <select
                      value={observerWeekRoom}
                      onChange={(event) => setObserverWeekRoom(event.target.value)}
                    >
                      <option value="">Oda seç</option>
                      {observerWeekRoomOptions.map((location) => (
                        <option key={`observer-week-room-${location.id}`} value={location.id}>
                          {location.site} / {location.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="timeline-grid">
                    {weekAssignmentsForRoom.map(({ day, names, specialistLabel, dayTypeLabel }) => (
                      <article key={`timeline-room-${day.key}`} className="timeline-card">
                        <header>
                          <strong>{day.shortLabel}</strong>
                          <small>{day.key}</small>
                        </header>
                        <div className="chip-wrap room-week-chip-stack">
                          {specialistLabel ? (
                            <div className="room-week-specialist-row">
                              <span className="room-week-specialist-line">{specialistLabel}</span>
                            </div>
                          ) : null}
                          <div className="room-week-assistant-row">
                            {names.length ? (
                              names.map((name) => (
                                <span
                                  key={`${day.key}-${observerWeekRoom}-${name}`}
                                  className="chip room-week-assistant-chip"
                                >
                                  {name}
                                </span>
                              ))
                            ) : dayTypeLabel ? (
                              <span className="empty offday-text">{dayTypeLabel} günü</span>
                            ) : (
                              <span className="empty">Bu odada atama görünmüyor</span>
                            )}
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              ) : null}

              {observerWeekDetailView === 'duty' ? (
                <>
                  <div className="form-row">
                    <select
                      value={observerWeekDutySite}
                      onChange={(event) => setObserverWeekDutySite(event.target.value as DutySite)}
                    >
                      {DUTY_SITES.map((site) => (
                        <option key={`observer-week-duty-site-${site}`} value={site}>
                          {site}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="timeline-grid">
                    {weekDutyAssignmentsForSite.map(({ day, names, specialistNames }) => (
                      <article key={`timeline-duty-${day.key}`} className="timeline-card">
                        <header>
                          <strong>{day.shortLabel}</strong>
                          <small>{day.key}</small>
                        </header>
                        <div className="chip-wrap">
                          {specialistNames.length || names.length ? (
                            <div className="duty-name-stack weekly-duty-name-stack">
                              {specialistNames.length ? (
                                <div className="duty-specialist-row" aria-label={`${observerWeekDutySite} nöbetçi uzmanları`}>
                                  {specialistNames.map((name) => (
                                    <span
                                      key={`${day.key}-${observerWeekDutySite}-specialist-${name}`}
                                      className="duty-name-line specialist-duty-name-line"
                                    >
                                      {name}
                                    </span>
                                  ))}
                                </div>
                              ) : null}

                              {names.length ? (
                                <div className="duty-assistant-row" aria-label={`${observerWeekDutySite} nöbetçi asistanları`}>
                                  {names.map((name) => (
                                    <span
                                      key={`${day.key}-${observerWeekDutySite}-${name}`}
                                      className="chip duty-site-chip"
                                    >
                                      {name}
                                    </span>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          ) : (
                            <span className="empty">Bu hastanede nöbetçi görünmüyor</span>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              ) : null}
            </section>
          ) : null}

          {observerSection === 'dailyMap' ? (
            <section className="card fade-up delay-2 daily-map-card">
              <header className="daily-map-heading daily-map-heading-date-only">
                <strong>
                  {fromISODate(observerDay).toLocaleDateString('tr-TR', {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                    weekday: 'long',
                  })}
                </strong>
              </header>

              <div
                ref={observerDailyWeekScrollerRef}
                className="planner-day-tabs observer-week-tabs observer-rolling-week-tabs daily-map-week-tabs"
                aria-label="Hafta seç"
              >
                {observerRollingWeekOptions.map((week) => (
                  <button
                    key={`observer-daily-week-${week.weekStartISO}`}
                    type="button"
                    data-week-start={week.weekStartISO}
                    className={observerDailyWeekStart === week.weekStartISO ? 'active' : ''}
                    onClick={() => {
                      setObserverDailyWeekStart(week.weekStartISO)
                      setObserverDay(
                        week.days.find((day) => day.key === todayISO)?.key ??
                          week.days[0]?.key ??
                          week.weekStartISO,
                      )
                    }}
                  >
                    <strong>{week.label}</strong>
                    <span>{week.rangeLabel}</span>
                  </button>
                ))}
              </div>

              <div
                ref={observerDailyDayScrollerRef}
                className="planner-day-tabs observer-day-tabs observer-rolling-day-tabs daily-map-day-tabs"
                aria-label="Gün seç"
              >
                {observerDailyWeekDays.map((day) => (
                  <button
                    key={`observer-daily-day-${day.key}`}
                    type="button"
                    data-day-key={day.key}
                    className={observerDay === day.key ? 'active' : ''}
                    onClick={() => setObserverDay(day.key)}
                  >
                    <strong>
                      {fromISODate(day.key).toLocaleDateString('tr-TR', { weekday: 'short' })}
                    </strong>
                    <span>{day.shortLabel}</span>
                  </button>
                ))}
              </div>

              <div className="daily-map-groups">
                {groupedObserverDailyLocations.map(([siteName, siteLocations]) => (
                  <section
                    key={`observer-daily-site-${siteName}`}
                    className="site-group-card daily-map-site-card"
                  >
                    <h3 className="site-group-title">{siteName}</h3>
                    <div className="location-tiles daily-map-location-grid">
                      {siteLocations.map((location) => {
                        const names = getDisplayAssignmentsForLocation(data, observerDay, location)
                        const specialistLabel = getSpecialistLabelForLocation(
                          data,
                          observerDay,
                          location,
                        )
                        const dutySpecialistNames =
                          location.kind === 'duty'
                            ? sortSpecialistDutyAssignments(
                                data.specialistDutyRoster[observerDay] ?? [],
                              ).map(formatSpecialistDutyLabel)
                            : []

                        return (
                          <article
                            key={`observer-daily-${location.id}`}
                            className={`tile tone-${location.tone} kind-${location.kind} daily-map-tile`}
                          >
                            <header>
                              <h4>{location.name}{renderLocationWeekdayFeature(location, observerDay)}</h4>
                              {location.kind !== 'normal' ? (
                                <small>{LOCATION_KIND_LABELS[location.kind]}</small>
                              ) : null}
                            </header>

                            {specialistLabel ? (
                              <p className="tile-specialist-inline specialist-work-meta">
                                {specialistLabel}
                              </p>
                            ) : null}

                            {dutySpecialistNames.length ? (
                              <div className="daily-map-duty-specialists">
                                <span>Nöbetçi uzmanlar</span>
                                <div className="duty-specialist-row">
                                  {dutySpecialistNames.map((name) => (
                                    <span
                                      key={`observer-daily-duty-specialist-${observerDay}-${name}`}
                                      className="duty-name-line specialist-duty-name-line"
                                    >
                                      {name}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            ) : null}

                            <div className="chip-wrap">
                              {names.length ? (
                                names.map((name) => (
                                  <span
                                    className="chip"
                                    key={`observer-daily-${location.id}-${name}`}
                                  >
                                    {name}
                                  </span>
                                ))
                              ) : dutySpecialistNames.length ? (
                                <span className="empty">Nöbetçi asistan görünmüyor</span>
                              ) : (
                                <span className="empty">Atama yok</span>
                              )}
                            </div>
                          </article>
                        )
                      })}
                    </div>
                  </section>
                ))}
              </div>
            </section>
          ) : null}

        </main>
      )}
      </div>
      {assistantEditingId && editingAssistant && canManageAll ? <AssistantEditDialog key={assistantEditingId} name={editingAssistant.name} rank={data.assistantRanks[editingAssistant.name] ?? 1} rankOptions={assistantInputLevels} disabled={!isSecureCloudWriteUnlocked || isCloudSaving || bulkRecordBusy || (isSupabaseConfigured && cloudState !== 'ready')} onSave={(name, rank) => saveAssistantProfile(assistantEditingId, name, rank)} onCancel={() => setAssistantEditingId(null)} onRemove={() => { setAssistantRemovalTarget(editingAssistant.name); setAssistantEditingId(null) }} /> : null}
      {assistantRemovalTarget && canManageAll ? <AssistantRemovalDialog name={assistantRemovalTarget} disabled={!data.assistants.includes(assistantRemovalTarget) || !isSecureCloudWriteUnlocked || isCloudSaving || bulkRecordBusy || (isSupabaseConfigured && cloudState !== 'ready') || ownersEditMode || Object.values(plannerEditModes).some(Boolean)} onCancel={() => setAssistantRemovalTarget(null)} onConfirm={() => void runBulkRecordChange(() => { removeAssistant(assistantRemovalTarget); setAssistantRemovalTarget(null) })} /> : null}
      {appFooter}
    </div>
  )
}

export default App
