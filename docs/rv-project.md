# RV-Code .rvprj 项目开发与使用

## 本次实现

在 `rv-1.145.0` 基础上增加内置模块 `extensions/rv-project` 和 C++ 核心 `native/rv-project`。核心负责 JSON 配置校验、工具链前缀识别、源文件与头文件目录收集、CMake 生成、固件编译、静态分析和 QEMU 运行；TypeScript 负责项目编辑界面与 VS Code 任务接入。

工作工程位于 `E:/RISCV/ExampleProject/SampleProject`，仓库中的 `ExampleProject/SampleProject` 为对应的版本化示例。原始 `E:/RISCV/SampleProject` 未修改。示例延续原有时间戳输出功能，补齐 NS16550 发送就绪轮询、`gp`/BSS/静态构造初始化及匹配 128 MiB QEMU 内存的链接脚本。

## 构建与启动

先按仓库约定准备 Node（见 `.nvmrc`）、依赖和 Code - OSS 客户端输出。本机已有主程序及内置扩展的构建结果，本次只需构建新增项目模块；不需要重新编译整个编辑器。

在 RV-Code 根目录运行：

```powershell
npm run rv:build
npm run rv:start -- E:\RISCV\ExampleProject\SampleProject\SampleProject.rvprj
```

`rv:build` 用宿主 C++ 编译器构建 `extensions/rv-project/bin/rv-project.exe`，再编译平台桥接。Windows 已验证 MSVC 2019；宿主编译器与 xPack 交叉编译器分开。需要指定宿主构建使用的 CMake 时，设置 `RVCODE_CMAKE`。启动脚本使用 `.build/rv-user-data` 独立持久化开发配置，默认保留工作区信任机制。

内置模块的 esbuild 入口会构建 C++ 核心，发布构建将其按原生模块收集。当前已验证源码运行版本，尚未产出完整独立发行安装包；其他宿主平台和跨平台打包尚未验收。

## 配置与操作

1. 打开 SampleProject 文件夹，点击 `SampleProject.rvprj`，默认进入图形配置页。
2. 配置工具链根目录（可用文件夹选择按钮）、前缀（留空自动识别唯一候选）、ISA、ABI、构建目录/类型、生成器、链接脚本和工具路径。
3. 用 `Save Configuration` 保存，或 `Save and Build` 保存后编译。文件树右键和命令面板也提供工程操作。
4. 编译终端显示完整输出，`$gcc` 问题匹配器将常规编译诊断接入问题面板。
5. `Analyze` 通过 clang-tidy 分析当前编译单元；默认启用 `clang-analyzer-*` 并将发现的问题视为失败。`analysis.checks` 和 `analysis.warningsAsErrors` 可在 JSON 中设置。
6. `Run QEMU` 先重新构建，再捕获虚拟 UART 到 `Build/Debug/qemu-uart.log`；出现配置的预期文本才通过。默认观察 8 秒并停止 QEMU，适用于持续等待的裸机程序。
7. `Edit JSON` 打开文本配置，支持 schema 提示；C/C++ 标准、分析选项、QEMU 内存/超时/预期文本等完整字段在这里设置。

所有操作先保存已有文件；同一工程已有运行任务时拒绝重复启动。终端的终止任务操作可结束构建；Windows 核心使用 Job Object 回收由其启动的子进程。未受信任的工作区不能运行工具。

路径相对于 `.rvprj` 所在目录解析；工具也可使用绝对可执行路径或 PATH 中的名称。`tools.make` 为 GNU Make 程序，Windows 选择 `MinGW Makefiles`；默认使用 `Ninja`。文件排除配置是文件/目录路径，不是 glob；它改变实际编译单元，不阻止源码继续 `#include` 某个头文件。

## 产物与配置一致性

产物为 `Firmware.elf`、`Firmware.bin`、`Firmware.hex`、`Firmware.map` 和 `compile_commands.json`。配置/源文件变化后，构建重新收集输入并重新配置 CMake；生成文件在 `.rv-code/generated`，应修改 `.rvprj` 而非生成脚本。

`rv-project.success.json` 仅在四类产物存在且构建成功后生成；新构建开始时移除标记。QEMU 每次先构建，失败时不会运行旧 ELF。终端显示工具链 `size` 结果；本示例从 RAM 装载运行，不把镜像大小当作 Flash 利用率。分区百分比等完整统计界面仍按总体计划补齐。

## 本机验证记录（2026-11-05）

| 项目 | 结果 |
| --- | --- |
| C++ 核心 | MSVC 19.29，C++17，构建成功 |
| 固件工具链 | xPack `15.2.0-1`，GCC 报告 `15.2.0`，自动前缀 `riscv-none-elf-` |
| CMake / Ninja | 4.4.5 / 1.13.2，固件构建通过 |
| GNU Make | 4.4.1（xPack Windows Build Tools 4.4.1-3），MinGW Makefiles 构建通过 |
| 静态分析 | 本机显式配置的 clang-tidy 23.1.1；SampleProject 分析通过，缺陷样例检出空指针解引用，修复后通过 |
| C/C++ 混合验证 | 添加使用 `<array>` 的 C++ 单元，编译与静态分析通过 |
| QEMU | Windows 11.1.0，RV32 virt：HelloWorld、五条时间戳、Done! |
| IDE 集成 | 自定义编辑器、配置编辑/保存、Release 编译任务及四类产物通过 |
| 图形表单 | 设置 GNU Make 路径、点击保存并回读文件、点击 Save and Build 验证成功 |
| 自动化检查 | 核心 5 项测试、项目模块 TypeScript 检查及针对性 ESLint 通过 |

分析器使用本机已有的可执行文件，没有复制或捆绑微软 C/C++ 扩展。换机器须指定独立安装的 clang-tidy 和工具链路径。CMake、Ninja、GNU Make 和 QEMU 当前放在本仓库 `.build/rv-tools`，样例配置记录本机路径；其二进制不提交 Git，来源和摘要见 `rv-tools.lock.json`，正式发行包集成仍需完成。

已观察到该 Windows xPack binutils 在包含中文的工程目录下存在输出路径编码问题；当前工作示例采用 ASCII 目录，可含空格；C++ 核心读取中文 `.rvprj` 文件名已测试。此限制不能标记为完整 Unicode 构建支持。

Newlib nosys 链接会提示部分非 UART 系统调用未实现，示例实现了 `_write`；这不是完整 OS/syscall 适配。示例 ELF 还含 RWX LOAD 段，仅用于当前裸机虚拟板验证。

## 重跑验证

```powershell
npm run rv:test
npm run rv:test-integration
```

核心测试依赖当前示例配置里的真实工具链；缺少可选分析器时不会执行分析场景。IDE 集成测试使用隔离测试配置，并临时修改/恢复仓库示例的构建类型，不要与对该示例的手动构建同时运行。完整配置编辑器、静态分析、QEMU 的当前验收不代表 Git、图形化调试、SVD、物理串口或 P02 已完成。
