# Hugo 完全品牌化修改报告

| 项目 | 内容 |
|---|---|
| 日期 | 2026-08-02 |
| 工作分支 | `local/hugo-upstream-zh` |
| 技术标识选型 | **`hugo`**（未采用 `hugoman`） |
| 显示名 | **Hugo**（界面此前已部分品牌化，本次打通工程身份） |
| 改动状态 | 工作区已改完，**尚未单独 commit 品牌化大改**（见下文备份） |
| 抽样验证 | `tests/test_path_errors.py` / `test_shell.py` / `test_compaction.py` / `test_providers.py`：**65 passed** |

---

## 1. 背景与目标

此前只做了**产品皮**（窗口标题、文案、`productName: Hugo`），工程身份仍是：

- Python 包目录 `coworker/`
- 环境变量 `COWORKER_*`
- 本机状态目录 `%APPDATA%\coworker`
- Bundle ID `com.openworker.desktop`
- CLI `openworker` / `openworker-server`

本次目标：在 MIT 许可允许的前提下，将**工程身份彻底对齐为 Hugo / hugo**，同时写清**刻意未改**的上游依赖与云服务注册标识。

---

## 2. 前置双 Git 备份（已 PUSH）

因 `origin` 指向上游 `andrewyng/openworker`（无写权限），已创建个人 fork 并推送：

| 项 | 值 |
|---|---|
| Fork 远端名 | `fork` |
| Fork 地址 | https://github.com/hxr332046-sys/openworker |
| 备份分支 | `backup/pre-full-hugo-rebrand-20260802-122410` |
| 备份标签 | 同名 annotated tag |
| 备份提交 | `6594df0` — `backup: snapshot before full Hugo rebrand (coworker→hugo)` |

同批推送的历史备份（便于回滚对照）：

- `backup/pre-infra-opt-20260802-102527`
- `backup/pre-utf8-path-opt-20260802-113818`

上游 `origin` 仍保留，仅用于拉取 OpenWorker 上游；**不要**往 `origin` push 本 fork 私有改动。

---

## 3. 命名决策

| 候选 | 结论 |
|---|---|
| `hugo` | **采用**。与产品显示名 Hugo 一致；包名、目录、CLI、状态目录统一。 |
| `hugoman` | **不采用**。会与 UI「Hugo」分裂，增加认知与迁移成本。 |

说明：公开 PyPI 上可能存在与静态站点生成器 Hugo 的命名碰撞；本仓库当前以本地/桌面应用为主，包名仍用 `hugo`。若日后上架 PyPI，可另议发布名（例如命名空间包），与本次本地身份无关。

---

## 4. 已修改清单（工程身份）

### 4.1 Python 包与入口

| 原 | 现 |
|---|---|
| 目录 `coworker/` | `hugo/` |
| `pyproject.toml` `name = "coworker"` | `name = "hugo"` |
| 入口脚本 `openworker` | `hugo` |
| 入口脚本 `openworker-server` | `hugo-server` |
| 入口脚本 `openworker-connectors` | `hugo-connectors` |
| `include = ["coworker*"]` / package-data | 对齐为 `hugo*` |
| 打包 spec `packaging/openworker-server.spec` | `packaging/hugo-server.spec` |
| PyInstaller / 构建脚本中的二进制名 | `hugo-server` |

全仓库 `import coworker` / `from coworker...` 已改为 `hugo`。

### 4.2 环境变量与 HTTP 头

| 原 | 现 | 备注 |
|---|---|---|
| `COWORKER_STATE_DIR` | `HUGO_STATE_DIR` | 仍**兼容读取**旧变量（过渡期） |
| `COWORKER_API_TOKEN` 等 `COWORKER_*` | `HUGO_*` | 测试与服务端已对齐 |
| `__COWORKER_DEV_TOKEN__` | `__HUGO_DEV_TOKEN__` | Vite define |
| 请求头 `X-Coworker-Token` | `X-Hugo-Token` | 前后端一致 |

### 4.3 本机状态目录与数据库

| 原 | 现 |
|---|---|
| Windows：`%APPDATA%\coworker` | `%APPDATA%\hugo` |
| macOS/Linux：`~/.config/coworker` | `~/.config/hugo` |
| SQLite：`coworker.db` | `hugo.db` |
| 日志：`openworker-server.log` 等 | `hugo-server.log` |

**迁移逻辑**（`hugo/secrets.py` + Tauri `lib.rs` 镜像）：

1. 若新目录不存在、旧 `coworker` 目录存在 → 尝试 rename；失败则 copytree。
2. 目录内若仅有 `coworker.db`、无 `hugo.db` → rename 为 `hugo.db`。
3. 显式 `HUGO_STATE_DIR` / 遗留 `COWORKER_STATE_DIR` 时，以该路径为准，并仍做 db 文件名迁移。

> 注意：若本机同时存在 `%APPDATA%\hugo` 与 `%APPDATA%\coworker`，多为迁移时 rename 失败后走了拷贝。确认 `hugo` 目录数据正常后，可手动删除旧的 `coworker` 目录。

### 4.4 工作区元数据目录

| 原 | 现 |
|---|---|
| `<workspace>/.coworker/` | 优先 `<workspace>/.hugo/` |

兼容：若尚无 `.hugo` 但存在 `.coworker`，读写仍落在旧目录；**新建**写入使用 `.hugo`。

涉及：`config.toml`、`mcp.json`、skills、会话/内存数据目录等。

### 4.5 桌面壳（Tauri）

| 原 | 现 |
|---|---|
| `identifier`: `com.openworker.desktop` | `com.hugo.desktop` |
| Cargo 包名 `openworker-desktop` | `hugo-desktop` |
| lib 名 `openworker_desktop_lib` | `hugo_desktop_lib` |
| 前端自定义事件 `coworker:*` | `hugo:*` |
| localStorage 键前缀等 | 对齐为 `hugo:` 前缀（随机械替换） |
| 更新回落 GitHub | 指向 `hxr332046-sys/openworker` 的 `latest.json` |

`productName` / `publisher` 本来就是 Hugo，保持不变。

### 4.6 文档与仓库说明

- 根 `README.md`：产品名 Hugo；克隆/Issues 指向个人 fork。
- CI / release workflow、GUI README、ui-mocks、大量 tests：标识符已对齐。

### 4.7 许可与法律层（刻意保留，见第 5 节）

- `LICENSE`：**未改**（必须保留上游版权声明）。

---

## 5. 未修改 / 刻意保留清单（务必读完）

下列项**不是遗漏**，而是功能、合规或上游注册约束要求保留。

### 5.1 许可证与版权

| 保留项 | 原因 |
|---|---|
| `LICENSE` 全文及 `Copyright (c) 2024 Andrew Ng` | MIT 要求保留版权与许可声明；改名不等于抹掉上游版权 |
| 对 aisuite / OpenWorker 渊源的致谢表述（README「Built on aisuite」等） | 事实归属与依赖说明 |

### 5.2 上游依赖与仓库 URL

| 保留项 | 原因 |
|---|---|
| `pyproject.toml` 中 `aisuite @ git+https://github.com/andrewyng/aisuite.git@…` | 独立依赖项目，不能改成「假 hugo 地址」 |
| 文档中指向 `github.com/andrewyng/aisuite` 的链接 | 同上 |
| git remote `origin` → `andrewyng/openworker` | 继续拉取上游；推送用 `fork` |

### 5.3 Hugo Cloud / OAuth / 中继（注册标识，改了会断连）

| 保留项 | 当前值 | 原因 |
|---|---|---|
| Cloud API | `https://api.openworker.com` | 线上云服务主机名；本 fork 未自建等价服务 |
| Auth0 域名 | `opencoworker.us.auth0.com` | Auth0 租户名不可随品牌改 |
| Auth0 audience | `https://api.opencoworker.app` | 必须与 Auth0 API Identifier 一致 |
| Auth0 client_id | 原值未改 | 应用注册 ID |
| Relay WebSocket | `…/ocw-connect`（AWS API Gateway） | 生产中继端点；`ocw` 为历史缩写 |

UI 文案可叫「Hugo Cloud」，但**请求仍打到上述 OpenWorker/opencoworker 后端**。

### 5.4 官方下载 / 自动更新主端点

| 保留项 | 原因 |
|---|---|
| `https://download.openworker.com/...`（README 下载链、Tauri updater 第一端点） | 本 fork 尚无自有 CDN/签名分发域；保留以免空白 |
| 更新公钥（tauri updater pubkey） | 与现有签名体系绑定；换钥需重新发版流水线 |

已增加/调整的 GitHub 回落：`hxr332046-sys/openworker` releases 的 `latest.json`（需自行发 release 才会生效）。

### 5.5 产品概念名（不是包名）

| 保留项 | 原因 |
|---|---|
| Agent 模式文件/概念 `cowork`（如 `hugo/agents/cowork.py`） | 「Cowork」是能力模式名，不等于包名 `coworker` |
| 文案中的「同事 / coworker」语义（若仍出现在个别说明里） | 角色描述，不是工程 ID |
| STT crate 路径/历史名 `ocw-stt` 等 | 内部 crate 标识；与用户可见品牌弱相关，未做强制改名 |

### 5.6 过渡期兼容（有意留下的「旧名」）

| 保留项 | 作用 |
|---|---|
| 环境变量 `COWORKER_STATE_DIR` 仍可读 | 旧脚本/测试/sidecar 过渡 |
| 工作区目录 `.coworker/` 仍可读 | 已有仓库配置不立刻失效 |
| 本机旧目录 `%APPDATA%\coworker` 迁移逻辑 | 升级不丢会话/密钥 |

这些是**兼容层**，不是「没改干净」。后续若确认全员迁移完成，可再开一期删除兼容分支。

### 5.7 仓库文件夹名本身

| 保留项 | 原因 |
|---|---|
| 本地/GitHub 仓库目录名仍可为 `openworker` | `git clone` 默认目录名；与 Python 包名 `hugo` 分离。改 GitHub 仓库名属可选运维动作，本次未强制改 |

---

## 6. 对照总表（改 vs 留）

| 类别 | 是否改为 Hugo/hugo | 说明 |
|---|---|---|
| 用户可见产品名 | 是 | Hugo |
| Python 包 / 目录 | 是 | `hugo/` |
| CLI / sidecar 进程名 | 是 | `hugo-server` 等 |
| 环境变量前缀 | 是（兼遗留） | `HUGO_*` + 读 `COWORKER_STATE_DIR` |
| 本机 AppData/XDG 目录 | 是（兼迁移） | `…/hugo` |
| 工作区 `.hugo` | 是（兼 `.coworker`） | 新写 `.hugo` |
| Tauri Bundle ID | 是 | `com.hugo.desktop`（系统视为新应用） |
| 前端事件 / Token 头 | 是 | `hugo:*` / `X-Hugo-Token` |
| LICENSE 版权行 | **否** | MIT 义务 |
| aisuite 依赖 URL | **否** | 上游项目 |
| api.openworker.com / Auth0 / relay | **否** | 云注册标识 |
| download.openworker.com | **否**（暂） | 无自有分发域 |
| Agent 模式名 `cowork` | **否** | 能力名非包名 |

---

## 7. 使用与运维注意

1. **重装可编辑包**：开发环境需 `pip install -e .`；旧的 `coworker` 发行包应从 venv 卸载。
2. **重启桌面应用**：Bundle ID 变更后，系统可能当成新应用；旧快捷方式/自启动可能失效。
3. **确认状态目录**：会话与密钥应在 `%APPDATA%\hugo`（或 `~/.config/hugo`）。确认无误后再删旧 `coworker` 目录。
4. **Cloud 登录**：仍依赖 OpenWorker 云端；自建云之前不要改 `cloud_*` 默认值。
5. **提交**：本报告撰写时，品牌化改动仍在工作区；备份在 `6594df0` / 对应 branch+tag。需要入库时另做正式 commit，并建议 push 到 `fork` 而非 `origin`。

---

## 8. 回滚方式

```text
# 查看备份 tip
git log -1 backup/pre-full-hugo-rebrand-20260802-122410^{commit}

# 需要整树回到品牌化前快照时（谨慎：会丢掉其后未备份改动）
git switch backup/pre-full-hugo-rebrand-20260802-122410
# 或从 tag 建分支
git switch -c restore/pre-hugo-rebrand backup/pre-full-hugo-rebrand-20260802-122410
```

远端备份：`fork` 上同名 branch / tag。

---

## 9. 后续可选工作（未做）

- [ ] 将本次品牌化正式 commit，并 push 到 `fork`
- [ ] 删除过渡兼容：`COWORKER_STATE_DIR`、`.coworker` 回退
- [ ] 自建下载域 / 更新签名，去掉 `download.openworker.com`
- [ ] 自建 Cloud 后替换 `api.openworker.com` 与 Auth0 租户
- [ ] GitHub 仓库改名为 `hugo`（可选；与包名对齐）
- [ ] 清理本机残留 `%APPDATA%\coworker`（确认迁移后）
- [ ] 全量 `pytest` + GUI e2e / `tauri build` 回归

---

## 10. 一句话结论

**给用户看的名字、给本机用的包名/目录/进程，已经统一为 Hugo / hugo；给法律看的 LICENSE、给云服务看的 OpenWorker/opencoworker 注册地址、给依赖看的 aisuite 上游 URL，按合规与可用性要求原样保留。**
