# 改进代码库架构

一个 DeepSeek Harness 主机插件，加上 `/improve-codebase-architecture` 命令：扫一遍代码库，找出可深化之处，把一份自包含的 HTML 报告写到磁盘上，然后让你挑一个候选，把它追问成一个决定——而不是一份 diff。

![改进代码库架构](docs/preview.svg)

## 它长什么样

![插件渲染出的一份架构评审](assets/screenshot-1.png)

这是一次真实评审：对象是一个约 1600 行的 Python 仓库。四个候选，每个都列出涉及的文件、问题、方案、局部性/杠杆/测试三项权衡，以及一张前后对照图。

## 安装

在 DeepSeek Harness 桌面版里打开 **设置 → 插件 → 安装**，填仓库地址或本地检出的绝对路径：

```
github:gotohkiichi/dsh-plugin-improve-codebase-architecture
link:C:/path/to/dsh-plugin-improve-codebase-architecture
```

用 CLI 的话，这两种写法同样有效：

```bash
dsh plugin --profile web add github:gotohkiichi/dsh-plugin-improve-codebase-architecture
dsh plugin --profile web add link:/absolute/path/to/dsh-plugin-improve-codebase-architecture
```

本地路径必须是绝对路径。从 GitHub 安装时第一次会跑构建脚本，pnpm 会要求你授权——报错信息里会写出该加到 profile 的 `pnpm-workspace.yaml` 中 `allowBuilds` 下的确切键名，加上再重试即可。如果不想让安装跟着分支走，可以用 `github:gotohkiichi/dsh-plugin-improve-codebase-architecture#<sha>` 钉住某个提交。

装好后在 **设置 → 插件** 里启用这个 bundle；安装完默认就是启用的。没有其他配置。

## 用法

```
/improve-codebase-architecture                 # 整个仓库
/improve-codebase-architecture src/api         # 只看一个子树
/improve-codebase-architecture --no-report     # 候选只列在对话里，不生成 HTML
/improve-codebase-architecture off             # 结束这次评审
```

命令分两个阶段。

1. **探索。** 代理只读地读代码库，对每一个疑似浅模块跑一遍删除测试，把一份自包含的 HTML 报告写到 `docs/architecture-reviews/architecture-review-<时间戳>.html`。然后用一道单选题问你：想深挖哪一个候选。
2. **追问。** 你选定之后，会话进入 plan mode，代理依次过一遍约束、什么挪到缝后面、之后的样子、哪些测试能活下来、第一步动哪里——最后通过 plan mode 自己的退出流程把决定交出来。

两个阶段都不会改动你的代码。

## 删除测试

把模块删掉。复杂度去哪了？

- 塌进一个更小、更利落的接口里 → 这是个可深化之处。写进报告。
- 散到各个调用点去了 → 这个模块在挣它的位置。别动它。

深度不是拿行数量的。一个三行的模块，如果它藏着重试策略、一个顺序约束和两种错误模式，它就是深的。一个两百行的模块，如果它的接口就是它的全部实现，它就是浅的。

## 报告里有什么

每个候选一张卡片，最强的排在最前：

- 它涉及的文件
- 问题，用接口和杠杆的语言讲
- 方案，用大白话讲——不写签名，不写类型
- 收益：局部性、杠杆，以及测试会怎么样
- 可选的前后对照图，用内联 SVG 画：浅模块是宽扁的方块，深模块是窄高的，缝用虚线
- 一个强度徽章：`强`、`值得探索` 或 `推测`

整份文档就是一个文件，没有脚本、没有 CDN、没有外部字体、没有远程图片，所以离线能渲染，附在消息里也不会散。它跟随你的浅色/深色主题，打印时也不会掉色。

## 依赖

追问阶段会打开 DSH 的 plan mode。没有 `planMode` 服务时评审照样能跑，但第二阶段就失去了编辑护栏，最后只能在对话里把决定说出来，而不是走 `exit_plan_mode`。

## 它注册了什么

- `/improve-codebase-architecture` 命令
- `render_architecture_report`，只在评审的探索阶段可用
- `begin_architecture_deepening`，只在评审进行中可用
- 一段会话级的 system prompt，没有评审在进行时是空的

## 为什么分两个阶段

探索阶段对你的代码是只读的，但它必须写报告。plan mode 禁止写文件，所以探索期间不能开。它恰好在评审变成一场设计对话时打开——那也正是它的编辑护栏真正有价值的时候。

## 说明

- 如果没有任何东西通过删除测试，报告会直说。一次空评审是一个真实的答案。
- `docs/architecture-reviews/` 就是个普通的工作目录：报告要不要提交、要不要忽略，随你。
- `scripts/make-icon.py` 用和 `icon.svg` 相同的几何重新生成 `assets/icon-180.png`；它是一次性的构建工具，不随插件安装。
- 测试：`node test/report.test.mjs && node test/plugin.test.mjs`。零依赖，不用装任何东西。

## 许可

MIT。方法论与术语改编自 Matt Pocock 的 `improve-codebase-architecture` skill（同样为 MIT）——见 [NOTICE](NOTICE)。
