import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseInput, reportFileName } from '../lib/index.js'
import { formatTimestamp, renderReport } from '../lib/report.js'

const sample = {
  title: 'Architecture review — src/api',
  scope: 'src/api',
  summary: 'Two controllers re-implement the same pagination contract, and the retry policy is copied at four call sites.',
  topRecommendation: 'Start with the pagination seam: it removes the most duplication for the least interface.',
  candidates: [
    {
      id: 'pagination-seam',
      title: 'Collapse three pagination helpers into one deep cursor module',
      strength: 'Strong',
      files: ['src/api/users.ts', 'src/api/orders.ts', 'src/api/invoices.ts'],
      problem: 'Each route re-derives the cursor, re-checks the sort key, and re-implements the same off-by-one guard.',
      solution: 'One module owns the cursor format, the sort-key check, and the end-of-list signal. Callers pass a page request and get a page back.',
      benefits: {
        locality: 'The off-by-one guard exists once.',
        leverage: 'Every new list endpoint gets correct pagination for free.',
        tests: 'Three table-driven tests replace nine route tests.',
      },
      diagram: {
        before: {
          label: 'Before',
          modules: [
            { name: 'users route', kind: 'shallow' },
            { name: 'orders route', kind: 'shallow' },
            { name: 'invoices route', kind: 'shallow' },
          ],
        },
        after: { label: 'After', modules: [{ name: 'cursor page', kind: 'deep' }, { name: 'routes', kind: 'shallow' }] },
      },
    },
    {
      id: 'retry-policy',
      title: 'Hide the retry policy behind one seam',
      strength: 'Worth exploring',
      files: ['src/http/client.ts', 'src/jobs/runner.ts'],
      problem: 'Backoff maths is duplicated and two call sites retry non-idempotent requests.',
      solution: 'A single retry module decides retryability from the request, and owns backoff and jitter.',
      benefits: {
        locality: 'Retryability is decided in one place.',
        leverage: 'A new client cannot get retries wrong.',
        tests: 'Fake timers replace real sleeps in two suites.',
      },
      diagram: { before: { label: 'Before', modules: [{ name: 'client', kind: 'shallow' }] }, after: { label: 'After', modules: [{ name: 'retry', kind: 'seam' }] } },
    },
    {
      id: 'config',
      title: 'Config reader that validates once',
      strength: 'Speculative',
      files: ['src/config/index.ts'],
      problem: 'Environment reads are scattered and each parses numbers its own way.',
      solution: 'One reader parses and validates at startup; the rest of the code sees typed values.',
      benefits: { locality: 'Parsing lives once.' },
    },
  ],
}

const html = renderReport({ ...sample, generatedAt: '2026-12-03T13:40:00.000Z' })

const checks = [
  ['doctype', html.startsWith('<!doctype html>')],
  ['no script tag', !/<script/i.test(html)],
  ['no http url', !/https?:\/\//i.test(html)],
  ['no protocol-relative url', !/["'(]\/\//.test(html)],
  ['three cards', (html.match(/class="card"/g) ?? []).length === 3],
  ['inline svg', /<svg class="diagram"/.test(html)],
  ['badges', /badge strong/.test(html) && /badge exploring/.test(html) && /badge speculative/.test(html)],
  ['recommendation', /Top recommendation/.test(html)],
  ['legend under the diagram', /<figcaption>Wide flat = shallow/.test(html)],
  ['timestamp is formatted, not raw ISO', /<span>2026-12-03 \d\d:\d\d<\/span>/.test(html) && !/\.000Z/.test(html)],
  ['diagram ids are unique per card', (html.match(/id="dgm-pagination-seam-title"/g) ?? []).length === 1],
  ['file chips keep the full path in title', /title="src\/api\/users\.ts"/.test(html)],
]

let failed = 0
for (const [label, ok] of checks) {
  if (!ok) failed += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
}

// Escaping: a hostile title must not become markup.
const hostile = renderReport({
  title: '<img src=x onerror=alert(1)>',
  candidates: [{ title: '</style><script>alert(2)</script>', strength: 'Strong', problem: 'p', solution: 's' }],
})
const escaped = !/<img/.test(hostile) && !/<script>alert/.test(hostile) && /&lt;img/.test(hostile)
if (!escaped) failed += 1
console.log(`${escaped ? 'ok  ' : 'FAIL'} escaping`)

// Empty review must render the honest empty state, not an empty page.
const empty = renderReport({ title: 'Nothing', candidates: [] })
const emptyOk = /No candidate survived the deletion test/.test(empty)
if (!emptyOk) failed += 1
console.log(`${emptyOk ? 'ok  ' : 'FAIL'} empty state`)

// Over the candidate cap the report must say so rather than silently truncate.
const many = renderReport({
  title: 'Many',
  candidates: Array.from({ length: 25 }, (_, index) => ({
    title: `Candidate ${index + 1}`, strength: 'Strong', problem: 'p', solution: 's',
  })),
})
const manyOk = /Showing the first 20 of 25 candidates/.test(many) && (many.match(/class="card"/g) ?? []).length === 20
if (!manyOk) failed += 1
console.log(`${manyOk ? 'ok  ' : 'FAIL'} candidate cap is disclosed`)

// A CJK module name must be clipped by rendered width, not character count: a
// wide glyph is two narrow ones, so 11 Chinese characters must not be treated
// as 11 of the 20 units a deep box can hold.
const cjk = renderReport({
  title: '架构评审',
  candidates: [{
    title: '合并三个分页辅助函数',
    strength: 'Strong',
    problem: 'p',
    solution: 's',
    diagram: {
      before: { label: '之前', modules: [{ name: '用户列表路由控制器模块', kind: 'deep' }] },
      after: { label: '之后', modules: [{ name: '游标分页', kind: 'deep' }] },
    },
  }],
})
const cjkName = /<text class="d-name"[^>]*>([^<]*)<\/text>/.exec(cjk)?.[1] ?? ''
const cjkWidth = [...cjkName].reduce((total, character) => total + (/[\u4e00-\u9fff]/u.test(character) ? 2 : 1), 0)
const cjkOk = /lang="zh"/.test(cjk) && cjkName.endsWith('…') && cjkWidth <= 20
if (!cjkOk) failed += 1
console.log(`${cjkOk ? 'ok  ' : 'FAIL'} CJK labels are clipped by width (${cjkWidth} units: ${cjkName})`)

// An unknown strength keeps its own wording instead of being relabelled.
const odd = renderReport({ title: 'Odd', candidates: [{ title: 't', strength: 'Load-bearing', problem: 'p', solution: 's' }] })
const oddOk = /Load-bearing/.test(odd)
if (!oddOk) failed += 1
console.log(`${oddOk ? 'ok  ' : 'FAIL'} unknown strength is not silently rewritten`)

// Argument parsing.
const parses = [
  ['', { action: 'start', scope: undefined, noReport: false }],
  ['src/api', { action: 'start', scope: 'src/api', noReport: false }],
  ['src/api --no-report', { action: 'start', scope: 'src/api', noReport: true }],
  ['--no-report', { action: 'start', scope: undefined, noReport: true }],
  ['off', { action: 'off' }],
  ['  off  ', { action: 'off' }],
  ['--off', { action: 'invalid', token: '--off' }],
  ['src/api --no-reports', { action: 'invalid', token: '--no-reports' }],
]
for (const [input, expected] of parses) {
  const actual = parseInput(input)
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failed += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} parse ${JSON.stringify(input)} -> ${JSON.stringify(actual)}`)
}

const name = reportFileName(new Date(2026, 11, 3, 13, 5, 9))
const nameOk = name === 'architecture-review-20261203-130509.html'
if (!nameOk) failed += 1
console.log(`${nameOk ? 'ok  ' : 'FAIL'} file name ${name}`)

const stampOk = formatTimestamp('2026-12-03T13:40:00.000Z') === '2026-12-03 21:40'
if (!stampOk) failed += 1
console.log(`${stampOk ? 'ok  ' : 'FAIL'} timestamp ${formatTimestamp('2026-12-03T13:40:00.000Z')}`)

const out = join(mkdtempSync(join(tmpdir(), 'archreview-')), 'preview.html')
writeFileSync(out, html, 'utf8')
console.log(`preview: ${out}`)
console.log(failed === 0 ? 'ALL PASS' : `${failed} FAILED`)
process.exit(failed === 0 ? 0 : 1)
