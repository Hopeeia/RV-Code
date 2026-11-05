# RV-Code Embedded Languages

Built-in syntax support for embedded project sources, linker outputs and build scripts. No separate installation or internet connection is needed when opening files. Colors follow the selected editor theme.

| Files | Language | Upstream extension |
| --- | --- | --- |
| `.S`, `.s`, `.asm`, `.riscv`, `.inc` | RISC-V Assembly | [RISC-V Support](https://github.com/zhuanhao-wu/vscode-riscv-support), 0.0.8 |
| `.ld`, `.lds`, `.dld`, `.x`, `.ld.S`, `.lds.S`, `.ld.in`, `.lds.in` | GNU Linker Script | [LinkerScript](https://github.com/TheNetAdmin/vscode-linkerscript), 1.0.4 |
| `.map` | GNU Linker Map | [GNU Linker Map files](https://github.com/trond-snekvik/vscode-gnu-map), 1.1.0 |
| `CMakeLists.txt`, `.cmake`, `.cmake.in`, `CMakeCache.txt` | CMake / CMake Cache | [CMake](https://github.com/twxs/vs.language.cmake), 0.0.17 |
| `.ninja` | Ninja | [ninja syntax](https://github.com/melak47/vscode-ninja-syntax), 1.0.0 |

This module reuses the existing extensions' TextMate grammars, RISC-V snippets and language configurations. It does not bundle their executable extension code, map outline providers or CMake build commands. RV-Code's project module continues to own building and running. C/C++/Makefile/JSON/XML/YAML support is already supplied by Code OSS.

The upstream resources are MIT licensed; original notices are retained under `third_party`. Revisions, versions and normalized SHA-256 hashes are pinned in `upstream.lock.json`, with component records in `cgmanifest.json`. Only line endings and trailing whitespace at end of file are normalized. RISC-V comment/bracket configuration is extended locally, and CMake gets local comment/bracket configuration. File associations add common embedded template/include suffixes. The `.inc` and `.x` defaults can be overridden with the editor's usual `files.associations` setting.

To restore the pinned upstream files, run `npm run restore-grammars --prefix extensions/rv-languages`. This downloads resources from their fixed GitHub commits and checks hashes. To validate automatic language detection, TextMate scopes and actual theme colors in an isolated IDE, run `npm run rv:test-languages` from the repository root.
