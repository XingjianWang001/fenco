# 封锁棋 Fenco

一款可以在浏览器和 B站 Toy 里玩的筑墙竞速棋。每人一颗棋，每回合走一格或放一堵墙，先让棋子到达终点的人获胜。支持单人对电脑和 2–4 人在线对战。完整规则与决定见 [`docs/spec.md`](docs/spec.md)，视觉规范见 [`DESIGN.md`](DESIGN.md)。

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
node packages/engine/bench/arena.ts    # 困难电脑对旧版困难、普通和各种陪练，多线程跑几百局，打印胜率和耗时（要几分钟）
```

Toy 版：`VITE_SERVER_URL=https://fenco.davidxjwang.com pnpm build:toy`，产物在 `packages/client/dist-toy`。

## 部署

服务器上的 80/443、证书和域名路由由独立的 edge 项目负责（edge 仓库 `sites/fenco.caddy`），fenco 只是它的一个上游：容器以别名 `fenco-app` 接入 `edge-fenco` 网络，端口 8790。

1. 在仓库根目录建 `.deploy-private.local.json`（git 忽略）：`{"Host": "…", "User": "ubuntu", "KeyPath": "…pem", "Domain": "fenco.davidxjwang.com,fenco.surwhy.com"}`。不写 `Domain` 就是私有部署，只在服务器本机 127.0.0.1:8790 监听，脚本开 SSH 隧道到 `http://127.0.0.1:18890`。
2. 备案号放在 `.private-credits/sites.json`（git 忽略，格式同 coup），部署时一起上传，`/api/site` 按访问域名返回，网站版入口底部显示。
3. 运行 `.\deploy.cmd`（macOS、Linux 上是 `./deploy.sh`，需要 PowerShell 7：`brew install powershell`；下面的参数相同）：发布当前 HEAD（未提交的改动不会带上），在服务器上构建、替换容器、检查 `/healthz`，再逐个检查各域名的 https。
4. 对局记录在服务器日志里：在服务器的部署目录运行 `docker compose logs app | grep 'room ABC123'`，每局有开局、每一步（`m4,7` 走到、`w3,4h` 放墙，引擎 0 起坐标，同 `bench/arena.ts`）和结果各一行。

### Toy 版

1. 安装官方 `toy` CLI（放在 PATH 里；Windows 上也可以在 `%LOCALAPPDATA%\Programs\toy`），运行 `toy login`，用 `toy mylist` 核对账号。在 B 站 Toy 创作者设置的「能力权限」里确认「外部服务访问」已放行 `Domain` 中的首个域名。当前构建只连接这个域名，换主域名前先补登新域名。
2. 在干净的发布提交上运行 `.\deploy.cmd -Check -Toy`。它会构建 `packages/client/dist-toy` 并检查大小，不会部署、提交审核或检查平台授权。
3. 选在没有对局时运行 `.\deploy.cmd -Toy`。服务器重启会结束进行中的对局。所有域名通过 HTTPS 检查后，脚本构建 Toy 包并自动提审。首次以「链接访问」创建 `fenco`，附上 [封面](assets/toy/cover.png) 和 [图标](assets/toy/icon.png)。已有同 slug 作品时只更新包。服务器立即生效，Toy 要等过审，若协议版本变化，期间旧版 Toy 玩家无法进入游戏。
4. 首次过审后，在 B 站 App 打开 [封锁棋](https://www.bilibili.com/toy/fenco/index.html)，测试昵称授权、创建房间、分享链接和另一台手机扫码进房，再决定是否公开。

部署脚本直接使用 `KeyPath` 指向的 SSH 私钥，不创建临时副本，也不修改文件权限。macOS、Linux 上先 `chmod 600` 该私钥，否则 ssh 会拒绝使用，脚本也会提前报错。Windows 上首次使用前，在文件属性的「安全 → 高级」中确认当前用户拥有该文件，禁用继承并仅保留自己的访问权限。若安全软件拦截脚本，请先核对检测报告和 Git 中的脚本内容。
