# 把外部引擎栏接入 Antigravity 桌面端

以下路径均相对 antigravity-context-viewer 根目录。先保存本地修改，使用 Node.js 22.4 或更高版本。行号来自本次接入的版本，版本不同请按代码定位。已有的挂载点只核对一次，避免重复注册。

## 1. 放置文件

假设两个项目位于同一父目录，在 viewer 根目录打开 PowerShell。下列命令会更新三个同名 JS 文件。样式只在首次接入时追加，升级时请用新 CSS 整段替换两个标记之间的旧块（含标记）。

~~~powershell
$ext = '..\antigravity-multi-agent-kit\client-extension'
Copy-Item "$ext\meter-external-engines.js","$ext\meter-external-engines.test.js" .
Copy-Item "$ext\src\renderer\external-engines-bar.js" .\src\renderer
$file = "$pwd\src\renderer\styles.css"
if (![IO.File]::ReadAllText($file).Contains('/* EXTERNAL_ENGINES_START */')) {
    [IO.File]::AppendAllText($file, [Environment]::NewLine + (Get-Content "$ext\src\renderer\external-engines-bar.css" -Raw -Encoding UTF8))
}
~~~

## 2. 接通主进程和预加载脚本

在 `meter-main.js` 约 1730 行，紧挨着 `context-meter:get-settings` 注册之前加入以下代码。保留两个来源检查，避免远程会话读写本机配置。

~~~js
  ipcMain.handle('context-meter:external-engines-get', async event => {
    if (!isLocalMainFrameSender(event) || isRemoteSenderSession(event.sender)) return { ok: false };
    try { return await require('./meter-external-engines').getExternalEnginesState(); }
    catch { return { ok: false, error: 'external-engines-unavailable' }; }
  });
  ipcMain.handle('context-meter:external-engines-update', (event, patch) => {
    if (!isLocalMainFrameSender(event) || isRemoteSenderSession(event.sender)) return { ok: false };
    try { return require('./meter-external-engines').updateExternalEnginesConfig(patch); }
    catch { return { ok: false, error: 'external-engines-unavailable' }; }
  });
~~~

在 `modular-installer.js` 约 484 行的 `generateMeterPreloadCode()` 内，找到暴露 `contextMeterAPI` 的对象，在 `getRuntimeInfo` 前插入以下属性。

~~~js
getExternalEnginesState: () => electron_1.ipcRenderer.invoke("context-meter:external-engines-get"),
updateExternalEnginesConfig: (patch) => electron_1.ipcRenderer.invoke("context-meter:external-engines-update", patch),
~~~

## 3. 同步安装、运行和发布清单

在下表各处插入一个数组元素 `'meter-external-engines.js',`。保留 install.js 中只拼接 meter-core.js 和 meter-renderer.js 的 `const bundle`，主进程模块单独复制。

| 文件 | 数组及插入位置 |
| --- | --- |
| install.js | additions 的 meter-main.js 后（791），另在 getWatchBundleBuildId 的 files 首位（1312） |
| meter-collector.js | LIVE_RUNTIME_FILES 的 meter-main.js 后（18353） |
| scripts/package-release.js | COMMON_FILES 的 meter-main.js 后（34） |
| scripts/check-release-manifest.js | mandatoryRuntimeModules 的 meter-renderer.js 后（21） |

## 4. 构建并启动渲染模块

在 `scripts/build-renderer.js` 的 `IDE_EXCLUDED_RENDERER_MODULES` 集合中加入 `'external-engines-bar.js',`（25 行）。在声明 hostTransportDir 后、读取 hostTransport 前加入以下两行（209 行），把标记内的样式传入组件的 Shadow DOM。

~~~js
  const externalStyles = styles.split('/* EXTERNAL_ENGINES_START */')[1]?.split('/* EXTERNAL_ENGINES_END */')[0] || '';
  const externalEngines = readOptionalRendererModule('external-engines-bar.js').replace("/* @INSERT_EXTERNAL_ENGINES_STYLES */ ''", () => JSON.stringify(externalStyles));
~~~

在同文件替换 HOST_TRANSPORT_MODULE 的链式调用后、I18N_MODULE 前加入（242 行）：

~~~js
    .replace('  /* @INSERT_EXTERNAL_ENGINES_MODULE */', () => externalEngines)
~~~

在 `src/renderer/main.js` 中，紧跟 HOST_TRANSPORT_MODULE 占位行插入下面一行（2740 行）。开头两个空格必须保留，构建脚本按完整字符串匹配。

~~~js
  /* @INSERT_EXTERNAL_ENGINES_MODULE */
~~~

在调用 initSessionCockpitGrid 的条件语句前（66918 行）加入：

~~~js
  if (typeof initExternalEnginesBar === 'function') initExternalEnginesBar();
~~~

## 5. 验证与安装

在 viewer 根目录执行。测试依赖完整宿主源码和构建产物。浏览器测试需要 Chrome 或 Edge，也可将环境变量 AG_CM_TEST_BROWSER 指向 Chromium 可执行文件。

~~~powershell
npm run build:renderer
node scripts/check-release-manifest.js
node --test meter-external-engines.test.js
~~~

确认清单无缺项、测试无失败。若浏览器测试跳过，请手动检查窄窗口下的同行布局、菜单打开及 Esc 关闭。若栏未显示，先在生成的 meter-renderer.js 中搜索 `function initExternalEnginesBar` 和 `.ee-capsule`，确认模块和样式均已注入。

完全退出客户端（包括托盘），备份原 app.asar 后执行以下命令。第一条安装补丁，第二条启用 Windows 更新守护，在宿主升级后自动恢复补丁。

~~~powershell
node cli.js install
node cli.js guard:enable
~~~

重启后查看输入框模型选择器右侧的 Codex 和 DS。切换模型会写入本机配置，先备份 ~/.codex/config.toml、~/.claude/settings.json 和 %LOCALAPPDATA%/AntigravityExecutor/config.json。切换后重新打开面板检查选项是否保留，再恢复原选择。
