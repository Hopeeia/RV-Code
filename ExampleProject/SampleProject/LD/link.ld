/* Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License. */
OUTPUT_ARCH(riscv)
ENTRY(_start)
MEMORY { ram (rwx) : ORIGIN = 0x80000000, LENGTH = 128M }
SECTIONS
{
	.text : { KEEP(*(.text.init)) *(.text .text.*) } > ram
	.rodata : { *(.rodata .rodata.*) } > ram
	.preinit_array : {
		PROVIDE_HIDDEN(__preinit_array_start = .);
		KEEP(*(.preinit_array))
		PROVIDE_HIDDEN(__preinit_array_end = .);
	} > ram
	.init_array : {
		PROVIDE_HIDDEN(__init_array_start = .);
		KEEP(*(SORT_BY_INIT_PRIORITY(.init_array.*))) KEEP(*(.init_array))
		PROVIDE_HIDDEN(__init_array_end = .);
	} > ram
	.fini_array : { KEEP(*(.fini_array .fini_array.*)) } > ram
	.data : { *(.data .data.*) . = ALIGN(4); PROVIDE(__global_pointer$ = . + 0x800); *(.sdata .sdata.*) } > ram
	.bss (NOLOAD) : {
		. = ALIGN(4); _bss_start = .;
		*(.bss .bss.* .sbss .sbss.*) *(COMMON)
		. = ALIGN(4); _bss_end = .;
	} > ram
	_end = .;
	PROVIDE(end = .);
	_stack_top = ORIGIN(ram) + LENGTH(ram);
	ASSERT(_end < _stack_top - 4096, "RAM overflow: reserve 4 KiB for stack")
}
