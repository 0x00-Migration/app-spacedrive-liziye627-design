# Spacedrive for Dopame OS

Spacedrive 已适配为可离线运行的 Dopame OS 应用。应用内置上游 `sd-server`、Web 界面和 Rust 文件索引核心，不依赖远程网页壳或外部服务。

- 上游项目：https://github.com/spacedriveapp/spacedrive
- 参考提交：`8d732054e89a7db61c9bbb2e56bf37273eaa88d3`
- 许可证：Apache-2.0，见 `LICENSE` 与 `NOTICE`
- 迁移等级：B
- 目标平台：Linux x86_64
- acdev：1.2.3

## 核心功能

1. 创建媒体库并添加位置
2. 索引后浏览文件和缩略图
3. 打开文件并查看详情与预览
4. 通过搜索查找文件

## 安装

```bash
acdev install
acdev open spacedrive
```

首次打开会自动创建默认媒体库。所有媒体库、索引、缩略图和配置均保存在 `ACDE_APP_DATA` 下，重启后继续使用。

## 架构

- `server.js`：Dopame 后端入口、健康检查、启动页面和反向代理
- `src/runtime.js`：解压服务器、清理重启后的过期库锁、启动 `sd-server`
- `src/proxy.js`：转发页面、API、重定向和流式响应
- `assets/spacedrive-bundle.tar.gz.part*`：Linux x86_64 `sd-server`、Web 界面和许可证

详细说明见 `docs/architecture.md`。

## 构建与验证

```bash
acdev check --platform linux
acdev build
```

构建产物位于 `.acde/`。服务器以无 P2P 的本地模式运行，避免将节点发现和同步网络暴露到应用之外。

完整验收记录见 `docs/core-acceptance.md`，截图见 `docs/images/`。

## 已知限制

- 仅支持 Linux x86_64。
- 迁移构建关闭可选 HEIF 与 FFmpeg 功能；常规图片、文本、文档和压缩包索引可用。
- P2P 不在核心功能清单内。
- 极小的 1×1 图片可能不生成热缩略图，但仍可通过 Quick Preview 查看。
