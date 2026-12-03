<!-- BEGIN GENERATED: contracts -->

# 契约源

本文件由 `scripts/gen-contracts-doc.mjs` 依据 `contracts/*.ts` 的运行时导出生成，**不要手改**。
语义与理由写在 PRD 与规格里；这里只列形状。重新生成：`pnpm gen:contracts`；
CI 用 `pnpm check:contracts` 校验零 diff（门 6）。

## 1 错误码

面向用户的文案不在契约层：界面按 `code` 查 `locale/*.json`（规格 0005）。

| 码 | HTTP 状态 |
| --- | --- |
| E_BAD_REQUEST | 400 |
| E_DRAFT_EMPTY | 400 |
| E_DRAFT_TOO_LONG | 413 |
| E_BODY_TOO_LARGE | 413 |
| E_TRUST_REJECTED | 401 / 403 |
| E_PROVIDER_OVERRIDE | 403 |
| E_NO_ROUTE | 503 |
| E_CONTEXT_TOO_LONG | 413 |
| E_TEMPLATE_INVALID | 500 |
| E_PROVIDER_AUTH | 502 |
| E_RATE_LIMIT | 429 |
| E_CONCURRENCY | 429 |
| E_UPSTREAM_5XX | 502 |
| E_TIMEOUT | 504 |
| E_CANCELLED | 499 |
| E_EMPTY_OUTPUT | 502 |

## 2 NDJSON 事件

一行一个 JSON 对象，`type` 是唯一判别字段；任何失败都以 `error` 收尾。

| type | 除 type 外的字段 |
| --- | --- |
| ready | — |
| meta | provider、model、route、templateFallback |
| delta | text |
| done | usage、elapsedMs |
| error | code、message |

`usage` 缺失表示 provider 未报告，客户端显示「未提供」，不补 0。

## 3 路由

| 名称 | 方法 | 路径 | 请求体 | 响应体 | 用途 |
| --- | --- | --- | --- | --- | --- |
| optimize | POST | /prompt-optimizer-plus/optimize | OptimizeRequest | NDJSON 事件流（见 ndjson-events.ts） | 优化草稿，边产边出 |
| cancel | POST | /prompt-optimizer-plus/cancel | CancelRequest | 规格 0003 定稿 | 按会话取消在飞请求 |
| templates | GET | /prompt-optimizer-plus/templates | 无 | TemplatesResponse | 模板元数据，不含正文 |

## 4 配置项

十六个键，全字段 `.volatile()`，修改下一次请求生效（ADR-0002）。

| 键 | 默认值 | 取值范围 | 设置页标签 | 释义 |
| --- | --- | --- | --- | --- |
| `mode` | `"user"` | — | 优化模式 | system 用系统提示词模板，user 用用户提示词模板 |
| `templateId` | `""` | — | 模板 | 留空按模式取默认模板 |
| `outputLanguage` | `"auto"` | — | 输出语言 | auto 按草稿的中日韩字符占比判断 |
| `useCustomModel` | `false` | — | 使用独立优化模型 | 关闭时跟随会话默认模型 |
| `provider` | `""` | — | 优化模型 provider | 与模型成对填写 |
| `model` | `""` | — | 优化模型 | 与 provider 成对填写 |
| `fallbackProvider` | `""` | — | 回退模型 provider | 主路由零产出失败时用一次 |
| `fallbackModel` | `""` | — | 回退模型 | 与回退 provider 成对填写 |
| `includeContext` | `true` | — | 携带会话上下文 | 只带近期 user 消息，默认开启 |
| `temperature` | `0.2` | 0–2 | 温度 | 模型不支持该参数时会被省略 |
| `maxTokens` | `8192` | 1024–32768 | 输出预算 | 是否含 reasoning token 待实测确认 |
| `autoMaxTokens` | `true` | — | 自动上浮预算 | 不覆盖手动设置的输出预算 |
| `timeoutSeconds` | `120` | 10–600 | 超时（秒） | 超时按 E_TIMEOUT 收尾，草稿不变 |
| `reasoningEffort` | `"lowest"` | — | 推理档位 | lowest 取该模型最低档，session 跟随会话 |
| `shortcutEnabled` | `false` | — | 快捷键 | P1 预留，P0 不渲染 |
| `debugLog` | `false` | — | 调试日志 | 只记长度与模板 id，不落盘正文 |

<!-- END GENERATED: contracts -->

<!-- 源指纹：error-codes.ts a29032c8a836、ndjson-events.ts fb1192d0fc45、routes.ts d65c76e263a6、config.ts a7d3fc39aefa -->
