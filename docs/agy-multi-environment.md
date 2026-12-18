# Antigravity 多账号后台查询可行性 · 2026-12-13

## 2026-12-15 · 单机单 Windows 用户

日常使用只有一台电脑和一个 Windows 用户，在 Antigravity 内切换账号。目标是每个账号授权一次后独立自动查询。多个 Windows 用户、第二台设备、虚拟机和 WSL 均不作为产品使用前提。下方多环境检查仅保留为可选研究记录。

本机和[官方 Windows x64 发布清单](https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/windows_amd64.json)均为 1.5.31。复查了本机版本、帮助、[官方用量命令](https://antigravity.google/docs/cli/commands/usage/)及[公开授权范围](https://developers.google.com/identity/protocols/oauth2/scopes)，尚未找到允许按邮箱读取非当前账号个人套餐额度的官方入口。没有自动切换账号或保存登录凭据。

当前可验证的进展是跟随本人切号。开启后台定时刷新后，打开面板先显示已有数据，再异步核对本机 CLI 身份。30 秒内不重复触发打开检查，面板可见时约每分钟核对一次，隐藏时约每 5 分钟核对一次。检测到变化时立即查新账号额度，未变化时保留原额度刷新间隔。短于检查间隔的切换可能漏过，图形客户端切号也需要 CLI 实际反映变化。手动刷新不受打开检查的间隔限制。

### Windows 原生隔离与官方 CLI · 2026-12-15

测试目标是同一个 Windows 用户下 A 和 B 各自完成一次官方授权，后续按需查询时互不切换。判断分三步：隔离进程能否运行、状态能否分别保留、官方登录能否分别生效。前两步通过不代表第三步通过。

| 选项 | 核查结论 |
| --- | --- |
| 官方 CLI 配置 | 1.5.31 的 `agy help login` 仅列出登录方式和状态检查，`agy help usage` 只有输出选项。[官方命令参考](https://antigravity.google/docs/cli/reference/)中的 `--settings` 只覆盖本次用户设置，未找到独立账号选择参数。 |
| 普通进程或 MSIX 打包 | [MSIX](https://learn.microsoft.com/en-us/windows/msix/msix-containerization-overview)区分普通桌面进程和 AppContainer，只有安装包或不同数据目录不足以证明登录分离。 |
| Windows Sandbox | [微软说明](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-faq)指出退出会丢弃更改，不满足一次授权长期复用。 |
| 独立 AppContainer | [微软文档](https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-for-legacy-applications-)支持未打包应用使用独立容器配置。可按需创建进程，无须常驻虚拟机。必须单独验证与官方 CLI 的兼容性。 |

[Google 登录说明](https://antigravity.google/docs/install/)指出 Windows 上 CLI 使用系统凭据管理器。微软的 [PasswordVault 文档](https://learn.microsoft.com/en-us/uwp/api/windows.security.credentials.passwordvault)描述了特定 API 的容器隔离，不能据此推断 CLI 使用该 API 或已具备独立登录。没有读取、修改或迁移登录凭据。

**实验边界。** 本机 Windows 11 25H2，内部版本 26200。工具位于 `desktop/src-tauri/examples/agy-windows-isolation.rs`，仅供开发验证，默认不创建配置。普通测试只校验子进程环境变量和版本格式。实际实验需要单独授权，每轮只创建两个随机命名的临时配置。只允许无网络能力的标记程序和原版 CLI 的版本、帮助命令。退出后核对删除结果和临时目录。没有改动日常桌面端、系统权限或全局环境变量。

- 首轮创建成功，但启动测试程序返回 203，两个配置均已清理。根据[微软启动示例](https://learn.microsoft.com/en-us/windows/win32/secauthz/implementing-an-appcontainer)补齐容器级本地数据目录和临时目录等必要路径。
- 第二轮已启动测试程序，标记步骤报拒绝访问（5），导致后续 CLI 检查未执行。两个配置均清理完毕。调整实验，拆开容器身份、各目录读写和 CLI 启动检查，避免将某个目录不可写误判为官方 CLI 不兼容。

**第三轮实测（最后一对临时配置）。** 同一 Windows 用户、默认安装路径的同一个 `agy.exe`。每次读取标记均重新启动进程，未切换用户或重启系统。

| 检查 | 观察结果 |
| --- | --- |
| 进程身份 | A、B 的测试程序均确认在 AppContainer 内运行 |
| 手工指定的 LocalState | A 首次写入标记返回拒绝访问（5），未继续在这个目录测试 B |
| Windows 返回的应用数据目录 | A 写、B 写、B 读、A 读共四步通过。两个进程分别能读自己的标记，打开另一方标记均被拒绝。外部测试程序核对了文件实际位置和内容 |
| 容器临时目录 | 同样四步通过，临时目录不能承担长期持久化 |
| 官方 CLI | A、B 直接执行同一份原版 1.5.31 的 `--version`、`usage --help` 和 `help login` 均成功。版本命令单次耗时分别为 1054 和 411 毫秒，不能代表查询性能 |
| 清理 | 两次删除调用成功，实验前、后及复查的测试配置目录数量均为 0，辅助进程残留 0，原版 CLI 文件 SHA-256 前后一致 |

实测后删除了从未触发的复制 CLI 备用分支，并收紧判断，必须由应用数据目录通过检查，不能仅凭临时目录通过就判定成功。修改后仅运行编译和常规测试，未再次创建 Windows 配置。此前三轮的临时配置授权均已使用完毕。

**前三轮边界。** 这解决了本机运行原版程序和普通文件隔离的问题。标记由测试程序写入，不是 CLI 登录记录。前三轮没有调用 `login --status`、实际用量接口或系统凭据 API。

### 登录状态比对 · 2026-12-15

**当前结论：阻塞。** 现有 AppContainer 配置无法证明登录独立，暂不尝试第二个账号登录，也不接入多账号后台轮询。此结论限定于本机、当前 CLI 和无网络能力的临时容器，不推断所有 Windows 隔离方案都不可行。

用户另行批准两次仅查状态的实验，每次使用一对全新临时配置。按本机 → A → B → B → A → 本机的顺序运行官方 `agy login --status`。用内存管道接收输出，只输出状态类别和退出码，未保存邮箱或原始命令输出。未直接访问凭据，未登录、切号或查询额度。

| 条件 | 四次容器命令的共同结果 | 本机与清理 |
| --- | --- | --- |
| 沿用文件隔离实验的最小环境 | 退出码 1，包含用户目录错误提示，没有明确未登录提示 | 本机前后同一账号，两个配置均已删除 |
| 在容器自己的数据目录内设置独立的 USERPROFILE、HOME 和 APPDATA，并使用空用户目录作为工作目录 | 退出码 1，均出现未登录提示、凭据服务关键词和拒绝访问提示，用户目录错误消失 | 本机前后同一账号，两个配置均已删除 |

两轮均核对了安装目录 CLI 文件哈希未变。复查测试配置目录和辅助进程均为零。两次授权已用完，普通构建和测试不会再次创建容器或查询真实账号。

[官方命令参考](https://antigravity.google/docs/cli/reference/)说明登录检查以退出码区分登录状态。实际发现，退出码 1 可能伴随读取错误，因此不能当作容器可独立授权的证据。实测时工具将两轮均判为无法确认，随后用虚构输出补充了缺少用户目录和凭据访问被拒绝两类回归测试，没有再次实测。桌面查询失败提示也已改为无法确认登录状态，避免误导用户反复登录。

重新评估这条路线的前提是官方提供可独立选择的登录配置，或明确支持当前隔离环境的登录方式。不以放宽系统权限或共享本机凭据解决此问题。

产品接入条件：

1. 共用同一份原版程序，只分隔状态。当前 Windows 版可执行文件约 294 MiB。本机实测无需为两个账号额外保存约 588 MiB 的副本。
2. 仅在获得单独授权后核实官方登录链路。先确认环境 B 不会继承 A 的登录，避免覆盖 A。只有本人通过官方界面授权 B 后，A、B 各自连续两轮稳定且不同，反向查询和重启复查仍成立，才可判断独立授权有效。即使成立也要处理授权到期或被撤销的情况。
3. 若需要修改系统权限、搬运凭据、自动切换账号，或任一环境影响另一边的登录，立即停止该路线。未通过前不接入调度器，不根据标记文件或帮助输出创建账号卡片。

### 单用户浏览器资料隔离实验 · 2026-12-15

[Google 登录文档](https://antigravity.google/docs/install/)说明 App、CLI 和 IDE 共用本机身份。[Chrome 个人资料](https://support.google.com/chrome/answer/2364824)可以隔离浏览器数据。QuotaPilot 已有的独立 Chrome 目录适合验证网页身份，不能据此认定桌面 CLI 已获得多个授权。

[Antigravity Web](https://antigravity.google/docs/getting-started/?tab=web)支持浏览器登录。[设置文档](https://antigravity.google/docs/settings/)介绍了应用中的模型额度卡，未确认网页版具有同样的入口、账号标识和完整数据。需要先验证这些条件，再决定能否申请用户同意后按资料定时查询。

扩展 0.3.7 增加一次性页面检查。用户主动打开扩展时，Chrome 的 [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) 提供临时标签页访问权。只有在 `https://antigravity.google.com` 点击「检查当前页」才执行检查。仅检查主页面的可见 Google 账号按钮和带明确标题的模型额度区域。检查代码不读取登录凭据，不返回邮箱、百分比或原文，不保存或上传。它不会启动后台任务、认证卡片或更新额度。

离线复测运行 `node scripts/test-agy-web-isolation.mjs`，要求本机有 Chrome。两个临时资料 A、B 依次写入虚构标记，关闭后按 B、A 顺序重新打开。所有页面均由测试提供，网络关闭。验证了标记互不覆盖、英文零余额、中文周额度、冲突账号、隐藏内容、已用百分比、跨行重置提示以及弹窗入口。弹窗使用真实 HTML 和脚本，Chrome 扩展 API 为模拟。脚本关闭浏览器后删除临时资料。初次弹窗检查曾等待折叠区域可见，已改为仅等待该区域加载，并单独断言实际按钮是否可见。

### 已登录网页只读核查 · 2026-12-15

经用户授权，仅查看已有登录状态下的 [Antigravity Web](https://antigravity.google.com/) 首页。可确认账号标识，页面为 Remote Control Instances 列表。未找到模型设置入口、用量条、剩余百分比或重置时间。未连接实例、登录、切号、发起任务或更改设置。没有记录真实账号、设备标识或凭据。

[官方网页说明](https://antigravity.google/docs/getting-started/?tab=web)区分远程控制与云端工作区。[设置文档](https://antigravity.google/docs/settings/)描述的 App 模型额度卡不能证明当前网页也有相同数据。本轮仅确认这个登录状态下的列表页无法提供所需字段，其他账号或不同页面仍未知。

扩展 0.3.8 增加远程控制列表提示。检测到列表但没有额度区域时保留历史记录，不把缺失数据当成零余额。用虚构页面检查了列表、列表与模型卡并存、聊天内容中的同名标题。真实页面采用浏览器只读检查，未安装或执行新版扩展。

暂不接入网页轮询。只有已登录网页能明确核对身份、模型、剩余量与对应重置时间，且与官方 CLI 口径一致，才继续验证两个独立资料的授权、重启后的登录保持和失效保护。当前不需要新建浏览器资料来重复检查同一列表页。

### 本地路由与开销

打开面板、后台时钟和手动刷新共用桌面进程内的查询逻辑。原先切号时先查身份，开始读额度前又查一次。现在把首次检查结果和同一 CLI 路径传给采集器。读完用量和可选积分后仍要复核身份。手动刷新开始后，先前未完成的轻量检查结果会被丢弃。暂停自动刷新时不会启动新的自动检查。

在不含额外手动或定时额度刷新的模拟一小时中，60 次隐藏状态时钟触发了 12 次身份检查。此测试只覆盖调度次数，未测真机耗电或性能。

[Google 桌面 OAuth 回调说明](https://developers.google.com/identity/protocols/oauth2/native-app)允许用本机回环地址接收系统浏览器的授权响应。回调仅能接收获准的权限，不会给普通 Google 登录增加个人套餐额度读取能力。[官方 CLI 用量命令](https://antigravity.google/docs/cli/commands/usage/)也没有按邮箱选择身份的参数。因此当前不新增监听端口、代理或常驻服务。若官方以后提供相应授权范围和查询接口，再使用按需开启的本机回调。无需更改系统网络设置。

此前仅保存一个本机认证标记，切换后仅靠 Antigravity 认证的旧卡片可能消失。现在按账号保留上次核对时间和历史记录，重启后等待重新核对才标记当前身份。历史记录不参与桌面 Antigravity 实时推荐，自动复位单独标示。测试使用虚构身份与临时目录；未运行真实账号查询。后续验收需观察实际 A → B → A，分别确认仅当前账号时间更新、历史卡片保留、退出时取消当前标记。此验收不能代替非当前账号独立查询验证。

## 依据与范围

2026-12-13 补查了本机 `agy --version`、`agy usage --help`、`agy help login` 和[官方 Windows 安装脚本](https://antigravity.google/cli/install.ps1)指定的 [x64 发布清单](https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/windows_amd64.json)。当日两边都是 1.5.30。仅查看版本、帮助及公开资料，未执行安装、登录或实际用量查询。

- [CLI 参考](https://antigravity.google/docs/cli/reference/)和本机帮助均未列出按账号选择用量的参数。[用量说明](https://antigravity.google/docs/cli/commands/usage/)也明确指出 Gemini API 密钥模式无法使用这条命令。
- 在 [Google 公开授权范围](https://developers.google.com/identity/protocols/oauth2/scopes)中未找到用于读取个人 Antigravity 套餐余量的专用授权。普通 Google 登录只能确认身份。将来若有获准的授权范围，按 [OAuth 政策](https://developers.google.com/identity/protocols/oauth2/policies)使用系统浏览器，不把登录页嵌入应用。
- 以下为 12 月 13 日的备选验证方案。单机多账号独立查询仍需官方支持的多身份选择方式。

- 本机 Windows 11 企业版，64 GB 内存、16 个逻辑处理器，WSL 2.6.3 已安装，当前用户没有 Linux 发行版。Hyper-V 虚拟机管理服务在运行。未找到 Docker CLI 或常见路径中的 Docker Desktop。
- 本机 agy 1.5.30。三个并发进程从不同工作目录执行登录状态检查，均指向同一个账号。未执行新登录或退出。[Google 登录说明](https://antigravity.google/docs/install/)说明本地 App、CLI 和 IDE 共用身份。[官方用量命令](https://antigravity.google/docs/cli/commands/usage/)和当前版本帮助均未提供按邮箱切换查询的选项。
- [WSL 2 发行版](https://learn.microsoft.com/en-us/windows/wsl/about)有各自的 Linux 文件系统，共享轻量虚拟机。每套环境都需要独立的 Linux 用户、官方 Linux CLI 和独立授权。不要复制登录后的环境、共用用户目录或迁移密钥。只在 QuotaPilot 中汇总账号和用量结果。
- [Google 排错文档](https://antigravity.google/docs/cli/troubleshooting/)指出，Linux 无界面运行时需要可用的 D-Bus 和已解锁的系统密钥环。这是必须实测的限制。发行版独立不代表重启后一定能无人值守登录。
- [Hyper-V Ubuntu](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/supported-ubuntu-virtual-machines-on-hyper-v)可保留完整桌面会话，但有额外内存和磁盘成本，也须验证重启。若 WSL 无法维持可用的登录服务，再试一台虚拟机。每台虚拟机需单独部署采集端。
- [Docker 卷](https://docs.docker.com/engine/storage/volumes/)可保留文件，不能单凭卷保证密钥环能解锁。当前机器还需要安装 Docker，不作为首选。

## 不安装虚拟机的验证路径

优先用同一使用者已有的两套 Windows 用户配置或两台设备，分别在各自环境中由本人独立授权官方 CLI。首轮仅验证 A 和 B，稳定后再加 C。没有第二个已授权环境时停止，不创建系统用户、不自动切换、不移交任何登录材料。

| 方案 | 能确认的事实 | 仍需验证 |
| --- | --- | --- |
| 已有 Windows 用户或设备 | [微软的用户切换说明](https://learn.microsoft.com/en-us/windows/win32/shell/fast-user-switching)说明每个用户加载自己的配置。[Google 登录文档](https://antigravity.google/docs/install/)说明 CLI 使用操作系统的登录服务。 | 两套配置实际返回不同账号，切换后 A 不变，重启后两边均无需额外 Google 授权。Windows 用户可能仍须分别进入桌面，不能承诺无人值守。 |
| 浏览器个人资料 | [Antigravity Web](https://antigravity.google/docs/getting-started/?tab=web)可用浏览器登录。 | [用量设置说明](https://antigravity.google/docs/settings/)展示了 App 中的额度卡。尚无证据确认网页版能同时显示可核对的账号和完整额度。未增加扩展权限或采集页面。 |
| 同一用户的多个工作目录 | 既有检查返回同一账号。 | 不作为独立身份依据。 |

[Google 官方 FAQ](https://antigravity.google/docs/faq/)允许通过支持的接口调用未修改的官方 CLI。检查工具只读登录状态和额度。报告用于本人离线对照，不用来登录、认证卡片或合并权益。

### Windows 便携检查

开发机使用 `cargo build --manifest-path desktop/src-tauri/Cargo.toml --release --example agy-local-check --locked --offline`。产物是 `desktop/src-tauri/target/release/examples/agy-local-check.exe`。只复制这个文件到各自可写的私人目录。目标环境需已有默认位置的官方 CLI，不需要安装 QuotaPilot、Node.js 或 WSL。

1. 在每个已获准的环境双击工具。回车取消，输入 `YES` 后才查两轮。每轮先查登录身份，再查用量，最后复核身份。失败或身份改变时不生成新报告。
2. 成功后，同目录会出现一个新的 `agy-check-*.json`。包含两次时间、账号指纹和有效额度项数，不含邮箱、余额或登录凭据。指纹可关联同一账号，仍应当作私人数据保存。不要上传、提交或公开。将两份报告在本机分别标记为 A、B。
3. 复查时保持来源顺序。建议先在 B 查询后复查 A，再在用户方便重启后复查两边。若出现登录提示、A 的账号发生变化或任一方掉线，停止接入。需另行记录是否重启及是否手工解锁。

### 离线比对

2026-12-15 增加了免命令行的比对页面。开发机运行 `node scripts/build-agy-check.mjs`，在便携检查工具旁生成 `agy-compare.html`。使用时双击这个 HTML 文件，不需要本地 Web 服务。

例如两台电脑各有一个已登录的 Antigravity 账号，分别记为 A、B。也可用同一台电脑上两个已有的 Windows 用户分别检查。仅在 Chrome 里添加两个 Google 邮箱不能证明两个 CLI 身份独立。没有第二个环境时先暂停，不需要为了检查而创建用户。

1. 在页面里为 A、B 分别选择首次报告，点击「开始比对」。第三个来源按需添加。每份报告必须有先后两次采样。之前两个完全相同的时间也能通过，现已拒绝。
2. 有复查报告时勾选「同时比对后来的报告」，按相同顺序选择文件，并分别标明是否真的重启过、是否重新登录或解锁。替换文件会清空对应来源的人工选择。
3. 账号一致只说明样本匹配。重启后的登录情况来自使用者的观察，页面无法自行确认机器重启。即使进入各自 Windows 桌面后都无需重新登录 Google，也不能证明只进入一个 Windows 桌面时另一边能无人值守查询。

页面通过本地文件读取报告，不联网，不保存结果，不将报告导入面板。以下命令行入口仍可单独使用。

在开发机项目根目录运行，命令中的文件名代表按顺序保存的私人报告，实际报告应放在仓库外。也支持下方脚本只检查本机的 `--repeat` 输出。比对不会启动 CLI、WSL 或访问数据库，不打印邮箱、指纹或余额。

```powershell
pnpm exec tsx scripts/agy-compare.ts A.json B.json
pnpm exec tsx scripts/agy-compare.ts A.json B.json --after A2.json B2.json
```

`ok` 只表示样本符合检查条件。至少两个来源，每份报告两轮身份一致，有有效额度且来源之间账号不同。加 `--after` 时，相同位置的指纹必须保持不变，时间必须更新。检查不验证文件真伪，无法单凭报告证明重启、并发在线或未来自动续期。

2026-12-13 已在隔离临时目录用模拟 CLI 运行 Windows 发布版。取消时没有查询，掉线、查询中换号、两轮间换号、错误结果夹带余额时均未生成报告。两组有效零余额样本通过离线比对，交换来源和重复来源均被拒绝。额外测试覆盖 Windows PowerShell 的 UTF-16LE 文件和 UTF-8 文件。未使用真实身份，未改变系统用户或执行重启。

开发复测用 `pnpm test agy-compare.test.ts` 和 `cargo test --manifest-path desktop/src-tauri/Cargo.toml --example agy-local-check --locked --offline`。后者单独核对便携版与 TypeScript 版指纹一致且报告不含余额。

## 开发机与可选 WSL 验收

在项目根目录运行。无参数只检查当前主机。带参数时依次列出要验证的已安装发行版名称，工具并行查询本机和所列环境。WSL 调用可能启动相应发行版。默认 Linux 用户的非交互式 PATH 必须能找到 Linux 版 agy。

```powershell
pnpm exec tsx scripts/agy-preflight.ts
pnpm exec tsx scripts/agy-preflight.ts QuotaPilot-B
pnpm exec tsx scripts/agy-preflight.ts QuotaPilot-B QuotaPilot-C
pnpm exec tsx scripts/agy-preflight.ts --repeat QuotaPilot-B QuotaPilot-C
```

工具调用版本、登录状态、用量 JSON、登录状态，前后核对邮箱。输出本地对照用的账号指纹、采集时间、各项剩余百分比与重置时间。不要公开指纹。不会写入面板、向云端上传、创建发行版或改变登录。单轮 complete 为真只表示本轮指定的环境都返回了不同身份下的有效额度。

`--repeat` 连续执行两轮，按同一环境对照身份，首轮在 `first`，次轮在 `results`。即使账号总数没变，只要身份对调、重复或任一轮离线，`complete` 就为假。两轮都有身份但发生变化的环境列在 `changed`。仅指定本机时只能证明本机两轮一致。重启后能否自动查询仍需独立验收。

| 阶段 | 通过条件 |
| --- | --- |
| A 基线 | 保存 Windows 账号指纹，核对已有客户端 |
| A + B | B 本人独立授权，连续两轮 distinct 为 2，A 指纹不变且客户端仍能用 |
| 冷启动 | 关闭终端、停止测试发行版后再次查询，随后在方便时重启电脑再验，不依赖额外的人工解锁 |
| A + B + C | 三个不同指纹稳定，账号与实际额度匹配，单环境离线不影响其他环境 |
| 桌面集成 | 连续两个后台周期和一次手动刷新均正确，错误保留旧额度且显示更新时间，Windows 当前账号不随其他来源刷新而改变 |

## 已完成的本地来源隔离 · 2026-12-13

原有入口会把最近一次带邮箱的报告当成本机账号，可能取消手动绑定或清除待确认数据。Web 的批量同步也会接受夹带的 Gemini 额度和账单字段。

- 桌面端由调用方区分本机和其他来源。其他来源必须通过采集前后身份核对和预期邮箱检查。按账号保存最近一次通过核对的邮箱和采集时间，重复或较旧的报告不覆盖新值。本机绑定和待确认数据仍由本机处理。
- 总览单独接收其他已认证账号列表。仅本机标记决定哪个账号显示为本机 CLI。Web 的 `agy_cli` 批次只接受 Antigravity 额度和积分，账号冲突或混入其他产品时拒绝整批写入。
- 测试使用虚构账号、临时状态目录和内存数据库。复测可运行 `pnpm test` 和 `cargo test --manifest-path desktop/src-tauri/Cargo.toml --locked --offline`。验证时既要核对各卡片余额，也要核对本机账号、绑定和待确认数据。未接入其他环境的自动轮询，未验证真实多账号授权。
- Web 本机同步接口原先在用量没有邮箱时信任选中的卡片，模拟中可把其他账号的额度记到这张卡上。现在读取用量和可选积分前后均核对 CLI 登录身份，再与目标邮箱对照。无法确认、用量查询失败或积分邮箱冲突均不写入、不绑定。仅积分查询离线时保留已核对的用量。桌面无邮箱 Hook 的手动归属规则不变。

## 后续接入条件

1. 在独立授权和重启后的静默查询通过后，才接入对应来源。若采用 WSL 验证，只执行固定命令。
2. 各来源独立超时、退避和记录错误，不复用本机的轮询错误标记。
3. 先在本机汇总。若启用跨设备同步，使用现有单账号增量接口，避免多个采集端同时覆盖整份快照。模拟测试验证了三个独立来源按邮箱写入、重复上报和零余额，使用内存数据库，仍需真实环境验收。
