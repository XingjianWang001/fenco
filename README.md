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
