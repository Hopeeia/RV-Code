# RV-Code .rvprj 项目开发与使用（WCH CH32X035 兼容版）

## 本次实现

在 `E:\RISCV\IDE\RV-Code` (`rv-1.145.0`) 基础上重构内置模块 `extensions/rv-project` 与 C++ 核心 `native/rv-project`：

1. **删除 QEMU 与可视化引脚配置**：完全移除所有 QEMU 模拟运行、QEMU GDB 服务与可视化引脚配置，专注于真实 RISC-V 嵌入式 MCU（以沁恒 **WCH CH32X035F8U6** 为代表）的工程创建、打开/导入、MCU 切换、工具链切换、固件编译、静态分析及 Flash/RAM 容量统计。
2. **全局工程工具栏**：工作台在窗口标题栏正下方显示一行工具栏，横跨文件树和编辑器上方。工具栏提供创建、打开和切换工程、选择 MCU 和工具链、工程配置、编译、清理、静态分析与查看 Flash/RAM 用量。任务运行时显示停止按钮。
   - 底部状态栏显示活动工程、MCU、工具链和最近一次构建的 Flash/RAM 用量。点击用量可打开 `Firmware.size.json`。
3. **原生兼容 WCH 官方 EVT 例程代码**：
   - 示例工程 `ExampleProject/SampleProject` 及 `E:/RISCV/ExampleProject/SampleProject` 已替换为未修改的 **WCH CH32X035F8U6 官方标准外设库例程**（包含 `Core/core_riscv.c/.h`、`Debug/debug.c/.h`、`Ld/Link.ld`、`Peripheral/inc & src`、`Startup/startup_ch32x035.S`、`User/main.c`、`User/ch32x035_it.c`、`User/system_ch32x035.c`）。
   - C++ 核心自动适配 **WCH RISC-V Embedded GCC (`riscv-none-embed-gcc` / `riscv-wch-elf-gcc` / `riscv32-wch-elf-gcc`)** 与 **xPack GNU RISC-V Embedded GCC (`riscv-none-elf-gcc`)**：
     - 当使用 xPack GCC 12+/15+ 时，自动为 `-march=rv32imac` 追加 `_zicsr_zifencei` 扩展，使 WCH 启动汇编 `startup_ch32x035.S` 中的 CSR 指令及 `core_riscv.h` 中的 `fence.i` 指令无报错编译；当切换回 WCH GCC 8 时自动使用 `rv32imac`。
     - 自动启用 GNU C 扩展 (`-std=gnu99`)、`--specs=nano.specs --specs=nosys.specs`、`-msmall-data-limit=8 -fsigned-char -ffunction-sections -fdata-sections -Wno-attributes`，兼容 WCH `__attribute__((interrupt("WCH-Interrupt-fast")))` 及 `_sbrk`/`_write` 实现。
     - 自动从链接脚本 (`Ld/Link.ld`) 解析 `FLASH` (62KB) 与 `RAM` (20KB) 容量并计算占用百分比。

## 构建与启动

全局工程工具栏由 RV-Code 工作台提供。首次在 Windows 上构建需要 `.nvmrc` 指定的 Node.js、Visual Studio C++ 生成工具、Windows SDK 和 CMake。在仓库根目录完成依赖安装、工作台构建和 Electron 下载后，再启动工程。

如果当前机器的系统 Node.js 版本过旧，可以在当前 PowerShell 会话中将本地 Node.js 目录加到 `PATH`。例如，本次构建使用的是 `.build/rv-node/node-v24.22.1-win-x64`。

```powershell
npm run install-fast
npm run build-fast
npm run electron
npm run rv:start -- .\ExampleProject\SampleProject\SampleProject.rvprj
```

`rv:start` 会先构建工程扩展和 C++ 核心。只验证工程核心时，可单独运行 `npm run rv:build` 和 `npm run rv:test`。

## 编译、烧录与调试

- **编译**在“输出”面板的 `RV-Code` 频道显示命令与日志。带文件位置的 GCC 诊断也会显示在“问题”面板。
- **静态分析**在后台运行。工程已有匹配的 ELF 时，会重新计算 Flash/RAM 用量并刷新底栏。失败时会提示，详细诊断保存在构建目录的 `analysis.log`。
- Windows x64 首次使用硬件功能前运行 `npm run rv:setup-hardware`，然后在 RISC-V 模式下连接 WCH-Link。安装脚本按 [工具锁定文件](rv-tools.lock.json) 校验下载。其他平台可以用 `rvcode.wlinkPath` 和 `rvcode.ch32rvPath` 指定已有可执行文件。
- Windows x64 上的 ch32rv 支持 WCH 原厂驱动和 WinUSB。调试前会自动查询唯一一只处于 RISC-V 模式的 WCH-Link，并将它的地址传给 GDB 服务。
- `RV-Code` 输出频道按当前主题渲染 ANSI 16 色前景和背景。日志文字可以正常复制和搜索。
- **烧录**先构建活动工程，再用 [wlink nightly](https://github.com/ch32-rs/wlink/releases/tag/nightly) 下载 `Firmware.hex`。**调试**先构建并烧录，再通过 [ch32rv GDB 服务](https://github.com/ch32-riscv-ug/ch32rv/releases/tag/v0.33.0) 在复位入口暂停，用同一份 `Firmware.elf` 解析符号。调试优先使用工具链中的 `gdb-py3`，也可在 `rvcode.gdbPath` 指定支持原生 DAP 的 RISC-V GDB。
- **重新启动调试（Restart）**会先断开旧会话、释放探针，再为同一块板启动 GDB 服务并在复位入口暂停。VS Code 会重新下发断点。Restart 使用板上已有的固件，重新烧录请使用 **调试** 或 **烧录**。
- 工程属性的「下载设置」可设置探针速度、下载前擦除代码 Flash，以及单独下载后是否运行。「调试设置」可选择启动时是否编译并下载、首次连接是否复位暂停、探针速度，以及是否在保持 NRST 低电平时连接。取消启动前下载后，调试会使用当前配置最近一次成功构建的 ELF。
- 左侧活动栏的插头图标打开「串口工具」。选择串口、波特率及数据格式后连接，可用文本或十六进制查看和发送数据。默认串口参数为 115200、8 个数据位、无校验、1 个停止位。
