# RV-Code .rvprj 项目开发与使用

## 本次实现

在 `rv-1.145.0` 基础上增加内置模块 `extensions/rv-project` 和 C++ 核心 `native/rv-project`。核心负责 JSON 配置校验、工具链前缀识别、源文件与头文件目录收集、CMake 生成、固件编译、静态分析和 QEMU 运行；TypeScript 负责项目编辑界面与 VS Code 任务接入。

工作工程位于 `E:/RISCV/ExampleProject/SampleProject`，仓库中的 `ExampleProject/SampleProject` 为对应的版本化示例。原始 `E:/RISCV/SampleProject` 未修改。示例延续原有时间戳输出功能，补齐 NS16550 发送就绪轮询、`gp`/BSS/静态构造初始化及匹配 128 MiB QEMU 内存的链接脚本。

标准输出适配位于 `HAL/syscalls.c`，由 `_write` 将 newlib 的 stdout/stderr 转发到 UART。`User/init.c` 不再定义系统调用，可直接换成仅包含 `<stdio.h>`、`printf` 和无限循环的 `main()`；HAL 按工程源目录自动参与编译。

## 构建与启动

先按仓库约定准备 Node（见 `.nvmrc`）、依赖和 Code - OSS 客户端输出。本机已有主程序及内置扩展的构建结果，本次只需构建新增项目模块；不需要重新编译整个编辑器。

在 RV-Code 根目录运行：

```powershell
npm run rv:build
npm run rv:start -- E:\RISCV\ExampleProject\SampleProject\SampleProject.rvprj
```

`rv:build` 用宿主 C++ 编译器构建 `extensions/rv-project/bin/rv-project.exe`，再编译平台桥接。Windows 已验证 MSVC 2019；宿主编译器与 xPack 交叉编译器分开。需要指定宿主构建使用的 CMake 时，设置 `RVCODE_CMAKE`。启动脚本使用 `.build/rv-user-data` 独立持久化开发配置，默认保留工作区信任机制。

首次准备 C/C++ 语言工具时，运行 `npm run rv:setup-language` 下载并校验锁定的 clangd，然后运行 `rv:build` 将服务器和资源头文件复制到内置模块。本机已完成。也可使用 IDE 设置 `rvcode.clangdPath` 或工程 `tools.clangd` 指定其他完整 clangd 安装。

内置模块的 esbuild 入口会构建 C++ 核心，发布构建将其按原生模块收集。当前已验证源码运行版本，尚未产出完整独立发行安装包；其他宿主平台和跨平台打包尚未验收。

## 配置与操作

1. 打开 SampleProject 文件夹，点击 `SampleProject.rvprj`，默认进入图形配置页。
2. 配置工具链根目录（可用文件夹选择按钮）、前缀（留空自动识别唯一候选）、ISA、ABI、构建目录/类型、生成器、链接脚本和工具路径。
3. 用 `Save Configuration` 保存；底部状态栏提供工程选择、`Build`、`Run`、`Debug`、`Analyze`、`Clean` 和 `Configure`，在工程源码、头文件或其他编辑器中均可使用。文件树右键和命令面板也提供工程操作。
4. 编译终端只显示警告、错误及其必要上下文，成功后显示占用摘要；完整命令与输出写入构建目录的 `build.log`。使用针对所有文档的 `rvcode-gcc` 问题匹配器，将编译诊断接入 Problems，包含当前打开的源文件。
5. `Analyze` 通过 clang-tidy 分析当前编译单元；默认启用 `clang-analyzer-*` 并将发现的问题视为失败。`analysis.checks` 和 `analysis.warningsAsErrors` 可在 JSON 中设置。
6. 底栏 `Run` 先重新构建，再使用真实 `qemu-system-riscv32` 装载 ELF。虚拟 UART 通过 `-serial stdio` 接入任务终端，实时转发输入/输出（包括不带换行的提示）；输出同时记录到 `Build/Debug/qemu.log`。持续运行到 QEMU 自行退出或点击 `Stop`，返回实际进程退出码，不设置测试超时、不判断预期文本。示例打印 `Done!` 后仍保持运行。
7. `Edit JSON` 打开文本配置，支持 schema 提示；C/C++ 标准、分析选项、QEMU 内存等完整字段在这里设置。旧的 `qemu.timeoutSeconds` / `expectedOutput` 不再使用，可从已有配置删除。

所有操作先保存已有文件；同一工程已有运行任务时拒绝重复启动，底栏显示忙碌状态和 `Stop`。底栏或终端可终止任务；Windows 核心使用 Job Object 回收由其启动的子进程。未受信任的工作区不能运行工具。

`Debug` / F5 使用当前工具链的 Python 版 GDB 自带 DAP 接口，连接由 C++ 核心启动的暂停状态 QEMU，在独立 `Build/GDB` 中生成带符号固件并默认停在 main。源码断点、单步、Variables/Registers、Watch、内存与反汇编使用原生 IDE 调试界面；停止后回收 QEMU。详细用法及配置见 [GDB / QEMU 调试说明](rv-debugging.md)。

打开 `.rvprj` 工程后自动准备语言服务所需的数据库，不要求先成功编译固件。内置 clangd 提供 C/C++ 语义补全、成员补全、参数提示、悬停、定义/引用、重命名、格式化和实时语法/语义诊断；其诊断在 Problems 中标记为 `RV-Code C/C++ (clangd)`，与 `RV-Code Build` 编译诊断区分。修改文件内容时，立即清除该文件基于旧内容产生的编译诊断，无需保存或重新构建；clangd 继续实时检查当前内容，下一次构建重新报告编译诊断。

所选 xPack 的 `riscv-none-elf` 三元组不包含位宽。C++ 核心从真实构建数据库生成 `build/language/compile_commands.json` 适配副本，加入显式 RV32 Clang 目标，并用所选 GCC/G++、相同 ISA/ABI 查询目标系统头文件与 C++ 标准库目录。实际 GCC 构建数据库保持不变，避免传入 GCC 不支持的 Clang 参数；不回退到宿主机标准库。语言服务状态和错误可在 C/C++ 文件的语言状态及 `RV-Code C/C++` 输出通道查看。

`extensions/rv-languages` 复用现成开源插件的语法资源，内置 RISC-V 汇编（`.S` / `.s` / `.asm` / `.riscv` / `.inc`）、GNU 链接脚本（`.ld` / `.lds` 等及模板后缀）、GNU `.map`、CMake / CMakeCache 和 Ninja 高亮。无需手动安装插件，无 `.rvprj` 的工作区也可自动识别，颜色跟随当前主题。Makefile、C/C++、JSON、XML、YAML 等由 Code OSS 原有内置模块提供。插件来源、版本与许可证见 [语言支持说明](../extensions/rv-languages/README.md)；本次复用语法、语言配置和汇编片段，未引入上游插件的构建命令或 Map 大纲逻辑。

路径相对于 `.rvprj` 所在目录解析；工具也可使用绝对可执行路径或 PATH 中的名称。`tools.make` 为 GNU Make 程序，Windows 选择 `MinGW Makefiles`；默认使用 `Ninja`。文件排除配置是文件/目录路径，不是 glob；它改变实际编译单元，不阻止源码继续 `#include` 某个头文件。

## 产物与配置一致性

产物为 `Firmware.elf`、`Firmware.bin`、`Firmware.hex`、`Firmware.map` 和 `compile_commands.json`。配置/源文件变化后，构建重新收集输入并重新配置 CMake；生成文件在 `.rv-code/generated`，应修改 `.rvprj` 而非生成脚本。

`rv-project.success.json` 仅在四类产物存在、构建及占用计算成功后生成；新构建开始时移除标记。QEMU 每次先构建，失败时不会运行旧 ELF。每次成功构建（包括无需重新链接的增量构建）均使用当前工具链的 `size -B -d` 读取 ELF，显示 text/data/bss 和占用摘要，并保存 `Firmware.size.json`；底栏显示最后成功构建的 RAM 使用量，可点击查看详情。

本示例从 RAM 装载运行，已分配段的 RAM 用量为 text + data + bss，容量采用 QEMU 内存配置；Flash 显示 N/A。镜像内容字节为 text + data，不等同于带调试信息的 ELF 文件大小或可能带填充的 BIN 文件大小；统计不包含未静态分配的运行期堆栈峰值。按存储区细分的完整视图仍按总体计划补齐。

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
| IDE 集成 | 自定义编辑器、配置编辑/保存、源文件中启动编译、Release 编译任务及四类产物通过 |
| 底栏操作 | 在 init.c 中实际点击 Build / Run，忙碌与停止状态、RAM 更新及 QEMU UART 输出通过；真实 QEMU 的无换行输出、终端串口输入、持续运行和主动停止已通过隔离集成回归 |
| 图形表单 | 设置 GNU Make 路径、保存并回读文件；工程操作已移至底栏 |
| 构建日志与占用 | 仅诊断及占用摘要；完整 build.log、工具链 size 与增量构建占用报告 |
| C/C++ 语言服务 | 内置 clangd 23.1.0；C/C++ 成员补全、定义跳转、实时诊断及修复后清除通过 |
| 其他工程文件高亮 | 6 种语法、19 种文件识别及主题颜色集成测试通过；startup.S、link.ld、实际 Firmware.map 已做界面检查；打包资源与上游固定提交校验通过 |
| Problems | 当前打开源文件的编译错误可见，成功重编译后清除；与实时语言诊断分别标识 |
| printf HAL | 仅包含 stdio/main 的用户应用编译通过，真实 QEMU UART 输出 `Hello RISC-V World! (Running on RV32IMAC)` 后持续运行 |
| GDB / QEMU 调试 | xPack GDB 16.3 / Python 3.13.7 原生 DAP；断点、单步、变量/修改/Watch、寄存器、内存、反汇编、UART、暂停与重复会话清理通过 |
| 自动化检查 | 核心 10 项测试，另有 IDE 内语言、构建和真实 GDB 调试集成验证 |

分析器使用本机已有的可执行文件，没有复制或捆绑微软 C/C++ 扩展。换机器须指定独立安装的 clang-tidy 和工具链路径。CMake、Ninja、GNU Make 和 QEMU 当前放在本仓库 `.build/rv-tools`，样例配置记录本机路径；其二进制不提交 Git，来源和摘要见 `rv-tools.lock.json`，正式发行包集成仍需完成。

已观察到该 Windows xPack binutils 在包含中文的工程目录下存在输出路径编码问题；当前工作示例采用 ASCII 目录，可含空格；C++ 核心读取中文 `.rvprj` 文件名已测试。此限制不能标记为完整 Unicode 构建支持。

Newlib nosys 链接会提示部分非 UART 系统调用未实现，HAL 实现了标准输出的 `_write`；这不是完整 OS/syscall 适配。示例 ELF 还含 RWX LOAD 段，仅用于当前裸机虚拟板验证。

## 重跑验证

```powershell
npm run rv:test
npm run rv:test-integration
npm run rv:test-languages
npm run rv:test-debug
```

核心测试依赖当前示例配置里的真实工具链；缺少可选分析器时不会执行分析场景。IDE 集成测试默认在 `.build/rv-integration-project` 创建工作副本和测试文件，使用隔离的测试配置，不修改用户的工作示例。当前调试验收覆盖 QEMU，不代表 Git、J-Link/OpenOCD 图形化调试、SVD、物理串口或 P02 已完成。
