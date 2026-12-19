<picture>
  <source media="(prefers-color-scheme: dark)" srcset="client/ownrefine-logo-inverse.svg">
  <img src="client/ownrefine-logo.svg" alt="OwnRefine" width="290">
</picture>

[English](README.md) | [简体中文](README.zh-CN.md)

**OwnRefine 是一个可自托管的 LaTeX 写作与修订工作空间，供作者和 AI 助手共同使用。**

在浏览器里读 PDF，想改哪里就在哪里写批注。读完一轮，让 AI 助手一次改好 LaTeX 源稿，再回到排好版的论文里逐处核对。

![三条批注对应三处改动。选中第一处修订，摘要里含糊的表述已换成表格中的具体数字。](docs/images/revision.png)

[看演示](#三条批注一次修订) · [开始使用](#开始使用) · [使用指南](docs/guide.md)

## 三条批注，一次修订

读到示例论文《公交车该不该等一等？》的摘要时，你发现作者只说候车时间“缩短了很多”，明明表格里就有具体数字。选中这句话，留条批注。继续往下读，再标出公式前一句含糊的解释，问一句「这里的 *H* 指什么？」

用 ChatGPT Sites 的私有 MCP 插件连接 AI 助手后，发一条消息就够了。

> 请把这三条批注合并为一次修订。摘要用表格里已有的数字，保留原始结果。

AI 助手读取源稿并提交补丁。保持项目打开，或重新打开项目，浏览器就会编译。编译失败时，上一版 PDF 仍可阅读。

![侧栏依次出现三条批注，新版 PDF 高亮三处改动，点击关联批注可回看原来的要求。](docs/images/review.gif)

*演示由真实浏览器截图分步串联，论文和数据均为虚构。*

## 阅读与核对

- **接着上次的位置读。** 重新打开项目时直接显示已保存的 PDF。Sites 版会尽可能复用缓存的宏包和编译文件。
- **对照上下文看改动。** 在侧栏比较原文与新文，从归档批注跳到对应修订。改过的插图会用绿色虚线框标出。
- **随时和 AI 讨论。** 在 Sites 版里，AI 助手可以通过 MCP 查看文件树、阅读指定章节，不必领取批注或改稿。

## 在 ChatGPT Sites 上如何协作

```mermaid
flowchart LR
    A["作者"] <-->|"PDF 与批注"| B["浏览器"]
    B <--> P["OwnRefine 论文项目"]
    C["AI 助手"] <-->|"源稿与补丁"| M["私有 MCP 服务"]
    M <--> P
```

## 开始使用

| 部署方式 | 编译环境 | 如何接收 AI 的修改 |
| --- | --- | --- |
| [ChatGPT Sites](docs/first-sites-deploy.md) | 浏览器内的 BusyTeX | 私有 MCP 插件或手动交接补丁 |
| [Linux + Docker Compose](docs/guide.md#run-on-linux) | 独立容器中的 TeX Live | 在侧栏「交接详情」手动交接补丁 |

每个实例仅供一位所有者使用，首次部署时为空。论文和批注都保存在自己的实例里。

### 让 ChatGPT 或 Dot 帮你部署

如果账号支持 Sites 和 Plugins，复制下面这段话发给 ChatGPT 或你的 Dot，按提示完成登录和插件连接。

> 请从 https://github.com/Cliffwq/OwnRefine 获取默认分支并记录提交 SHA。阅读 AGENTS.md 和 docs/first-sites-deploy.md，在我的 ChatGPT Sites 新建仅我可访问的 OwnRefine。使用独立的数据库、文件存储和新密钥，安装并验证固定版本的 TeX 运行时。找到这个新站对应的私人 MCP 插件，引导我在 Plugins 中连接。用 paper_review_list 验证空项目列表。不要动已有实例或导入真实论文。返回站点链接，分别说明编译、插件连接和实际调用的验证结果，标明还没验证的部分。

已有实例？可以[连接已有站点的插件](docs/guide.md#connect-an-existing-site)，或[更新现有部署](docs/guide.md#updates-and-development)。

## 文档

[首次审稿与常用提示词](docs/guide.md#review-your-first-paper) · [MCP 工具](docs/guide.md#how-ai-agents-use-mcp-on-sites) · [备份与恢复](docs/self-host.md) · [Sites 更新](docs/sites-release.md) · [开发与测试](docs/guide.md#updates-and-development)

<details>
<summary>展开中文操作说明、部署命令与开发检查</summary>

如果已有站点，只需连接插件，可以发送这条指令。

> 找到我刚部署的 OwnRefine 私有站点，核对站主和该站的插件 ID，帮我连接对应插件。不要新建站点或重复创建插件。连接后列出项目和可用工具。

### 给 AI 助手的常用提示词

- 只读讨论时可以说「列出 OwnRefine 的项目，打开《示例论文》的主稿和文件树，概括第二节。不要领取批注或改稿。」
- 导入时可以说「在 OwnRefine 新建项目《示例论文》，上传我附的源码 ZIP，保留目录，把 main.tex 设为主稿。」
- 修订时可以说「处理《示例论文》本批批注，只修改批注涉及的文字，合并为一次修订。等我打开项目完成编译后，核实 applied 再报告。」提交后的 staged 代表待编译。
- 更新时可以说「按 docs/sites-release.md 将指定提交更新到我现有的 OwnRefine，保留地址、权限、数据和插件，不要新建站点。」

## 在 Linux 私有启动

安装 Docker Engine 和 Compose v2 后，在仓库根目录执行（首次部署用）：

~~~sh
# 旧版升级前请在 .env 中将 COMPOSE_PROJECT_NAME 设为原项目名（旧默认值为 paper-proof-studio），确保复用原数据卷。
git clone https://github.com/Cliffwq/OwnRefine.git
cd OwnRefine
cp .env.example .env
install -d -m 0700 .secrets
( umask 077; set -C; openssl rand -hex 32 > .secrets/owner-password )
chmod 0444 .secrets/owner-password
docker compose up -d --build
docker compose ps
~~~

密码只存在于仅服务器账号可遍历的 .secrets 目录，不进 Git。文件设为只读，方便容器内非 root 用户读取挂载文件；目录必须保留 0700。已有密码不要覆盖。用户名默认 owner。访问 http://127.0.0.1:8090 时浏览器会弹出登录框。

Compose 默认**只在服务器回环地址监听**。远程个人访问可在自己电脑上用 SSH 端口转发，例如：

~~~sh
ssh -N -L 8090:127.0.0.1:8090 your-user@your-server
~~~

此时在自己电脑打开 http://127.0.0.1:8090。若要用域名，在服务器上用可信 HTTPS 反代回环端口，将 .env 的 PROOF_ORIGIN 改为实际访问的 HTTPS origin，不带路径。保留浏览器原来的 Host、Origin 和 Authorization，反代不要缓存校样或记录认证头；按需允许 104 MiB 的请求体和至少 130 秒的上游超时。**不要直接将端口映射到公网 HTTP。** 登录是浏览器 Basic Auth，适合单用户；没有注册、若干用户共享的功能、密码找回或网站内登出按钮。公用设备上请用私密窗口。

## 更新、备份和限制

- 两个容器分别运行站点和编译器。编译器不发布端口、不挂载论文卷或登录密钥，使用内部容器网络、临时文件系统和禁用 shell escape 的 pdfLaTeX。只编译你信任的源文件；不要把它当作对陌生人开放的服务。
- 保存到 proof_data 数据卷：SQLite、源文件历史、校样和批注。浏览器关闭不会启动新任务，回到页面会复用已保存的 PDF。编译器一次处理一个任务，单项目输入最多 100 MiB、单个上传文件或结果 PDF 最多 24 MiB，冷编译受时间和内存限制。
- TeX Live 不保证和原来的浏览器 TeX 或投稿系统逐像素相同。自定义 .cls、引用样式和图片需要作为私有项目文件上传；现配置仅 pdfLaTeX、BibTeX，不内置 XeLaTeX、Biber 或所有中文字体。升级编译环境前备份并记录所用镜像，旧版 PDF 靠留存文件或可核对的同一引擎恢复。
- 后续变更从 GitHub 拉取选定提交，再构建。先 [备份](docs/self-host.md)，不要执行 docker compose down -v，后者会删持久化卷。
- [备份、恢复与自测](docs/self-host.md) | [从 GitHub 更新当前 ChatGPT Site](docs/sites-release.md) | [第三方许可证](docs/third-party.md)

## 校样与批注

上传项目目录，设置默认 .tex，等待编译或点击「编译」。同一版本打开、刷新或检查时直接复用 PDF。点击「强制重编」才会重新跑引擎，原有校样在失败时仍可打开。

在 PDF 划选文字后添加批注就会保存，直至你删除它或完成这批修订。处理批注时，从「交接详情」领取并提交带原文定位的补丁；一批批注对应一条修订。存档中的「查看对应修订」会尝试定位该条批注在新 PDF 上的改动，不沿用旧页码。版面重排不计入正文改动，图件变更用绿虚线标记。返回最新校样时恢复之前阅读位置。

永久删除项目前请先备份。在项目设置中选择「删除项目」，输入完整项目名确认。源文件、校样、修订、批注和阅读记录会一并删除。Sites 的 `paper_project_delete` 也需要所有者明确授权、项目 ID 和完整项目名。

## 独立只读 MCP（ChatGPT Site）

- `paper_project_files({project_id})`：列出全部当前项目文件及完整相对路径、大小、扩展名、主稿标记、ETag 和项目源版本。
- `paper_project_read({project_id, path?, first_line?, line_count?})`：读取最新已保存的 UTF-8 文本源文件；省略 path 则读取主文稿。默认第 1 行起 240 行，最多 400 行、36000 字符，文件上限 4 MiB。返回总行数、读取范围、ETag 和项目源版本；分段时应核对版本及 ETag。
- 两个工具仅站点所有者可调用，无需批注批次，不触发编译或写入论文、批注、修订。已有批注交接流程不变。

## 开发检查

需要 Node.js 24，无需安装 NPM 依赖。

~~~sh
npm test
npm run build
npm run build:selfhost
npm run test:integration  # 另需装好 pdfLaTeX / BibTeX / pdftotext
~~~

普通构建产出 dist，用于原生 Sites；自托管构建产出 dist-selfhost，不带线上站点配置。集成测试生成合成文稿、图片、引用及批注，测试完成后会删除它们。不要把测试指向真实服务器或个人论文数据。

</details>

## 许可协议

OwnRefine 源代码采用 [Mozilla Public License 2.0](LICENSE)。第三方组件保留[各自的许可证](docs/third-party.md)。
