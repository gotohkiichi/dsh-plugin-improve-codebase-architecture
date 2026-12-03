import { writeFileSync } from 'node:fs'
import { renderReport } from '../lib/report.js'

const html = renderReport({
  title: 'Architecture review — src/api',
  scope: 'src/api',
  summary: 'Three routes each re-implement the same pagination and error mapping. Two of them survived the deletion test; the third is earning its place.',
  topRecommendation: 'Start with the pagination seam: it is the one three call sites already agree on.',
  candidates: [
    {
      id: 'pagination-seam',
      title: 'Pagination is re-implemented at three call sites',
      strength: 'Strong',
      files: ['src/api/routes/users.ts', 'src/api/routes/orders.ts', 'src/api/routes/invoices.ts'],
      problem: 'Every route builds its own cursor, clamps its own limit, and maps its own out-of-range error. The interface each caller must know is the whole pagination policy, three times over.',
      solution: 'One module that takes a query and a page request and returns either a page or a typed refusal. Callers stop knowing what a cursor is.',
      benefits: {
        locality: 'The clamping rule and the cursor encoding live in one file.',
        leverage: 'A change to page-size policy stops being a three-file change.',
        tests: 'The three per-route pagination tests collapse into one table test; the out-of-range case becomes testable without a request.',
      },
      diagram: {
        before: { label: 'Now', modules: [{ name: 'users', kind: 'shallow' }, { name: 'orders', kind: 'shallow' }, { name: 'invoices', kind: 'shallow' }] },
        after: { label: 'After', modules: [{ name: 'page', kind: 'deep' }] },
      },
    },
    {
      id: 'error-mapping',
      title: 'Error mapping is a switch that every handler repeats',
      strength: 'Worth exploring',
      files: ['src/api/errors.ts', 'src/api/routes/users.ts'],
      problem: 'The mapping from domain error to status code is written out in each handler, so the interface of every handler includes the whole status policy.',
      solution: 'A single mapping at the edge, so handlers throw domain errors and stop naming status codes.',
      benefits: {
        locality: 'Status policy in one place.',
        leverage: 'New domain errors stop requiring a sweep of handlers.',
        tests: 'One mapping test replaces per-handler assertions.',
      },
    },
    {
      id: 'rate-limit',
      title: 'The rate limiter is a thin wrapper around the bucket library',
      strength: 'Speculative',
      files: ['src/api/rate-limit.ts'],
      problem: 'The wrapper forwards every argument and adds nothing; callers still need to know the library.',
      solution: 'Either delete the wrapper or make it own the policy. Deleting is probably right.',
      benefits: { locality: 'One less file.', leverage: 'Small.', tests: 'None change.' },
    },
  ],
  generatedAt: '2026-12-03T14:05:09.000Z',
})

writeFileSync(new URL('./sample-report.html', import.meta.url), html, 'utf8')
console.log('bytes', html.length)
console.log('script tags', (html.match(/<script/gu) ?? []).length)
console.log('http urls', (html.match(/https?:\/\//gu) ?? []).length)
