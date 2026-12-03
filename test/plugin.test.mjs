import { mkdirSync, mkdtempSync, readFileSync, statSync as statSyncRaw, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, isAbsolute } from 'node:path'

import { apply, inject, name } from '../lib/index.js'

/**
 * A stub Cordis context that records registrations and stands in for the six
 * services the plugin touches. The plugin has no imports of its own, so the real
 * module runs here unmodified; only the host services are simulated.
 */
function makeContext(cwd) {
  const recorded = { sections: [], commands: [], tools: [], planModeSets: [] }
  const ctx = {
    systemPrompt: {
      section: (definition) => recorded.sections.push(definition),
      getSectionOrder: () => 500,
    },
    commands: { register: (definition) => recorded.commands.push(definition) },
    tools: { register: (definition, options) => recorded.tools.push({ definition, options }) },
    get: (service) => (service === 'planMode'
      ? { set: (_agent, value) => { recorded.planModeSets.push(value); return 'queued' } }
      : undefined),
    workingDirectory: { ensure: async () => cwd },
    fs: {
      resolve: async (path, options) => ({ path: isAbsolute(path) ? path : join(options?.cwd ?? cwd, path) }),
      processPath: (target) => target.path,
      stat: async (target) => {
        if (!statSync(target.path)) throw new Error(`ENOENT: ${target.path}`)
        return { kind: 'directory', isDirectory: () => true }
      },
      writeText: async (target, content, intent, signal) => {
        signal?.throwIfAborted?.()
        mkdirSync(join(target.path, '..'), { recursive: true })
        if (intent?.kind === 'createIfAbsent' && existsSync(target.path)) {
          throw new Error(`exists: ${target.path}`)
        }
        writeFileSync(target.path, content, 'utf8')
        return { operation: 'create' }
      },
    },
  }
  return { ctx, recorded }
}

function existsSync(path) {
  try {
    readFileSync(path)
    return true
  } catch {
    return false
  }
}

function statSync(path) {
  try {
    return statSyncRaw(path)
  } catch {
    return null
  }
}

const cwd = mkdtempSync(join(tmpdir(), 'archreview-e2e-'))
mkdirSync(join(cwd, 'src', 'api'), { recursive: true })
const { ctx, recorded } = makeContext(cwd)

let failed = 0
const check = (label, ok) => {
  if (!ok) failed += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
}

apply(ctx)

check('plugin name', name === 'improve-codebase-architecture')
check('inject covers every service it reads', ['commands', 'planMode', 'systemPrompt', 'tools', 'fs', 'workingDirectory'].every((service) => inject.includes(service)))
check('one command registered', recorded.commands.length === 1)
check('two tools registered', recorded.tools.length === 2)
check('one prompt section registered', recorded.sections.length === 1)

const command = recorded.commands[0]
const section = recorded.sections[0]
const reportTool = recorded.tools.find(({ definition }) => definition.name === 'render_architecture_report')
const deepenTool = recorded.tools.find(({ definition }) => definition.name === 'begin_architecture_deepening')

check('command name', command.name === 'improve-codebase-architecture')
check('command declares an input hint so arguments survive the client', Boolean(command.input?.hint))
check('tool names', Boolean(reportTool) && Boolean(deepenTool))
check('tools declare output.schema and output.render', recorded.tools.every(({ definition }) => definition.output?.schema && typeof definition.output.render === 'function'))

// --- No review running: the section is empty and both tools are invisible.
const steered = []
const agent = { session: { id: 'session-1' }, steer: (message) => steered.push(message) }
check('section empty when idle', section.text({ agent }) === '')
check('report tool hidden when idle', (await reportTool.options.when({ agent })) === false)
check('deepen tool hidden when idle', (await deepenTool.options.when({ agent })) === false)

// --- Bad input is rejected before any exploration starts.
const badFlag = await command.handler({ agent, rawInput: '--off' })
check('unknown flag is an error', badFlag.kind === 'error')
check('unknown flag names the option', badFlag.text.includes('--off'))
check('unknown flag starts nothing', steered.length === 0 && section.text({ agent }) === '')

const badPath = await command.handler({ agent, rawInput: 'src/nope' })
check('missing directory is an error', badPath.kind === 'error')
check('missing directory is named', badPath.text.includes('src/nope'))
check('missing directory starts nothing', steered.length === 0)

// --- Start a review scoped to a path.
const started = await command.handler({ agent, rawInput: 'src/api' })
check('command returns success', started.kind === 'success')
check('command reports the report directory', started.text.includes('docs/architecture-reviews/'))
check('command steered the agent once', steered.length === 1)
check('steered message is a notice, not a fake user bubble', steered[0].source?.form === 'notice' && steered[0].source?.kind === 'improve-codebase-architecture')

const explore = section.text({ agent })
check('explore section is injected', explore.includes('deepening opportunities'))
check('explore section carries the scope', explore.includes('src/api'))
check('explore section forbids editing code', explore.includes('read-only on the codebase'))
check('explore section names the render tool', explore.includes('render_architecture_report'))
check('explore section forbids component/service/API/boundary', explore.includes('Do NOT use: component, service, API, boundary'))
check('explore section numbers its final steps without gaps', explore.includes('4. When the user answers, call'))
check('explore section handles the empty case', explore.includes('do not call `ask_user_question` with no options'))
check('report tool visible while exploring', (await reportTool.options.when({ agent })) === true)
check('deepen tool visible while exploring', (await deepenTool.options.when({ agent })) === true)

// --- The report tool actually writes a file.
const exec = { agent, signal: new AbortController().signal }
const args = {
  title: 'Architecture review — src/api',
  scope: 'src/api',
  topRecommendation: 'Start with pagination.',
  candidates: [{
    id: 'pagination',
    title: 'Collapse three pagination helpers',
    strength: 'Strong',
    files: ['src/api/users.ts'],
    problem: 'Each route re-derives the cursor.',
    solution: 'One module owns the cursor format.',
    benefits: { locality: 'Guard exists once.', leverage: 'New endpoints are correct.', tests: 'Three tests replace nine.' },
    diagram: { before: { label: 'Before', modules: [{ name: 'users', kind: 'shallow' }] }, after: { label: 'After', modules: [{ name: 'cursor page', kind: 'deep' }] } },
  }],
}
const written = await reportTool.definition.execute(args, exec)
check('report path is under docs/architecture-reviews', written.relativePath.startsWith('docs/architecture-reviews/architecture-review-'))
check('report path is absolute', written.path.startsWith(cwd))
check('candidate count returned', written.candidateCount === 1)

const html = readFileSync(written.path, 'utf8')
check('file exists on disk and is a full document', html.startsWith('<!doctype html>'))
check('file is self-contained', !/<script/i.test(html) && !/https?:\/\//i.test(html))
check('file carries the candidate', html.includes('Collapse three pagination helpers'))
check('file carries the inline diagram', html.includes('<svg class="diagram"'))
check('diagram has a title and desc for assistive tech', /<title id="dgm-[^"]+-title">/.test(html) && /<desc id="dgm-[^"]+-desc">/.test(html))

// A second call in the same second must be suffixed, not lost and not overwritten.
const second = await reportTool.definition.execute(args, exec)
check('second report in the same second is written under a new name', second.path !== written.path && second.relativePath.endsWith('-2.html'))
check('first report survived', readFileSync(written.path, 'utf8') === html)

// --- Pick a candidate: grilling phase, plan mode on, tool gating flips.
const deepened = await deepenTool.definition.execute({ candidateId: 'pagination', title: 'Collapse three pagination helpers' }, exec)
check('deepen returns ok', deepened.ok === true)
check('deepen asked for plan mode', deepened.planMode === 'queued')
check('plan mode was actually set on', recorded.planModeSets.includes(true))
check('report tool now hidden', (await reportTool.options.when({ agent })) === false)
check('deepen tool still visible', (await deepenTool.options.when({ agent })) === true)

const drill = section.text({ agent })
check('drill section replaced the explore section', drill.includes('grilling phase'))
check('drill section names the picked candidate', drill.includes('Collapse three pagination helpers'))
check('drill section keeps the vocabulary rule', drill.includes('Do NOT use: component, service, API, boundary'))
check('drill section ends in exit_plan_mode', drill.includes('exit_plan_mode'))

// --- off resets everything.
const off = await command.handler({ agent, rawInput: 'off' })
check('off returns success', off.kind === 'success')
check('off turned plan mode off', recorded.planModeSets.at(-1) === false)
check('section empty again', section.text({ agent }) === '')
check('tools hidden again', (await reportTool.options.when({ agent })) === false && (await deepenTool.options.when({ agent })) === false)

// --- off must not touch plan mode the plugin never turned on.
const agent3 = { session: { id: 'session-3' }, steer: () => {} }
const before = recorded.planModeSets.length
await command.handler({ agent: agent3, rawInput: '' })
await command.handler({ agent: agent3, rawInput: 'off' })
check('off leaves an untouched plan mode alone', recorded.planModeSets.length === before)

// --- --no-report must not write anything.
const agent2 = { session: { id: 'session-2' }, steer: () => {} }
await command.handler({ agent: agent2, rawInput: '--no-report' })
const quiet = section.text({ agent: agent2 })
check('--no-report forbids the render tool', quiet.includes('Do NOT call render_architecture_report'))
check('--no-report still asks the pick question', quiet.includes('ask_user_question'))
check('--no-report numbers its final steps 1..3', quiet.includes('3. When the user answers, call') && !quiet.includes('4. When the user answers'))

console.log(`\nreport written to: ${written.path}`)
console.log(failed === 0 ? 'ALL PASS' : `${failed} FAILED`)
process.exit(failed === 0 ? 0 : 1)
