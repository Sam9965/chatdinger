# Chat Dinger Agent 维护指南

## 架构与约束

Fork 基于 upstream GitHub 2.0.31（f32857ae），2.0.36 是本 Fork 版本号，不代表合入商店 2.0.32 未公开的改动。
`background.js` 每小时/失败恢复时刷新官方 https://chatdinger.com/selectors.json，写入 `customSelectors`。
面板保存 `localMainButtonSelectors`，一行一条 CSS selector，最多 12 条，每条最多 240 字符；非法 CSS 不保存；空列表只清本地。
`content.js` 合并本地、远程、内置规则，去重并传给 `detector.js`；自动恢复不得用原始远程结果覆盖合并结果；已有标签页通过 storage.onChanged 生效。全局 Reset 会清除本地规则。
`shared.js` 负责状态识别；`detector.js` 负责开始、结束、取消、切换会话；`background.js/offscreen.js` 负责声音。不要将找不到按钮等同于生成完成。

## Plan A：用户向导（默认，先证据后修复）

用户只需要打开**有问题的 GPT 标签页** → 点击扩展首页的 **Start diagnosis** → 关闭弹窗、在同一个标签页正常发送一条能复现故障的消息 → 等网页自然完成 → 再打开扩展，选择是否听到声音（可选）→ **Finish & copy report** → 将报告粘贴给 Agent。不需要 F12、不需要 tab ID、不需要手动抓 DOM。可在新建或已有对话中测试；后台响铃问题可正常切换标签页。扩展以临时 session storage 记住测试标签页，其他标签页打开弹窗也可结束并复制原录制，或点击 Open test chat 返回。不要中途刷新、关闭测试标签或主动 Retry connection；自动恢复保留原行为。若需要重复导出，点击 Copy report again；Discard 清除本轮报告；Start a new diagnosis 开新轮次。

诊断是按标签页、仅用户主动开启的内存会话，关闭弹窗不停止；无录制时不安装诊断观察器或定时器。45 分钟自动结束，保留首 8 个及最近的变化采样（总计最多 48，记录丢弃数），每秒兜底采样，DOM 变化节流补采样；后台定时器可能被浏览器限频，不能保证捕获极短变化。结束后保留报告供重新复制，页面刷新/关闭则丢失。录制不主动请求服务器、不发送报告、不修改选择器、不改变通知状态机；现有自动恢复/可选错误报告仍按原设置运行。

报告 format 3 包含本地/服务器/内置 selector 列表（selectorSets 去重，每个样本用 selectorSet 索引关联；dom.matches 数组按该配置的顺序排列）与每阶段匹配数、候选控件的有限属性、状态信号、配置指纹、声音事件及用户听感。候选控件独立于已配置 selector 捕获；未知 label/id 做脱敏，占位符不代表实际属性值；不采集聊天文本、输入值、URL、Cookie、Token 或整页 HTML。自定义 selector 是用户提供的配置，分享前检查其中没有私人字符串。报告仅手动复制或保存文件，不自动上传。

Agent 优先分析单份报告：开始/中途/结束的样本、配置指纹是否变化、`globalControls/scopedControls`、匹配数、`buttonState`、`busy/idle/tracked`、`response_start/response_end`、`sound.events` 与用户听感。报告的 detector.traceStartedAt 可将 events.ms 对齐到 startedAt；最终声音和检测事件按本轮开始时间过滤。不能把不同标签页/不同轮次混当一次，也不能把被截断/未采到的信号视为不存在。若能通过补充面板 selector 修复，则给出精确规则和复验步骤，无需改代码。若没有录到必要证据，再执行 Plan B。

### 长 Thinking / 中途恢复：异常优先记录

诊断期间自动记录 detector 的 trace 转换事件，不要求用户在故障发生时点任何按钮。不改变检测状态机或自动恢复策略。特别关注：

| checkpoint.kind | 含义 |
|---|---|
| controls_gap | 已跟踪的回答，生成和空闲信号均消失；可能是控制丢失或页面阶段切换，不等同于真实故障已证实 |
| controls_restored | 生成/空闲信号重新出现，结合 response_end 判断是否真正完成 |
| tracking_ended_during_gap / tracking_reset | 跟踪丢失或重置；检查会话切换、取消及恢复 |
| detection_failure | 检测器报告 controls_missing / generation_unconfirmed / generation_stalled 等代码 |
| selector_update / selector_refresh_failed | 配置合并或恢复请求失败；比对更新前后的 selectorRevision 和来源数量，不能把未改变指纹的刷新视为规则变更 |
| audio_failure / capture_failed | 音频回执异常或诊断采样失败 |

每个 checkpoint 保存精确触发事件、上一份采样 before、随后采到的 after。后者是事件之后的真实 DOM 采样，不保证等于发生瞬间（浏览器后台限频或短暂 DOM 变化可能错过）。即使普通样本淘汰，独立保留 checkpoint。timeline 保留前 24 条及最近事件，最多 160 条；checkpoint 前 6 个及最近事件，最多 16 个；普通样本仍最多 48。三种淘汰分别以 droppedEvents / droppedCheckpoints / droppedSamples 报告，不能将计数非零后的未记录事件视为从未发生。timeline.ms 相对于本轮 startedAt，detectorMs 相对于 detector.traceStartedAt。

分析历史的“255 秒控件消失、最后仍响铃”时：先找 controls_gap，检查事件 globalControls/scopedControls 和 before/after 的 dom.matches、候选控件及 selectorRevision；再检查 selector_refresh_start/result、selector_update 与 controls_restored 的先后顺序；最后检查 response_end、sound started、用户 heardSound。如果控件先丢失、之后才刷新配置，不能反推刷新是最初原因。若配置指纹不变但候选按钮/匹配数改变，更支持 DOM 或作用域变化；若候选控件仍在且匹配但状态无法识别，检查 shared.js。证据不足时明确标注，不要直接修复。

### 报告大小及交付

- 导出的 JSON 顶层先放 `project`（默认 `Sam9965/chatdinger`，Settings → Diagnostics → Project name for AI diagnosis 可修改，保存空值恢复默认）和固定英文 `instruction`（要求参照项目维护指南分析诊断结果并给出可能原因与修复建议）。直接粘贴报告或附上完整文件即可，无需再手写提示词。原 format 3 数据字段保持不变；旧 Copy diagnostics 快照也附上这两个字段。
- 项目名仅保存在本地 `diagnosticProject`，不用于远程请求；限制 120 字符、单行。完整、压缩及最小摘要均保留项目名和指令，且计入复制字节预算。

- Finish & copy report 优先复制完整报告；超过 48 KiB（49152 UTF-8 字节，产品自行设定的保守预算，不是操作系统或聊天平台的固定剪贴板上限）时自动生成合法 JSON 摘要。
- 摘要优先保留 checkpoint、关键 trace（开始/结束、重试、声音、配置变更）、异常前后 DOM 和引用的 selectorSets，再补充普通样本。export.mode=compact；export.omittedSamples / omittedEvents / omittedCheckpoints / omittedCheckpointFrames 是复制阶段的额外省略数量，与采样阶段 dropped* 区分。summaryOnly 标识只保留状态摘要的帧；selectorSets 可能包含 null 占位以保留原始索引；不允许截断 JSON 字符串或把省略的字段当成 false。
- Save full JSON 直接保存完整的已保留录制（仍受录制阶段的有限容量约束），用户可把 .json 文件作为附件交给 Agent；剪贴板或聊天输入框仍无法粘贴时，优先使用文件。无需执行第二次复现。
- Agent 收到摘要先判断现有证据是否足够；若需要被省略的 DOM 或事件，要求用户点击 Save full JSON，而不是立即启动 F12 Plan B。下载文件、复制报告均须由用户主动操作。

## Plan B：开发者手动诊断（仅当 Plan A 无法定位）

1. 点击 Test：若无声，检查音频；若正常，继续检测状态排查。确认 Alerts 和 Active-tab dings。
2. 打开受影响 GPT 标签页，面板 Settings → Diagnostics → Copy diagnostics。选择器配置见 Advanced: DOM selectors。
3. 如需指定后台标签，打开 chrome://extensions/ → 开发者模式 → Chat Dinger Service Worker → Console，运行 [collect-extension-diagnostics.js](collect-extension-diagnostics.js)（填入正确 tab ID；未填写只列 ID）。不执行修复、不刷新配置。
4. 新建或已有对话发送长 Thinking 问题，记录是否响铃；保留同一个 tab ID。读取完成后的诊断。若仍缺信息，在发送前/生成中/完成后三次运行 [inspect-selector-matches.js](inspect-selector-matches.js)：GPT 页 F12 Console 的执行环境选择 Chat Dinger，不是默认 top。另可使用 upstream `scripts/capture-chatgpt-controls.js`；生成期间用 Ctrl+Shift+C 选择实际停止按钮，然后在 Console 执行 `copy(($0.closest('button, [role="button"]') || $0).outerHTML)`。若按钮不在输入框也要记录。提交前检查输出，删除任何私人属性；禁止复制消息正文、页面 HTML、URL、Cookie 或 Token。
5. 对比与 Plan A 相同的证据；必要时增加特定阶段采样。仅在证据明确后改代码。

| 证据 | 修复入口 |
|---|---|
| 找不到控件 / generation_unconfirmed | 先补面板 selector，验证匹配实际控件 |
| 匹配但 isGenerating 错误 | shared.js 状态分类 |
| 开始后 controls_missing 或没有 response_end | detector.js，检查各阶段 DOM；不能直接将缺失视为完成 |
| response_end 有但无 requested/started | content/background/offscreen，检查主动静音与音频 |
| 配置保存后恢复丢失 | 检查独立 storage key、storage change 和 recovery 调用链 |

## 已知 2026-12-10 中文界面案例

停止按钮只有 aria-label="停止"、size-token-button-composer、bg-neutral-solid 等属性，无旧 id/data-testid；旧选择器在生成期间匹配 0。shared.js 已识别 stop-label。面板追加 `button[aria-label="停止"]` 实际验证能识别开始/结束并响铃；本 Fork 内置更窄的 `button.size-token-button-composer[aria-label="停止"]`，避免把无关的中文停止控件当作生成。面板可以追加更宽的规则，但必须验证误报。
另一次长响应在约 255 秒后控件消失，发生三次 controls_missing，约 603 秒后响铃；无法仅凭日志判定是远程覆盖还是 DOM 切换。不要声称已解决该问题；用三阶段/多阶段采样验证。
注意旧版的 selectorRevision 回到原值可能是服务器覆盖的线索，不能仅凭它证明覆盖发生时间。

## 验收

- `npm ci` / `npm run check` / `npm run package`；本地规则不被远程刷新或恢复覆盖，非法/空值、重复规则、重载持久化、清除本地、全局 reset。
- Chrome 加载未打包 Fork，禁用原版，分别验证新建/已有对话、中文停止控件、长 Thinking 与工具调用、后台标签页、手动停止不误响、只响一次。服务端自动刷新后重复测试。不可将 jsdom 测试当作浏览器证据。
- 向导验收：未启动无额外录制，开始后关闭/重开弹窗，自动捕获未匹配控制、配置更新及长回复变化；结束复制/手动复制兜底/再次复制/丢弃/超时；新建对话和后台标签；无聊天文本，无自动上传；与正常通知互不干扰。额外验证：中途控件丢失后经历大量普通采样和 trace，关键 checkpoint 仍在；短暂 gap 的精确事件保留；大体积含中文/emoji 报告按 UTF-8 字节预算压缩，合法 JSON、明确省略数量，完整文件可导出且报告内容不变。
- 若需要更新上游，先比较变更与测试，保留独立配置；无需新建自己的配置服务器。
- 分支/提交中记录 SHA、测试命令与结果、实际未验证项，优先小范围修复，不重写状态机。
