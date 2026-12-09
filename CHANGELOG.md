# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] - 2026-12-09

- 新增多智能体配置：每个智能体可绑定独立文本模型档案、人设提示词、温度、上下文范围、默认输出方式与挂载动作；会话历史在所有智能体间共享，切换智能体只换模型与人设，不清空对话。
- 内置动作与模板可被任意智能体复用，不强制归属；首次加载把旧默认聊天档案迁移为「默认助手」，并补入选题、写作、配图、视频生成、发布五个预置节点。
- 支持自定义编排组：可按场景新建多组（如公众号、朋友圈、短视频），组内选择有序智能体节点，支持添加、移除、上下调序与启停；对话框可切换编排组，按组内节点顺序串联流转，上一节点产出作为下一节点输入。
- 对话面板输入条新增智能体与编排组切换弹层；回复气泡顶部标注产出该条消息的智能体名称，标签随历史持久化，刷新后保留。
- 移除对话面板的快捷提问候选词。

## [0.3.0] - 2026-12-08

- 工作台侧栏按写作、媒体和发布组织。设置页集中管理模型、模板与输出、发布平台和通用设置。
- 三类模型各有独立默认档案、可搜索预设和实际调用测试。生图和视频测试可预览结果。
- 支持厂商原生模型协议和兼容网关。保留旧档案设置，修复视频提示词入口误触发视频生成的问题。
- 短视频流程拆分为「生成短视频片段」与「一键合成短视频」：先按分镜逐段生成片段，再通过本机 ffmpeg 按顺序拼接为一个长视频；合成结果单独归入「AI 合成长视频」小节，可在设置中配置 ffmpeg 路径。
- 发布弹窗的封面与媒体列表为每条媒体显示缩略图预览（图片/视频首帧）；发布正文自动剔除配图任务标注（配图编号位置、图片描述、AI 绘图提示词、放置位置）与配图失败提示块，只保留可发布正文。
- 发布正文按平台自适应清洗：整段剔除内部工作流小节（短视频提示词、参考图、生成片段、合成长视频、兜底配图段）；图文平台（公众号/小红书/X）保留正文配图、剔除视频嵌入，视频平台（视频号/抖音/YouTube）正文只留口播脚本文案，图片与视频嵌入均由结构化媒体字段单独上传。
- 新增数字人口播模块：从笔记素材中选取本人形象照片与声音样本（或使用已训练形象 ID、已克隆音色 ID），结合口播文案生成数字人口播视频；成片与可选配音回写「AI 数字人口播」小节，并作为视频媒体进入发布流程。当前为兼容网关占位接入，连接配置与厂商映射待对接具体服务商时补齐。
- 生成视频提示词前先弹窗选择视频类型：口播视频要求每个分镜同时给出【画面】提示词和与文章全文对应的【口播】文案；纯画面视频以配乐和 BGM 为主、不生成口播。口播文案随片段送入视频生成接口，片段选择弹窗与回写笔记中均展示对应口播。
- 片段时长按口播文案字数自适应：按语速（默认 4 字/秒，可在设置页调整）估算每段口播所需秒数，夹在兜底时长与单段上限（默认 60 秒，可调整）之间，避免口播未播完被截断；纯画面片段沿用默认时长。参考图为可选步骤，不再作为视频生成的前置依赖。
- 生成视频片段前可绑定统一的人物形象与音色：形象照片/声音样本可从笔记素材选取、使用默认 ID，或从本地上传写入素材目录；绑定对象随每个片段送入生成接口，保证跨片段人物形象与声音一致。
- 侧栏新增第四个标签「AI」，内置对话面板：可选择后端（当前文本模型 / Claudian），在消息流中直接提问，可勾选附带当前笔记与选区；发送期间按钮禁用并显示思考中，返回结果就地回填。
- 对话面板的所选后端、附带笔记/选区偏好与消息历史本地持久化，重载后自动恢复；历史最多保留最近 100 条。
- AI 对话面板后端选择改为 chips 形态：文本模型、Claudian 可切换，其余后端（Hermes / Work Buddy / 豆包 / Claude Code / 自定义端点）置灰并提示待配置；输入框上方提供快捷提问（润色、改小红书风格、生成标题、总结要点），点击填入；选项行提供一键清空会话（二次确认后清空历史并恢复欢迎语）。
- AI 回答气泡按 Markdown 渲染标题、列表、行内代码与代码块；每条回答下方提供操作条：复制到剪贴板、追加到当前笔记（带「AI 回答」小节标题）；失败回答额外提供重试，按上一条提问与上下文重新请求。上下文提示行显示本次附带的笔记名与选区长度。
- AI 对话支持多会话：顶部下拉切换会话，可新建、重命名、删除会话（至少保留一个），各会话独立历史；首条提问自动作为会话标题；旧版单会话历史首次加载时自动迁入默认会话。
- AI 面板文本模型后端下可直接下拉切换已配置的文本模型档案，显示当前模型与端点；切换后同步到 legacy 连接配置并刷新 AI 服务。
- AI 回答改为流式输出：文本逐段回填到气泡并带光标；生成中「发送」变为「停止」，可中止并保留已输出内容，中止或失败的回答可重试；兼容网关、Anthropic、Responses 三种协议均支持 SSE 解析。
- AI 回答操作条新增「替换选区」：用回答替换当前笔记中的选中文字，无选区时给出提示；切换、新建、删除或清空会话后重置重试快照，避免跨会话误重发。
- AI 面板布局精简：移除标题下的笔记名行与上下文提示行；会话管理与模型档案选择从独立行收纳为输入条上的按钮，点击向上弹出选择层；输入框随内容自适应高度（上限 160px，超出内部滚动）；消息日志随侧栏高度弹性伸缩；快捷提问从候选池随机取 4 条；选项行「清空会话」左侧提供新建会话按钮。
- 兼容网关返回内容解析兜底：消息内容为数组（多模态文本段）或仅含 reasoning_content 时可正确提取；一次性与流式两种调用均覆盖。
- AI 面板布局再调：标题栏与标签行固定不随消息滚动；快捷提问改为 3 条并置于输入框上方；选项行「＋新建」与「清空会话」紧邻、间距固定不随侧栏宽度拉伸；面板高度约束为撑满侧栏，仅消息日志内部滚动；模型档案弹层在无档案时给出提示，并提供「管理模型档案」入口直达设置。
- AI 对话面板高度链修复：约束视图父容器与导航容器弹性高度，整栏随 Obsidian 侧栏自适应撑满、不再整体上下滚动；流式结束后若未输出任何内容，空白 AI 气泡与光标一并移除，避免残留空壳。
- 文本模型 format 错误保留原始返回摘要到内部诊断字段，不进入对外错误消息，避免泄露敏感返回。
- 修复 Obsidian 内文字模型对话持续报「服务未返回可用结果」：经 `requestUrl` 包装的响应不暴露流式 `body.getReader()`，原流式读取直接判为 format；现无 reader 时自动退回读取完整响应缓冲并按 SSE 行解析，流式与一次性两种调用均可正常返回。
- 写作侧模板分组支持隐藏：分组标题右侧眼睛按钮可收起该模块，底部托盘列出已隐藏模块、点击即可恢复；隐藏状态写入配置并持久化。
- 新建/编辑 Prompt 弹窗增加「归属模块」下拉，决定该动作显示在侧栏哪个分组；写作侧按归属分类聚合卡片。
- 写作侧分组卡片可拖拽排序：拖动分组标题手柄调整模块先后顺序，顺序写入配置并持久化；拖到其他分组内的动作按钮即改归该模块；同一分组内的动作按钮也可拖拽调整先后顺序，组内顺序随配置持久化。
- 笔记处理区块的内置动作（总结/大纲/翻译/格式化/思维导图/Mermaid）同样支持拖拽调整先后顺序，顺序写入配置并持久化。
- 笔记处理内置动作支持改名、覆写 AI 提示词与输出方式（提示词留空恢复内置默认），可移除并在下方托盘恢复；管理入口收进卡片标题行的管理弹窗，动作按钮与模板分组同款纯按钮网格，不再挂行内铅笔/垃圾桶图标。
- 笔记处理改为与模板分组同款的模块卡片，并入统一模块列表，可随卡片整体拖拽排序；卡片内部动作仍支持组内排序、编辑与移除；标题行带整卡隐藏开关，隐藏后在底部托盘点击恢复。
- 写作侧「模板」标题行右侧提供「新建」与「导入预设」快捷入口，可直接在侧栏新建 Prompt 或从预设库导入。
- 移除发布标签下冗余的「小红书排版发布」模块。

## [0.2.0] - 2026-11-25

### Added

- 多提供商模型档案：通用文本、生图、视频三类分别管理，可保存多条配置并切换当前启用项。
- 预置主流提供商与常用模型（OpenAI、DeepSeek、通义千问、智谱 GLM、Kimi、豆包、Gemini、OpenRouter、通义万相、CogView、SiliconFlow、Seedream、Seedance、可灵、Runway、Pika、Vidu 等），选择预置后自动填充端点与推荐模型，也支持完全自定义 OpenAI 兼容端点。
- 模型档案支持编辑、复制、删除与一键设为当前；文本模型提供连接测试按钮。
- 旧版单组 API 配置在首次升级时自动迁移为模型档案，原有生成流程偏好（并发、重试、轮询、配图上限等）保留不变。

### Changed

- 设置页按「通用文本模型 / 生图模型 / 视频模型」分组重构，连接配置与生成流程偏好分区展示。

## [0.1.2] - 2026-06-18

### Added

- Added an editable short-video prompt confirmation step before calling the video model.
- Added automatic draft-publishing handoff after video generation, preselecting the generated MP4 for YouTube and webhook video platforms.
- Added retry/backoff handling for retryable image and video generation failures to reduce transient 429 failures.

### Changed

- Updated the packaged release artifacts so a fresh install includes the latest publishing, image, and video workflows.
- Included the Xiaohongshu draft relay helper in the release package.

### Fixed

- Fixed generated videos not being carried into the publishing modal.
- Fixed retryable video creation failures failing immediately instead of honoring retry settings.
- Fixed retryable image generation failures retrying immediately without waiting.

### Multi-platform publishing

- Added draft publishing for WeChat Official Account, Xiaohongshu, WeChat Channels, Douyin, X, and YouTube.
- Added shared content editing, per-platform overrides, media selection, partial-failure results, and failed-only retry.
- Added direct WeChat draft creation and YouTube private uploads.
- Added a signed Webhook contract for all six platforms.
- Platform credentials remain local but are not encrypted by default.

### Added
- 公众号“一键插入图片”命令、侧边栏按钮、右键菜单和快捷键动作
- OpenAI 兼容图片 API 配置与可扩展图片提供商接口
- 已有生图提示词识别，以及无提示词文章的自动配图任务生成
- 新文章与独立素材目录输出，支持部分失败和提示词预览

### Changed
- 测试目录纳入版本控制，并增加公众号配图流水线测试

### Fixed
- 公众号配图流程始终另存新文章，不覆盖原始文章

---

## [0.1.0] - 2026-06-10

### Added

#### Core Features
- ✨ **快捷操作**：总结、大纲、翻译、格式化、思维导图、Mermaid 图表
- ✨ **自定义 Prompt**：创建和管理自定义 AI 处理动作
- ✨ **预设模板库**：25个常用模板，涵盖小红书、短视频、公众号等场景
- ✨ **选中文本处理**：只处理选中的内容，支持精准编辑
- ✨ **Claudian 集成**：发送到 Claude Code 进行深度处理
- ✨ **右键菜单**：快速访问 AI 操作
- ✨ **备份管理**：自动备份，可随时恢复
- ✨ **预览对比**：处理前预览，确认后再应用
- ✨ **统计追踪**：Token 使用量和成本统计

#### Services
- 🚀 AI Service - 支持 OpenAI 兼容 API
- 🚀 Backup Service - 自动备份和恢复
- 🚀 Statistics Service - 使用统计
- 🚀 Status Bar Service - 状态栏显示

#### Templates
- 📝 基础处理（5个）：润色、扩写、精简、提取、FAQ
- 📕 小红书（3个）：笔记、标题、话题标签
- 📱 短视频（5个）：脚本、口播、标题、评论、直播
- 📰 公众号（5个）：排版、标题、开头、配图、金句
- 🌍 翻译（2个）：中英互译
- 💻 代码（2个）：注释、解释
- 🛠 其他（3个）：SEO、第一人称、学习笔记

#### Documentation
- 📖 完整的使用说明文档
- 📖 开发者文档
- 📖 GitHub 设置指南
- 📖 后续任务清单

### Security

- 🔒 API Key 仅存储在本地，不会上传到任何服务器
- 🔒 所有 API 请求使用 HTTPS 加密
- 🔒 加强 .gitignore，防止敏感信息泄露
- 🔒 无数据收集和追踪

### Technical Improvements

- 🎨 TypeScript 类型系统完善
- 🎨 模块化架构设计
- 🎨 错误处理和边界情况处理
- 🎨 代码注释和文档完善

---

## Version History

- **0.1.0** (2026-06-10) - 首个正式版本
  - 核心功能实现
  - 预设模板库
  - 完整文档

---

## Upcoming Features

### v0.2.0 (Planned)

- [ ] 支持更多 AI 模型（Claude、Gemini）
- [ ] 流式输出支持
- [ ] 撤销功能增强
- [ ] 批量处理多个笔记

### v0.3.0 (Planned)

- [ ] 多语言支持（国际化）
- [ ] 主题支持
- [ ] 快捷键自定义
- [ ] 模板市场

---

## Migration Guides

暂无迁移指南，这是首个版本。

---

[Unreleased]: https://github.com/zfz584521-collab/obsidian-ai-workb/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/zfz584521-collab/obsidian-ai-workb/releases/tag/v0.1.0
