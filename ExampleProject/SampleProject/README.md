# SampleProject

RV32 QEMU `virt` bare-metal timestamp demo, adapted from the existing `E:/RISCV/SampleProject` without changing that original directory.

Open this folder in the modified RV-Code IDE and open `SampleProject.rvprj`. Select the toolchain root and configure tool executable paths if they are not on PATH. Use **Save and Build** to generate `Build/Debug/Firmware.elf`, `.bin`, `.hex`, `.map` and `compile_commands.json`. Use **Run QEMU** to rebuild and verify the virtual UART output, including `HelloWorld`, five timestamps and `Done!`.

The C++ core owns project validation, toolchain discovery, source/header collection, CMake generation, compilation, analysis and QEMU execution. `.rv-code/generated/CMakeLists.txt` is generated; edit `.rvprj` instead. Relative paths resolve against the project file, not the active workspace or shell directory.

`rv32imac_zicsr`/`ilp32`, a 128 MiB RAM linker layout and NS16550 UART at `0x10000000` are used. ELF is loaded directly into RAM; BIN/HEX are conversion outputs, not flash-usage measurements. The QEMU observation window is 8 seconds by default. QEMU is stopped after that window, and success requires the expected UART text. This does not validate J-Link/OpenOCD or a physical serial port.

The JSON editor provides the complete schema (including C/C++ standards and QEMU settings). File exclusion entries are literal relative file/directory paths, not globs. Build products and generated build scripts are excluded from Git.
