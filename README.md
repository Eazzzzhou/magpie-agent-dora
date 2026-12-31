# Dora SSR for Magpie

在 Magpie 的 **Agent** 页为多萝珍奇选择模型和路由组，在 **资源库** 给 Dora 分配技能和指令。回到 Dora 网页编辑器，可以在同一段对话中切换模型。

Connect **Dora SSR** on Magpie’s **Agents** page. Assign skills and instructions in **Library**, then start a new Dora task. Pick a model for the next message in Dora’s own chat panel. This community plugin runs on the same computer as the desktop engine.

![Magpie 的 Dora SSR 接入开关和可见模型列表](docs/magpie-agent.png)

## 安装与连接

需要本机的 [Magpie](https://usemagpie.ai/) 和 [Dora SSR 桌面版](https://github.com/IppClub/Dora-SSR/releases)。实测环境为 Windows x64、Magpie 0.1.8055、Dora SSR 1.10.4.5。请先在 Magpie 中配置好可用的聊天模型。

1. 启动 Dora，在 [本机网页编辑器](http://127.0.0.1:8866/) 打开 **引擎配置 → Agent 配置 → 大模型 API** 一次。Dora 会初始化自己的模型表。
2. 选择一种方式安装插件。

   从 GitHub 安装当前主分支。旧版 `v0.1.0` 仅支持模型接入，升级前请先断开并移除旧版。

   ```sh
   magpie plugin add "github:Eazzzzhou/magpie-agent-dora"
   ```

   也可以下载源码，解压后进入含有 `package.json` 的目录，执行以下命令。Magpie 从该目录加载插件，安装后请保留目录。

   ```sh
   magpie plugin add .
   ```

3. 打开 Magpie 桌面端，在 **Agent → 本机** 搜索 **Dora SSR**。首次未显示时，点击搜索框旁的 **重新检测本机的 Agent**。
4. 打开 **将 Dora SSR 接入 magpie**，在旁边的模型列表勾选要显示的模型。Dora 支持聊天和工具调用，建议选择支持工具调用的模型。
5. 等待几秒，刷新 Dora 网页编辑器。打开项目，在输入框右下角的 **下一轮使用的模型配置** 中选择 `Magpie · 服务商/模型`。修改可见列表后，刷新页面可重新读取配置。

![在 Dora 中切换两个本地测试模型后的对话](docs/dora-models.png)

截图中的 `fixture/cedar` 和 `fixture/maple` 是本地测试模型。实际列表由 Magpie 决定。

## 技能和指令

1. 在 **资源库 → 技能** 选中技能，在接收它的 Agent 中勾选 **Dora SSR**。支持直接分配和技能路由。
2. 在 **资源库 → 指令** 勾选 **Dora SSR**，可添加 Dora 专用的补充指令。
3. 保持 Magpie 运行，等几秒后在 Dora 新开任务。指令会随任务加载，普通技能由 Agent 按需读取。

分配对当前 Dora 工作目录下的各项目生效，包括使用其他模型的任务。关闭模型接入开关会保留分配。要撤销，请在资源库取消勾选。插件会保留 Dora 中已有的同名目录。只分配信任的技能，依赖外部命令或 MCP 的技能仍受 Dora 内置工具限制。Dora 1.10.4.5 的内置 Agent 暂不支持分配 MCP 服务器。

## 推理和图片分析

在 Magpie 的 Agent 页调整推理强度，网关会为支持的模型应用设置。选择 Magpie 标记为支持图片输入的模型时，Dora 调用 `analyze_image` 会把图片经本机网关发送到该模型或路由组。仅在允许发送项目图片时使用这项功能。

## 命令行操作

保持 Magpie 桌面端或 `magpie serve` 运行。也可用命令行控制接入开关。

| 操作 | 命令 |
| --- | --- |
| 查看插件和接入状态 | `magpie plugin list` 和 `magpie dora` |
| 连接 | `magpie dora provider magpie` |
| 设置推理强度 | `magpie dora effort high` |
| 断开 | `magpie dora disconnect` |

命令中的 `dora` 也可以写成 `dora-ssr` 或 `dorassr`。

**停用或卸载前**，先在运行中的 Magpie 里取消 Dora 的技能和指令分配，关掉 Dora 的模型接入开关。等待几秒，确认工作目录 `.agent/skills` 中的托管链接已移除，刷新 Dora 确认未手改的模型配置已消失，再移除插件。若先停用了插件，重新启用后即可执行上述清理。

## 数据与限制

- 仅连接同机 HTTP 回环网关。模型请求通过 Magpie 转发给你选择的服务商。插件不接收服务商的原始密钥。
- Magpie 把本地网关地址、网关访问密钥和可见模型写入 `~/.config/magpie-dora/connection.json`。Dora 需要在本机数据库中保存网关密钥。请保护这两个文件，不要分享数据库、连接文件或包含密钥的截图。
- 插件在 Dora 的 `LLMConfig` 表为每个模型新建一行，另用 `MagpieDoraV1` 表记录行号和内容摘要。同名用户配置始终优先。移除可见模型或断开时，仅清理内容未变的托管行。断开后空的记录表会保留。
- **在 Dora 里手动编辑托管行会让该行脱离管理**，其中的网关密钥可能继续保留。建议在 Magpie 里调整可见模型。需要保留自定义参数时，请另建一份配置，使用独立名称。
- 第一次没有模型时，请确认 Magpie 已启动、Dora 已初始化大模型配置、可见列表非空，并检查是否有同名配置。数据库忙时，插件会在下次轮询重试。
- 目标是桌面版 Dora 的内置 Agent。在线 Studio、手机与跨设备网关暂不支持。macOS 和 Linux 的路径有测试覆盖，尚未在这两个系统实机联调。

## 开发与许可

使用 Bun 运行 `bun test`。安装 Magpie 后，`bun run test:magpie` 会在临时目录创建独立配置、测试数据库和本地模型服务，验证安装、请求路由和断开恢复。详见[开发与发布检查](docs/development.md)。

本插件为独立社区项目，采用 [MIT 许可](LICENSE)。Dora 图标来自 [Dora SSR](https://github.com/IppClub/Dora-SSR/blob/7cfddd247b991a051cf315f2eaf98de9f38f491c/Docs/static/img/site/logo.svg)，许可见 [LICENSE-Dora.txt](LICENSE-Dora.txt)。
