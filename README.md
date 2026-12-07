# Spacedrive for Dopame OS

Spacedrive 是带 Rust 核心的跨设备文件管理应用，正在迁移到 Dopame OS。

- 上游项目：https://github.com/spacedriveapp/spacedrive
- 许可证：Apache-2.0
- 迁移等级：B
- 当前状态：已认领，迁移进行中

## 核心功能

1. 创建媒体库并添加位置
2. 索引后浏览文件和缩略图
3. 打开文件并查看详情与预览
4. 通过搜索查找文件

## 迁移方向

使用上游仓库中的服务端和 Web 界面，为 Linux x86_64 构建 Rust 服务端并随包携带，由 JavaScript 后端负责启动。P2P 不在核心功能清单内。
