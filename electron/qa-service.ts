/**
 * QAService — Semantic question-answering service with 7-step pipeline.
 *
 * Pipeline:
 *   1. Preprocess        — embed the question via EmbeddingService
 *   2. Vector search     — find top-K semantically similar chunks in VectorDB
 *   3. Filter & rerank   — similarity threshold, per-page dedup, weighting
 *   4. Build context     — format chunks with page titles and source lines
 *   5. LLM generate      — call the LLM with schema-backed system prompt
 *   6. Post-process      — assemble answer + annotated source list
 *   7. Return            — QAResult to the caller
 */
import { IndexDB } from './index-db'
import { VectorDB } from './vector-db'
import type { SearchResult } from './vector-db'
import { EmbeddingService } from './embedding-service'
import { chat, chatStream } from './llm-service'
import type { ChatMessage } from './llm-service'
import { distanceToSimilarity } from './vector-utils'
import { logQAAnalytics, QAStepMetrics, FeedbackWeightRecord } from './qa-analytics'
import { search as keywordSearch } from './search-indexer'
import { rewriteQuery } from './query-rewriter'
import { loadTemplate, renderTemplate } from './prompt-engine'
import { logGap } from './gap-store'
import { listConversations } from './conversation-store'
import fs from 'fs'
import path from 'path'

// ---------------------------------------------------------------------------
// Public interfaces
// ---------------------------------------------------------------------------

export interface QAResult {
  answer: string
  sources: { title: string; chunk_index: number; similarity: number }[]
  suggestions?: string[]
  suggestArchive?: boolean
}

/** Parse `## 建议问题` section from the answer. Returns cleaned answer + extracted suggestions. */
function parseSuggestions(answer: string): { cleanAnswer: string; suggestions: string[] } {
  const idx = answer.search(/##\s*建议问题/i)
  if (idx === -1) return { cleanAnswer: answer, suggestions: [] }

  const before = answer.slice(0, idx).trimEnd()
  const after = answer.slice(idx)

  const suggestions: string[] = []
  const lines = after.split('\n')
  for (const line of lines) {
    const match = line.match(/^\d+[.、)\s]\s*(.+)/)
    if (match && match[1].trim()) {
      suggestions.push(match[1].trim())
    }
  }

  return { cleanAnswer: before, suggestions: suggestions.slice(0, 3) }
}

interface WeightedChunk {
  result: SearchResult
  similarity: number
  weight: number
  title: string
  sourceLine: string
}

export interface ContextResult {
  contextText: string
  sources: { title: string; chunk_index: number; similarity: number }[]
  topChunks: WeightedChunk[]
  feedbackWeightsApplied?: FeedbackWeightRecord[]
  metrics: Pick<QAStepMetrics,
    'embeddingMs' | 'embeddingDim' | 'searchMs' | 'retrievalCount' |
    'rawResultCount' | 'distanceStats' | 'filterRerankMs' | 'similarityThreshold' |
    'passedThreshold' | 'filteredOut' | 'afterDedup' | 'finalTopK' | 'finalCount' |
    'weightStats' | 'titleMatchBoosts' | 'freshnessBoosts' |
    'contextBuildMs' | 'contextTokenBudget' | 'contextTokens' | 'contextChars' |
    'chunksUsed' | 'truncated' | 'sourceCount'
  >
}

// ---------------------------------------------------------------------------
// Token estimation
// ---------------------------------------------------------------------------

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 2)
}

// ---------------------------------------------------------------------------
// Page file helpers
// ---------------------------------------------------------------------------

function readSourceLine(pageFilePath: string): string {
  try {
    const content = fs.readFileSync(pageFilePath, 'utf-8')
    for (const line of content.split('\n')) {
      if (line.startsWith('> 来源：')) return line.trim()
    }
  } catch {
    // File missing or unreadable — return empty.
  }
  return ''
}

// ---------------------------------------------------------------------------
// Settings helpers
// ---------------------------------------------------------------------------

function getSettingNum(
  db: IndexDB,
  key: string,
  defaultValue: number,
): number {
  const raw = db.getSetting(key)
  if (raw === undefined || raw === null || raw === '') return defaultValue
  const n = Number(raw)
  return Number.isFinite(n) ? n : defaultValue
}

// ---------------------------------------------------------------------------
// Step 1-4: Build context from question (shared by streaming + non-streaming)
// ---------------------------------------------------------------------------

export async function buildContext(
  question: string,
  kbPath: string,
  embedding: EmbeddingService,
  db: IndexDB,
  vdb: VectorDB,
): Promise<ContextResult> {
  const m: ContextResult['metrics'] = {
    embeddingMs: 0, embeddingDim: 0,
    searchMs: 0, retrievalCount: 0, rawResultCount: 0,
    distanceStats: { min: 0, max: 0, avg: 0 },
    filterRerankMs: 0, similarityThreshold: 0, passedThreshold: 0,
    filteredOut: 0, afterDedup: 0, finalTopK: 0, finalCount: 0,
    weightStats: { min: 0, max: 0, avg: 0 },
    titleMatchBoosts: 0, freshnessBoosts: 0,
    contextBuildMs: 0, contextTokenBudget: 0, contextTokens: 0, contextChars: 0,
    chunksUsed: 0, truncated: false,
    sourceCount: 0,
  }

  // Step 1 — Preprocess: rewrite query, then embed expanded form
  const t1 = performance.now()
  const rewritten = rewriteQuery(question)
  // Embed the expanded query (original + synonym phrases) for richer semantics
  const questionVec = await embedding.embedQuery(rewritten.expanded)
  m.embeddingMs = Math.round(performance.now() - t1)
  m.embeddingDim = questionVec.length

  // Step 2 — Vector search + keyword search (hybrid, parallel)
  const t2 = performance.now()
  m.retrievalCount = getSettingNum(db, 'qa_retrieval_count', 30)
  const enableHybrid = getSettingNum(db, 'qa_hybrid_search', 1) === 1

  // Keyword search augmented with extracted keywords for better recall
  const kwQuery = rewritten.keywords.length > 0
    ? `${question} ${rewritten.keywords.join(' ')}`
    : question

  const [rawResults, kwResults] = await Promise.all([
    vdb.search(questionVec, { type: 'page', topK: m.retrievalCount }),
    enableHybrid ? Promise.resolve(keywordSearch(kbPath, kwQuery)) : Promise.resolve([] as { name: string }[]),
  ])
  m.searchMs = Math.round(performance.now() - t2)
  m.rawResultCount = rawResults.length

  if (rawResults.length > 0) {
    const dists = rawResults.map(r => r._distance)
    m.distanceStats = {
      min: Math.round(Math.min(...dists) * 1000) / 1000,
      max: Math.round(Math.max(...dists) * 1000) / 1000,
      avg: Math.round(dists.reduce((a, b) => a + b, 0) / dists.length * 1000) / 1000,
    }
  }

  if (rawResults.length === 0) {
    m.contextBuildMs = Math.round(performance.now() - t1)
    return { contextText: '', sources: [], topChunks: [], metrics: m }
  }

  // Step 3 — Filter & rerank
  const t3 = performance.now()
  m.similarityThreshold = getSettingNum(db, 'qa_similarity_threshold', 0.65)
  m.finalTopK = getSettingNum(db, 'qa_final_context_count', 8)
  const now = Date.now()

  const withSim: { result: SearchResult; similarity: number }[] = []
  for (const r of rawResults) {
    const sim = distanceToSimilarity(r._distance)
    if (sim >= m.similarityThreshold) {
      withSim.push({ result: r, similarity: sim })
    }
  }
  m.passedThreshold = withSim.length
  m.filteredOut = rawResults.length - withSim.length

  const perPage: Map<number, { result: SearchResult; similarity: number }[]> = new Map()
  for (const item of withSim) {
    const key = item.result.ref_id
    const bucket = perPage.get(key) || []
    if (bucket.length < 3) {
      bucket.push(item)
      perPage.set(key, bucket)
    }
  }

  // Build keyword rank lookup: page title → RRF score
  const kwRanks = new Map<string, number>()
  if (enableHybrid && kwResults.length > 0) {
    for (let i = 0; i < kwResults.length; i++) {
      kwRanks.set(kwResults[i].name, 1 / (60 + i + 1))
    }
  }

  // Build feedback scores: aggregate per source page title
  const feedbackScores = new Map<string, number>()
  const feedbackWeightsApplied: FeedbackWeightRecord[] = []
  try {
    const convs = listConversations(kbPath)
    const pageStats = new Map<string, { helpful: number; inaccurate: number }>()
    for (const conv of convs) {
      for (const msg of conv.messages) {
        if (msg.role === 'assistant' && msg.sources && msg.feedback) {
          for (const src of msg.sources) {
            const s = pageStats.get(src.title) || { helpful: 0, inaccurate: 0 }
            if (msg.feedback === 'helpful') s.helpful++
            else if (msg.feedback === 'inaccurate') s.inaccurate++
            pageStats.set(src.title, s)
          }
        }
      }
    }
    for (const [title, stats] of pageStats) {
      if (stats.helpful >= 3) {
        feedbackScores.set(title, 1.3)
        feedbackWeightsApplied.push({ sourcePage: title, multiplier: 1.3, reason: `≥3 helpful (${stats.helpful})` })
      } else if (stats.inaccurate >= 1) {
        feedbackScores.set(title, 0.7)
        feedbackWeightsApplied.push({ sourcePage: title, multiplier: 0.7, reason: `≥1 inaccurate (${stats.inaccurate})` })
      }
    }
  } catch { /* feedback aggregation is best-effort */ }

  const weighted: WeightedChunk[] = []
  for (const [, chunks] of perPage) {
    for (const item of chunks) {
      const page = db.getPageById(item.result.ref_id)
      const title = page?.title ?? `页面#${item.result.ref_id}`

      let weight = item.similarity

      const titleWords = title.split(/\s+/).filter((w) => w.length > 0)
      if (titleWords.some((w) => question.includes(w))) {
        weight *= 2.0
        m.titleMatchBoosts++
      }

      if (page?.updated_at) {
        const updatedMs = Date.parse(page.updated_at)
        if (!Number.isNaN(updatedMs)) {
          const daysAgo = (now - updatedMs) / (1000 * 60 * 60 * 24)
          if (daysAgo <= 7) {
            weight *= 1.2
            m.freshnessBoosts++
          }
        }
      }

      // Hybrid: boost chunks whose page matched keyword search
      const kwScore = kwRanks.get(title)
      if (kwScore) {
        weight += kwScore * 2.0 // RRF keyword boost factor
      }

      // Feedback-driven: apply source page trust score
      const fbScore = feedbackScores.get(title)
      if (fbScore) {
        weight *= fbScore
      }

      const pageFilePath = page ? path.join(kbPath, page.path) : ''
      const sourceLine = pageFilePath ? readSourceLine(pageFilePath) : ''

      weighted.push({ result: item.result, similarity: item.similarity, weight, title, sourceLine })
    }
  }

  weighted.sort((a, b) => b.weight - a.weight)
  const topChunks = weighted.slice(0, m.finalTopK)
  m.afterDedup = weighted.length
  m.finalCount = topChunks.length

  if (weighted.length > 0) {
    const weights = weighted.map(w => w.weight)
    m.weightStats = {
      min: Math.round(Math.min(...weights) * 1000) / 1000,
      max: Math.round(Math.max(...weights) * 1000) / 1000,
      avg: Math.round(weights.reduce((a, b) => a + b, 0) / weights.length * 1000) / 1000,
    }
  }
  m.filterRerankMs = Math.round(performance.now() - t3)

  // Step 4 — Build context text
  const t4 = performance.now()
  // Token budget will be read from DB by the caller, use default here
  m.contextTokenBudget = 3000
  const contextParts: string[] = []
  let tokenBudget = m.contextTokenBudget

  for (const chunk of topChunks) {
    let block = `【页面标题：${chunk.title}】\n`
    if (chunk.sourceLine) {
      block += `${chunk.sourceLine}\n`
    }
    block += `${chunk.result.text}\n---`

    const blockTokens = estimateTokens(block)
    if (blockTokens > tokenBudget) {
      if (contextParts.length === 0) {
        const allowed = Math.floor(tokenBudget * 2)
        block = block.slice(0, allowed) + '\n[已截断]'
        contextParts.push(block)
        m.truncated = true
      }
      break
    }

    contextParts.push(block)
    tokenBudget -= blockTokens
  }

  const contextText = contextParts.join('\n\n')
  m.chunksUsed = contextParts.length
  m.contextTokens = estimateTokens(contextText)
  m.contextChars = contextText.length
  m.contextBuildMs = Math.round(performance.now() - t4)

  // Sources
  const seenSources = new Set<string>()
  const sources: { title: string; chunk_index: number; similarity: number }[] = []
  for (const chunk of topChunks) {
    const key = `${chunk.title}|${chunk.result.chunk_index}`
    if (!seenSources.has(key)) {
      seenSources.add(key)
      sources.push({
        title: chunk.title,
        chunk_index: chunk.result.chunk_index,
        similarity: Math.round(chunk.similarity * 1000) / 1000,
      })
    }
  }
  m.sourceCount = sources.length

  return { contextText, sources, topChunks, feedbackWeightsApplied: feedbackWeightsApplied.length > 0 ? feedbackWeightsApplied : undefined, metrics: m }
}

// ---------------------------------------------------------------------------
// Non-streaming QA (backward-compatible — refactored to use buildContext)
// ---------------------------------------------------------------------------

export async function semanticQA(
  question: string,
  kbPath: string,
  embedding: EmbeddingService,
  db: IndexDB,
  vdb: VectorDB,
  overrideSettings?: { provider: string; apiKey: string; baseURL: string; model: string },
  conversationHistory?: ChatMessage[],
): Promise<QAResult> {
  const t0 = performance.now()
  const qaSessionId = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const ctx = await buildContext(question, kbPath, embedding, db, vdb)

  const m: QAStepMetrics = {
    ...ctx.metrics,
    qaSessionId,
    llmMs: 0,
    totalMs: 0, question, answerLength: 0, success: false,
    feedbackWeightsApplied: ctx.feedbackWeightsApplied,
  }

  try {
    if (!ctx.contextText) {
      m.totalMs = Math.round(performance.now() - t0)
      m.success = true
      logQAAnalytics(kbPath, { ...m, timestamp: new Date().toISOString() })
      return { answer: '知识库中未找到相关内容，无法回答该问题。', sources: [] }
    }

    const t5 = performance.now()
    const qaTemplate = loadTemplate(kbPath, 'qa-main')
    const baseMessages = renderTemplate(qaTemplate, {
      question,
      contextText: ctx.contextText,
    })
    const systemMsg = baseMessages.filter(m => m.role === 'system')
    const userMsg = baseMessages.filter(m => m.role === 'user')
    const historyMsgs = (conversationHistory || []).map(h => ({
      role: h.role as 'user' | 'assistant',
      content: h.content,
    }))
    const allMessages: ChatMessage[] = [...systemMsg, ...historyMsgs, ...userMsg]

    const response = await chat(allMessages, overrideSettings, { kbPath, role: 'qa', qaSessionId })
    m.llmMs = Math.round(performance.now() - t5)

    const { cleanAnswer, suggestions } = parseSuggestions(response)

    // Knowledge gap detection
    if (ctx.contextText === '' || /(未找到|无法回答|未提供|不相关).*信息/i.test(cleanAnswer)) {
      logGap(kbPath, question, qaSessionId)
    }

    // LLM-based archive suggestion (lightweight check)
    let suggestArchive = false
    try {
      suggestArchive = await checkArchiveWorthy(question, cleanAnswer, ctx.sources, kbPath, overrideSettings)
    } catch { /* non-critical */ }

    // Optional: content review for answer quality
    let finalAnswer = cleanAnswer
    const reviewEnabled = getSettingNum(db, 'qa_review_enabled', 0) === 1
    if (reviewEnabled) {
      const review = await reviewQAAnswer(question, cleanAnswer, ctx.sources, kbPath, overrideSettings)
      if (!review.passed) {
        finalAnswer = `${cleanAnswer}\n\n---\n> ⚠️ 内容审查未通过：${review.feedback.slice(0, 200)}`
      }
    }

    m.totalMs = Math.round(performance.now() - t0)
    m.answerLength = finalAnswer.length
    m.success = true
    logQAAnalytics(kbPath, { ...m, timestamp: new Date().toISOString() })

    return { answer: finalAnswer, sources: ctx.sources, suggestions, suggestArchive }

  } catch (err: any) {
    m.totalMs = Math.round(performance.now() - t0)
    m.success = false
    m.error = err?.message ?? String(err)
    logQAAnalytics(kbPath, { ...m, timestamp: new Date().toISOString() })
    throw err
  }
}

// ---------------------------------------------------------------------------
// Content review (optional, off by default)
// ---------------------------------------------------------------------------

export async function reviewQAAnswer(
  question: string,
  answer: string,
  sources: { title: string }[],
  kbPath: string,
  overrideSettings?: { provider: string; apiKey: string; baseURL: string; model: string },
): Promise<{ passed: boolean; archiveWorthy: boolean; feedback: string }> {
  const reviewTemplate = loadTemplate(kbPath, 'qa-review')
  const reviewPrompt = renderTemplate(reviewTemplate, {
    question,
    answer,
    sourcePages: sources.map(s => ({ title: s.title })),
  }) as ChatMessage[]

  try {
    const response = await chat(reviewPrompt, overrideSettings, { kbPath, role: 'review' })
    const { passed, archiveWorthy } = parseReviewVerdict(response)
    return { passed, archiveWorthy, feedback: response }
  } catch {
    return { passed: true, archiveWorthy: false, feedback: 'Review unavailable' }
  }
}

// ---------------------------------------------------------------------------
// Archive-worthiness helpers (exported for testing)
// ---------------------------------------------------------------------------

/** Pre-filter: skip obviously poor archive candidates before calling LLM. */
export function isArchiveCandidate(answer: string, sources: { title: string }[]): boolean {
  if (answer.length < 100 || sources.length === 0) return false
  if (/(未找到|无法回答|未提供)/i.test(answer)) return false
  return true
}

/** Parse the archive verdict from the LLM response. */
export function parseArchiveVerdict(response: string): boolean {
  return /ARCHIVE:\s*YES/i.test(response)
}

/** Parse the review verdict from the LLM response. */
export function parseReviewVerdict(response: string): { passed: boolean; archiveWorthy: boolean } {
  const firstLine = response.split('\n')[0] || ''
  const passed = /^\s*PASS/i.test(firstLine)
  const archiveWorthy = /ARCHIVE:\s*YES/i.test(response)
  return { passed, archiveWorthy }
}

// ---------------------------------------------------------------------------
// Archive-worthiness check (lightweight, runs after every QA)
// ---------------------------------------------------------------------------

export async function checkArchiveWorthy(
  question: string,
  answer: string,
  sources: { title: string }[],
  kbPath: string,
  overrideSettings?: { provider: string; apiKey: string; baseURL: string; model: string },
): Promise<boolean> {
  if (!isArchiveCandidate(answer, sources)) return false

  const checkTemplate = loadTemplate(kbPath, 'qa-archive-check')
  const checkPrompt = renderTemplate(checkTemplate, {
    question,
    answer: answer.slice(0, 500),
    sourceTitles: sources.map(s => s.title).join('、') || '无',
  }) as ChatMessage[]

  try {
    const response = await chat(checkPrompt, overrideSettings)
    return parseArchiveVerdict(response)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Streaming QA
// ---------------------------------------------------------------------------

export interface QAStreamEvent {
  type: 'token' | 'done' | 'error'
  token?: string
  accumulated?: string
  thinking?: string
  suggestions?: string[]
  suggestArchive?: boolean
  sources?: { title: string; chunk_index: number; similarity: number }[]
  error?: string
}

export async function* semanticQAStream(
  question: string,
  kbPath: string,
  embedding: EmbeddingService,
  db: IndexDB,
  vdb: VectorDB,
  overrideSettings?: { provider: string; apiKey: string; baseURL: string; model: string },
  conversationHistory?: ChatMessage[],
  signal?: AbortSignal,
): AsyncGenerator<QAStreamEvent, void, undefined> {
  const t0 = performance.now()
  const qaSessionId = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  console.log(`[QA] 开始检索 | "${question.slice(0, 50)}" | ${new Date().toLocaleTimeString('zh-CN')}`)
  const ctx = await buildContext(question, kbPath, embedding, db, vdb)
  console.log(`[QA] 检索完成 | ${ctx.sources.length} 个来源 | ${((performance.now() - t0) / 1000).toFixed(1)}s`)

  const m: QAStepMetrics = {
    ...ctx.metrics,
    qaSessionId,
    llmMs: 0,
    totalMs: 0, question, answerLength: 0, success: false,
    feedbackWeightsApplied: ctx.feedbackWeightsApplied,
  }

  try {
    if (!ctx.contextText) {
      m.totalMs = Math.round(performance.now() - t0)
      m.success = true
      logQAAnalytics(kbPath, { ...m, timestamp: new Date().toISOString() })
      yield { type: 'done', sources: [], accumulated: '知识库中未找到相关内容，无法回答该问题。' }
      return
    }

    const t5 = performance.now()
    console.log(`[QA] 开始 LLM 生成...`)
    const qaTemplate = loadTemplate(kbPath, 'qa-main')
    const baseMessages = renderTemplate(qaTemplate, {
      question,
      contextText: ctx.contextText,
    })
    const systemMsg = baseMessages.filter(m => m.role === 'system')
    const userMsg = baseMessages.filter(m => m.role === 'user')
    const historyMsgs = (conversationHistory || []).map(h => ({
      role: h.role as 'user' | 'assistant',
      content: h.content,
    }))
    const allMessages: ChatMessage[] = [...systemMsg, ...historyMsgs, ...userMsg]

    const stream = chatStream(allMessages, overrideSettings, { kbPath, role: 'qa', qaSessionId }, signal)
    let accumulated = ''
    for await (const st of stream) {
      if (signal?.aborted) break
      if (st.token) {
        accumulated = st.accumulated
        yield { type: 'token', token: st.token, accumulated: st.accumulated, thinking: st.thinking }
      }
    }

    m.llmMs = Math.round(performance.now() - t5)
    m.totalMs = Math.round(performance.now() - t0)
    console.log(`[QA] LLM 生成完成 | ${(m.llmMs / 1000).toFixed(1)}s | answer ${(accumulated.length / 1024).toFixed(0)}KB`)

    // Parse suggestions + detect gaps from the final accumulated response
    let cleanAnswer = accumulated
    let suggestions: string[] = []
    if (accumulated) {
      const parsed = parseSuggestions(accumulated)
      cleanAnswer = parsed.cleanAnswer
      suggestions = parsed.suggestions
    }

    // Knowledge gap detection
    if (ctx.contextText === '' || /(未找到|无法回答|未提供|不相关).*信息/i.test(cleanAnswer)) {
      logGap(kbPath, question, qaSessionId)
    }

    // Archive suggestion: use fast local heuristic for streaming (LLM check
    // would add 5-15s of post-answer latency). The LLM path is kept for the
    // non-streaming semanticQA() where total latency matters less.
    const suggestArchive = isArchiveCandidate(cleanAnswer, ctx.sources)

    // Optional: content review
    const reviewEnabled = getSettingNum(db, 'qa_review_enabled', 0) === 1
    if (reviewEnabled) {
      const review = await reviewQAAnswer(question, cleanAnswer, ctx.sources, kbPath, overrideSettings)
      if (!review.passed) {
        cleanAnswer = `${cleanAnswer}\n\n---\n> ⚠️ 内容审查未通过：${review.feedback.slice(0, 200)}`
      }
    }

    m.answerLength = cleanAnswer.length
    m.success = true
    logQAAnalytics(kbPath, { ...m, timestamp: new Date().toISOString() })

    yield { type: 'done', sources: ctx.sources, suggestions, suggestArchive, accumulated: cleanAnswer }

  } catch (err: any) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      yield { type: 'error', error: 'Request cancelled' }
    } else {
      m.totalMs = Math.round(performance.now() - t0)
      m.success = false
      m.error = err?.message ?? String(err)
      logQAAnalytics(kbPath, { ...m, timestamp: new Date().toISOString() })
      yield { type: 'error', error: err?.message ?? String(err) }
    }
  }
}
