# Antigravity 多账号后台查询可行性 · 2026-12-13

建议先验证 Windows A 与一套 WSL 2 Ubuntu B 并存。确认登录和重启后静默查询都通过，再加第二套 WSL 2 Ubuntu C。Ubuntu 可以作为 WSL 发行版，也可以作为完整虚拟机里的操作系统，无需为每个账号选不同技术。

## 依据与范围

- 本机 Windows 11 企业版，64 GB 内存、16 个逻辑处理器，WSL 2.6.3 已安装，当前用户没有 Linux 发行版。Hyper-V 虚拟机管理服务在运行。未找到 Docker CLI 或常见路径中的 Docker Desktop。
- 本机 agy 1.5.30。三个并发进程从不同工作目录执行登录状态检查，均指向同一个账号。未执行新登录或退出。[Google 登录说明](https://antigravity.google/docs/install/)说明本地 App、CLI 和 IDE 共用身份。[官方用量命令](https://antigravity.google/docs/cli/commands/usage/)和当前版本帮助均未提供按邮箱切换查询的选项。
- [WSL 2 发行版](https://learn.microsoft.com/en-us/windows/wsl/about)有各自的 Linux 文件系统，共享轻量虚拟机。每套环境都需要独立的 Linux 用户、官方 Linux CLI 和独立授权。不要复制登录后的环境、共用用户目录或迁移密钥。只在 QuotaPilot 中汇总账号和用量结果。
- [Google 排错文档](https://antigravity.google/docs/cli/troubleshooting/)指出，Linux 无界面运行时需要可用的 D-Bus 和已解锁的系统密钥环。这是必须实测的限制。发行版独立不代表重启后一定能无人值守登录。
- [Hyper-V Ubuntu](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/supported-ubuntu-virtual-machines-on-hyper-v)可保留完整桌面会话，但有额外内存和磁盘成本，也须验证重启。若 WSL 无法维持可用的登录服务，再试一台虚拟机。每台虚拟机需单独部署采集端。
- [Docker 卷](https://docs.docker.com/engine/storage/volumes/)可保留文件，不能单凭卷保证密钥环能解锁。当前机器还需要安装 Docker，不作为首选。

## 已准备的只读验收

在项目根目录运行。无参数只检查当前主机。带参数时依次列出要验证的已安装发行版名称，工具并行查询本机和所列环境。WSL 调用可能启动相应发行版。默认 Linux 用户的非交互式 PATH 必须能找到 Linux 版 agy。

```powershell
pnpm exec tsx scripts/agy-preflight.ts
pnpm exec tsx scripts/agy-preflight.ts QuotaPilot-B
pnpm exec tsx scripts/agy-preflight.ts QuotaPilot-B QuotaPilot-C
```

工具调用版本、登录状态、用量 JSON、登录状态，前后核对邮箱。输出本地对照用的账号指纹、采集时间、各项剩余百分比与重置时间。不要公开指纹。不会写入面板、向云端上传、创建发行版或改变登录。单轮 complete 为真只表示本轮指定的环境都返回了不同身份下的有效额度。

| 阶段 | 通过条件 |
| --- | --- |
| A 基线 | 保存 Windows 账号指纹，核对已有客户端 |
| A + B | B 本人独立授权，连续两轮 distinct 为 2，A 指纹不变且客户端仍能用 |
| 冷启动 | 关闭终端、停止测试发行版后再次查询，随后在方便时重启电脑再验，不依赖额外的人工解锁 |
| A + B + C | 三个不同指纹稳定，账号与实际额度匹配，单环境离线不影响其他环境 |
| 桌面集成 | 连续两个后台周期和一次手动刷新均正确，错误保留旧额度且显示更新时间，Windows 当前账号不随其他来源刷新而改变 |

## 真机通过后才接入的改动

1. 桌面 Rust 采集器支持用户选定的发行版及预期账号，复用已有状态和额度命令，按环境独立超时和退避。只允许固定命令。当前预检尚未接入自动轮询。
2. 区分 Windows 当前使用的账号与其他环境已认证账号。每个来源独立记录上次成功、错误和更新时间。重复邮箱合并，身份冲突拒绝写入。仅更新 Antigravity 数据，不覆盖 Gemini、订阅和本机绑定。
3. 先在本机汇总。若启用跨设备同步，使用现有单账号增量接口，避免多个采集端同时覆盖整份快照。模拟测试验证了三个独立来源按邮箱写入、重复上报和零余额，使用内存数据库，仍需真实环境验收。
