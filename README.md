# loon-hf-mirror

适用于 **Loon**（基于最新 Loon 3.5.1+ `.lpx` 插件与 Rewrite v2 规范）的 Hugging Face 镜像加速插件，将 `huggingface.co` / `hf.co` 请求自动转发至 `hf-mirror.com`，并强制 `hf-mirror.com` 及其子域名走 **DIRECT（直连）**。

## 远程安装地址

- **推荐（Loon 3.5.1 (978)+ 最新规范）**：
  ```text
  https://raw.githubusercontent.com/Jimus26/loon-hf-mirror/main/hf-mirror.lpx
  ```
- **兼容版（Loon < 3.5.1 旧版语法）**：
  ```text
  https://raw.githubusercontent.com/Jimus26/loon-hf-mirror/main/hf-mirror-legacy.plugin
  ```

## 功能特性

- **遵循最新 Loon 插件规范（`.lpx` + Rewrite v2）**：使用 `request if ... then redirect(...) / url.replace(...)` 语法。
- **`hf-mirror.com` 强制直连**：通过 `[Rule]` 中的 `DOMAIN-SUFFIX, hf-mirror.com, DIRECT` 确保镜像站与镜像 CDN 走直连。
- **支持插件参数自定义（`[Argument]`）**：
  - `mode`：支持 `307`（默认，严格保留 GET/HEAD/POST 方法）、`replace`（透明 URL 替换，适合需保留跨域名 `Authorization` 请求头的私有仓库场景）、`302`（临时重定向）。
  - `mirror`：自定义镜像地址，默认 `https://hf-mirror.com`。
- **覆盖 XetHub / LFS 大文件存储节点**：将 `cas-bridge.xethub.hf.co`、`cas-server.xethub.hf.co`、`cdn-lfs*.hf.co`、`cdn-lfs*.huggingface.co` 一并重定向到对应的 `*.hf-mirror.com` 镜像反代节点，避免下载权重时回落到官方 `hf.co`。
- **兼容 LM Studio（免 MitM 证书报错）**：LM Studio（Electron）内置 Node.js 不信任 MitM 根证书，因此插件**不对 `search.lmstudio.ai` 开启 MitM**，而是直接通过 `[Rule]` 直连 + `[Host]` 优选 Cloudflare IP 加速；在 LM Studio 设置中开启「使用 LM Studio 的 Hugging Face 代理」即可无报错直连加速。
- **Cloudflare 优选 IP（`[Host]`）**：对走 Cloudflare 的 `cas-bridge.xethub.hf-mirror.com` 与 `cdn-lfs*.hf-mirror.com` 绑定高速 CF 节点 IP（`104.18.20.226`），避开默认 DNS 绕道欧洲节点的慢速线路（不误绑非 CF 域名 `hf-mirror.com` 和 `cas-server.xethub.hf-mirror.com`）。
- **零大文件 MitM 损耗**：仅对源站及源存储域名做一次 307 跳转，不对 `*.hf-mirror.com` 开启 MitM，实际 GB 级模型数据流全部直连且无解密开销。

## 使用方法

1. 在 Loon 中确保已开启 **MitM** 并安装/信任 Loon 根证书。
2. 在 Loon 的 **插件** 页面点击右上角 `+`，粘贴上方远程安装 URL 下载安装。
3. 如遇私有模型需要携带 `HF_TOKEN`（`Authorization` Header），可在插件参数中将 **重定向模式** 切换为 `replace`。

## 命令行断点续传下载脚本（`hf-download.py`）

针对代理环境下 `huggingface_hub` / `httpx` 多线程断流问题，仓库附带了一个基于 `curl --http2 -C -` 的断点续传下载脚本：

```bash
# 可选：设置个人 Hugging Face Token 避免公共 IP 限流
export HF_TOKEN=hf_xxx

# 下载任意模型仓库（第 2 个参数可选，默认保存到 ~/.mtplx/models/<repo>）
./hf-download.py 用户名/模型仓库名 [保存目录]
```

## 本地测试（TDD）

需要 Node.js 18+（无第三方依赖）：

```bash
node --test
```
