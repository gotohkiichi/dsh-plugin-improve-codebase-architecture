import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { drillInstructions, exploreInstructions } from './instructions.js'
import { renderReport } from './report.js'

const COMMAND_NAME = 'improve-codebase-architecture'
const COMMAND_DESCRIPTION = 'Review the codebase for shallow modules worth deepening, then decide what to do'
const COMMAND_INPUT_HINT = '[path] [--no-report] | off'

/** Where reports land, as a repository-relative POSIX path for display. */
const REPORT_DIRECTORY = 'docs/architecture-reviews'

/** Tools this plugin owns; the section text refers to them by name. */
const REPORT_TOOL = 'render_architecture_report'
const DEEPEN_TOOL = 'begin_architecture_deepening'

/** The only option this command accepts. */
const FLAG_NO_REPORT = '--no-report'

/**
 * Live review state, keyed by session id.
 * A session leaves the map when the review is switched off.
 *
 * @type {Map<string, {
 *   phase: 'explore' | 'grilling',
 *   scope?: string,
 *   noReport: boolean,
 *   reportPath?: string,
 *   candidate?: { id: string, title: string },
 *   planModeEngaged: boolean,
 * }>}
 */
const reviews = new Map()

/**
 * Parse the command's raw input.
 *
 * A bare token is the scope path, `--no-report` turns the HTML report off, and
 * `off` cancels. Any other `--flag` is rejected rather than ignored: an
 * unrecognised flag means the user meant something the command cannot do, and
 * silently starting a whole-repository review would be the expensive way to
 * find out.
 *
 * @param {string} rawInput - everything the user typed after the command name.
 * @returns {{ action: 'start', scope?: string, noReport: boolean }
 *   | { action: 'off' }
 *   | { action: 'invalid', token: string }} the parsed intent.
 */
export function parseInput(rawInput) {
  const tokens = String(rawInput ?? '').trim().split(/\s+/).filter(Boolean)
  if (tokens.length === 1 && tokens[0] === 'off') return { action: 'off' }

  let scope
  let noReport = false
  for (const token of tokens) {
    if (token === FLAG_NO_REPORT) {
      noReport = true
      continue
    }
    if (token.startsWith('--')) return { action: 'invalid', token }
    if (scope === undefined) scope = token
  }
  return { action: 'start', scope, noReport }
}

/**
 * Build the report file name for a moment in time.
 *
 * Colons are illegal on Windows, so the stamp is `YYYYMMDD-HHmmss`.
 *
 * @param {Date} date - the generation time.
 * @returns {string} a file name inside the report directory.
 */
export function reportFileName(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `architecture-review-${stamp}.html`
}

const reportParameters = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string', description: 'Report title, for example "Architecture review — src/api".' },
    scope: { type: 'string', description: 'What was reviewed: a path, or "whole repository".' },
    summary: { type: 'string', description: 'Two or three sentences on what the review found overall.' },
    topRecommendation: {
      type: 'string',
      description: 'One sentence naming the candidate to do first and why. Omit when nothing survived.',
    },
    candidates: {
      type: 'array',
      description: 'Every deepening opportunity that survived the deletion test. Strongest first. Empty is valid.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string', description: 'Short kebab-case anchor, unique within the report.' },
          title: { type: 'string', description: 'The module and what becomes deep about it.' },
          strength: { type: 'string', enum: ['Strong', 'Worth exploring', 'Speculative'] },
          files: {
            type: 'array',
            description: 'Repository-relative files the change touches.',
            items: { type: 'string' },
          },
          problem: { type: 'string', description: 'The friction today, in terms of interface and leverage.' },
          solution: { type: 'string', description: 'The deepening, in plain language. No signatures, no types.' },
          benefits: {
            type: 'object',
            additionalProperties: false,
            properties: {
              locality: { type: 'string', description: 'What starts living in one place.' },
              leverage: { type: 'string', description: 'What the rest of the codebase gains.' },
              tests: { type: 'string', description: 'Which tests get simpler, and which become possible.' },
            },
          },
          diagram: {
            type: 'object',
            additionalProperties: false,
            description: 'Optional before/after shape. Omit when the shape is not the argument.',
            properties: {
              before: { type: 'object', additionalProperties: false, properties: { label: { type: 'string' }, modules: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { name: { type: 'string' }, kind: { type: 'string', enum: ['shallow', 'deep', 'seam'] } } } } } },
              after: { type: 'object', additionalProperties: false, properties: { label: { type: 'string' }, modules: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { name: { type: 'string' }, kind: { type: 'string', enum: ['shallow', 'deep', 'seam'] } } } } } },
            },
          },
        },
        required: ['title', 'strength', 'problem', 'solution'],
      },
    },
  },
  required: ['title', 'candidates'],
}

const deepenParameters = {
  type: 'object',
  additionalProperties: false,
  properties: {
    candidateId: { type: 'string', description: 'The id of the candidate the user picked, when it has one.' },
    title: { type: 'string', description: 'The candidate title exactly as the user saw it.' },
    notes: { type: 'string', description: 'Anything the user said when picking, carried into the grilling.' },
  },
  required: ['title'],
}

export const name = 'improve-codebase-architecture'

/**
 * Services this plugin reads. `fs` and `workingDirectory` are reached through
 * the command handler and the report tool, but they must be declared here:
 * Cordis resolves a service accessor at load time and throws without a
 * matching inject entry.
 */
export const inject = ['commands', 'planMode', 'systemPrompt', 'tools', 'fs', 'workingDirectory']

/**
 * Register the command, the prompt sections, and the two tools.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx - the plugin context.
 */
export function apply(ctx) {
  const planMode = () => ctx.get('planMode')
  const stateOf = (agent) => reviews.get(agent?.session?.id)

  /**
   * Resolve the scope argument against the workspace so a typo is caught before
   * the review starts, not after it has wandered through the wrong subtree.
   *
   * @param {object} agent - the agent the command runs for.
   * @param {string} scope - the path the user typed.
   * @param {AbortSignal | undefined} signal - the invocation signal.
   * @returns {Promise<boolean>} whether the path exists and is a directory.
   */
  async function scopeExists(agent, scope, signal) {
    try {
      const cwd = await ctx.workingDirectory.ensure(agent, signal)
      const target = await ctx.fs.resolve(scope, { cwd, signal })
      const stats = await ctx.fs.stat(target, signal)
      return stats?.isDirectory?.() ?? stats?.kind === 'directory' ?? true
    } catch {
      return false
    }
  }

  ctx.systemPrompt.section({
    name: 'improve-codebase-architecture:workflow',
    order: (ctx.systemPrompt.getSectionOrder?.('PLAN_POLICY') ?? 500) + 10,
    text: (context) => {
      const state = stateOf(context.agent)
      if (state === undefined) return ''
      if (state.phase === 'grilling') {
        return drillInstructions(state.candidate, { planMode: state.planModeEngaged })
      }
      return exploreInstructions({ scope: state.scope, noReport: state.noReport })
    },
  })

  ctx.commands.register({
    name: COMMAND_NAME,
    description: COMMAND_DESCRIPTION,
    input: { hint: COMMAND_INPUT_HINT },
    handler: async (invocation) => {
      const agent = invocation.agent
      const sessionId = agent.session.id
      const parsed = parseInput(invocation.rawInput)

      if (parsed.action === 'invalid') {
        return {
          kind: 'error',
          text: `Unknown option ${parsed.token}. Use ${COMMAND_INPUT_HINT}.`,
        }
      }

      if (parsed.action === 'off') {
        const previous = reviews.get(sessionId)
        reviews.delete(sessionId)
        // Only hand back plan mode if this plugin was the one that turned it on.
        if (previous?.planModeEngaged) {
          try {
            planMode()?.set(agent, false)
          } catch {
            // Plan mode may already be gone; nothing to undo.
          }
        }
        return {
          kind: 'success',
          text: previous ? 'Architecture review stopped.' : 'No architecture review was running.',
        }
      }

      if (parsed.scope !== undefined && !(await scopeExists(agent, parsed.scope, invocation.signal))) {
        return { kind: 'error', text: `No such directory: ${parsed.scope}.` }
      }

      const previous = reviews.get(sessionId)
      reviews.set(sessionId, {
        phase: 'explore',
        scope: parsed.scope,
        noReport: parsed.noReport,
        planModeEngaged: false,
      })

      agent.steer({
        id: randomUUID(),
        role: 'user',
        content: [{
          type: 'text',
          text: parsed.scope
            ? `Review the architecture of ${parsed.scope} and show me the deepening opportunities.`
            : 'Review this codebase\'s architecture and show me the deepening opportunities.',
        }],
        source: { kind: 'improve-codebase-architecture', form: 'notice', summary: 'Started an architecture review' },
      })

      const where = parsed.scope ? ` in ${parsed.scope}` : ''
      const restarted = previous?.reportPath ? ` Previous report: ${previous.reportPath}.` : ''
      return {
        kind: 'success',
        text: (parsed.noReport
          ? `Reviewing architecture${where}. Candidates will be listed here; no HTML report.`
          : `Reviewing architecture${where}. The report will land in ${REPORT_DIRECTORY}/.`) + restarted,
      }
    },
  })

  ctx.tools.register({
    name: REPORT_TOOL,
    description: 'Render the architecture review as a self-contained HTML file under docs/architecture-reviews/. '
      + 'Call it once, with every candidate that survived the deletion test. It writes the file and returns its path; '
      + 'present that path to the user.',
    parameters: reportParameters,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string' },
          relativePath: { type: 'string' },
          candidateCount: { type: 'integer' },
        },
        required: ['path', 'relativePath', 'candidateCount'],
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.candidateCount === 0
          ? `Wrote ${value.relativePath} with no candidates. Present it, tell the user nothing survived, and stop.`
          : `Wrote ${value.relativePath} (${value.candidateCount} candidate${value.candidateCount === 1 ? '' : 's'}). `
            + 'Call present with this path, then ask_user_question with one option per candidate.',
      }],
    },
    execute: async (args, exec) => {
      const agent = exec.agent
      const state = stateOf(agent)
      if (state === undefined) throw new Error('No architecture review is running in this session.')

      const cwd = await ctx.workingDirectory.ensure(agent, exec.signal)
      const generatedAt = new Date()
      const html = renderReport({ ...args, generatedAt: generatedAt.toISOString() })

      // Two calls in the same second would collide; suffix rather than fail,
      // because losing the second report mid-flow is worse than a longer name.
      let fileName = reportFileName(generatedAt)
      let target
      for (let attempt = 1; ; attempt += 1) {
        const relativePath = `${REPORT_DIRECTORY}/${fileName}`
        target = await ctx.fs.resolve(join(cwd, ...REPORT_DIRECTORY.split('/'), fileName), { cwd, signal: exec.signal })
        try {
          await ctx.fs.writeText(target, html, { kind: 'createIfAbsent' }, exec.signal)
          state.reportPath = ctx.fs.processPath(target)
          const candidateCount = Array.isArray(args.candidates) ? args.candidates.length : 0
          return { path: state.reportPath, relativePath, candidateCount }
        } catch (error) {
          const message = String(error?.message ?? '')
          if (!message.startsWith('exists:') || attempt >= 20) throw error
          fileName = reportFileName(generatedAt).replace(/\.html$/u, `-${attempt + 1}.html`)
        }
      }
    },
  }, {
    when: ({ agent }) => stateOf(agent)?.phase === 'explore',
  })

  ctx.tools.register({
    name: DEEPEN_TOOL,
    description: 'Move the review into grilling: turn plan mode on for this session and focus on the candidate the '
      + 'user picked. Call it once, after ask_user_question has returned an answer, and before asking any grilling question.',
    parameters: deepenParameters,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          planMode: { type: 'string', enum: ['committed', 'queued', 'cancelled', 'noop', 'unavailable'] },
        },
        required: ['ok', 'planMode'],
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.planMode === 'unavailable'
          ? 'Grilling started, but plan mode is not installed in this profile — no edit guard is active. Do not edit code; when the decision is settled, state it in the conversation.'
          : `Grilling started (plan mode: ${value.planMode}). Work through the five points in the section above, then exit_plan_mode.`,
      }],
    },
    execute: async (args, exec) => {
      const agent = exec.agent
      const state = stateOf(agent)
      if (state === undefined) throw new Error('No architecture review is running in this session.')

      state.phase = 'grilling'
      state.candidate = { id: args.candidateId ?? args.title, title: args.title }

      let outcome = 'unavailable'
      try {
        outcome = planMode()?.set(agent, true) ?? 'unavailable'
      } catch {
        outcome = 'unavailable'
      }
      state.planModeEngaged = outcome === 'committed' || outcome === 'queued'
      return { ok: true, planMode: outcome }
    },
  }, {
    when: ({ agent }) => stateOf(agent) !== undefined,
  })
}
