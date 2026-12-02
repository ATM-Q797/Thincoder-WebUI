# 内核兼容矩阵与升级回归

## 单一事实源

兼容矩阵在根目录 `kernel-compat.json`。运行时闸、`verify:kernel`、`regression` 都读它，代码里不再散写版本号。

```json
{
  "webui": "0.14.1",
  "policy": "exact",
  "current": { "thincoder": "0.12.84", "core": "0.11.5" },
  "verified": [
    { "webui": "0.14.1", "thincoder": "0.12.84", "core": "0.11.5", "date": "2026-12-02" }
  ]
}
```

## 当前已验证组合

| WebUI | thincoder | @thincoder/core | 状态 |
|---|---|---|---|
| 0.14.1 | 0.12.84 | 0.11.5 | 已验证 |

## 固定命令

```bash
npm run verify:kernel   # 版本 pin、lock、实装、矩阵、适配层自检
npm run regression      # 临时 HOME 启服务，跑不依赖模型的接口回归
npm run check           # verify + regression + commands.test + build
```

`npm run check` 是升级与发版前的唯一固定入口。任何一项红，不发布。

## 升级步骤

1. **选目标组合**：从内核发布说明选定 `thincoder` 与 `core` 的一对版本。
2. **改精确 pin**：`package.json` 写确切版本，不用 caret；Node 仍 `>=24`。
3. **重装**：`npm install` 生成新 lock，再 `npm ci` 验证可复现。
4. **更新矩阵**：`kernel-compat.json` 的 `current` 与 `verified` 加这一对；保留历史条目。
5. **跑自检**：`npm run verify:kernel`，缺模块/导出/版本不符会直接失败。
6. **跑回归**：`npm run regression`，接口链路必须全绿。
7. **手动冒烟**：真实模型一轮对话、一次审批、一次回退；`npm run check` 不调真实模型。
8. **发版**：升 WebUI 版本，更新 `CHANGELOG.md` 与本文矩阵。

## 运行时策略

- 只接受 `verified[]` 里列出的组合；in-process 路线不在列表内直接拒绝启动。
- 拒绝信息同时给出当前版本与已验证列表，便于现场判断。
- 新增组合必须同时更新矩阵与回归；不能只改代码里的版本号。

## 回归覆盖

`scripts/regression.mjs` 在临时 HOME + 临时项目下启动服务，覆盖：

- `/api/version` 与矩阵一致；
- 加项目、`/api/state` 含项目；
- 队列结构、队列恢复；
- 新建会话、草稿保存/往返；
- `/api/completions` 结构、会话列表。

不覆盖：真实模型回合、审批弹窗、diff 渲染、桌面通知、局域网访问。这些走手动冒烟或 UI 验收。

## 矩阵维护

- 每次发版只追加一条 `verified`，不删历史；`current` 指向本版实际 pin 的那一对。
- `notes` 写清验证范围与已知缺口；`date` 用发版日。
- `webui` 字段必须等于 `package.json` 的 `version`，`verify:kernel` 会校验。

## CI 与本地一致性

CI 用同一条命令：

```bash
npm ci
npm run check
```

回归用 `THINCODER_WEBUI_COMPAT_PATH` 注入一份没有已验证组合的矩阵做启动闸反证；生产不要设置该变量。

本地也只用这一条，避免“CI 绿、本地靠人记”。

## 失败处理

- `verify:kernel` 红：先修版本 pin / lock / 矩阵，不要改检查脚本绕过。
- `regression` 红：按失败项修服务端接线；修完重跑整套 `npm run check`。
- 手动冒烟红：在矩阵 `notes` 记录缺口，必要时把该组合标记为未验证，不发布。
