# 聚读 V9.7 源码交接包

聚读是浏览器中的离线 PDF 阅读器，支持逐句聚焦、隐藏可识别的水印、划词标注、单词卡和文档管理。PDF、阅读进度、收藏及批注存储在浏览器中。翻译和问答可连接 OpenAI 或 DeepSeek，使用时在阅读器里配置自己的 API 密钥。

## 运行与构建

使用 Node.js 22.12 或更新的 LTS 版本。终端进入包含 `package.json` 的目录：

```sh
npm ci
npm run dev
```

打开终端显示的地址即可预览。`npm ci` 根据锁定文件安装依赖，生成 PDF.js 和 OCR 资源，以及用于阅读器首次启动的内置演示。

```sh
npm run build
npm run build:offline
```

`npm run build` 把网页版构建到 `dist/`。`npm run build:offline` 把单文件离线版生成到 `site/judu-reader-v9.html`。构建完成后，可以直接用浏览器打开该文件，也可以把 `site/` 中的文件一起上传到自己的静态托管服务。

## 从哪里修改

| 文件或目录 | 内容 |
| --- | --- |
| `src/main.js`、`src/style.css` | 应用入口、侧栏、文档管理、阅读设置和通用样式 |
| `src/pdf-reading-view.js`、`src/pdf-reading-view.css` | PDF 阅读界面、划词工具、聚焦框和逐句滑动 |
| `src/pdf.js`、`src/sentences.js`、`src/page-graphics.js`、`src/pdf-watermarks.js` | PDF 解析、文字识别、分句、图表和水印识别 |
| `src/library.js`、`src/favorites.js`、`src/annotation-file.js` | 本地文档、收藏、批注及导出 |
| `src/reading-ai.js` | OpenAI 与 DeepSeek 连接、翻译和问答 |
| `scripts/create-demo.mjs` | 内置演示的文字和排版，可单独运行以重新生成演示 |
| `scripts/build-offline.mjs`、`site/` | 离线 HTML 构建脚本与公开下载页源码 |

这份交接材料只含源码与构建所需配置。测试自己的 PDF 时，通过阅读器的「导入 PDF」选择文件。现有公开下载页可用于对照已发布的 V9.7。[聚读公开下载页](https://judu-offline-k4m7.starrykoala2048.chatgpt.site)
