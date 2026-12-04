import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { drillInstructions, exploreInstructions } from './instructions.js'
import { renderReport } from './report.js'

const COMMAND_NAME = 'improve-codebase-architecture'
const COMMAND_DESCRIPTION = '审视代码库里的浅模块，找出值得深化的地方，再决定怎么动'
const COMMAND_INPUT_HINT = '[路径] [--no-report] | off'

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
    title: { type: 'string', description: '报告标题，例如「架构评审 —— src/api」。' },
    scope: { type: 'string', description: '评审的范围：一个路径，或「整个仓库」。' },
    summary: { type: 'string', description: '两三句话，说明这次评审总体上发现了什么。' },
    topRecommendation: {
      type: 'string',
      description: '一句话，点名最先该做哪个候选、为什么。什么也没留下时省略。',
    },
    candidates: {
      type: 'array',
      description: '所有通过删除测试的可深化之处，最强的排在最前。空数组是合法的。',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string', description: '短的 kebab-case 锚点，在报告内唯一。' },
          title: { type: 'string', description: '哪个模块，以及它变深之后是什么样。' },
          strength: { type: 'string', enum: ['强', '值得探索', '推测'] },
          files: {
            type: 'array',
            description: '这次改动会碰到的、相对于仓库根的文件。',
            items: { type: 'string' },
          },
          problem: { type: 'string', description: '今天的摩擦，从接口和杠杆的角度说。' },
          solution: { type: 'string', description: '怎么深化，用大白话说。不写签名，不写类型。' },
          benefits: {
            type: 'object',
            additionalProperties: false,
            properties: {
              locality: { type: 'string', description: '什么东西开始只待在一个地方。' },
              leverage: { type: 'string', description: '代码库其余部分因此得到什么。' },
              tests: { type: 'string', description: '哪些测试变简单了，哪些测试变得可能了。' },
            },
          },
          diagram: {
            type: 'object',
            additionalProperties: false,
            description: '可选的前后形状对照。形状本身不是论据时省略。',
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
    candidateId: { type: 'string', description: '用户选中的候选 id，如果它有的话。' },
    title: { type: 'string', description: '候选标题，和用户看到的一字不差。' },
    notes: { type: 'string', description: '用户挑选时说的任何话，带进追问阶段。' },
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
          text: `不认识的选项 ${parsed.token}。用法：${COMMAND_INPUT_HINT}。`,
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
          text: previous ? '架构评审已停止。' : '当前没有正在进行的架构评审。',
        }
      }

      if (parsed.scope !== undefined && !(await scopeExists(agent, parsed.scope, invocation.signal))) {
        return { kind: 'error', text: `没有这个目录：${parsed.scope}。` }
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
            ? `评审 ${parsed.scope} 的架构，把可深化之处给我看。`
            : '评审这个代码库的架构，把可深化之处给我看。',
        }],
        source: { kind: 'improve-codebase-architecture', form: 'notice', summary: '开始了一次架构评审' },
      })

      const where = parsed.scope ? `（范围：${parsed.scope}）` : ''
      const restarted = previous?.reportPath ? ` 上一份报告：${previous.reportPath}。` : ''
      return {
        kind: 'success',
        text: (parsed.noReport
          ? `正在评审架构${where}。候选会列在对话里，不生成 HTML 报告。`
          : `正在评审架构${where}。报告会写到 ${REPORT_DIRECTORY}/。`) + restarted,
      }
    },
  })

  ctx.tools.register({
    name: REPORT_TOOL,
    description: '把这次架构评审渲染成 docs/architecture-reviews/ 下的一个自包含 HTML 文件。'
      + '只调用一次，传入所有通过删除测试的候选。它写出文件并返回路径；把那个路径 present 给用户。',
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
          ? `已写出 ${value.relativePath}，里面没有候选。把它 present 出去，告诉用户没有东西通过删除测试，然后停下。`
          : `已写出 ${value.relativePath}（${value.candidateCount} 个候选）。`
            + '用这个路径调用 present，然后调用 ask_user_question，每个候选一个选项。',
      }],
    },
    execute: async (args, exec) => {
      const agent = exec.agent
      const state = stateOf(agent)
      if (state === undefined) throw new Error('这个会话里没有正在进行的架构评审。')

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
    description: '把评审推进到追问阶段：为这个会话打开 plan mode，聚焦到用户选中的候选上。'
      + '在 ask_user_question 返回答案之后、问任何追问之前，调用一次。',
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
          ? '追问已开始，但这个 profile 没装 plan mode——没有编辑护栏。不要改代码；决定定下来之后，在对话里陈述它。'
          : `追问已开始（plan mode：${value.planMode}）。逐条走完上面那五点，然后调用 exit_plan_mode。`,
      }],
    },
    execute: async (args, exec) => {
      const agent = exec.agent
      const state = stateOf(agent)
      if (state === undefined) throw new Error('这个会话里没有正在进行的架构评审。')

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
