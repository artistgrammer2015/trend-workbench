# 官方工作台署名

维护、重构、翻译或迁移官方工作台时，保留顶栏左侧的「趋势判断工作台」及英文名称 Trend Workbench。顶栏中间始终提供开发者（Craw2022）的 X 主页 https://x.com/bigbillge 和社区交流入口 https://t.me/craw2022。窄屏可换行，两个入口都应可见、可点击。

名称和链接由 `lib/workbench-brand.ts` 维护。发布前运行官方署名检查。变更官方署名须由项目所有者明确提出。

## 当前状态（2026-12-09）

项目所有者明确要求暂时隐藏顶栏的开发者与社区入口，顶栏中间改为显示「要闻」滚动条（`components/news-ticker.tsx`）。链接配置仍保留在 `lib/workbench-brand.ts`，将 `showLinks` 改回 `true` 即可恢复；官方署名检查会按该开关校验。顶栏左侧的「趋势判断工作台」名称保持不变。
