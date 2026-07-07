# nas-terminal-cn

一个适合部署在 NAS Docker / Container Manager 里的中文 SSH / SFTP Web 管理面板。

## 功能

- 中文登录页和管理界面
- 主机新增、编辑、删除、搜索、分组、标签
- 浏览器内 SSH 交互终端
- 多标签终端会话
- 命令片段一键发送
- 基础 SFTP 目录读取、文件下载、文本写入上传
- 密码或私钥认证
- 主机凭据信息使用 `APP_SECRET` 加密后保存到 `/data/hosts.json`
- SSH 连接和 SFTP 上传/下载审计日志：`/data/audit.log`

## 快速部署

1. 复制环境变量模板：

```bash
cp .env.example .env
```

2. 编辑 `.env`，填入你自己的端口、登录用户名、登录密码和随机密钥。

```text
HTTP_PORT=your_http_port
ADMIN_USERNAME=your_admin_username
ADMIN_PASSWORD=your_strong_password
APP_SECRET=replace_with_a_long_random_secret
```

3. 启动服务：

```bash
docker compose up -d --build
```

4. 浏览器访问：

```text
http://你的服务器IP:你设置的HTTP_PORT
```

## 群晖部署

1. 将项目目录上传到群晖，例如 `/volume1/docker/nas-terminal-cn`。
2. 在项目目录中创建 `.env`，填入你的私有配置。
3. 在 Container Manager 中用项目方式导入这个目录。
4. 构建完成后，用你在 `.env` 里设置的端口访问。

如果构建卡在基础镜像拉取，本项目默认使用了镜像源：

```yaml
NODE_IMAGE: docker.m.daocloud.io/library/node:22-alpine
NPM_REGISTRY: https://registry.npmmirror.com
```

如果这个镜像源在你的网络下不可用，可以把 `docker-compose.yml` 里的 `NODE_IMAGE` 换成其它可用镜像源或官方镜像。

## 安全提醒

- 不要把 `.env`、`data/hosts.json`、私钥或真实密码提交到 GitHub。
- `APP_SECRET` 一旦修改，已经保存的主机密码 / 私钥将无法解密。
- 建议只在内网、VPN 或可信反向代理后面开放，不建议直接裸露到公网。

## 后续可扩展

- SFTP 拖拽上传、删除、重命名、在线编辑
- Telnet
- RDP / VNC 网页远程桌面
- 分屏终端
- 多用户与权限
- TOTP 双因素登录
- SAML / OIDC 单点登录
