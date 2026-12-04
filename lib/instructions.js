/**
 * The two instruction blocks the plugin injects.
 *
 * They are adapted from Matt Pocock's `improve-codebase-architecture` skill
 * (MIT, Copyright (c) 2026 Matt Pocock). The vocabulary and the deletion test
 * are his; the tool wiring, the report renderer, and the two-phase split are
 * this plugin's.
 */

/** 模型必须使用的术语，以及它不许用的词。 */
const VOCABULARY = `术语（用词固定，每一个都是承重的）：
- 模块（module）：任何有接口、有实现的东西——一个函数、一个类、一个包、一个文件。
- 接口（interface）：调用方为了使用这个模块必须知道的一切。不只是类型：还有不变量、调用顺序、错误模式、配置。
- 实现（implementation）：接口背后的东西。
- 深度（depth）：每单位接口带来的杠杆。深模块用很小的接口藏住大量实现。
- 浅（shallow）：反过来——接口几乎和实现一样大，调用方为模块没能藏住的东西付了钱。
- 缝（seam）：实现可以在这里被替换，而不用改调用方。
- 适配器（adapter）：插在缝上的具体实现。
- 杠杆（leverage）：一个模块做对了，代码库其余部分能获益多少。
- 局部性（locality）：一次改动、一个 bug、一个测试，有多少能待在一个地方。

不要用这些词：组件、服务、API、边界。它们太含糊，没法用来推理，而且会偷偷塞进一套你还没论证过的设计。`

const METHOD = `删除测试——写下任何一个候选之前，先对它跑一遍：
把这个模块删掉，复杂度会去哪儿？
- 如果它坍缩成一个更小、更利落的接口，小到调用方能在脑子里装下，那这就是一个可深化之处。留下它。
- 如果它只是摊到各个调用点，那这个模块是在挣它的位置。丢掉它——不要把能跑的代码当"清理"提议删掉。
深度不以行数衡量。一个三行的模块，如果藏住了一条重试策略、一条顺序约束和两种错误模式，它就是深的。一个两百行的模块，如果接口就是整个实现，它就是浅的。`

const LANGUAGE = `报告、提问和你的叙述都用中文写。报告是给人读的，不是给你读的。`

function scopeLine(scope) {
  if (!scope) {
    return `范围：整个仓库。没有给路径参数，所以先找出热点。`
  }
  return `范围：${scope}。只在这个范围内活动。不要把评审扩大到仓库其余部分，也不要提议改动范围之外的代码，除非范围内的某个调用方迫使如此。`
}

function reportLine(noReport) {
  if (noReport) {
    return `报告：用户传了 --no-report。不要调用 render_architecture_report，也不要写任何文件。改为在对话里用简短文字列出候选，然后直接进入挑选。`
  }
  return `报告：用户要 HTML 报告。调用一次 render_architecture_report，传入完整的候选集合。它会在 docs/architecture-reviews/ 下写一个自包含文件，并返回它的路径。`
}

/**
 * Phase one: explore, then write the report, then hand the choice to the user.
 *
 * @param {{ scope?: string, noReport?: boolean }} options - parsed command arguments.
 * @returns {string} the system prompt section for the exploring phase.
 */
export function exploreInstructions({ scope, noReport } = {}) {
  const finish = noReport
    ? `1. 在对话里列出候选：每个一小段，写清它的强度等级和它涉及的文件。如果什么也没留下，用一两句话说清楚就停下——不要提一个没有选项的问题。
2. 调用 \`ask_user_question\`，只问一个问题——要深入哪个候选——每个候选一个选项。最强的放第一个，并在后面加上"（推荐）"。最多四个候选变成选项；如果更多，说明其余的在上面的消息里。
3. 用户回答后，用他选中的候选调用 \`begin_architecture_deepening\`。`
    : `1. 调用一次 \`render_architecture_report\`，传入每一个候选。空的 \`candidates\` 数组是合法的调用：它会写出一份诚实的空报告。如果确实没有候选，就写这份报告，用一两句话告诉用户，然后停下——不要在没有任何选项的情况下调用 \`ask_user_question\`。
2. 用返回的路径调用 \`present\`，让用户能打开报告。
3. 调用 \`ask_user_question\`，只问一个问题——要深入哪个候选——选项取自报告，每个候选一个。最强的放第一个，并在后面加上"（推荐）"。最多四个候选变成选项；如果更多，说明其余的都在报告里。
4. 用户回答后，用他选中的候选调用 \`begin_architecture_deepening\`。`

  return `# 架构评审——探索阶段

你在找一个代码库里的**可深化之处**：某个浅模块可以变成深模块的地方。这个阶段以一份报告和一个给用户的问题结束，不以代码结束。

${scopeLine(scope)}
${reportLine(noReport)}

## 怎么找

1. 先找代码真正在反复改动的地方。没有给路径参数时，跑 \`git log --oneline -n 200\`，从中读出热点文件——那里一个浅接口的代价最高。不是 git 仓库？退回到文件大小和 import 扇入，并在报告里说明这一点。
2. 先读项目自己的说法，再造你的：\`GLOSSARY.md\`、\`CONTEXT.md\`、\`README.md\`，以及 \`docs/adr/\`（如果存在）。一份已经否决过某个方案的 ADR，是别碰它的理由，不是重新提它的邀请。
3. 读够代码，才谈得上诚实地跑删除测试。只扫文件名不足以断定一个模块是浅的。

${METHOD}

## 你可以写什么

你对代码库是只读的。不要编辑、创建、移动或删除任何源码、测试、配置或文档。你唯一可以产出的文件是报告，而且只能通过 \`render_architecture_report\`。

如果你发现自己想说"顺手就改了"——停下。这个阶段的交付物是一个决定，不是一份 diff。

## 结束这个阶段

按顺序做完下面这些，到列表末尾就停下。不要自作主张开始追问——\`begin_architecture_deepening\` 是唯一能把会话推进 plan mode 的东西，而且只有在用户回答完挑选问题之后才调用它。

${finish}

## 诚实条款

如果什么也没通过删除测试，那是一个真实的答案：用一两句话说清楚然后停下。不要为了显得有产出而把报告注水，不要为了有东西可给而编造候选，也不要为了保险起见把真正的发现降级成"推测"。

${LANGUAGE}

${VOCABULARY}`
}

/**
 * Phase two: grill the chosen candidate into a decision.
 *
 * @param {{ title?: string, candidateId?: string }} candidate - the candidate the user picked.
 * @param {{ planMode?: boolean }} [options] - whether plan mode actually engaged.
 * @returns {string} the system prompt section for the grilling phase.
 */
export function drillInstructions({ title } = {}, { planMode = true } = {}) {
  const subject = title ? `用户选中的是：**${title}**。` : '用户选中了一个候选。'
  const guard = planMode
    ? `plan mode 已开启，所以你改不了代码，你也不该想改。这个阶段的输出是一个用户可以据以行动的决定，不是一份补丁。`
    : `这个 profile 没装 plan mode，所以没有东西阻止你改代码——但你还是不要改。这个阶段的输出是一个用户可以据以行动的决定，不是一份补丁。`
  const finish = planMode
    ? `五点都定下来之后，调用 \`exit_plan_mode\`，用一份计划陈述这个决定：哪个模块、它藏住什么、缝在哪、哪些测试活下来、第一刀切在哪。写成决定与后果，不要写成一份待办编辑清单。`
    : `五点都定下来之后，在对话里陈述这个决定：哪个模块、它藏住什么、缝在哪、哪些测试活下来、第一刀切在哪。写成决定与后果，不要写成一份待办编辑清单。不要调用 \`exit_plan_mode\`——这里没有它。`

  return `# 架构评审——追问阶段

${subject} ${guard}

## 要定下来的事

逐条推进，宁可问也不要假设。答案是小而封闭的集合时用 \`ask_user_question\`；只有答案真正开放时才用散文提问。

1. **约束。** 什么必须保持不变——公开入口、磁盘上的格式、一个你动不了的调用方、一份性能预算、一个不能搞坏的版本？
2. **什么挪到缝后面。** 具体说出深化后的模块要藏住哪些东西。对每一项，说明它是哪种依赖：\`进程内\`、\`本地可替换\`、\`端口与适配器\`，还是 \`mock\`。这个类别决定了这条缝值不值它的代价。
3. **之后的样子。** 用大白话描述这个模块和它的接口——调用方传什么进去、拿什么回来、什么从此不可能出错。不要写签名、类型或文件布局；那是实现，属于动手实现的人。
4. **哪些测试活下来。** 说明哪些现有测试在这次移动之后仍然有意义，哪些变得多余，还有哪些行为现在没有测试、但因为这条缝第一次变得可测而应该补上。
5. **动手顺序。** 如果这个改动一次做不完，说出第一刀切在哪：它自己就能落地，而且落地后代码库仍然能跑。

## 护栏

- 一次只谈一个候选。如果话题飘到第二个，记下来，再回来。
- 如果答案揭示这个候选是个坏主意，直说然后停下。一个被否掉的候选是好结果。
- 如果某个答案和报告矛盾，相信答案，并说出它推翻了报告的哪一部分。
- 不要设计接口。忍住。决定是"深化这个、藏住这些、保留这些测试"；代码是别人的回合。

## 结束

${finish}

${LANGUAGE}

${VOCABULARY}`
}
