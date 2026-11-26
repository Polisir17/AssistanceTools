# 运维小工具

本机运维工具，前端 React 18，后端 Java，固定兼容 **JDK 1.8**。数据库使用 `127.0.0.1:3306/hello_world`，用户名 `root`。

第一期提供文件处理和操作记录。导入只记录输入文件路径；点击导出时启动项目自带的读取程序，程序文件名和进程名为 `notepad.exe`，并非 Windows 系统记事本。读取进程通过二进制标准输出管道返回内容，不解析文本编码，也不写输出文件。Java 将读取出的字节写入 `E:\code\hello_world\tempFile\原文件名copy.原后缀`，例如 `test.txt` 导出为 `testcopy.txt`。同名时询问是否覆盖。整个导出过程无记事本窗口，导出后不自动打开文件。操作记录保存到 MySQL 的 `ops_operation_log` 表。

## 启动

需要 Windows、JDK 1.8（`java`、`javac` 在 PATH 中）、Node.js 16+、npm。使用 Windows PowerShell 5.1 和系统 .NET Framework C# 编译器。自建读取程序在首次导出时自动编译到 backend/target/notepad-reader/<源码校验值>/notepad.exe，IDEA 启动时也无需手动编译。项目以 Java 8 自带 HTTP Server 提供接口，后端无需安装应用服务器。

1. 复制 `backend/config.properties.example` 为 `backend/config.properties`，填写 `db.password`。配置文件不会进入 Git；也可设置环境变量 `MYSQL_PASSWORD`。立库 Mock 的 appSecret 填在同一文件的 `asrs.secret.WCS_ASRS_0x`，或设置环境变量 `ASRS_SECRET_<appId>`。如密码含反斜杠，按 properties 格式写成 `\\`。
2. 数据库 `hello_world` 需要预先存在。首次查询记录或记录操作时自动建表；也可以手动执行 `backend/schema.sql`。数据库账号需要该表的 CREATE、SELECT、INSERT 权限。
3. 在项目根目录运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1
```

也可双击 `start.cmd`。首次运行安装前端依赖并构建，编译 Java 1.8 后端，并获取 MySQL JDBC 驱动。浏览器打开 [运维小工具](http://127.0.0.1:8333)。关闭服务按 Ctrl+C。数据库未配置或连接失败时，文件处理可继续，页面明确提示操作记录未保存。

## 登录 Windows 后静默自启（不需要 IDEA）

在项目根目录执行一次：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\background.ps1 -Action Install
```

安装时编译后端并构建前端，将当前 JDK 1.8 的绝对路径保存到 `.runtime/background/config.json`，在当前用户的 Windows 启动文件夹中注册快捷方式，并立即启动后台守护进程。此后每次开机并登录 Windows，自动在后台运行，无需打开 IDEA、终端或 Vite，也不会自动弹出浏览器。直接访问 [运维小工具](http://127.0.0.1:8333)。日常启动使用已构建文件，不联网安装依赖或重新编译。MySQL 需作为自动启动的 Windows 服务运行。

采用登录后启动，以便“导入文件”的系统文件选择窗口仍可正常使用。服务退出后约 5 秒自动重试；若 8333 端口已有 IDEA 或手动启动的实例，后台等待其退出后再接管。项目目录需保留原位置，移动目录或更换 JDK 后重新安装自启。修改代码后先执行 Stop，再执行 Install 更新构建并恢复运行。

管理命令（在项目根目录执行）：

```powershell
# 查看自启、进程和接口状态
.\scripts\background.ps1 -Action Status
# 暂停当前后台实例，仍保留下次登录自启
.\scripts\background.ps1 -Action Stop
# 手动恢复后台运行
.\scripts\background.ps1 -Action Start
# 取消登录自启，并停止后台实例
.\scripts\background.ps1 -Action Uninstall
```

日志位于 `.runtime/background/`：`supervisor.log` 记录启动和重试，`stdout.log`、`stderr.log` 记录当前 Java 输出，上一次输出保留为 `*.previous.log`。Stop/Uninstall 只停止守护进程自己创建的 Java 实例。

## 在 IntelliJ IDEA 中启动

1. 选择 **File → Open**，打开项目根目录的 `pom.xml`，选择 **Open as Project**。根 POM 将 `backend` 导入为 Maven 模块，前端目录也保留在同一个项目中。
2. 在 **File → Project Structure → Project** 设置 Project SDK 为 **JDK 1.8**，Language level 为 **8**。等待 Maven 同步完成；MySQL JDBC 驱动由后端 POM 管理。源码和配置统一使用 UTF-8。
3. 选择已提供的运行配置 **运维小工具 - 后端**，点击 Run 或 Debug。该配置运行 `local.ops.OpsServer`，模块为 `ops-tool`，工作目录为项目根目录。
4. 在 IDEA 的 **Terminal** 中运行下面的前端命令，然后打开 `http://127.0.0.1:5174`：

```powershell
cd frontend
npm ci
npm run dev
```

若当前 Terminal 在 `backend` 中，请先返回项目根目录。若运行配置未自动出现，在 **Run → Edit Configurations → + → Application** 中填写：

| 字段 | 值 |
| --- | --- |
| Name | 运维小工具 - 后端 |
| Main class | `local.ops.OpsServer` |
| Use classpath of module | `ops-tool` |
| JRE / SDK | JDK 1.8 |
| Working directory | 项目根目录，例如 `E:\code\hello_world` |
| VM options | `-Dfile.encoding=UTF-8 -Dops.port=8333` |

后端入口文件为 `backend/src/main/java/local/ops/OpsServer.java`，可在 `main()` 左侧点击绿色运行按钮，并检查工作目录是否为项目根目录。启动成功时控制台显示 `Ops Tool: http://127.0.0.1:8333`。若提示 8333 被占用，先停止先前通过 `start.cmd` 启动的服务。

数据库密码填写在 `backend/config.properties`，修改后重新运行后端。前端开发时打开 5174；若只需查看已构建页面，可直接打开后端的 8333 页面。更新这个页面需要先执行 `npm run build`。

当前后端是 Java 8 内置 `HttpServer` + JDBC，无界面的文件读取进程通过 PowerShell/C# 实现。Java 负责接口、任务状态和操作记录；React 负责页面展示和操作入口。

## 命令行开发

终端一（根目录）：

```powershell
.\scripts\build-backend.ps1
java -cp "backend\target\classes;backend\target\lib\*" local.ops.OpsServer
```

终端二：

```powershell
cd frontend
npm install
npm run dev
```

打开 [开发页面](http://127.0.0.1:5174)。Vite 将 `/api` 转发到 Java 后端。Maven 项目文件在 `backend/pom.xml`，可直接导入 IDE；命令行启动脚本使用 `javac`，减少初次启动所需依赖。

## 文件支持与限制

- 最大 500 MB（524,288,000 字节），导入与读取进程均检查上限。按读取进程取得的字节分块传递；不进行文本解码、编码转换、BOM 或换行修改，可处理二进制文件。输出扩展名与输入保持一致。
- `backend/windows/NotepadReader.cs` 编译为项目自己的 `notepad.exe`，无窗口、无界面，不启动 Windows 系统记事本。它仅打开输入文件，字节通过 stdout 管道传出，不向文件写入。
- PowerShell 用二进制管道保存读取结果，Java 使用 64 KB 缓冲区分块校验、写入最终文件，避免整文件加载到内存。最终文件不自动打开，输入文件不修改。
- 若文件受到按进程名、签名或路径控制的文件访问策略，读取结果由本机策略决定；仅改变进程名称并不保证在所有环境下都能读取预期内容。测试报告记录读取进程返回的字节与输出字节是否一致。
- 导入使用本机系统文件对话框。大文件读取无固定总时长限制；连续 120 秒没有数据传输时停止，读取失败不会导出部分内容。Java 服务仅绑定 `127.0.0.1`。
- 导出目录固定为 `E:\code\hello_world\tempFile`，不存在时自动创建。需要更换目录时可在 Java VM options 中设置 `-Dops.export.dir=绝对目录`。
- 重名需确认覆盖；读取失败或取消覆盖后仍可重试。异常终止可能留下系统临时目录中的 `ops-tool-*` 文件夹。

## WMS 一键打包

侧栏 **JSON 报文** 下方新增 **WMS 一键打包**，也可直接打开 `http://127.0.0.1:8333/#wms`。提供两个独立按钮：

- **WMS 测试包**：从 `E:\wms_yini` 构建 `mom-application` 及所需依赖模块，跳过测试。校验源码和生成的 Spring Boot 包均启用 `cs`，输出 `E:\code\hello_world\testPackageWms\ROOT.jar`。
- **WMS APP Debug 包**：从 `E:\wmsApp\ForMES_APP` 执行 `:app:assembleDebug`，输出 `E:\code\hello_world\testPackageWms\wms-app-debug.apk`。

每次成功构建后校验复制文件的 SHA-256，再替换同名包；失败时保留输出目录中的旧包。页面实时显示最近 400 行日志，刷新页面或切换工具后可继续查看当前任务。同一时间仅允许一个打包任务。构建由本机 Java 服务执行，需保持服务运行。

WMS 使用 IDEA 当前配置的 Maven 本地仓库 `E:\maven\apache-maven-3.9.10\mvn_resp`，以离线模式构建；新增依赖后需先通过 IDEA/Maven 下载到该仓库。APP 使用原项目 Gradle Wrapper 和 Android SDK，通过本工具的 `scripts/wms-app-repositories.gradle` 为本次构建指定依赖镜像，原项目构建文件不变。

此功能只编译和复制包，不启动业务应用、不安装 APK、不连接数据库，也不写数据库操作记录。也可在本项目根目录执行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\package-wms.ps1 -Target wms` 或 `-Target app`。

## 立库 Mock

侧栏 **WMS 一键打包** 下方的 **立库 Mock**，也可直接打开 `http://127.0.0.1:8333/#asrs`。用于本地联调 WMS 与立库（WCS）接口，替代 `E:\wms_yini\tools\asrs-mock.js`，两者都占用 59693 端口，不要同时运行。

- **接收 WMS 下发**：Java 服务启动时自动在 `127.0.0.1:59693` 监听，与 WMS `application-cs.yml` 的 `wcs.asrs.clients[].base-url` 一致。按三台立库配置的路径识别立库和接口：WCS003 上架、WCS005 下架、WCS007 检验状态、WCS008 盘点指令。路径不在配置中但以 `WCS00x` 结尾的也会记录。
- **应答**：按立库返回各自的成功码（WCS_ASRS_01/03 为 `00000`，WCS_ASRS_02 为 `200`）。每台立库可切换为返回失败码、HTTP 500 或 20 秒后才应答（超过 WMS 的 15 秒超时），用来测试 Z_WCS_TASK 重推。同一立库、同一接口、同一单号重复下发时会标出，用于核对幂等。
- **回调 WMS**：WCS003→WCS004 上架结果、WCS005→WCS006 下架结果、WCS008→WCS009 盘点结果。根据收到的任务自动生成回调模板，可以编辑后多次回调（陆续到货、部分下架）。输入包装条码后，调用 WCS002 查询物料、批次和数量，并填入回调明细。发送前检查必填项。
- **鉴权与查询**：以对应 appId 调用 `/wcs/auth/login`，签名为 SHA256(appId+appSecret+timestamp) 大写。token 缓存在内存中，WMS 返回 40105/40106 时自动重新登录一次。提供 WCS001 物料、WCS002 条码查询。WMS 地址默认为 `http://localhost:82`，可在页面修改。
- 密钥使用 cs 测试环境的值，正式环境（zs）的密钥不同。任务只保存在内存中，最多 200 条，重启服务后清空。造的测试数据单号在 WMS 中不存在，回调会被拒绝。可通过 VM options `-Dops.asrs.port`、`-Dops.asrs.bind`、`-Dops.asrs.wms` 修改端口、监听地址和默认 WMS 地址。

## ERP Mock

侧栏 **ERP Mock**，也可直接打开 `http://127.0.0.1:8333/#erp`。模拟金蝶 K3Cloud WebAPI，供 WMS 本地联调。Java 服务启动时自动在 `127.0.0.1:1234` 监听，与 WMS `application-cs.yml` 的 `erp.url` 一致。`kerp.*` 默认指向内网 ERP 地址，联调时把主机部分换成 `http://127.0.0.1:1234`，路径保持不变。页面的“WMS 配置”可以直接复制整段配置。

- **识别接口**：按路径中的服务名识别，不区分大小写，覆盖 `kerp` 的全部配置项，包括登录、LJ/YN 保存、commonSave、反审核、下推、锁库/解锁、生产领料、DynamicFormService Save/BillQuery/ExecuteBillQuery，以及 `erp.url` 的 `/s-api-sync-*` Feign 接口。多个配置项共用同一路径时，应答方式一起生效。
- **应答格式**：按 WMS 的解析代码生成。登录返回 `Context.SessionId` 和 `KDSVCSessionId`。`LJBusinessService.Save`、`YNBusinessService.Save` 返回 `IsSuccess: 1`，并带 `SuccessMessages[0].BillNo/Entries`；其余接口返回 `IsSuccess: true`，并带 `SuccessEntitys[0].Number`。`DynamicFormService.Save` 返回 `Result.ResponseStatus`，`NeedReturnData[0].FEntity` 原样回显请求分录并补上 `FEntryID`。部分 WMS 代码判断 `Result.ResponseStatus` 后又读取顶层 `ResponseStatus`，因此两处都会返回。ERP 单号格式为 FormId + 日期 + 序号。查询类接口默认返回 `[]`，表示查不到；需要数据时，切换为“自定义报文”。
- **应答方式**：每个接口都可以设为正常、业务失败（可填写 `Errors[0].Message`）、HTTP 500、超时 20 秒或自定义报文，也可一键切换全部接口。
- **请求记录**：最多保存 300 条，可按接口、单号筛选，并查看完整请求和应答。同一接口、同一单号已成功推送过时，会标出“重复推送”。页面还显示 Cookie 会话是否来自本 Mock 的登录。
- 记录只保存在内存中，重启后清空。可通过 VM options `-Dops.erp.port`、`-Dops.erp.bind` 修改端口和监听地址。

## 批量造测试数据

侧栏 **批量造数**，也可直接打开 `/#data`。按业务链路批量调 WMS 的推送接口造**源头单据**，下游单据由 WMS 自己带出；后面的拣货、收货、上下架、过账在 WMS / PDA 上手工做。

| 链路 | 推送接口 | WMS 生成 |
| --- | --- | --- |
| 生产领料 → 直接调拨 | MES `PRODUCTION_PICKUP_REPLENISHMENT`（orderType=C01） | SCLL 生产领料单 + CKDB 直接调拨单 |
| 生产退料 | MES `PRODUCTION_RETURN` | SCTL 生产退料单 |
| 发货通知 → 销售出库 | ERP `SHIPPING_NOTICE` | 发货通知单 + S2 销售发货单 |
| 原材料接收 → 采购入库 | ERP `PURCHASE_ORDER`，再 `DELIVERY_ORDER` | 采购订单行 + 送货单条码（按 PO 号 + 行号对上） |

- 生产入库汇报走 MES `PRODUCTIONREPORTFORM`：PB 只造箱码（snType 2），SFC 造栈板码 + 箱码；汇报单号前缀 TRK，箱码 `C<汇报单号>-行-序号`，栈板码 `P<汇报单号>-行`。
- 报文由页面拼好，经 Java 转发到页面上填的 ERP / MES 推送接口（在 cs 配置里免登录），避免浏览器跨域。默认 ERP `http://localhost:82/uinfor-esb/graph/execute`，MES `http://localhost:82/uinfor-mes/graph/execute`。
- 工具**不连 Oracle**。工单、仓库、物料、供应商、客户要用测试库已有的：先复制页面上的「前置检查」SQL 到测试库执行，查到后填进表单。物料明细每行写「物料编码 数量」，退料可加第三列批次；每张单据都用同一组物料行。
- 单号为 `前缀 + yyMMddHHmm + -序号`：领料 `TLL`、退料 `TTL`、发货 `TFH`、采购订单 `TCG`、送货单 `TSH`，条码为 `送货单号-行号-序号`；ERP 分录 ID 用负数。同一分钟重复造同一链路会撞号，页面会提示。
- 单据逐张推送，失败的不影响后面的，可以中途停止。每张单据可展开查看请求和 WMS 返回。推完后「核对」「清理」SQL 自动切到本批次。清理 SQL 只删推送接口直接写的表；已经在 WMS 上作业过（收货、拣货、过账）的单据不要用它删。
- 表单内容保存在浏览器 localStorage，推送记录只在当前页面，刷新后清空。不写数据库操作记录。

## 文本比对

侧栏 **文本比对**，也可直接打开 `/#diff`。参考 Beyond Compare、WinMerge 的左右对照方式：

- 粘贴、打开文件或拖入文件。文件编码自动识别 UTF-8/UTF-16（BOM）/GB18030，也可以手动切换为 GBK、Big5、Shift_JIS 等。超过 200 万字符的内容不放进编辑框，直接比较，单个文件上限 300 MB。
- 逐行对齐。修改行标出行内变化的字符，同时统计新增、删除、修改行数和差异处数。支持忽略首尾空白、空白数量、全部空白、大小写和空行，以及“只看差异”（前后各保留 3 行上下文）。
- 用 F7 / Shift+F7、Alt+↓ / Alt+↑ 或按钮在差异间跳转。右侧概览条显示所有差异的位置，点击即可定位。Shift+滚轮可左右滚动。可复制或下载统一格式 diff（`.diff`）。
- 比较在 Web Worker 中执行：先以只出现一次的行作锚点（patience），其余部分用 Myers 算法；只渲染可见行。实测 30 万行 × 2（约 9.6 MB）比较约 0.5 秒。重复行过多、找不到锚点的超大区域，按整块替换显示，并在页面上提示。两侧合计少于约 100 万字符时自动比较；更大的文本修改后，需要点击“重新比较”。文本只在浏览器本地处理。

## 文件处理开关

侧栏左上角的 **文件处理** 开关控制是否显示“文件处理”模块，默认关闭。打开后显示，并直接进入该模块。开关状态保存在当前浏览器中。

## SQL 小助手

在侧栏打开 **SQL 小助手**，左侧粘贴 Excel 一列、多列或其他来源的条码，右侧实时生成可粘贴到 `WHERE barcode IN (...)` 括号内的列表。支持换行、制表符、中英文逗号和分号分隔，默认去除全部空格，并使用单引号和逗号输出。

可切换双引号或无引号、仅去除首尾空格、空格分隔、去重、单行或换行输出，以及包含括号。前导零和长条码按原文本保留，单引号中的撇号自动转义。点击 **复制结果** 即可使用；若剪贴板不可用，页面会选中结果并提示手动复制。内容只在浏览器本地格式化，不需要数据库连接；切换模块保留输入，刷新页面后清空。

## JSON 报文

侧栏 **SQL 小助手** 下方的 **JSON 报文** 是独立入口，也可直接打开 `/#json`。桌面采用左侧粘贴、右侧结果的双栏布局，搜索、层级控制和复制集中在右侧，窄屏自动上下排列。粘贴后自动格式化，支持搜索全部字段、仅键名或仅值，搜索不区分大小写；Enter / Shift+Enter 或上下箭头定位匹配，并自动展开匹配节点的父层级。

支持节点折叠、按 1/2/3 层展开、全部展开、聚焦某个对象或数组，以及通过顶部路径返回上层。复制当前层级会生成独立、有效的 JSON，保留完整内容，不受折叠和搜索影响。字体可通过 A− / A+ 缩放。切换模块会保留报文，刷新页面后清空。

解析、格式化和搜索在 Web Worker 中执行，输出区只渲染约 34 行，适用于超过 50,000 行的报文。原始长整数、重复键、键顺序、数值写法均保留。搜索匹配超过 20,000 处时显示总数并提供前 20,000 处定位；超长单行仅预览片段，复制仍保留全文。嵌套深度上限 256 层。报文在浏览器本地处理，不上传，也不访问数据库。

运行 `cd frontend; npm test` 包含大报文基准测试，输出本机处理耗时；这些数值不包含浏览器传输和显示时间。

## 检查

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\test.ps1
cd frontend
npm run build
```

检查覆盖 Java JSON 输出、请求来源验证、本地桥接协议、进度文件更新、自建读取进程的空文件/中文及空格路径/二进制/BOM/读取失败/大小限制、固定目录导出和同名覆盖保护。

500 MB 边界联调可运行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\test-large-file.ps1`。它使用真实读取进程和 Java 导出组件，在 `-Xmx64m` 下校验 500 MB 文件成功导出、500 MB + 1 字节被拒绝，结束后清理生成的大文件；报告保存到 `.runtime/large-file-test-result.json`。该脚本不启动服务、不连接数据库。

导入接口为 `POST /api/files/import`。点击导出时请求 `POST /api/sessions/{sessionId}/export`，后台才启动自建读取进程；两者均返回任务编号，由 `GET /api/jobs/{jobId}` 获取进度。重名时返回 409 和 `requiresOverwrite`，用户确认后再请求 `?overwrite=true`。未确认时不覆盖现有文件。

真实进程联调脚本为 `scripts/test-notepad.ps1`：通过产品桥接启动自建 notepad.exe 读取根目录 test.txt，再调用 Java 导出组件写入 tempFile/testcopy.txt。校验使用项目内的 exe、无界面构建、输出字节与读取进程返回的字节一致且输入未改变。不会用系统记事本打开输入或输出。结果保存到 `.runtime/notepad-test-result.json`；测试目标已存在时需传入 `-Overwrite`。

## 目录

```text
frontend/             React 页面与构建配置
backend/src/          Java 1.8 接口、任务管理和 JDBC 操作记录
backend/windows/      Windows 无界面读取进程和导入对话框桥接
backend/schema.sql    操作记录表
scripts/              编译与检查脚本
start.ps1             一次构建并启动本机服务
```

后续运维模块可在前端侧栏和 Java `/api/` 接口扩展。
