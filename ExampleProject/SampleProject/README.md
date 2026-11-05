# SampleProject

RV32 QEMU `virt` bare-metal timestamp demo, adapted from the existing `E:/RISCV/SampleProject` without changing that original directory.

Open this folder in the modified RV-Code IDE and open `SampleProject.rvprj`. Select the toolchain root and configure tool executable paths if they are not on PATH. Use **Build** in the bottom status bar from any project editor to generate `Build/Debug/Firmware.elf`, `.bin`, `.hex`, `.map` and `compile_commands.json`. Use **Run** to rebuild and run the ELF in QEMU, with live virtual UART input/output in the task terminal. The bottom bar also provides Analyze, Clean, Configure and the last firmware RAM usage.

Build output shows warnings/errors and a toolchain `size` summary; the full output is saved in `Build/Debug/build.log`, and structured memory data in `Firmware.size.json`. Bundled clangd provides C/C++ completion, navigation and live Problems without requiring a successful firmware build first.

Use **Debug** in the bottom status bar or **F5** to build a separate Debug ELF in `Build/GDB`, start a paused QEMU GDB server and open the IDE's native debugger. The selected xPack toolchain's `gdb-py3` is detected automatically. Execution stops at `main` by default; use source breakpoints, stepping, Variables/Registers and Watch normally. UART remains available in the **QEMU Debug UART** task terminal. **Shift+F5** or **Stop** ends GDB and QEMU. The normal Build/Run configuration is preserved.

The C++ core owns project validation, toolchain discovery, source/header collection, CMake generation, compilation, analysis and QEMU execution. `.rv-code/generated/CMakeLists.txt` is generated; edit `.rvprj` instead. Relative paths resolve against the project file, not the active workspace or shell directory.

`HAL/syscalls.c` routes newlib `printf`/`puts` output to the UART through `_write`. Application code in `User/init.c` only needs `<stdio.h>` and `main()`; it must not define another `_write`. Replacing the demo with `printf("Hello RISC-V World! (Running on RV32IMAC)\n");` followed by an infinite loop works with the existing startup and linker script. This HAL targets QEMU `virt`, not a physical MCU.

`rv32imac_zicsr`/`ilp32`, a 128 MiB RAM linker layout and NS16550 UART at `0x10000000` are used. ELF is loaded directly into RAM; BIN/HEX are conversion outputs, not flash-usage measurements. QEMU runs until it exits or you click **Stop**. There is no test deadline or expected-output assertion. This demo prints `HelloWorld`, five timestamps and `Done!`, then waits indefinitely. Output is also saved in `Build/Debug/qemu.log`. This does not validate J-Link/OpenOCD or a physical serial port.

The JSON editor provides the complete schema (including C/C++ standards and QEMU settings). File exclusion entries are literal relative file/directory paths, not globs. Build products and generated build scripts are excluded from Git.
