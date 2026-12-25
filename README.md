# 拾叶阅读（Leafpick Reading）

一款**离线优先、无账号登录、纯本地持久化**的 Android 英语分级阅读应用，采用清爽护眼的日系轻小说插画风格，并支持按需接入用户自备的 OpenAI 兼容服务与 DeepSeek 语音合成（BYOK，Bring Your Own Key）。

---

## 核心特性

### 离线分级阅读与本地书库
- **零账号、开箱即用**：内置 **62 篇分级短文、12 个分类、4 个主题合集与 96 道定级题**，所有阅读进度、单词本、测评快照与个人设置均保存在本机 SQLite 数据库中。
- **五档分级推荐**：覆盖小学 A1、初中 A2、高中 B1、大学 B2、专业 C1/C2；按批次冻结推荐列表（每批 5 篇），支持续读卡片、换批与按偏好分类排序。
- **段落级进度与护眼阅读**：按段落锚点与文章修订号精准恢复阅读位置；会话级幂等统计阅读时长与点词次数；正文区保持纯净衬线排版与 5 种护眼纸张配色、4 档字号及日/夜自动主题。
- **书库管理与轻交互**：
  - 全列表支持**独立左滑快捷操作**（删除/移出、草稿重新发布、合集编辑、单词朗读/移除、题库启停等），其余行保持原位。
  - **新建/编辑合集支持上传自定义封面**（系统相册 3:4 裁剪与自动本地压缩，并随备份同步）。
  - 支持批量导入 UTF-8 JSON 文章与题目（有效条目先入库，仅保留失败条目修正重试）。

### 可选 AI 能力（BYOK，无内置公用密钥）
- **AI 生成 200 词内短篇**：复用用户自配的 OpenAI 兼容 HTTPS 服务，为 **A1–C2 六个等级内置独立分级生成提示词**，支持按主题、等级、分类与体裁（故事/随笔/科普/对话）定制短篇，并可按等级自定义提示词；生成即固定入库并进入阅读。
- **按需点词释义与段落翻译**：优先命中本机缓存；同词不同句分别记录释义至单词本，断网或关闭在线翻译后已存词条与缓存段落仍可查看。
- **独立「语音设置」**：支持三种发音引擎自由切换，并自带本地音频缓存（同词复用不重复计费）：
  - **本机离线**：使用 Android 系统已安装的离线英语语音包，完全离线免费。
  - **DeepSeek 语音**：直连 `POST /v1/tools/tts`（支持 `stella` 女声 / `tide` 男声，WAV 输出），可一键复用翻译密钥或配置独立密钥。
  - **OpenAI 兼容**：支持标准 `POST /audio/speech` 接口，可自定义语音模型与音色。

### 参考定级与整库备份
- **参考定级测评**：默认 24 题 / 30 分钟（支持 4–60 题、5–120 分钟自定义），词汇与句子双维度加权计分，支持中途离开继续计时、到期自动交卷与不可变历史答卷回顾。
- **明文 JSON 备份与恢复**：通过 Android 系统文件选择器（SAF）导出或恢复整库 10 张业务表、自定义合集封面、偏好设置与分级提示词；恢复前执行 SHA-256 校验与独立内存库预演，单事务原子替换。

---

## 隐私与安全设计

- **仓库零密钥**：本仓库不包含任何 API Key、签名私钥（`.keystore` / `.jks` / `.p12`）、`.env` 或用户数据，且均已在 [.gitignore](.gitignore) 中显式排除。
- **本机安全存储**：用户填写的翻译与语音 API Key 均通过 `expo-secure-store`（Android Keystore）加密保存并绑定对应 HTTPS 服务地址；**绝不写入 JSON 备份文件**，恢复备份或更换服务地址时自动解绑清除。
- **最小化权限与网络约束**：
  - 仅声明 `INTERNET` 权限，显式禁用存储、相机与录音权限，并通过配置插件禁用 Android 系统云备份（`allowBackup="false"` 与 `dataExtractionRules`）。
  - 正式包通过 Kotlin 原生模块发起 HTTPS 请求，强制禁止重定向与明文 HTTP，且仅在用户主动触发查词、段译、生成短篇或在线朗读时联网。

---

## 技术栈与目录结构

- **框架**：Expo 58 + React Native 0.88 + React 19 + TypeScript 6 + Expo Router
- **数据与存储**：`expo-sqlite`（单连接串行事务队列 + 版本迁移）、`expo-secure-store`、`expo-file-system`
- **媒体与交互**：`expo-audio`、`expo-speech`、`expo-image-picker`、`expo-image-manipulator`、`react-native-svg`、`lucide-react-native`
- **原生扩展**：本地 Kotlin Expo Module（`modules/leaf-device/`），采用 CNG（Continuous Native Generation）模式由 EAS Build 云端编译

```text
.
├── app/                         # Expo Router 页面（推荐、逛一逛、我的、阅读器、合集、测评、语音/翻译/阅读设置等）
├── assets/
│   ├── icon.png / leaf.png      # 应用桌面图标与启动图
│   └── art/                     # 日系轻小说风内置插画与合集封面
├── modules/leaf-device/         # Android Kotlin 原生模块（SAF 读写、禁重定向 HTTPS/音频请求、离线语音校验、禁云备份插件）
├── src/
│   ├── components/              # 动效、侧滑行、阅读纸张、AI 短篇生成器、书库/合集编辑器、题库、备份弹窗
│   ├── data/                    # SQLite 驱动与迁移、内置语料、推荐/阅读、书库、测评、AI 生成提示词、语音配置、备份校验
│   ├── speech.ts                # 多引擎语音播放与本地缓存
│   ├── translation.ts           # SecureStore 密钥管理与 OpenAI 兼容请求
│   └── store.ts / ui.tsx        # 全局状态、日夜主题与通用 UI 组件
├── tests/                       # Node.js + 内存 SQLite 自动化测试套件
├── app.json                     # Expo 应用与原生插件配置
└── eas.json                     # EAS Build 云端构建配置
```

---

## 本地开发、测试与构建

环境要求：**Node.js 22.13+**。原生 Android 编译与签名推荐使用 **EAS Build** 云端构建（无需在本地安装 Android SDK / NDK）。

```bash
# 安装依赖
npm ci

# TypeScript 类型检查
npm run typecheck

# 运行全部 SQLite 与核心业务逻辑单元测试
npm test

# 验证 Android Metro 打包产物
npm run export

# 启动开发服务器（可配合 Android 手机 Expo Go 扫码或 USB 调试预览）
npm start
```

### 使用 EAS Build 云端构建 Android APK

```bash
# 登录 Expo 账号并关联你自己的 EAS 项目（会向本地 app.json 写入你自己的 projectId）
npx eas-cli login
npx eas-cli init

# 构建内测直装 APK / 正式直装 APK（凭据与签名由 EAS 托管或自行在本地安全提供，切勿提交到仓库）
npm run build:preview
npm run build:prod
```

> **开发预览提示**：使用 Expo Go 预览时，除依赖自定义 Kotlin 原生模块的「系统文件选择器导入」和「整库文件备份/恢复」外，界面交互、SQLite 书库、自定义合集封面、AI 短篇生成、在线翻译与 DeepSeek 语音试听均可直接体验；完整原生能力请通过 EAS 构建安装独立 APK。

---

## 批量导入 JSON 格式参考

<details>
<summary>点击展开文章与题目批量导入示例</summary>

**文章数组**（逛一逛 → ＋ → 批量导入文章）：
```json
[
  {
    "title": "A Book for May",
    "content": "May goes to the library.\n\nShe finds a book about birds.",
    "summary": "梅在图书馆找到一本关于鸟的书。",
    "level": "A1",
    "category": "教育",
    "status": 1
  }
]
```

**题目数组**（我的 → 参考定级 → 本机题库 → 批量导入题目）：
```json
[
  {
    "type": "vocab",
    "level": "A1",
    "prompt": "library",
    "context": "May goes to the library.",
    "options": ["公园", "图书馆", "商店", "车站"],
    "answer": "B",
    "explanation": "library 在这里指图书馆。",
    "status": 1
  }
]
```

</details>
