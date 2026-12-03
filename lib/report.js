/**
 * Renders one architecture review as a single self-contained HTML document.
 *
 * Everything is inlined: the stylesheet, and every diagram as an inline <svg>.
 * There is no <script>, no CDN, no external font, and no remote image, so the
 * report renders identically offline and survives being mailed around.
 */

const MAX_CANDIDATES = 20
const MAX_FILES = 20
const MAX_MODULES = 6

const STRENGTHS = {
  strong: { label: 'Strong', className: 'strong' },
  'worth exploring': { label: 'Worth exploring', className: 'exploring' },
  speculative: { label: 'Speculative', className: 'speculative' },
}

const BOX = { shallow: { w: 280, h: 26 }, deep: { w: 150, h: 70 }, seam: { w: 150, h: 70 } }
const COLUMN_WIDTH = 280
const COLUMN_LEFT = 10
const COLUMN_RIGHT = 330
const DIVIDER = (COLUMN_LEFT + COLUMN_WIDTH + COLUMN_RIGHT) / 2
const BOX_GAP = 10
const DIAGRAM_TOP = 32

/** Rough advance width of one ASCII glyph at the label size, in user units. */
const GLYPH_WIDTH = 6.4

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/**
 * Escape text for both element content and attribute values.
 *
 * @param {unknown} value - anything stringifiable.
 * @returns {string} the escaped text.
 */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ESCAPES[character])
}

/**
 * Report whether a string contains a character that renders at double width.
 *
 * @param {string} character - one character.
 * @returns {boolean} true for CJK ideographs, kana, hangul, and fullwidth forms.
 */
function isWide(character) {
  return /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/u.test(character)
}

/**
 * Measure a string in "narrow glyph" units, counting wide characters twice.
 *
 * @param {string} text - the text to measure.
 * @returns {number} the width in narrow-glyph units.
 */
function units(text) {
  let total = 0
  for (const character of text) total += isWide(character) ? 2 : 1
  return total
}

/**
 * Clip a string to a budget measured in narrow-glyph units, appending an
 * ellipsis when it was cut.
 *
 * Character counting is not enough: a CJK glyph is twice as wide as a Latin
 * one, so a 22-character Chinese module name overflows a box that holds 22
 * Latin characters comfortably.
 *
 * @param {unknown} value - the text to clip.
 * @param {number} limit - maximum width in narrow-glyph units.
 * @returns {string} the clipped text.
 */
function clipUnits(value, limit) {
  const text = String(value ?? '').trim()
  if (units(text) <= limit) return text
  let out = ''
  let used = 0
  for (const character of text) {
    const width = isWide(character) ? 2 : 1
    if (used + width > limit - 1) break
    out += character
    used += width
  }
  return `${out}…`
}

/**
 * Normalize a strength value to its badge descriptor.
 *
 * An unrecognised strength keeps its own wording rather than being silently
 * relabelled "Worth exploring", which would misstate a real finding.
 *
 * @param {unknown} strength - the strength as written in the candidate.
 * @returns {{ label: string, className: string }} the badge text and class.
 */
function badge(strength) {
  const raw = String(strength ?? '').trim()
  const known = STRENGTHS[raw.toLowerCase()]
  if (known) return known
  return { label: raw || 'Unrated', className: 'speculative' }
}

/**
 * Turn a candidate id into a fragment-safe anchor.
 *
 * @param {unknown} value - the candidate id.
 * @param {number} index - its position, used as a fallback.
 * @returns {string} a slug that is safe inside an `id` attribute.
 */
function slug(value, index) {
  const text = String(value ?? '').trim().toLowerCase()
  const cleaned = text.replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/^-+|-+$/g, '')
  return cleaned || `candidate-${index + 1}`
}

/**
 * Render one module list (a before or after column) as SVG groups.
 *
 * @param {{ label?: string, modules?: unknown[] }} side - one side of the comparison.
 * @param {number} columnX - left edge of the column.
 * @param {number} top - y of the first box.
 * @returns {{ markup: string, height: number, names: string[] }} groups, vertical extent, and the labels drawn.
 */
function renderSide(side, columnX, top) {
  const all = Array.isArray(side?.modules) ? side.modules : []
  const modules = all.slice(0, MAX_MODULES)
  const label = clipUnits(side?.label ?? '', 36)
  let cursor = top
  const parts = []
  const names = []

  if (label) {
    parts.push(
      `<text class="d-col-label" x="${columnX}" y="${DIAGRAM_TOP - 14}">${escapeHtml(label)}</text>`,
    )
  }

  for (const module of modules) {
    const kind = module?.kind === 'deep' || module?.kind === 'seam' ? module.kind : 'shallow'
    const box = BOX[kind]
    const x = columnX + (COLUMN_WIDTH - box.w) / 2
    const raw = String(module?.name ?? '').trim()
    const name = clipUnits(raw, Math.floor((box.w - 16) / GLYPH_WIDTH))
    const textY = cursor + box.h / 2 + 4
    const estimated = units(name) * GLYPH_WIDTH
    const fit = estimated > box.w - 16 ? ` textLength="${box.w - 16}" lengthAdjust="spacingAndGlyphs"` : ''
    names.push(name)
    parts.push(
      `<g class="d-box d-${kind}">`
      + `<rect x="${x}" y="${cursor}" width="${box.w}" height="${box.h}" rx="6" />`
      + `<text class="d-name" x="${columnX + COLUMN_WIDTH / 2}" y="${textY}"${fit}>${escapeHtml(name)}</text>`
      + '</g>',
    )
    cursor += box.h + BOX_GAP
  }

  if (all.length > modules.length) {
    parts.push(
      `<text class="d-more" x="${columnX + COLUMN_WIDTH / 2}" y="${cursor + 10}">+${all.length - modules.length} more</text>`,
    )
    cursor += 20
  }

  return { markup: parts.join(''), height: cursor - top, names }
}

/**
 * Render a before/after comparison as an inline SVG.
 *
 * A shallow module is drawn wide and flat, a deep module narrow and tall, and a
 * seam dashed — the shape carries the argument before any label is read.
 *
 * @param {{ before?: unknown, after?: unknown }} diagram - the two sides.
 * @param {string} [anchor] - unique suffix for this diagram's element ids.
 * @returns {string} an `<svg>` element, or an empty string when there is nothing to draw.
 */
export function diagramToSvg(diagram, anchor = 'diagram') {
  const before = diagram?.before
  const after = diagram?.after
  const hasModules = (side) => Array.isArray(side?.modules) && side.modules.length > 0
  if (!hasModules(before) && !hasModules(after)) return ''

  const left = renderSide(before, COLUMN_LEFT, DIAGRAM_TOP)
  const right = renderSide(after, COLUMN_RIGHT, DIAGRAM_TOP)
  const height = Math.max(left.height, right.height, 80) + DIAGRAM_TOP + 12
  const id = `dgm-${anchor}`
  const describe = (side, rendered) => {
    const label = clipUnits(side?.label ?? '', 36)
    const listed = rendered.names.join(', ')
    if (!listed) return ''
    return `${label ? `${label}: ` : ''}${listed}`
  }
  const title = 'Before and after module shape'
  const desc = [describe(before, left), describe(after, right)].filter(Boolean).join('. ')

  return `<svg class="diagram" viewBox="0 0 640 ${height}" role="img" aria-labelledby="${id}-title ${id}-desc">`
    + `<title id="${id}-title">${escapeHtml(title)}</title>`
    + `<desc id="${id}-desc">${escapeHtml(desc)}</desc>`
    + `<line class="d-divider" x1="${DIVIDER}" y1="${DIAGRAM_TOP - 22}" x2="${DIVIDER}" y2="${height - 12}" />`
    + left.markup
    + right.markup
    + '</svg>'
}

/**
 * Render one candidate card.
 *
 * @param {Record<string, unknown>} candidate - one candidate from the tool arguments.
 * @param {number} index - its position, used for the visible ordinal.
 * @returns {string} the card markup.
 */
function renderCandidate(candidate, index) {
  const { label, className } = badge(candidate?.strength)
  const allFiles = Array.isArray(candidate?.files) ? candidate.files : []
  const files = allFiles.slice(0, MAX_FILES)
  const benefits = candidate?.benefits ?? {}
  const anchor = slug(candidate?.id, index)
  const diagram = diagramToSvg(candidate?.diagram, anchor)

  const fileList = files.length === 0
    ? ''
    : `<ul class="files">${files
      .map((file) => `<li><code title="${escapeHtml(file)}">${escapeHtml(clipUnits(file, 120))}</code></li>`)
      .join('')}${allFiles.length > files.length
      ? `<li class="more">+${allFiles.length - files.length} more</li>`
      : ''}</ul>`

  const benefitRows = [
    ['Locality', benefits.locality],
    ['Leverage', benefits.leverage],
    ['Tests', benefits.tests],
  ]
    .filter(([, text]) => typeof text === 'string' && text.trim().length > 0)
    .map(([heading, text]) => `<div class="benefit"><h4>${heading}</h4><p>${escapeHtml(text)}</p></div>`)
    .join('')

  return `<section class="card" id="candidate-${anchor}">
  <header class="card-head">
    <span class="ordinal">${index + 1}</span>
    <h2>${escapeHtml(candidate?.title ?? 'Untitled candidate')}</h2>
    <span class="badge ${className}">${escapeHtml(label)}</span>
  </header>
  ${fileList}
  <h3>Problem</h3>
  <p>${escapeHtml(candidate?.problem ?? '')}</p>
  <h3>Solution</h3>
  <p>${escapeHtml(candidate?.solution ?? '')}</p>
  ${benefitRows ? `<div class="benefits">${benefitRows}</div>` : ''}
  ${diagram
    ? `<figure class="figure">${diagram}<figcaption>Wide flat = shallow · Tall = deep · Dashed = seam</figcaption></figure>`
    : ''}
</section>`
}

/**
 * Render an ISO timestamp the way the file name stamps it: local time, minute
 * resolution, no milliseconds.
 *
 * @param {unknown} value - an ISO-8601 string.
 * @returns {string} the display form, or the input when it does not parse.
 */
export function formatTimestamp(value) {
  const date = new Date(String(value ?? ''))
  if (Number.isNaN(date.getTime())) return String(value ?? '')
  const pad = (part) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + ` ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * Guess the document language from its own text.
 *
 * @param {string} sample - title, scope, and summary concatenated.
 * @returns {string} a BCP-47 primary subtag.
 */
function detectLang(sample) {
  if (/[\u3040-\u30ff]/u.test(sample)) return 'ja'
  if (/[\uac00-\ud7a3]/u.test(sample)) return 'ko'
  if (/[\u4e00-\u9fff]/u.test(sample)) return 'zh'
  return 'en'
}

/**
 * Render the whole report.
 *
 * @param {{
 *   title?: string,
 *   scope?: string,
 *   summary?: string,
 *   topRecommendation?: string,
 *   generatedAt?: string,
 *   candidates?: unknown[],
 * }} data - the validated tool arguments.
 * @returns {string} a complete HTML document.
 */
export function renderReport(data) {
  const allCandidates = Array.isArray(data?.candidates) ? data.candidates : []
  const candidates = allCandidates.slice(0, MAX_CANDIDATES)
  const generatedAt = data?.generatedAt ?? new Date().toISOString()
  const title = data?.title ?? 'Architecture review'
  const scope = typeof data?.scope === 'string' && data.scope.trim() ? data.scope.trim() : 'whole repository'
  const summary = typeof data?.summary === 'string' ? data.summary.trim() : ''
  const recommendation = typeof data?.topRecommendation === 'string' ? data.topRecommendation.trim() : ''
  const lang = detectLang(`${title} ${scope} ${summary}`)

  const cards = candidates.map(renderCandidate).join('\n')
  const overflow = allCandidates.length > candidates.length
    ? `<p class="overflow">Showing the first ${candidates.length} of ${allCandidates.length} candidates.</p>`
    : ''
  const body = cards || '<p class="empty">No candidate survived the deletion test. That is a real result — nothing here is worth deepening right now. Try a narrower path, or a subtree that has churned recently.</p>'

  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root {
  color-scheme: light dark;
  --bg: #fbfbfa;
  --surface: #ffffff;
  --ink: #1b1b19;
  --muted: #6b6b66;
  --line: #e2e2dd;
  --accent: #3f6f5f;
  --accent-soft: #eaf2ee;
  --leak: #b0483f;
  --strong: #2f6b4f;
  --strong-soft: #e6f2ea;
  --exploring: #8a6420;
  --exploring-soft: #f8efdc;
  --speculative: #5b5b57;
  --speculative-soft: #eeeeea;
  --mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #161615;
    --surface: #1e1e1c;
    --ink: #ecece7;
    --muted: #a0a09a;
    --line: #33332f;
    --accent: #7fb59f;
    --accent-soft: #22322c;
    --leak: #e0837a;
    --strong: #8ecfa8;
    --strong-soft: #1d2f26;
    --exploring: #e0bb78;
    --exploring-soft: #302818;
    --speculative: #b9b9b2;
    --speculative-soft: #2a2a27;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 48px 24px 96px;
  background: var(--bg);
  color: var(--ink);
  font: 16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
}
main { max-width: 960px; margin: 0 auto; }
.masthead { border-bottom: 2px solid var(--ink); padding-bottom: 20px; margin-bottom: 32px; }
.eyebrow {
  font-size: 11px; letter-spacing: .14em; text-transform: uppercase;
  color: var(--muted); margin: 0 0 10px;
}
h1 { font-size: 34px; line-height: 1.15; margin: 0 0 12px; letter-spacing: -.02em; }
.meta { display: flex; flex-wrap: wrap; gap: 8px 20px; font-size: 13px; color: var(--muted); margin: 0; }
.meta code { font-family: var(--mono); font-size: 12px; }
.lede { font-size: 17px; color: var(--ink); margin: 20px 0 0; }
.recommendation {
  margin: 28px 0 0; padding: 16px 20px;
  background: var(--accent-soft); border-left: 3px solid var(--accent); border-radius: 0 8px 8px 0;
}
.recommendation h2 {
  font-size: 11px; letter-spacing: .14em; text-transform: uppercase;
  color: var(--accent); margin: 0 0 6px;
}
.recommendation p { margin: 0; }
.card {
  background: var(--surface); border: 1px solid var(--line); border-radius: 12px;
  padding: 24px 26px 26px; margin: 0 0 22px;
}
.card-head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; margin-bottom: 4px; }
.ordinal {
  font-family: var(--mono); font-size: 12px; color: var(--muted);
  border: 1px solid var(--line); border-radius: 999px; padding: 1px 8px;
}
.card h2 { font-size: 20px; margin: 0; letter-spacing: -.01em; flex: 1 1 auto; }
.badge {
  font-size: 11px; letter-spacing: .08em; text-transform: uppercase;
  border-radius: 999px; padding: 3px 10px; white-space: nowrap; font-weight: 600;
}
.badge.strong { color: var(--strong); background: var(--strong-soft); }
.badge.exploring { color: var(--exploring); background: var(--exploring-soft); }
.badge.speculative { color: var(--speculative); background: var(--speculative-soft); }
h3 {
  font-size: 11px; letter-spacing: .14em; text-transform: uppercase;
  color: var(--muted); margin: 22px 0 6px;
}
.card p { margin: 0; }
.files { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.files code {
  font-family: var(--mono); font-size: 12px; color: var(--ink);
  background: var(--bg); border: 1px solid var(--line); border-radius: 5px; padding: 2px 7px;
}
.files .more { font-size: 12px; color: var(--muted); padding: 2px 4px; }
.benefits {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 16px; margin: 22px 0 0; padding-top: 18px; border-top: 1px solid var(--line);
}
.benefit h4 {
  font-size: 10px; letter-spacing: .14em; text-transform: uppercase;
  color: var(--muted); margin: 0 0 4px;
}
.benefit p { font-size: 14px; }
.figure { margin: 22px 0 0; padding: 0; overflow-x: auto; }
.diagram { width: 100%; min-width: 560px; height: auto; display: block; }
.figure figcaption {
  margin-top: 8px; font-size: 11px; letter-spacing: .06em;
  text-transform: uppercase; color: var(--muted);
}
.diagram .d-divider { stroke: var(--line); stroke-width: 1; }
.diagram .d-col-label {
  font-size: 11px; letter-spacing: .14em; text-transform: uppercase; fill: var(--muted);
}
.diagram .d-name { font-size: 12px; fill: var(--ink); text-anchor: middle; }
.diagram .d-more { font-size: 11px; fill: var(--muted); text-anchor: middle; }
.diagram .d-box rect { fill: var(--bg); stroke: var(--muted); stroke-width: 1.25; }
.diagram .d-shallow rect { stroke: var(--leak); }
.diagram .d-deep rect { fill: var(--accent-soft); stroke: var(--accent); stroke-width: 1.75; }
.diagram .d-seam rect { stroke: var(--accent); stroke-dasharray: 5 4; }
.empty, .overflow { color: var(--muted); }
.empty { font-style: italic; }
.overflow { font-size: 13px; margin: 0 0 18px; }
footer {
  margin-top: 40px; padding-top: 18px; border-top: 1px solid var(--line);
  font-size: 12px; color: var(--muted);
}
@media print {
  @page { margin: 16mm; }
  * { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  body { padding: 0; background: #fff; }
  .card { break-inside: avoid; }
}
</style>
</head>
<body>
<main>
  <header class="masthead">
    <p class="eyebrow">Architecture review</p>
    <h1>${escapeHtml(title)}</h1>
    <p class="meta">
      <span>Scope <code>${escapeHtml(scope)}</code></span>
      <span>${allCandidates.length} candidate${allCandidates.length === 1 ? '' : 's'}</span>
      <span>${escapeHtml(formatTimestamp(generatedAt))}</span>
    </p>
    ${summary ? `<p class="lede">${escapeHtml(summary)}</p>` : ''}
  </header>
  ${recommendation
    ? `<div class="recommendation"><h2>Top recommendation</h2><p>${escapeHtml(recommendation)}</p></div>`
    : ''}
  ${overflow}
  <div class="cards">
${body}
  </div>
  <footer>
    Generated by dsh-plugin-improve-codebase-architecture. Methodology adapted from Matt Pocock's
    improve-codebase-architecture skill (MIT, © 2026 Matt Pocock).
  </footer>
</main>
</body>
</html>
`
}
