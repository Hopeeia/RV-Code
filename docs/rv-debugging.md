# RV-Code GDB / QEMU 调试

RV-Code 使用工程选定工具链里的 GDB，通过 GDB 自带的 DAP 接口接入 IDE 原生调试界面。C++ 核心解析 `.rvprj`、选择工具、检查 GDB 能力、生成带调试符号的固件并管理 QEMU；平台桥接负责调试配置、任务和会话生命周期。无需安装微软 C/C++ 调试扩展，也不维护另一套 GDB/MI 适配器。

## 开始调试

1. 重新加载修改后的 IDE 窗口，打开 SampleProject 工程。
2. 点击底栏 **Debug**，或在 C/C++/RISC-V 源文件中按 **F5**。首次使用不要求手写 `launch.json`；需要选择调试类型时选择 **RV-Code GDB (QEMU)**。
3. IDE 保存文件，检查工具链 GDB，然后在 `Build/GDB` 构建 Debug 固件。构建失败会保留编译诊断并停止，不启动旧固件。
4. QEMU 使用 `-S` 和 `-gdb tcp:127.0.0.1:<动态端口>` 启动并暂停，GDB 读取同次构建的 `Firmware.elf` 后连接，默认运行至 `main` 暂停。
5. 在源代码行号旁点击添加断点，使用原生调试工具栏继续、暂停、单步和停止。UART 输入/输出在 **QEMU Debug UART** 任务终端中，日志位于 `Build/GDB/qemu-debug.log`。

| 操作 | 使用方式 |
| --- | --- |
| 切换源码断点 | 点击行号左侧，或聚焦源码后按 F9 |
| 继续 | F5 / 调试工具栏 |
| 单步跳过 / 进入 / 跳出 | F10 / F11 / Shift+F11 |
| 停止 | Shift+F5、调试工具栏，或底栏 Stop |
| 重新运行 | 调试工具栏 Restart，一键结束旧 GDB/QEMU、保存并重建代码，然后启动新目标；保留断点并重新停在 main（或配置的复位入口） |
| 变量与结构体 | Variables 面板；展开结构体，双击变量修改值 |
| 寄存器 | Variables 面板的 Registers 作用域 |
| 表达式求值 | Watch 面板，或在源码中悬停变量 |
| GDB 命令 | Debug Console，例如 `print variable`、`info registers`、`x/16wx 0x80000000` |
| 反汇编与内存 | GDB DAP 提供反汇编、指令断点和内存接口；反汇编视图及控制台 `x` 命令使用同一会话 |

## 工程配置与工具选择

```json
"debug": {
  "buildDirectory": "Build/GDB",
  "stopAtMain": true
}
```

调试目录必须位于工程内部，默认独立使用 `Build/GDB`，构建类型固定为 Debug。正常 Build/Run 的目录与 Release/Debug 配置不会被改写。关闭 `stopAtMain` 后停在 QEMU 的复位入口，适用于检查启动汇编；该入口可能没有 C 源码位置，可使用反汇编。

GDB 默认从所选工具链的 bin 目录、同一交叉工具前缀自动寻找 `gdb-py3`，不存在时寻找 `gdb`。路径中包含空格也可以使用。首批 xPack `15.2.0-1` 的 `riscv-none-elf-gdb-py3.exe` 已验证可用，版本为 GDB 16.3 / Python 3.13.7，其 Python 运行库随工具链提供。普通 `riscv-none-elf-gdb.exe` 不含 Python，不能用于这一 DAP 调试流程，预检会明确报错。

需要自行指定时，在 `.rvprj` 配置页的 `gdb` 字段或 JSON 的 `tools.gdb` 中填入具备 Python / `gdb.dap` 支持的 GDB 可执行路径；留空自动选择。`tools.qemu` 与正常 Run 使用同一个 QEMU 安装。

可选的 `.vscode/launch.json` 配置如下；`request: attach` 表示由 IDE 构建并启动 QEMU 后，GDB 连接其服务，不需要用户事先启动模拟器：

```json
{
  "version": "0.2.0",
  "configurations": [{
    "type": "rvcode-gdb",
    "request": "attach",
    "name": "RV-Code: Debug QEMU",
    "project": "${workspaceFolder}/SampleProject.rvprj",
    "stopAtMain": true
  }]
}
```

GDB 初始化、连接或 QEMU 服务失败时结束本次会话并回收模拟器；正常停止同样清理 GDB 与 QEMU。Restart 支持在暂停或运行状态下一键重新运行，会先等待旧服务退出再重新构建并启动，目标 RAM 从新固件恢复，源码断点保留。若修改了调试产物目录，则需开始一个新会话以应用新的 ELF 路径。一个工程调试期间不允许另起普通构建或运行任务，以免替换正在调试的 ELF。此次目标是单 hart RV32 QEMU `virt`，J-Link/OpenOCD 的真实硬件调试尚未接入。

## 验证记录

`npm run rv:test-debug` 使用隔离工程执行真实 IDE → 工具链 GDB DAP → QEMU 调试，覆盖 main/源码断点、单步进入/跳出/跳过、局部变量与结构体、变量修改与 Watch、寄存器、内存读取、反汇编、UART、暂停、重复启动/停止，以及无需 `launch.json` 的 F5 入口。核心测试另覆盖自动 GDB 选择、无 Python GDB 拒绝、调试目录边界、独立 Debug 构建及失败产物标记清理。

同一完整调试回归已分别在首批 xPack `15.2.0-1` 和用户当前工作配置所选的 xPack `12.5.0-1` 上通过；工作工程的工具链路径和用户 `init.c` 未被替换。正常编译/语言服务/Problems/持续运行 UART 集成也已回归通过。

已实际检查底栏 Debug、源代码断点命中、黄色执行行、调用栈、局部变量及 Shift+F5 停止后的界面与进程清理。接口行为参考 [GDB DAP 文档](https://sourceware.org/gdb/current/onlinedocs/gdb.html/Debugger-Adapter-Protocol.html) 与 [QEMU GDB 文档](https://www.qemu.org/docs/master/system/gdb.html)。
