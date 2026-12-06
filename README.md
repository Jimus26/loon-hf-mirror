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
- **精准 MitM 范围**：仅对 `huggingface.co`、`www.huggingface.co`、`hf.co`、`www.hf.co` 启用 MitM，不解密 `*.hf.co` / `hf-mirror.com`，避免破坏 XetHub/LFS 签名链接或造成大文件解密性能损耗。

## 使用方法

1. 在 Loon 中确保已开启 **MitM** 并安装/信任 Loon 根证书。
2. 在 Loon 的 **插件** 页面点击右上角 `+`，粘贴上方远程安装 URL 下载安装。
3. 如遇私有模型需要携带 `HF_TOKEN`（`Authorization` Header），可在插件参数中将 **重定向模式** 切换为 `replace`。

## 本地测试（TDD）

需要 Node.js 18+（无第三方依赖）：

```bash
node --test
```
