# SynapseAI 课程导入格式（`synapseai-course/v1`）

## 1. 用途

课程导入器用于把审核过的 Markdown 教材与客观习题写成草稿内容。它可重复执行，并会在写入前完整校验清单、正文、ID 与答案约束。

默认行为：

- 默认 dry-run，不写数据库。
- 只有显式 `--apply` 才写库。
- 写入状态一律为 `DRAFT`，不会自动发布。
- 全部写入在同一个事务内；任一步失败整体回滚。
- 相同 `contentId` 的课程已存在、结构 ID 与数据库内容完全一致时返回 `duplicate`，零写入。
- 结构 ID 一致但正文、答案等数据库内容不同（包括后台编辑）时返回 `content-changed`，零写入、不覆盖。
- 分组、章节、关联、习题或选项 ID 集合有缺失/多出时返回 `INCONSISTENT`，拒绝导入。
- 相同 `contentId` 对应不同 slug，或 slug 已被其他 ID 占用时返回 `CONFLICT`，不覆盖。

## 2. 命令

```bash
# dry-run（默认）
corepack pnpm course:import --manifest path/to/course.json

# 正式写入草稿
corepack pnpm course:import --manifest path/to/course.json --apply

# 正文不在清单同目录时指定根目录
corepack pnpm course:import --manifest path/to/course.json --content-root path/to/content
```

## 3. 目录结构

```text
course-package/
├── course.json
├── lessons/
│   ├── 01-intro.md
│   └── 02-practice.md
```

`contentFile` 必须是清单目录（或 `--content-root`）内的相对路径：

- 不能以 `/` 开头；
- 不能包含 `\`；
- 不能包含 `..` 路径段；
- 文件真实路径必须位于内容根目录真实路径内，符号链接逃逸直接报 `INVALID_CONTENT`。

## 4. 清单示例

```json
{
  "format": "synapseai-course/v1",
  "course": {
    "contentId": "course:network-basics",
    "slug": "network-basics",
    "title": "网络基础",
    "summary": "从请求到响应",
    "description": "面向初学者的网络基础课程。",
    "difficulty": "BEGINNER",
    "sortOrder": 10,
    "sections": [
      {
        "contentId": "section:http",
        "title": "HTTP 基础",
        "summary": "请求、响应与状态码",
        "lessons": [
          {
            "contentId": "lesson:http-request",
            "slug": "http-request",
            "title": "一次 HTTP 请求",
            "summary": "从浏览器到服务器",
            "learningObjectives": "- 理解请求方法\n- 能区分状态码",
            "estimatedMinutes": 20,
            "contentFile": "lessons/01-http-request.md",
            "exercises": [
              {
                "contentId": "exercise:http-method",
                "type": "SINGLE_CHOICE",
                "prompt": "读取资源通常使用哪个方法？",
                "explanation": "GET 用于读取资源，不应产生副作用。",
                "choices": [
                  { "content": "GET", "isCorrect": true },
                  { "content": "POST", "isCorrect": false }
                ]
              },
              {
                "contentId": "exercise:http-idempotent",
                "type": "TRUE_FALSE",
                "prompt": "GET 请求应当是幂等的。",
                "explanation": "重复 GET 不应改变服务器资源状态。",
                "answerBoolean": true
              }
            ]
          }
        ]
      }
    ]
  }
}
```

## 5. 字段约束

### 课程

| 字段 | 必填 | 约束 |
|---|---|---|
| `contentId` | 是 | 3–160 字符；字母或数字开头；只允许字母、数字与 `: . _ / -` |
| `slug` | 是 | 全站唯一；符合项目 slug 规则 |
| `title` | 是 | 1–200 字符 |
| `summary` | 否 | 最多 500 字符 |
| `description` | 否 | 最多 20000 字符 |
| `difficulty` | 否 | `BEGINNER / INTERMEDIATE / ADVANCED`，默认 `BEGINNER` |
| `sortOrder` | 否 | 非负整数，默认 0 |
| `sections` | 是 | 至少 1 个分组 |

### 分组

| 字段 | 必填 | 约束 |
|---|---|---|
| `contentId` | 是 | 全局唯一 |
| `title` | 是 | 1–200 字符 |
| `summary` | 否 | 最多 500 字符 |
| `lessons` | 是 | 至少 1 个章节 |

### 章节

| 字段 | 必填 | 约束 |
|---|---|---|
| `contentId` | 是 | 全局唯一 |
| `slug` | 是 | 同一课程内唯一 |
| `title` | 是 | 1–200 字符 |
| `summary` | 否 | 最多 500 字符 |
| `learningObjectives` | 是 | 1–10000 字符 |
| `estimatedMinutes` | 是 | 1–600 分钟 |
| `contentFile` | 是 | 包内相对 Markdown 路径 |
| `exercises` | 否 | 可为空 |

Markdown 正文上限为 200000 字节；文件缺失或超限会在写库前失败。

### 习题

| 字段 | 必填 | 约束 |
|---|---|---|
| `contentId` | 是 | 全局唯一 |
| `type` | 是 | `SINGLE_CHOICE / MULTIPLE_CHOICE / TRUE_FALSE / FILL_BLANK` |
| `prompt` | 是 | 1–20000 字符 |
| `explanation` | 是 | 每题必须有解析，1–20000 字符 |
| `choices` | 选择题必填 | 2–10 个选项 |
| `answerBoolean` | 判断题必填 | 布尔值 |
| `fillAnswers` | 填空题必填 | 1–10 个可接受答案，每个最多 200 字符 |

题型规则：

- 单选：恰好 1 个 `isCorrect: true`。
- 多选：至少 2 个 `isCorrect: true`。
- 判断：必须提供 `answerBoolean`，不能带选项或填空答案。
- 填空：至少 1 个 `fillAnswers`，不能带选项或判断题答案。
- 选择题不能同时携带判断题或填空题答案。

## 6. 稳定标识

- 清单中的 `contentId` 是内容身份；导入器将其确定性映射为数据库 UUID。
- 同一 `contentId` 重复执行不会创建第二份课程。
- 不要用随机 UUID 作为 `contentId`；正式教材应使用稳定、可读、带命名空间的值。
- 修改 `contentId` 等于声明为另一门课程，可能触发 slug 冲突。

课程包指纹 `packageHash` 覆盖规范化清单与全部 Markdown 正文；正文按相对路径排序后加入 SHA-256。正文或答案变化会改变指纹，重复导入不会因为清单相同就误报 `duplicate`。

## 7. 校验与失败

导入前会校验：

- JSON 格式与字段约束；
- 全局 `contentId` 重复；
- 同一课程章节 slug 重复；
- 正文路径逃逸、缺失、超限；
- 答案与题型匹配；
- 正文符号链接逃逸；
- 数据库内容身份冲突；
- 已存在课程的结构 ID 集合与内容一致性。

写入阶段失败会整体回滚，不会留下半门课程。CLI 退出码非 0，错误信息不包含数据库口令。

已存在课程的处理：

| 状态 | 含义 | 写入 |
|---|---|---|
| `duplicate` | 结构 ID 与数据库内容完全一致 | 零写入 |
| `content-changed` | 结构一致，正文/答案/后台编辑导致内容不同 | 零写入，不覆盖 |
| `INCONSISTENT` | 结构 ID 集合有缺失或多出 | 拒绝，不写入 |
| `CONFLICT` | contentId/slug 身份冲突 | 拒绝，不写入 |

导入器只创建、不覆盖，也不提供课程同步或自动更新。

## 8. 样例

`tests/fixtures/course-import/sample-v1/` 是隔离测试样例，只用于本地与 CI 校验：

- 2 分组
- 3 章节
- 4 习题
- 6 选项
- 4 章节-习题关联
- 覆盖四类客观题

禁止把测试样例直接导入生产。正式课程由 ChatGPT 单独整理和审核后再执行 `--apply`。
