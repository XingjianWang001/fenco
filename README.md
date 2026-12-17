# 封锁棋 Fenco

一款可以在浏览器和 B站 Toy 里玩的筑墙竞速棋，规则机制来自 1975 年的桌游 Blockade。每回合走一枚棋子再放一段墙，先让棋子到达终点的人获胜。支持单人对电脑和 2–4 人在线对战。完整规则与决定见 [`docs/spec.md`](docs/spec.md)，视觉规范见 [`DESIGN.md`](DESIGN.md)。

## 结构

| 包 | 职责 |
| --- | --- |
| `packages/engine` | 纯函数规则与电脑玩家，零 I/O |
| `packages/shared` | 协议：意图解析、消息类型、时限 |
| `packages/server` | Node.js + Socket.IO：房间、计时、重连、静态文件 |
| `packages/client` | Vite + React 客户端；同一份代码构建网站版和 Toy 版 |

## 开发

需要 Node.js 22+ 和 pnpm 9。

```bash
pnpm install
pnpm build:client && pnpm dev:server   # http://localhost:8790
pnpm test && pnpm typecheck
pnpm ui-check [out-dir]                # 自带服务器和无头 Chrome，跑一局单人、开一个多人房，存截图
```

Toy 版：`VITE_SERVER_URL=https://fenco.davidxjwang.com pnpm build:toy`，产物在 `packages/client/dist-toy`。

## 部署

服务器上的 80/443、证书和域名路由由独立的 edge 项目负责（edge 仓库 `sites/fenco.caddy`），fenco 只是它的一个上游：容器以别名 `fenco-app` 接入 `edge-fenco` 网络，端口 8790。

1. 在仓库根目录建 `.deploy-private.local.json`（git 忽略）：`{"Host": "…", "User": "ubuntu", "KeyPath": "…pem", "Domain": "fenco.davidxjwang.com,fenco.surwhy.com"}`。不写 `Domain` 就是私有部署，只在服务器本机 127.0.0.1:8790 监听，脚本开 SSH 隧道到 `http://127.0.0.1:18890`。
2. 备案号放在 `.private-credits/sites.json`（git 忽略，格式同 coup），部署时一起上传，`/api/site` 按访问域名返回，网站版入口底部显示。
3. 运行 `.\deploy.cmd`：发布当前 HEAD（未提交的改动不会带上），在服务器上构建、替换容器、检查 `/healthz`，再逐个检查各域名的 https。

杀毒软件（如卡巴斯基）可能把部署脚本复制私钥、连服务器的行为当成木马拦截并删除脚本：把 `scripts/deploy.ps1` 加入受信任再运行。
