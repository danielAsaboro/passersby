// Measures the chat thread with N synthetic messages in a real Chromium.
//
//   npm run perf                      build with VITE_PERF=1, then measure
//   node scripts/perf.mjs --label x   measure an existing dist-perf/ build
//
// Options: --n 10000  --runs 3  --label name  --headed
// Writes perf/<label>.json and prints medians across runs.

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { chromium } from '@playwright/test'

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? def : process.argv[i + 1]
}
const N = Number(arg('n', 10000))
const RUNS = Number(arg('runs', 3))
const LABEL = arg('label', 'latest')
const HEADED = process.argv.includes('--headed')
const PORT = 4180
const BASE = `http://127.0.0.1:${PORT}`
const SCROLL_STEP = 300 // px per frame while scrolling top to bottom (~18,000 px/s at 60 Hz)
const APPENDS = 20

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] }
const round = (x, d = 1) => Math.round(x * 10 ** d) / 10 ** d

async function startPreview() {
  const proc = spawn('npx', ['vite', 'preview', '--outDir', 'dist-perf', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { stdio: 'pipe' })
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(BASE)).ok) return proc } catch {}
    await new Promise((r) => setTimeout(r, 100))
  }
  proc.kill()
  throw new Error('vite preview did not start; run `npm run build:perf` first')
}

// In-page helpers, injected before any app code runs.
function pageHelpers() {
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()))
  // After the next paint: a rAF callback runs before paint, a task queued from it runs after.
  const afterPaint = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))
  const has = (text) => document.evaluate(`//*[contains(@class,'bubble') and contains(text(), ${JSON.stringify(text)})]`, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue
  const until = async (fn, max = 600) => { for (let i = 0; i < max; i++) { if (fn()) return; await frame() } throw new Error(`gave up after ${max} frames`) }
  const thread = () => document.querySelector('.thread')
  window.__perf = { frame, afterPaint, has, until, thread }
}

async function run(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  await ctx.addInitScript(() => {
    localStorage.setItem('pb-agreed', '1')
    localStorage.setItem('pb-ui', JSON.stringify({ state: { inspectorOpen: false }, version: 1 }))
  })
  await ctx.addInitScript(pageHelpers)
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Performance.enable')
  const out = {}

  // 1. Cold load straight into a 10k thread: navigation start to the last message painted.
  await page.goto(`${BASE}/?seed=${N}#/chat`, { waitUntil: 'commit' })
  out.coldLoadMs = await page.evaluate(async (last) => {
    await new Promise((r) => (window.__perf ? r() : addEventListener('DOMContentLoaded', r)))
    await __perf.until(() => __perf.has(last), 6000)
    await __perf.afterPaint()
    return performance.now()
  }, `#${N - 1}`)

  // 2. Warm render: an open, empty chat receives N messages in one store update.
  await page.goto(`${BASE}/?seed=0#/chat`)
  await page.waitForSelector('.thread')
  await page.waitForTimeout(300)
  out.renderMs = await page.evaluate(async ({ n, last }) => {
    const t0 = performance.now()
    await __passersbyPerf.seed(n)
    await __perf.until(() => __perf.has(last), 6000)
    await __perf.afterPaint()
    return performance.now() - t0
  }, { n: N, last: `#${N - 1}` })
  await page.waitForTimeout(1000)

  // 3. DOM size and heap, after a forced GC.
  await cdp.send('HeapProfiler.collectGarbage')
  const metrics = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
  out.domElements = await page.evaluate(() => document.getElementsByTagName('*').length)
  out.domNodes = metrics.Nodes
  out.heapMB = metrics.JSHeapUsedSize / 2 ** 20

  // 4. Scroll the whole thread top to bottom, one step per frame, timing every frame.
  const scroll = await page.evaluate(async (step) => {
    const el = __perf.thread()
    el.style.scrollBehavior = 'auto'
    el.scrollTop = 0
    for (let i = 0; i < 30; i++) await __perf.frame()
    const deltas = []
    let last = performance.now()
    let atBottom = 0
    for (let i = 0; i < 20000 && atBottom < 3; i++) {
      el.scrollTop += step
      await __perf.frame()
      const now = performance.now()
      deltas.push(now - last)
      last = now
      atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 2 ? atBottom + 1 : 0
    }
    return { deltas, height: el.scrollHeight }
  }, SCROLL_STEP)
  const budget = 1000 / 60
  out.scrollFrames = scroll.deltas.length
  out.scrollHeightPx = scroll.height
  out.frameP50Ms = median(scroll.deltas)
  out.frameP95Ms = pct(scroll.deltas, 95)
  out.frameMaxMs = Math.max(...scroll.deltas)
  out.droppedFrames = scroll.deltas.reduce((s, d) => s + Math.max(0, Math.round(d / budget) - 1), 0)
  out.droppedPct = (100 * out.droppedFrames) / (out.droppedFrames + scroll.deltas.length)

  // 5. Append one message at the bottom: store update to the message painted.
  await page.waitForTimeout(500)
  const append = await page.evaluate(async (k) => {
    const times = []
    for (let i = 0; i < k; i++) {
      const text = `append probe ${i}`
      await __perf.afterPaint()
      const t0 = performance.now()
      __passersbyPerf.receive(text)
      await __perf.until(() => __perf.has(text))
      await __perf.afterPaint()
      times.push(performance.now() - t0)
      await new Promise((r) => setTimeout(r, 50))
    }
    await new Promise((r) => setTimeout(r, 600))
    const el = __perf.thread()
    const stuck = el.scrollHeight - el.scrollTop - el.clientHeight < 4
    return { times, stuck }
  }, APPENDS)
  out.appendP50Ms = median(append.times)
  out.appendMaxMs = Math.max(...append.times)
  out.sticksAtBottom = append.stuck

  // 6. Scrolled up, a new message must not pull the view down.
  out.staysWhenScrolledUp = await page.evaluate(async () => {
    const el = __perf.thread()
    el.scrollTop = el.scrollHeight - el.clientHeight - 3000
    await new Promise((r) => setTimeout(r, 300))
    const before = el.scrollTop
    __passersbyPerf.receive('while you were reading')
    await new Promise((r) => setTimeout(r, 600))
    return Math.abs(el.scrollTop - before) < 2
  })

  // 7. Log lines and lobby counts must not touch the thread's DOM.
  out.threadMutationsFromLogAndLobby = await page.evaluate(async () => {
    const el = __perf.thread()
    let n = 0
    const mo = new MutationObserver((records) => { n += records.length })
    mo.observe(el, { subtree: true, childList: true, characterData: true, attributes: true })
    for (let i = 0; i < 100; i++) { __passersbyPerf.log(`line ${i}`); __passersbyPerf.lobby(i, i) }
    for (let i = 0; i < 5; i++) await __perf.afterPaint()
    mo.disconnect()
    return n
  })

  await ctx.close()
  return out
}

const preview = await startPreview()
const browser = await chromium.launch({ headless: !HEADED })
const runs = []
try {
  for (let i = 0; i < RUNS; i++) {
    const r = await run(browser)
    runs.push(r)
    console.error(`run ${i + 1}/${RUNS}`, JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v]))))
  }
} finally {
  await browser.close()
  preview.kill()
}

const keys = Object.keys(runs[0])
const summary = Object.fromEntries(keys.map((k) => {
  const vs = runs.map((r) => r[k])
  return [k, typeof vs[0] === 'number' ? round(median(vs)) : vs.every(Boolean) ? true : vs.some(Boolean) ? 'mixed' : false]
}))
const machine = `${os.cpus()[0].model}, ${Math.round(os.totalmem() / 2 ** 30)} GB, ${os.platform()} ${os.release()}, Chromium ${browser.version()} headless${HEADED ? '=false' : ''}`
const result = { label: LABEL, n: N, runs: RUNS, machine, date: new Date().toISOString(), summary, raw: runs }
mkdirSync('perf', { recursive: true })
writeFileSync(`perf/${LABEL}.json`, JSON.stringify(result, null, 2) + '\n')
console.log(`\n${LABEL}: ${N} messages, median of ${RUNS} runs\n${machine}\n`)
console.table(summary)
