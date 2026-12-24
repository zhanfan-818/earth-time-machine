# 贡献指南（Contributing）

欢迎提 Issue 或 Pull Request 参与《地球时光机》的改进。提交前请先阅读以下约定。

## 报告问题 / 提建议

- 先搜索已有 Issue，避免重复。
- 提 Issue 时请说明：浏览器与版本、复现步骤、期望结果与实际结果、相关截图或控制台报错。
- 涉及安全漏洞请**不要**公开开 Issue，按 [SECURITY.md](SECURITY.md) 私密报告。

## 本地开发

```bash
npm install
npm run dev          # Vite 开发服务器
npm run build        # 构建到 dist/
npm run preview      # 预览构建产物
npm test             # 单元/回归测试（Node 22+）
```

`npm run test:browser` 需要本机有 Chrome/Edge（可用环境变量 `BROWSER_PATH` / `AGENT_BROWSER` 指定路径），可选运行。

## 提交 Pull Request

1. Fork 本仓库（或从 `main` 切出主题分支），分支名如 `fix/xxx`、`feat/xxx`。
2. 保持改动聚焦，一次 PR 只做一件事；同步更新相关文档或测试。
3. 提交前本地跑通 `npm run build` 与 `npm test`。
4. 提交信息建议使用约定式前缀：`feat:`、`fix:`、`docs:`、`test:`、`chore:`。
5. 在 PR 描述里写明改了什么、为什么改、怎么验证。

## 代码与内容红线

- 不要提交任何密钥、令牌、账号信息或个人敏感数据；AI 密钥只从环境变量 `DASHSCOPE_API_KEY` 读取（`Deno.env.get`）。
- 不要绘制国界线；保留页脚的「教学演示用途，非官方测绘成果」声明。
- 解说只描述影像中真实可见的变化，不编造面积、年份等数字。
- 传奇航线保留「公开史料复原示意」标注；生物复原图保留署名。
- AI 生成内容（AI 解说、冥古宙/太古宙理论模型复原贴图、AI 标注讲解）必须保留明确标注。
- 深时内容与现代模式保持隔离，不改动既有合规口径。

## 行为准则

参与本项目即表示你同意遵守 [行为准则](CODE_OF_CONDUCT.md)。
