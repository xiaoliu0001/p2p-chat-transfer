# P2P Chat Transfer V3 — Cloudflare Workers

两台电脑同时在线时，通过 WebRTC DataChannel P2P 传文字、图片和小文件。
Cloudflare Worker + Durable Object 只负责网页和 WebRTC 信令，不保存传输文件。

## V3 变化

- 去掉 Node.js / Express / ws 服务端
- 去掉 Railway 依赖
- 固定私人双机房间，打开网页自动加入
- Durable Object 负责两台浏览器的 WebSocket 信令
- 使用 WebSocket Hibernation API，空闲时 Durable Object 可休眠
- 静态网页和信令放在同一个 `workers.dev` 地址

## 本地运行

```powershell
npm install
npm run dev
```

Wrangler 会输出本地访问地址。

## 第一次部署

```powershell
npm install
npx wrangler login
npm run deploy
```

浏览器会打开 Cloudflare 授权页面。授权后 Wrangler 会部署 Worker，并输出固定的 `*.workers.dev` URL。

后续更新只需要：

```powershell
git add .
git commit -m "update"
git push
npm run deploy
```

也可以在 Cloudflare Dashboard 中连接 GitHub，配置自动部署。

## 使用方式

两台电脑打开同一个 Worker URL。第一台显示等待，第二台打开后自动建立 WebRTC P2P 连接。第三个浏览器加入会提示已有两台电脑在线。

## 说明

当前 WebRTC 使用公共 STUN，没有配置 TURN。大多数家庭/移动网络可以直接 P2P；极端 NAT 或严格公司网络可能无法建立直连，后续可增加 TURN 兜底。
