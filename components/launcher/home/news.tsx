import { lazy, Suspense, memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { CSSProperties } from "react"
import { useTranslation } from "react-i18next"
import { IconCoffee, IconInfoCircle, IconLayoutGrid, IconNews, IconPhoto, IconRefresh, IconDeviceDesktop, IconLoader2 } from "@tabler/icons-react"
import { cn } from "@/lib/utils"
import { formatDate, NEWS_CARD_STYLE, NEWS_CARD_TEXT_HEIGHT, NEWS_GRID_GAP, NEWS_GRID_OVERSCAN_ROWS, NEWS_SCROLL_STYLE, type NewsEntry } from "@/lib/home-page-shared"

const NewsReaderModal = lazy(() => import("@/components/launcher/news-reader-modal").then(m => ({ default: m.NewsReaderModal })))

const REFRESH_INTERVAL = 30 * 60 * 1000
const NEWS_STORAGE_KEY = "xnlc:news-cache:v1"
const LAUNCHER_NEWS_STORAGE_KEY = "xnlc:launcher-news-cache:v1"
const NEWS_CACHE_MAX_AGE = 12 * 60 * 60 * 1000

type NewsCacheRecord = { ts: number; entries: NewsEntry[] }

let persistedNews: NewsCacheRecord | null = null
let persistedLauncherNews: NewsCacheRecord | null = null

function readNewsCache(): NewsEntry[] | null {
  if (persistedNews) return persistedNews.entries
  try {
    const raw = localStorage.getItem(NEWS_STORAGE_KEY)
    if (raw) persistedNews = JSON.parse(raw) as NewsCacheRecord
  } catch {
    persistedNews = null
  }
  return persistedNews?.entries ?? null
}

function readLauncherNewsCache(): NewsEntry[] | null {
  if (persistedLauncherNews) return persistedLauncherNews.entries
  try {
    const raw = localStorage.getItem(LAUNCHER_NEWS_STORAGE_KEY)
    if (raw) persistedLauncherNews = JSON.parse(raw) as NewsCacheRecord
  } catch {
    persistedLauncherNews = null
  }
  return persistedLauncherNews?.entries ?? null
}

function isNewsCacheFresh(cache: NewsCacheRecord | null) {
  return cache !== null && Date.now() - cache.ts < NEWS_CACHE_MAX_AGE
}

function writeNewsCache(entries: NewsEntry[]) {
  persistedNews = { ts: Date.now(), entries }
  try {
    localStorage.setItem(NEWS_STORAGE_KEY, JSON.stringify(persistedNews))
  } catch {}
}

function writeLauncherNewsCache(entries: NewsEntry[]) {
  persistedLauncherNews = { ts: Date.now(), entries }
  try {
    localStorage.setItem(LAUNCHER_NEWS_STORAGE_KEY, JSON.stringify(persistedLauncherNews))
  } catch {}
}

const NewsCard = memo(function NewsCard({ entry, height, onRead }: { entry: NewsEntry; height?: number; onRead: (entry: NewsEntry) => void }) {
  const { t } = useTranslation()
  const rawImg = entry.playPageImage?.url ?? entry.newsPageImage?.url
  const imgUrl = typeof rawImg === "string" && rawImg.trim() ? rawImg.trim() : undefined
  const tag = entry.tag ?? entry.category ?? entry.newsType?.[0]
  const style = useMemo<CSSProperties>(() => (height ? { ...NEWS_CARD_STYLE, height } : NEWS_CARD_STYLE), [height])
  return (
    <div data-ui="home-news-div-1" data-component="news-card" className="group relative overflow-hidden rounded-2xl bg-card border border-border hover:border-primary/40 transition-colors flex flex-col" style={style}>
      <div data-ui="home-news-div-2" className="aspect-video w-full overflow-hidden bg-muted/50 flex-shrink-0">
        {imgUrl ? <img data-ui="home-news-img-1" src={imgUrl} alt={entry.title} loading="lazy" decoding="async" className="w-full h-full object-cover transform-gpu" />
          : <div data-ui="home-news-div-3" className="w-full h-full flex items-center justify-center"><IconPhoto className="w-10 h-10 text-muted-foreground/30" strokeWidth={1.75} /></div>}
      </div>
      <div data-ui="home-news-div-4" className="p-4 flex flex-col gap-2 flex-1">
        {tag && <span data-ui="home-news-span-1" className="self-start px-2 py-0.5 rounded-md bg-primary/15 text-primary text-[11px] font-semibold uppercase tracking-wide">{tag}</span>}
        <p data-ui="home-news-p-1" className="font-semibold text-foreground text-sm leading-snug line-clamp-2">{entry.title}</p>
        {entry.text && <p data-ui="home-news-p-2" className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">{entry.text}</p>}
        <div data-ui="home-news-div-5" className="flex items-center justify-between mt-auto pt-1">
          <span data-ui="home-news-span-2" className="text-xs text-muted-foreground/70">{formatDate(entry.date)}</span>
          {entry.readMoreLink && (
            <button data-ui="home-news-button-1"
              type="button"
              onClick={() => onRead(entry)}
              className="text-xs text-primary hover:text-primary/80 transition-colors font-medium"
            >
              {t("home.readMore")}
            </button>
          )}
        </div>
      </div>
    </div>
  )
})

const VirtualNewsGrid = memo(function VirtualNewsGrid({ entries, onRead }: { entries: NewsEntry[]; onRead: (entry: NewsEntry) => void }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<number | null>(null)
  const [viewport, setViewport] = useState({ scrollTop: 0, height: 0, width: 0, columns: 2 })
  const updateViewport = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    setViewport(prev => {
      const columns = window.matchMedia("(width < 48rem)").matches ? 1 : 2
      const next = { scrollTop: el.scrollTop, height: el.clientHeight, width: el.clientWidth, columns }
      return prev.scrollTop === next.scrollTop && prev.height === next.height && prev.width === next.width && prev.columns === next.columns ? prev : next
    })
  }, [])
  const scheduleViewportUpdate = useCallback(() => {
    if (frameRef.current !== null) return
    frameRef.current = requestAnimationFrame(() => { frameRef.current = null; updateViewport() })
  }, [updateViewport])

  useEffect(() => {
    updateViewport()
    const el = scrollRef.current
    if (!el) return
    const observer = new ResizeObserver(updateViewport)
    observer.observe(el)
    return () => {
      observer.disconnect()
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    }
  }, [updateViewport])

  const { columns } = viewport
  const rowCount = Math.ceil(entries.length / columns)
  const columnWidth = viewport.width > 0 ? (viewport.width - (columns - 1) * NEWS_GRID_GAP) / columns : 320
  const cardHeight = Math.ceil((columnWidth * 9) / 16 + NEWS_CARD_TEXT_HEIGHT)
  const rowHeight = cardHeight + NEWS_GRID_GAP
  const startRow = Math.max(0, Math.floor(viewport.scrollTop / rowHeight) - NEWS_GRID_OVERSCAN_ROWS)
  const endRow = Math.min(rowCount, Math.ceil((viewport.scrollTop + viewport.height) / rowHeight) + NEWS_GRID_OVERSCAN_ROWS)
  const visibleEntries = entries.slice(startRow * columns, endRow * columns)

  return (
    <div data-ui="home-news-div-6" data-component="virtual-news-grid" ref={scrollRef} onScroll={scheduleViewportUpdate} className="overflow-y-auto flex-1 px-4 pb-4 pr-5" style={NEWS_SCROLL_STYLE}>
      <div data-ui="home-news-div-7" style={{ height: startRow * rowHeight }} />
      <div data-ui="home-news-div-8" className="grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: NEWS_GRID_GAP }}>{visibleEntries.map(entry => <NewsCard key={entry.id} entry={entry} height={cardHeight} onRead={onRead} />)}</div>
      <div data-ui="home-news-div-9" style={{ height: Math.max(0, (rowCount - endRow) * rowHeight) }} />
    </div>
  )
})

let cachedMojangNews: NewsEntry[] | null = readNewsCache()
let cachedLauncherNews: NewsEntry[] | null = readLauncherNewsCache()
let cachedMojangNewsPromise: Promise<NewsEntry[]> | null = null

function fetchMojangNewsDirect(): Promise<NewsEntry[]> {
  cachedMojangNewsPromise = window.electrobunAPI?.fetchMinecraftNews().then((entries) => {
    cachedMojangNews = entries
    writeNewsCache(entries)
    return entries
  }) ?? Promise.resolve([])
  return cachedMojangNewsPromise
}

async function fetchLauncherNewsDirect(): Promise<NewsEntry[]> {
  try {
    // Адрес ленты живёт в main-процессе (XNLC_NEWS_URL, по умолчанию сайт
    // лаунчера), а разбор ответа — в одном месте (parseLauncherNewsItems).
    // Здесь только помечаем записи лаунчера: от этого зависит рубрика карточки.
    if (!window.electrobunAPI?.fetchLauncherNews) return cachedLauncherNews ?? []
    const res = await window.electrobunAPI.fetchLauncherNews()
    const entries: NewsEntry[] = (Array.isArray(res) ? res : []).map((entry) => {
      const typed = entry as NewsEntry
      return {
        ...typed,
        newsType: ["Launcher", ...(Array.isArray(typed.newsType) ? typed.newsType : [])],
      }
    })
    if (entries.length === 0) return cachedLauncherNews ?? []
    cachedLauncherNews = entries
    writeLauncherNewsCache(entries)
    return entries
  } catch (err) {
    console.warn("[LauncherNews] Failed to fetch:", err)
    return []
  }
}

type NewsFilter = "all" | "java" | "launcher"

export const NewsSection = memo(function NewsSection() {
  const { t } = useTranslation()
  const [mojangNews, setMojangNews] = useState<NewsEntry[]>(() => cachedMojangNews ?? [])
  const [launcherNews, setLauncherNews] = useState<NewsEntry[]>(() => cachedLauncherNews ?? [])
  const [loading, setLoading] = useState(!cachedMojangNews && !cachedLauncherNews)
  const [refreshing, setRefreshing] = useState(false)
  const [filter, setFilter] = useState<NewsFilter>("java")
  // Новость, открытая в читалке: статья показывается модалом внутри окна лаунчера.
  const [readerEntry, setReaderEntry] = useState<NewsEntry | null>(null)
  const handleRead = useCallback((entry: NewsEntry) => setReaderEntry(entry), [])
  const handleReaderClose = useCallback(() => setReaderEntry(null), [])

  const loadAllNews = useCallback(async () => {
    const [mojang, launcher] = await Promise.all([
      fetchMojangNewsDirect().catch(() => []),
      fetchLauncherNewsDirect().catch(() => []),
    ])
    setMojangNews(mojang)
    setLauncherNews(launcher)
  }, [])

  useEffect(() => {
    if (cachedMojangNews || cachedLauncherNews) {
      if (cachedMojangNews) setMojangNews(cachedMojangNews)
      if (cachedLauncherNews) setLauncherNews(cachedLauncherNews)
      setLoading(false)
      if (!isNewsCacheFresh(persistedNews) || !isNewsCacheFresh(persistedLauncherNews)) {
        loadAllNews().catch(() => {})
      }
      return
    }
    setLoading(true)
    loadAllNews().finally(() => setLoading(false))
  }, [loadAllNews])

  useEffect(() => {
    const timer = setInterval(() => {
      loadAllNews().catch(() => {})
    }, REFRESH_INTERVAL)
    return () => clearInterval(timer)
  }, [loadAllNews])

  const handleRefresh = useCallback(() => {
    setRefreshing(true)
    loadAllNews().finally(() => setRefreshing(false))
  }, [loadAllNews])

  const filtered = useMemo(() => {
    if (filter === "launcher") {
      return launcherNews
    }
    if (filter === "java") {
      return mojangNews.filter(e => !e.newsType || e.newsType.includes("Java") || e.newsType.includes("java_edition"))
    }
    const combined = [...launcherNews, ...mojangNews]
    return combined.sort((a, b) => {
      const timeA = a.date ? new Date(a.date).getTime() : 0
      const timeB = b.date ? new Date(b.date).getTime() : 0
      return timeB - timeA
    })
  }, [mojangNews, launcherNews, filter])

  const filters = useMemo(() => [
    { id: "all" as const, label: t("home.news.all"), icon: IconLayoutGrid },
    { id: "java" as const, label: t("home.news.java"), icon: IconCoffee },
    { id: "launcher" as const, label: t("home.news.launcher"), icon: IconDeviceDesktop },
  ], [t])

  return (
    <div data-ui="home-news-div-10" data-component="news-section" className="flex flex-col h-full min-h-0">
      <div data-ui="home-news-div-11" className="relative rounded-2xl bg-card/80 border border-border overflow-hidden flex flex-col" style={{ height: "100%" }}>
        <div data-ui="home-news-div-12" className="p-4 flex-shrink-0">
          <div data-ui="home-news-div-13" className="flex items-center justify-between mb-4 max-lg:flex-wrap max-lg:gap-2">
            <div data-ui="home-news-div-14" className="flex items-center gap-3">
              <div data-ui="home-news-div-15" className="w-7 h-7 rounded-lg bg-primary/20 flex items-center justify-center"><IconNews className="w-4 h-4 text-primary" strokeWidth={2} /></div>
              <h2 data-ui="home-news-h2-1" className="text-base font-bold text-foreground">{t("home.news.title")}</h2>
            </div>
            <div data-ui="home-news-div-16" className="flex items-center gap-2">
              <button data-ui="home-news-button-2"
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="w-8 h-8 rounded-lg bg-muted/50 hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
              >
                {refreshing ? <IconLoader2 className="w-4 h-4 text-primary animate-spin" strokeWidth={1.75} /> : <IconRefresh className="w-4 h-4" strokeWidth={1.75} />}
              </button>
              <div data-ui="home-news-div-17" className="flex gap-0.5 p-1 rounded-xl bg-muted/30 border border-border/50">
                {filters.map(({ id, label, icon: Icon }) => (
                  <button data-ui="home-news-button-3" key={id} type="button" onClick={() => setFilter(prev => prev === id ? prev : id)} className={cn("flex items-center justify-center gap-1.5 px-3 py-1 rounded-lg text-[13px] font-medium transition-all duration-200", filter === id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-muted/80")}>
                    <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {loading ? (
          <div data-ui="home-news-div-18" className="overflow-y-auto flex-1 px-4 pb-4 pr-5" style={NEWS_SCROLL_STYLE}>
            <div data-ui="home-news-div-19" className="grid grid-cols-1 md:grid-cols-2 gap-3">{Array.from({ length: 4 }).map((_, i) => <div data-ui="home-news-div-20" key={i} className="rounded-2xl bg-card border border-border overflow-hidden animate-pulse"><div data-ui="home-news-div-21" className="aspect-video bg-muted/50" /><div data-ui="home-news-div-22" className="p-4 space-y-2"><div data-ui="home-news-div-23" className="h-2.5 bg-muted/60 rounded w-1/3" /><div data-ui="home-news-div-24" className="h-3 bg-muted/60 rounded w-full" /><div data-ui="home-news-div-25" className="h-3 bg-muted/60 rounded w-4/5" /></div></div>)}</div>
          </div>
        ) : filtered.length === 0 ? (
          <div data-ui="home-news-div-26" className="overflow-y-auto flex-1 px-4 pb-4 pr-5" style={NEWS_SCROLL_STYLE}>
            <div data-ui="home-news-div-27" className="flex flex-col items-center justify-center py-16 text-center">
              <div data-ui="home-news-div-28" className="w-14 h-14 rounded-2xl bg-muted/40 flex items-center justify-center mb-4"><IconInfoCircle className="w-7 h-7 text-muted-foreground/40" strokeWidth={1.75} /></div>
              <p data-ui="home-news-p-3" className="text-sm text-muted-foreground">{t("home.newsError")}</p>
            </div>
          </div>
        ) : <VirtualNewsGrid entries={filtered} onRead={handleRead} />}
      </div>

      {/* Читалка грузится лениво: показывается только после клика по карточке. */}
      {readerEntry && (
        <Suspense fallback={null}>
          <NewsReaderModal entry={readerEntry} onClose={handleReaderClose} />
        </Suspense>
      )}
    </div>
  )
})
