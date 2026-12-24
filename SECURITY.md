# 安全策略（Security Policy）

## 支持的版本

| 版本 | 是否接收安全更新 |
| --- | --- |
| `main` 分支（最新） | 是 |
| 历史提交 / 旧版本 | 否 |

## 报告漏洞

请**不要**通过公开 Issue 报告安全问题。

请优先使用 GitHub 的私密漏洞报告：打开本仓库的 **Security → Advisories → Report a vulnerability**（或 **Security → Report a vulnerability**），填写复现步骤、影响范围和可能的修复建议。维护者会在确认后尽快回复并与你协调修复与披露时间。

报告时请注意：

- 不要附带真实的 API 密钥、账号密码或他人的个人信息；如需示例请用占位值。
- 本项目为静态前端 + Qoder Sites Edge Function，`DASHSCOPE_API_KEY` 仅通过平台 Secret / 环境变量注入，不会进入仓库；如果发现疑似泄露，请按上面的私密渠道告知。

## 范围

- 适用：本仓库源码、`functions/` Edge Function 的输入校验与鉴权逻辑、前端对用户输入的处理。
- 不适用：第三方数据源（Esri World Imagery Wayback、Photon 地理编码等）自身服务；浏览器或操作系统漏洞；社交工程。
