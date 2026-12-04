import { writeFileSync } from 'node:fs'
import { renderReport } from '../lib/report.js'

const html = renderReport({
  title: '架构评审 — src/api',
  scope: 'src/api',
  summary: '三个路由各自重新实现了一遍分页和错误映射。其中两个通过了删除测试，第三个是在挣它的位置。',
  topRecommendation: '先做分页那条缝：三个调用点已经在同一套规则上达成了一致。',
  candidates: [
    {
      id: 'pagination-seam',
      title: '分页在三个调用点各实现了一遍',
      strength: '强',
      files: ['src/api/routes/users.ts', 'src/api/routes/orders.ts', 'src/api/routes/invoices.ts'],
      problem: '每个路由自己造游标、自己夹紧上限、自己映射越界错误。调用方必须知道的接口，就是整套分页策略，而且是三遍。',
      solution: '一个模块，接一个查询和一次翻页请求，返回一页数据或者一个有类型的拒绝。调用方从此不需要知道游标是什么。',
      benefits: {
        locality: '夹紧规则和游标编码待在一个文件里。',
        leverage: '改一次分页大小的策略，不再是一次改三个文件。',
        tests: '三份按路由写的分页测试收成一张表驱动测试；越界那个分支不用发请求也能测。',
      },
      diagram: {
        before: { label: '现在', modules: [{ name: 'users 路由', kind: 'shallow' }, { name: 'orders 路由', kind: 'shallow' }, { name: 'invoices 路由', kind: 'shallow' }] },
        after: { label: '之后', modules: [{ name: '分页', kind: 'deep' }] },
      },
    },
    {
      id: 'error-mapping',
      title: '错误映射是一个每个处理器都重写一遍的 switch',
      strength: '值得探索',
      files: ['src/api/errors.ts', 'src/api/routes/users.ts'],
      problem: '从领域错误到状态码的映射写在每个处理器里，于是每个处理器的接口都包含了整套状态码策略。',
      solution: '在边界上做一次映射，处理器只管抛领域错误，不再点状态码的名字。',
      benefits: {
        locality: '状态码策略只在一个地方。',
        leverage: '新增领域错误不再需要扫一遍所有处理器。',
        tests: '一份映射测试替掉每个处理器里的断言。',
      },
    },
    {
      id: 'rate-limit',
      title: '限流器只是桶库外面一层薄包装',
      strength: '推测',
      files: ['src/api/rate-limit.ts'],
      problem: '这层包装把每个参数原样转发，什么也没加；调用方仍然得懂那个库。',
      solution: '要么删掉这层包装，要么让它真正拥有策略。删掉大概是对的。',
      benefits: { locality: '少一个文件。', leverage: '很小。', tests: '没有变化。' },
    },
  ],
  generatedAt: '2026-12-03T14:05:09.000Z',
})

writeFileSync(new URL('./sample-report.html', import.meta.url), html, 'utf8')
console.log('bytes', html.length)
console.log('script tags', (html.match(/<script/gu) ?? []).length)
console.log('http urls', (html.match(/https?:\/\//gu) ?? []).length)
