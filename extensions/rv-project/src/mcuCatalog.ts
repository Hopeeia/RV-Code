/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export type McuVendor = 'WCH' | 'Standard' | 'QEMU';
export type McuFamily = 'CH32X' | 'CH32V' | 'CH5' | 'RV32' | 'QEMU';

export interface McuCatalogEntry {
	id: string;
	vendor: McuVendor;
	family: McuFamily;
	series: string;
	wlinkChip?: string;
	sdiSupported?: boolean;
	isQemuVirt?: boolean;
	core: string;
	packageName: string;
	arch: string;
	abi: string;
	flashKB: number;
	ramKB: number;
	codeModel?: string;
	templateZip?: string;
	description: string;
}

export const WCH_SDK_ROOT = 'C:/MounRiver/MounRiver_Studio3/resources/app/resources/win32/components/WCH/SDK/default/RISC-V';

export const STANDARD_RV32_MCUS: McuCatalogEntry[] = [
	{
		id: 'RV32IMAC',
		vendor: 'Standard',
		family: 'RV32',
		series: 'RV32',
		core: 'Standard RISC-V 32-bit (RV32IMAC)',
		packageName: 'Generic RV32',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 20,
		description: 'Standard 32-bit RISC-V MCU (Integer + Multiply + Atomic + Compressed)'
	},
	{
		id: 'RV32IMC',
		vendor: 'Standard',
		family: 'RV32',
		series: 'RV32',
		core: 'Standard RISC-V 32-bit (RV32IMC)',
		packageName: 'Generic RV32',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 16,
		description: 'Standard 32-bit RISC-V MCU (Integer + Multiply + Compressed)'
	},
	{
		id: 'RV32I',
		vendor: 'Standard',
		family: 'RV32',
		series: 'RV32',
		core: 'Standard RISC-V 32-bit (RV32I)',
		packageName: 'Generic RV32',
		arch: 'rv32i',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 16,
		description: 'Base 32-bit RISC-V Integer ISA'
	},
	{
		id: 'RV32IC',
		vendor: 'Standard',
		family: 'RV32',
		series: 'RV32',
		core: 'Standard RISC-V 32-bit (RV32IC)',
		packageName: 'Generic RV32',
		arch: 'rv32ic',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 16,
		description: 'Base 32-bit RISC-V Integer + Compressed ISA'
	},
	{
		id: 'RV32IM',
		vendor: 'Standard',
		family: 'RV32',
		series: 'RV32',
		core: 'Standard RISC-V 32-bit (RV32IM)',
		packageName: 'Generic RV32',
		arch: 'rv32im',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 16,
		description: 'Standard 32-bit RISC-V Integer + Multiply/Divide ISA'
	},
	{
		id: 'RV32IMAFC',
		vendor: 'Standard',
		family: 'RV32',
		series: 'RV32',
		core: 'Standard RISC-V 32-bit FPU (RV32IMAFC)',
		packageName: 'Generic RV32F',
		arch: 'rv32imafc',
		abi: 'ilp32f',
		flashKB: 256,
		ramKB: 64,
		description: 'Standard 32-bit RISC-V MCU with Single-Precision Hardware FPU'
	},
	{
		id: 'RV32IMAFDC',
		vendor: 'Standard',
		family: 'RV32',
		series: 'RV32',
		core: 'Standard RISC-V 32-bit GC (RV32IMAFDC)',
		packageName: 'Generic RV32GC',
		arch: 'rv32imafdc',
		abi: 'ilp32d',
		flashKB: 256,
		ramKB: 64,
		description: 'Standard 32-bit RISC-V MCU with Double-Precision Hardware FPU (RV32GC)'
	},
	{
		id: 'RV32EC',
		vendor: 'Standard',
		family: 'RV32',
		series: 'RV32E',
		core: 'Standard RISC-V 32-bit Embedded (RV32EC)',
		packageName: 'Generic RV32E',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 16,
		ramKB: 2,
		description: 'Embedded 16-Register RISC-V 32-bit ISA + Compressed'
	},
	{
		id: 'RV32EMC',
		vendor: 'Standard',
		family: 'RV32',
		series: 'RV32E',
		core: 'Standard RISC-V 32-bit Embedded (RV32EMC)',
		packageName: 'Generic RV32E',
		arch: 'rv32emc',
		abi: 'ilp32e',
		flashKB: 32,
		ramKB: 4,
		description: 'Embedded 16-Register RISC-V 32-bit ISA + Multiply + Compressed'
	},
	{
		id: 'GD32VF103C8T6',
		vendor: 'Standard',
		family: 'RV32',
		series: 'GD32VF103',
		core: 'Nuclei Bumblebee N200 (RV32IMAC)',
		packageName: 'LQFP48',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 20,
		description: 'GigaDevice GD32VF103 108MHz RISC-V MCU, 64KB Flash, 20KB SRAM'
	},
	{
		id: 'GD32VF103VBT6',
		vendor: 'Standard',
		family: 'RV32',
		series: 'GD32VF103',
		core: 'Nuclei Bumblebee N200 (RV32IMAC)',
		packageName: 'LQFP100',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 128,
		ramKB: 32,
		description: 'GigaDevice GD32VF103 108MHz RISC-V MCU, 128KB Flash, 32KB SRAM'
	},
	{
		id: 'ESP32-C3',
		vendor: 'Standard',
		family: 'RV32',
		series: 'ESP32C3',
		core: 'Espressif RISC-V 32-bit (RV32IMC)',
		packageName: 'QFN32',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 4096,
		ramKB: 400,
		description: 'Espressif ESP32-C3 160MHz Wi-Fi + BLE 5.0 RISC-V MCU'
	},
	{
		id: 'ESP32-C6',
		vendor: 'Standard',
		family: 'RV32',
		series: 'ESP32C6',
		core: 'Espressif RISC-V 32-bit (RV32IMAC)',
		packageName: 'QFN40',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 4096,
		ramKB: 512,
		description: 'Espressif ESP32-C6 160MHz Wi-Fi 6 + BLE 5.3 + Zigbee/Thread RISC-V MCU'
	},
	{
		id: 'FE310-G002',
		vendor: 'Standard',
		family: 'RV32',
		series: 'FE310',
		core: 'SiFive E31 (RV32IMAC)',
		packageName: 'QFN48',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 4096,
		ramKB: 16,
		description: 'SiFive Freedom E310 320MHz RISC-V MCU'
	},
	{
		id: 'RP2350-RV32',
		vendor: 'Standard',
		family: 'RV32',
		series: 'RP2350',
		core: 'Dual Hazard3 (RV32IMAC)',
		packageName: 'QFN60 / QFN80',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 4096,
		ramKB: 520,
		description: 'Raspberry Pi RP2350 Dual Hazard3 150MHz RISC-V Mode'
	},
	{
		id: 'QEMU-virt-rv32',
		vendor: 'QEMU',
		family: 'QEMU',
		series: 'QEMU_VIRT',
		isQemuVirt: true,
		core: 'QEMU virt (RV32IMAC)',
		packageName: 'QEMU virt Machine (RAM @ 0x80000000)',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 0,
		ramKB: 131072,
		codeModel: 'medany',
		description: 'QEMU RISC-V 32-bit virt board (RAM 0x80000000, UART0 0x10000000) for external qemu-system-riscv32 simulation'
	},
	{
		id: 'QEMU-virt-rv32gc',
		vendor: 'QEMU',
		family: 'QEMU',
		series: 'QEMU_VIRT',
		isQemuVirt: true,
		core: 'QEMU virt (RV32IMAFDC / RV32GC)',
		packageName: 'QEMU virt Machine (RAM @ 0x80000000)',
		arch: 'rv32imafdc',
		abi: 'ilp32d',
		flashKB: 0,
		ramKB: 131072,
		codeModel: 'medany',
		description: 'QEMU RISC-V 32-bit virt board with double-precision FPU (RV32GC) for external qemu-system-riscv32 simulation'
	}
];

export const WCH_MCU_CATALOG: McuCatalogEntry[] = [
	{
		id: 'CH32X035F8U6',
		vendor: 'WCH',
		family: 'CH32X',
		series: 'CH32X035',
		wlinkChip: 'CH32X035',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '20 Pins / 19 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 62,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32X035/NoneOS/CH32X035F8U.zip`,
		description: "WCH CH32X035 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical ..."
	},
	{
		id: 'CH32X033F8P6',
		vendor: 'WCH',
		family: 'CH32X',
		series: 'CH32X035',
		wlinkChip: 'CH32X035',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '48 Pins / 46 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 62,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32X035/NoneOS/CH32X033F8P.zip`,
		description: "WCH CH32X033 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical ..."
	},
	{
		id: 'CH32X035C8T6',
		vendor: 'WCH',
		family: 'CH32X',
		series: 'CH32X035',
		wlinkChip: 'CH32X035',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '48 Pins / 46 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 62,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32X035/NoneOS/CH32X035C8T.zip`,
		description: "WCH CH32X035 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical ..."
	},
	{
		id: 'CH32X035D8U',
		vendor: 'WCH',
		family: 'CH32X',
		series: 'CH32X035',
		wlinkChip: 'CH32X035',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '64 Pins / 60 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 62,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32X035/NoneOS/CH32X035D8U.zip`,
		description: "WCH CH32X035 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical ..."
	},
	{
		id: 'CH32X035F7P6',
		vendor: 'WCH',
		family: 'CH32X',
		series: 'CH32X035',
		wlinkChip: 'CH32X035',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '20 Pins / 18 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 48,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32X035/NoneOS/CH32X035F7P.zip`,
		description: "WCH CH32X035 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical ..."
	},
	{
		id: 'CH32X035G8R6',
		vendor: 'WCH',
		family: 'CH32X',
		series: 'CH32X035',
		wlinkChip: 'CH32X035',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '28 Pins / 26 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 62,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32X035/NoneOS/CH32X035G8R.zip`,
		description: "WCH CH32X035 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical ..."
	},
	{
		id: 'CH32X035G8U6',
		vendor: 'WCH',
		family: 'CH32X',
		series: 'CH32X035',
		wlinkChip: 'CH32X035',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '28 Pins / 27 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 62,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32X035/NoneOS/CH32X035G8U.zip`,
		description: "WCH CH32X035 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical ..."
	},
	{
		id: 'CH32X035R8T6',
		vendor: 'WCH',
		family: 'CH32X',
		series: 'CH32X035',
		wlinkChip: 'CH32X035',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '64 Pins / 60 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 62,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32X035/NoneOS/CH32X035R8T.zip`,
		description: "WCH CH32X035 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical ..."
	},
	{
		id: 'CH32X305RCT',
		vendor: 'WCH',
		family: 'CH32X',
		series: 'CH32X315',
		wlinkChip: 'CH32X3X5',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '64 Pins / 55 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 480,
		ramKB: 64,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32X315/NoneOS/CH32X305RCT.zip`,
		description: "WCH CH32X315 is a multi-channel ADC microcontroller designed based on the Qingke RISC-V core, which supports zero-wai..."
	},
	{
		id: 'CH32X315CCU',
		vendor: 'WCH',
		family: 'CH32X',
		series: 'CH32X315',
		wlinkChip: 'CH32X3X5',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '48 Pins / 40 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 480,
		ramKB: 64,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32X315/NoneOS/CH32X315CCU.zip`,
		description: "WCH CH32X315 is a multi-channel ADC microcontroller designed based on the Qingke RISC-V core, which supports zero-wai..."
	},
	{
		id: 'CH32X315MCU',
		vendor: 'WCH',
		family: 'CH32X',
		series: 'CH32X315',
		wlinkChip: 'CH32X3X5',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '76 Pins / 64 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 480,
		ramKB: 64,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32X315/NoneOS/CH32X315MCU.zip`,
		description: "WCH CH32X315 is a multi-channel ADC microcontroller designed based on the Qingke RISC-V core, which supports zero-wai..."
	},
	{
		id: 'CH32X315WCU',
		vendor: 'WCH',
		family: 'CH32X',
		series: 'CH32X315',
		wlinkChip: 'CH32X3X5',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '68 Pins / 59 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 480,
		ramKB: 64,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32X315/NoneOS/CH32X315WCU.zip`,
		description: "WCH CH32X315 is a multi-channel ADC microcontroller designed based on the Qingke RISC-V core, which supports zero-wai..."
	},
	{
		id: 'CH32V002A4M6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V002',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 16,
		ramKB: 4,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V002/NoneOS/CH32V002A4M.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V002D4U6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V002',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 16,
		ramKB: 4,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V002/NoneOS/CH32V002D4U.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V002F4P6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V002',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 16,
		ramKB: 4,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V002/NoneOS/CH32V002F4P.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V002F4U6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V002',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 16,
		ramKB: 4,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V002/NoneOS/CH32V002F4U.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V002J4M6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V002',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 16,
		ramKB: 4,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V002/NoneOS/CH32V002J4M.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V003A4M6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V003',
		wlinkChip: 'CH32V003',
		sdiSupported: true,
		core: 'QingKe V2A (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 16,
		ramKB: 2,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V003/NoneOS/CH32V003A4M.zip`,
		description: "The CH32V003 series is an industral-grade general-purpose microcontroller designed based on the highland barley RISCV..."
	},
	{
		id: 'CH32V003F4P6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V003',
		wlinkChip: 'CH32V003',
		sdiSupported: true,
		core: 'QingKe V2A (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 16,
		ramKB: 2,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V003/NoneOS/CH32V003F4P.zip`,
		description: "The CH32V003 series is an industral-grade general-purpose microcontroller designed based on the highland barley RISCV..."
	},
	{
		id: 'CH32V003F4U6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V003',
		wlinkChip: 'CH32V003',
		sdiSupported: true,
		core: 'QingKe V2A (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 16,
		ramKB: 2,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V003/NoneOS/CH32V003F4U.zip`,
		description: "The CH32V003 series is an industral-grade general-purpose microcontroller designed based on the highland barley RISCV..."
	},
	{
		id: 'CH32V003J4M6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V003',
		wlinkChip: 'CH32V003',
		sdiSupported: true,
		core: 'QingKe V2A (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 16,
		ramKB: 2,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V003/NoneOS/CH32V003J4M.zip`,
		description: "The CH32V003 series is an industral-grade general-purpose microcontroller designed based on the highland barley RISCV..."
	},
	{
		id: 'CH32V004F6P1',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V004',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 32,
		ramKB: 6,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V004/NoneOS/CH32V004F6P.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V004F6U1',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V004',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 32,
		ramKB: 6,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V004/NoneOS/CH32V004F6U.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V005D6U6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V005',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 32,
		ramKB: 6,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V005/NoneOS/CH32V005D6U.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V005E6R6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V005',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 32,
		ramKB: 6,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V005/NoneOS/CH32V005E6R.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V005F6P6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V005',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 32,
		ramKB: 6,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V005/NoneOS/CH32V005F6P.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V005F6U6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V005',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 32,
		ramKB: 6,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V005/NoneOS/CH32V005F6U.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V006D8U7',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V006',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 62,
		ramKB: 8,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V006/NoneOS/CH32V006D8U.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V006E8R6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V006',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 62,
		ramKB: 8,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V006/NoneOS/CH32V006E8R.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V006F4U6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V006',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 62,
		ramKB: 8,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V006/NoneOS/CH32V006F4U.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V006F8P6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V006',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 62,
		ramKB: 8,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V006/NoneOS/CH32V006F8P.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V006F8U6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V006',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 62,
		ramKB: 8,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V006/NoneOS/CH32V006F8U.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V006K8U6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V006',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 62,
		ramKB: 8,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V006/NoneOS/CH32V006K8U.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V007E8R6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V007',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 62,
		ramKB: 8,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V007/NoneOS/CH32V007E8R.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V007K8U6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V007',
		wlinkChip: 'CH32V00X',
		sdiSupported: true,
		core: 'QingKe V2C (RV32EC)',
		packageName: 'WCH Package',
		arch: 'rv32ec',
		abi: 'ilp32e',
		flashKB: 62,
		ramKB: 8,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V007/NoneOS/CH32V007K8U.zip`,
		description: "The CH32V00X series is an industrial-grade general-purpose microcontroller based on the 32-bit RISC-V instruction set..."
	},
	{
		id: 'CH32V103C6T6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V103',
		wlinkChip: 'CH32V103',
		sdiSupported: true,
		core: 'QingKe V3A (RV32IMAC)',
		packageName: '48 Pins / 37 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 32,
		ramKB: 10,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V103/NoneOS/CH32V103C6T.zip`,
		description: "WCH CH32V1 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V103C8T6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V103',
		wlinkChip: 'CH32V103',
		sdiSupported: true,
		core: 'QingKe V3A (RV32IMAC)',
		packageName: '48 Pins / 37 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V103/NoneOS/CH32V103C8T.zip`,
		description: "WCH CH32V1 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V103C8U6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V103',
		wlinkChip: 'CH32V103',
		sdiSupported: true,
		core: 'QingKe V3A (RV32IMAC)',
		packageName: '48 Pins / 37 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V103/NoneOS/CH32V103C8U.zip`,
		description: "WCH CH32V1 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V103R8T6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V103',
		wlinkChip: 'CH32V103',
		sdiSupported: true,
		core: 'QingKe V3A (RV32IMAC)',
		packageName: '64 Pins / 51 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V103/NoneOS/CH32V103R8T.zip`,
		description: "WCH CH32V1 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V203C6T6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V203',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4B (RV32IMAC)',
		packageName: '48 Pins / 37 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 32,
		ramKB: 10,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V203/NoneOS/CH32V203C6T.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V203C8T6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V203',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4B (RV32IMAC)',
		packageName: '48 Pins / 37 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V203/NoneOS/CH32V203C8T.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V203C8U6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V203',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4B (RV32IMAC)',
		packageName: '48 Pins / 37 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V203/NoneOS/CH32V203C8U.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V203CCT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V203',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4B (RV32IMAC)',
		packageName: '48 Pins / 41 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 256,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V203/NoneOS/CH32V203CCT.zip`,
		description: "CH32V205 is an industrial-grade general-purpose microcontroller designed based on the RISC-V core of Qingke. The CH32..."
	},
	{
		id: 'CH32V203F6P6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V203',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4B (RV32IMAC)',
		packageName: '20 Pins / 16 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 32,
		ramKB: 10,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V203/NoneOS/CH32V203F6P.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V203F8P6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V203',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4B (RV32IMAC)',
		packageName: '20 Pins / 17 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V203/NoneOS/CH32V203F8P.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V203F8U6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V203',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4B (RV32IMAC)',
		packageName: '20 Pins / 17 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V203/NoneOS/CH32V203F8U.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V203G6U6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V203',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4B (RV32IMAC)',
		packageName: '28 Pins / 24 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 32,
		ramKB: 10,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V203/NoneOS/CH32V203G6U.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V203G8R6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V203',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4B (RV32IMAC)',
		packageName: '28 Pins / 24 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V203/NoneOS/CH32V203G8R.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V203K8T6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V203',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4B (RV32IMAC)',
		packageName: '32 Pins / 26 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 64,
		ramKB: 20,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V203/NoneOS/CH32V203K8T.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V203RBT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V203',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4B (RV32IMAC)',
		packageName: '64 Pins / 51 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 160,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V203/NoneOS/CH32V203RBT.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V205CCT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V205',
		wlinkChip: 'CH32V205',
		sdiSupported: true,
		core: 'QingKe V4E (RV32IMC)',
		packageName: '48 Pins / 41 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 256,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V205/NoneOS/CH32V205CCT.zip`,
		description: "CH32V205 is an industrial-grade general-purpose microcontroller designed based on the RISC-V core of Qingke. The CH32..."
	},
	{
		id: 'CH32V205RCT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V205',
		wlinkChip: 'CH32V205',
		sdiSupported: true,
		core: 'QingKe V4E (RV32IMC)',
		packageName: '64 Pins / 51 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 256,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V205/NoneOS/CH32V205RCT.zip`,
		description: "CH32V205 is an industrial-grade general-purpose microcontroller designed based on the RISC-V core of Qingke. The CH32..."
	},
	{
		id: 'CH32V205VCT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V205',
		wlinkChip: 'CH32V205',
		sdiSupported: true,
		core: 'QingKe V4E (RV32IMC)',
		packageName: '100 Pins / 80 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 256,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V205/NoneOS/CH32V205VCT.zip`,
		description: "CH32V205 is an industrial-grade general-purpose microcontroller designed based on the RISC-V core of Qingke. The CH32..."
	},
	{
		id: 'CH32V208CBU6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V208',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '48 Pins / 37 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 160,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V208/NoneOS/CH32V208CBU.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V208GBU6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V208',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '28 Pins / 21 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 160,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V208/NoneOS/CH32V208GBU.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V208RBT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V208',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '64 Pins / 51 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 160,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V208/NoneOS/CH32V208RBT.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V208WBU6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V208',
		wlinkChip: 'CH32V20X',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '68 Pins / 54 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 160,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V208/NoneOS/CH32V208WBU.zip`,
		description: "WCH CH32V2 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V303CBT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V303',
		wlinkChip: 'CH32V30X',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '48 Pins / 37 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 128,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V303/NoneOS/CH32V303CBT.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V303RBT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V303',
		wlinkChip: 'CH32V30X',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '64 Pins / 51 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 128,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V303/NoneOS/CH32V303RBT.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V303RCT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V303',
		wlinkChip: 'CH32V30X',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '64 Pins / 51 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 128,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V303/NoneOS/CH32V303RCT.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V303VCT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V303',
		wlinkChip: 'CH32V30X',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '100 Pins / 80 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 128,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V303/NoneOS/CH32V303VCT.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V305CCT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V305',
		wlinkChip: 'CH32V30X',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '48 Pins / 41 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 256,
		ramKB: 64,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V305/NoneOS/CH32V305CCT.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V305FBP6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V305',
		wlinkChip: 'CH32V30X',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '20 Pins / 17 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 128,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V305/NoneOS/CH32V305FBP.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V305GBU6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V305',
		wlinkChip: 'CH32V30X',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '28 Pins / 24 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 128,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V305/NoneOS/CH32V305GBU.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V305RBT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V305',
		wlinkChip: 'CH32V30X',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '64 Pins / 51 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 128,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V305/NoneOS/CH32V305RBT6.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V307RCT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V307',
		wlinkChip: 'CH32V30X',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '64 Pins / 51 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 256,
		ramKB: 64,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V307/NoneOS/CH32V307RCT.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V307VCT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V307',
		wlinkChip: 'CH32V30X',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '100 Pins / 80 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 256,
		ramKB: 64,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V307/NoneOS/CH32V307VCT.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V307WCU6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V307',
		wlinkChip: 'CH32V30X',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '68 Pins / 54 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 256,
		ramKB: 64,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V307/NoneOS/CH32V307WCU.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V317TCU6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V317',
		wlinkChip: 'CH32V317',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '36 Pins / 51 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 224,
		ramKB: 96,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V317/NoneOS/CH32V317TCU.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V317VCT6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V317',
		wlinkChip: 'CH32V317',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '100 Pins / 80 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 288,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V317/NoneOS/CH32V317VCT.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V317WCU6',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V317',
		wlinkChip: 'CH32V317',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '64 Pins / 51 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 288,
		ramKB: 32,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V317/NoneOS/CH32V317WCU.zip`,
		description: "WCH CH32V3 series of mainstream MCUs covers the needs of a large variety of applications in the industrial,medical an..."
	},
	{
		id: 'CH32V407RET',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V4X7',
		wlinkChip: 'CH32V4X7',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '64 Pins / 49 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 512,
		ramKB: 200,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V4X7/NoneOS/CH32V407RET.zip`,
		description: "The CH32V407 is an industrial-grade interconnect microcontroller based on the barley RISC-V core. It supports a 200 M..."
	},
	{
		id: 'CH32V407VET',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V4X7',
		wlinkChip: 'CH32V4X7',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '100 Pins / 77 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 512,
		ramKB: 200,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V4X7/NoneOS/CH32V407VET.zip`,
		description: "The CH32V407 is an industrial-grade interconnect microcontroller based on the barley RISC-V core. It supports a 200 M..."
	},
	{
		id: 'CH32V407WEU',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V4X7',
		wlinkChip: 'CH32V4X7',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '68 Pins / 55 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 512,
		ramKB: 200,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V4X7/NoneOS/CH32V407WEU.zip`,
		description: "The CH32V407 is an industrial-grade interconnect microcontroller based on the barley RISC-V core. It supports a 200 M..."
	},
	{
		id: 'CH32V467RET',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V4X7',
		wlinkChip: 'CH32V4X7',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '64 Pins / 48 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 512,
		ramKB: 200,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V4X7/NoneOS/CH32V467RET.zip`,
		description: "The CH32V407 is an industrial-grade interconnect microcontroller based on the barley RISC-V core. It supports a 200 M..."
	},
	{
		id: 'CH32V467VET',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V4X7',
		wlinkChip: 'CH32V4X7',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '100 Pins / 76 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 512,
		ramKB: 200,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V4X7/NoneOS/CH32V467VET.zip`,
		description: "The CH32V407 is an industrial-grade interconnect microcontroller based on the barley RISC-V core. It supports a 200 M..."
	},
	{
		id: 'CH32V467WEU',
		vendor: 'WCH',
		family: 'CH32V',
		series: 'CH32V4X7',
		wlinkChip: 'CH32V4X7',
		sdiSupported: true,
		core: 'QingKe V4F (RV32IMAC)',
		packageName: '68 Pins / 54 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 512,
		ramKB: 200,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH32V4X7/NoneOS/CH32V467WEU.zip`,
		description: "The CH32V407 is an industrial-grade interconnect microcontroller based on the barley RISC-V core. It supports a 200 M..."
	},
	{
		id: 'CH564C',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH564',
		wlinkChip: 'CH564',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: 'WCH Package',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 80,
		ramKB: 64,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH564/NoneOS/CH564C.zip`,
		description: "CH564 is an industrial-grade microcontroller based on barley RISC-V core design. CH564 built-in USBHS PHY and PD PHY,..."
	},
	{
		id: 'CH564F',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH564',
		wlinkChip: 'CH564',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: 'WCH Package',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 80,
		ramKB: 64,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH564/NoneOS/CH564F.zip`,
		description: "CH564 is an industrial-grade microcontroller based on barley RISC-V core design. CH564 built-in USBHS PHY and PD PHY,..."
	},
	{
		id: 'CH564L',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH564',
		wlinkChip: 'CH564',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: 'WCH Package',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 80,
		ramKB: 64,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH564/NoneOS/CH564L.zip`,
		description: "CH564 is an industrial-grade microcontroller based on barley RISC-V core design. CH564 built-in USBHS PHY and PD PHY,..."
	},
	{
		id: 'CH564Q',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH564',
		wlinkChip: 'CH564',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: 'WCH Package',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 80,
		ramKB: 64,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH564/NoneOS/CH564Q.zip`,
		description: "CH564 is an industrial-grade microcontroller based on barley RISC-V core design. CH564 built-in USBHS PHY and PD PHY,..."
	},
	{
		id: 'CH565M',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH56X',
		wlinkChip: 'CH56X',
		sdiSupported: false,
		core: 'QingKe V3A (RV32IMAC)',
		packageName: '40 Pins / 22 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 32,
		ramKB: 96,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH56X/NoneOS/CH565M.zip`,
		description: "The CH565M microcontrollers use the RISC-V3A kernel and support IMAC subsets of RISC-V instructions.The 128-bit data ..."
	},
	{
		id: 'CH565W',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH56X',
		wlinkChip: 'CH56X',
		sdiSupported: false,
		core: 'QingKe V3A (RV32IMAC)',
		packageName: '68 Pins / 49 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 32,
		ramKB: 96,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH56X/NoneOS/CH565W.zip`,
		description: "The CH565W microcontrollers use the RISC-V3A kernel and support IMAC subsets of RISC-V instructions.The 128-bit data ..."
	},
	{
		id: 'CH569W',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH56X',
		wlinkChip: 'CH56X',
		sdiSupported: false,
		core: 'QingKe V3A (RV32IMAC)',
		packageName: '68 Pins / 49 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 32,
		ramKB: 96,
		codeModel: 'default',
		templateZip: `${WCH_SDK_ROOT}/CH56X/NoneOS/CH569W.zip`,
		description: "The CH569W microcontrollers use the RISC-V3A kernel and support IMAC subsets of RISC-V instructions.The 128-bit data ..."
	},
	{
		id: 'CH570D',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH572',
		wlinkChip: 'CH570',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '20 Pins / 12 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 240,
		ramKB: 12,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH572/NoneOS/CH570D.zip`,
		description: "The CH572 is a RISC-V MCU microcontroller with integrated 2.4G wireless communication. On-chip integration of 2Mbps l..."
	},
	{
		id: 'CH570E',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH572',
		wlinkChip: 'CH570',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '8 Pins / 3 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 240,
		ramKB: 12,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH572/NoneOS/CH570E.zip`,
		description: "The CH572 is a RISC-V MCU microcontroller with integrated 2.4G wireless communication. On-chip integration of 2Mbps l..."
	},
	{
		id: 'CH570Q',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH572',
		wlinkChip: 'CH570',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '10 Pins / 5 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 240,
		ramKB: 12,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH572/NoneOS/CH570Q.zip`,
		description: "The CH572 is a RISC-V MCU microcontroller with integrated 2.4G wireless communication. On-chip integration of 2Mbps l..."
	},
	{
		id: 'CH572D',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH572',
		wlinkChip: 'CH570',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '20 Pins / 12 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 240,
		ramKB: 12,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH572/NoneOS/CH572D.zip`,
		description: "The CH572 is a RISC-V MCU microcontroller with integrated 2.4G wireless communication. On-chip integration of 2Mbps l..."
	},
	{
		id: 'CH572Q',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH572',
		wlinkChip: 'CH570',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '10 Pins / 5 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 240,
		ramKB: 12,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH572/NoneOS/CH572Q.zip`,
		description: "The CH572 is a RISC-V MCU microcontroller with integrated 2.4G wireless communication. On-chip integration of 2Mbps l..."
	},
	{
		id: 'CH572R',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH572',
		wlinkChip: 'CH570',
		sdiSupported: true,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '16 Pins / 10 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 240,
		ramKB: 12,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH572/NoneOS/CH572R.zip`,
		description: "The CH572 is a RISC-V MCU microcontroller with integrated 2.4G wireless communication. On-chip integration of 2Mbps l..."
	},
	{
		id: 'CH571D',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH57X',
		wlinkChip: 'CH57X',
		sdiSupported: false,
		core: 'QingKe V4A (RV32IMAC)',
		packageName: '20 Pins / 15 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 192,
		ramKB: 24,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH57X/NoneOS/CH571D.zip`,
		description: "CH571D is simplified based on CH573, which eliminates USB host, touch button detection module, 8-bit PWM module and t..."
	},
	{
		id: 'CH571F',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH57X',
		wlinkChip: 'CH57X',
		sdiSupported: false,
		core: 'QingKe V4A (RV32IMAC)',
		packageName: '28 Pins / 20 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 192,
		ramKB: 24,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH57X/NoneOS/CH571F.zip`,
		description: "CH571F is simplified based on CH573, which eliminates USB host, touch button detection module, 8-bit PWM module and t..."
	},
	{
		id: 'CH571K',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH57X',
		wlinkChip: 'CH57X',
		sdiSupported: false,
		core: 'QingKe V4A (RV32IMAC)',
		packageName: '10 Pins / 4 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 192,
		ramKB: 24,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH57X/NoneOS/CH571K.zip`,
		description: "CH571K is simplified based on CH573, which eliminates USB host, touch button detection module, 8-bit PWM module and t..."
	},
	{
		id: 'CH571R',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH57X',
		wlinkChip: 'CH57X',
		sdiSupported: false,
		core: 'QingKe V4A (RV32IMAC)',
		packageName: '16 Pins / 10 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 192,
		ramKB: 24,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH57X/NoneOS/CH571R.zip`,
		description: "CH571R is simplified based on CH573, which eliminates USB host, touch button detection module, 8-bit PWM module and t..."
	},
	{
		id: 'CH573F',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH57X',
		wlinkChip: 'CH57X',
		sdiSupported: false,
		core: 'QingKe V4A (RV32IMAC)',
		packageName: '28 Pins / 20 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 24,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH57X/NoneOS/CH573F.zip`,
		description: "CH573F is simplified based on CH573F, which eliminates USB host, touch button detection module, 8-bit PWM module and ..."
	},
	{
		id: 'CH573Q',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH57X',
		wlinkChip: 'CH57X',
		sdiSupported: false,
		core: 'QingKe V4A (RV32IMAC)',
		packageName: '32 Pins / 22 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 24,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH57X/NoneOS/CH573Q.zip`,
		description: "CH573Q is simplified based on CH573F, which eliminates USB host, touch button detection module, 8-bit PWM module and ..."
	},
	{
		id: 'CH573X',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH57X',
		wlinkChip: 'CH57X',
		sdiSupported: false,
		core: 'QingKe V4A (RV32IMAC)',
		packageName: '32 Pins / 22 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 24,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH57X/NoneOS/CH573X.zip`,
		description: "CH573X is simplified based on CH573, which eliminates USB host, touch button detection module, 8-bit PWM module and t..."
	},
	{
		id: 'CH581M',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH585',
		wlinkChip: 'CH585',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '48 Pins / 40 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 96,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH585/NoneOS/CH581M.zip`,
		description: "The CH585 is a RISC-V MCU microcontroller with integrated BLE wireless communication and high-speed USB and NFC. On-c..."
	},
	{
		id: 'CH584F',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH585',
		wlinkChip: 'CH585',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '32 Pins / 24 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 96,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH585/NoneOS/CH584F.zip`,
		description: "The CH585 is a RISC-V MCU microcontroller with integrated BLE wireless communication and high-speed USB and NFC. On-c..."
	},
	{
		id: 'CH584M',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH585',
		wlinkChip: 'CH585',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '48 Pins / 40 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 96,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH585/NoneOS/CH584M.zip`,
		description: "The CH585 is a RISC-V MCU microcontroller with integrated BLE wireless communication and high-speed USB and NFC. On-c..."
	},
	{
		id: 'CH584X',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH585',
		wlinkChip: 'CH585',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '32 Pins / 24 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 480,
		ramKB: 96,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH585/NoneOS/CH584X.zip`,
		description: "The CH585 is a RISC-V MCU microcontroller with integrated BLE wireless communication and high-speed USB and NFC. On-c..."
	},
	{
		id: 'CH585C',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH585',
		wlinkChip: 'CH585',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '26 Pins / 17 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 128,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH585/NoneOS/CH585C.zip`,
		description: "The CH585 is a RISC-V MCU microcontroller with integrated BLE wireless communication and high-speed USB and NFC. On-c..."
	},
	{
		id: 'CH585D',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH585',
		wlinkChip: 'CH585',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '48 Pins / 40 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 128,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH585/NoneOS/CH585D.zip`,
		description: "The CH585 is a RISC-V MCU microcontroller with integrated BLE wireless communication and high-speed USB and NFC. On-c..."
	},
	{
		id: 'CH585F',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH585',
		wlinkChip: 'CH585',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '32 Pins / 24 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 128,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH585/NoneOS/CH585F.zip`,
		description: "The CH585 is a RISC-V MCU microcontroller with integrated BLE wireless communication and high-speed USB and NFC. On-c..."
	},
	{
		id: 'CH585M',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH585',
		wlinkChip: 'CH585',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '48 Pins / 40 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 128,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH585/NoneOS/CH585M.zip`,
		description: "The CH585 is a RISC-V MCU microcontroller with integrated BLE wireless communication and high-speed USB and NFC. On-c..."
	},
	{
		id: 'CH586W',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH587',
		wlinkChip: 'CH586',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '68 Pins / 56 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 960,
		ramKB: 256,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH587/NoneOS/CH586W.zip`,
		description: "CH587 is a RISC-V MCU/SOC that integrates BLE wireless communication, high-speed USB and NFC. It integrates a 2Mbps l..."
	},
	{
		id: 'CH587D',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH587',
		wlinkChip: 'CH586',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '20 Pins / 12 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 256,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH587/NoneOS/CH587D.zip`,
		description: "CH587 is a RISC-V MCU/SOC that integrates BLE wireless communication, high-speed USB and NFC. It integrates a 2Mbps l..."
	},
	{
		id: 'CH587F',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH587',
		wlinkChip: 'CH586',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '32 Pins / 24 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 256,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH587/NoneOS/CH587F.zip`,
		description: "CH587 is a RISC-V MCU/SOC that integrates BLE wireless communication, high-speed USB and NFC. It integrates a 2Mbps l..."
	},
	{
		id: 'CH587M',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH587',
		wlinkChip: 'CH586',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '48 Pins / 40 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 256,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH587/NoneOS/CH587M.zip`,
		description: "CH587 is a RISC-V MCU/SOC that integrates BLE wireless communication, high-speed USB and NFC. It integrates a 2Mbps l..."
	},
	{
		id: 'CH587W',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH587',
		wlinkChip: 'CH586',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMC)',
		packageName: '68 Pins / 58 GPIO',
		arch: 'rv32imc',
		abi: 'ilp32',
		flashKB: 960,
		ramKB: 256,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH587/NoneOS/CH587W.zip`,
		description: "CH587 is a RISC-V MCU/SOC that integrates BLE wireless communication, high-speed USB and NFC. It integrates a 2Mbps l..."
	},
	{
		id: 'CH582F',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH58X',
		wlinkChip: 'CH582',
		sdiSupported: false,
		core: 'QingKe V4A (RV32IMAC)',
		packageName: '28 Pins / 20 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 32,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH58X/NoneOS/CH582F.zip`,
		description: "CH583 is a 32-bit RISC microcontroller integrating ble wireless communication. On chip integrated 2Mbps lower-power B..."
	},
	{
		id: 'CH582M',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH58X',
		wlinkChip: 'CH582',
		sdiSupported: false,
		core: 'QingKe V4A (RV32IMAC)',
		packageName: '48 Pins / 40 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 32,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH58X/NoneOS/CH582M.zip`,
		description: "CH583 is a 32-bit RISC microcontroller integrating ble wireless communication. On chip integrated 2Mbps lower-power B..."
	},
	{
		id: 'CH583M',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH58X',
		wlinkChip: 'CH582',
		sdiSupported: false,
		core: 'QingKe V4A (RV32IMAC)',
		packageName: '48 Pins / 40 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 32,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH58X/NoneOS/CH583M.zip`,
		description: "CH583 is a 32-bit RISC microcontroller integrating ble wireless communication. On chip integrated 2Mbps lower-power B..."
	},
	{
		id: 'CH595D',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH595',
		wlinkChip: 'CH59X',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '20 Pins / 12 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 256,
		ramKB: 32,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH595/NoneOS/CH595D.zip`,
		description: "CH595 is a RISC-V microcontroller with integrated BLE wireless communication. It integrates a 2Mbps low-power Bluetoo..."
	},
	{
		id: 'CH595F',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH595',
		wlinkChip: 'CH59X',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '28 Pins / 20 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 256,
		ramKB: 32,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH595/NoneOS/CH595F.zip`,
		description: "CH595 is a RISC-V microcontroller with integrated BLE wireless communication. It integrates a 2Mbps low-power Bluetoo..."
	},
	{
		id: 'CH595X',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH595',
		wlinkChip: 'CH59X',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '32 Pins / 24 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 256,
		ramKB: 32,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH595/NoneOS/CH595X.zip`,
		description: "CH595 is a RISC-V microcontroller with integrated BLE wireless communication. It integrates a 2Mbps low-power Bluetoo..."
	},
	{
		id: 'CH591D',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH59X',
		wlinkChip: 'CH59X',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '20 Pins / 12 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 192,
		ramKB: 26,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH59X/NoneOS/CH591D.zip`,
		description: "CH592 integrates BLE 32-bit RISC-V microcontroller MCU, 448K ROM, 24K SRAM, low average power consumption, power-off ..."
	},
	{
		id: 'CH591F',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH59X',
		wlinkChip: 'CH59X',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '28 Pins / 20 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 192,
		ramKB: 26,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH59X/NoneOS/CH591F.zip`,
		description: "CH592 integrates BLE 32-bit RISC-V microcontroller MCU, 448K ROM, 24K SRAM, low average power consumption, power-off ..."
	},
	{
		id: 'CH591R',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH59X',
		wlinkChip: 'CH59X',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '16 Pins / 10 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 192,
		ramKB: 26,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH59X/NoneOS/CH591R.zip`,
		description: "CH592 integrates BLE 32-bit RISC-V microcontroller MCU, 448K ROM, 24K SRAM, low average power consumption, power-off ..."
	},
	{
		id: 'CH592D',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH59X',
		wlinkChip: 'CH59X',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '20 Pins / 12 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 26,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH59X/NoneOS/CH592D.zip`,
		description: "CH592 integrates BLE 32-bit RISC-V microcontroller MCU, 448K ROM, 24K SRAM, low average power consumption, power-off ..."
	},
	{
		id: 'CH592F',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH59X',
		wlinkChip: 'CH59X',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '28 Pins / 20 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 26,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH59X/NoneOS/CH592F.zip`,
		description: "CH592 integrates BLE 32-bit RISC-V microcontroller MCU, 448K ROM, 24K SRAM, low average power consumption, power-off ..."
	},
	{
		id: 'CH592X',
		vendor: 'WCH',
		family: 'CH5',
		series: 'CH59X',
		wlinkChip: 'CH59X',
		sdiSupported: false,
		core: 'QingKe V4C (RV32IMAC)',
		packageName: '32 Pins / 24 GPIO',
		arch: 'rv32imac',
		abi: 'ilp32',
		flashKB: 448,
		ramKB: 26,
		codeModel: 'medany',
		templateZip: `${WCH_SDK_ROOT}/CH59X/NoneOS/CH592X.zip`,
		description: "CH592 integrates BLE 32-bit RISC-V microcontroller MCU, 448K ROM, 24K SRAM, low average power consumption, power-off ..."
	},
];

export const MCU_CATALOG: McuCatalogEntry[] = [...WCH_MCU_CATALOG, ...STANDARD_RV32_MCUS];

export function findMcuEntry(boardOrSeries: string): McuCatalogEntry | undefined {
	const key = boardOrSeries.trim().toUpperCase();
	if (!key) { return undefined; }
	if (key === 'VIRT' || key === 'QEMU-VIRT' || key === 'QEMU_VIRT' || key === 'QEMU-VIRT-RV32') {
		return MCU_CATALOG.find(m => m.id === 'QEMU-virt-rv32');
	}
	return MCU_CATALOG.find(m => m.id.toUpperCase() === key)
		?? MCU_CATALOG.find(m => m.series.toUpperCase() === key || m.wlinkChip?.toUpperCase() === key)
		?? MCU_CATALOG.find(m => m.id.toUpperCase().startsWith(key));
}

export function generateQemuVirtMainC(projectName: string, mcuId: string): string {
	return `/*
 * Project: ${projectName}
 * Target:  ${mcuId} (QEMU RISC-V virt board)
 *
 * Run with an externally installed QEMU (QEMU is not bundled in RV-Code):
 *   qemu-system-riscv32 -machine virt -bios none -nographic -kernel Build/Debug/Firmware.elf
 *
 * Debug with GDB server (-s listens on tcp::1234, -S halts at reset):
 *   qemu-system-riscv32 -machine virt -bios none -nographic -s -S -kernel Build/Debug/Firmware.elf
 */
#include <stdint.h>

#define QEMU_UART0_BASE 0x10000000UL
#define QEMU_UART0_THR  (*(volatile uint8_t *)(QEMU_UART0_BASE + 0x00UL))
#define QEMU_UART0_LSR  (*(volatile uint8_t *)(QEMU_UART0_BASE + 0x05UL))
#define QEMU_UART0_THRE (1U << 5)

static void uart_putc(char ch) {
	while ((QEMU_UART0_LSR & QEMU_UART0_THRE) == 0U) {
	}
	QEMU_UART0_THR = (uint8_t)ch;
}

static void uart_puts(const char *str) {
	while (*str) {
		if (*str == '\\n') {
			uart_putc('\\r');
		}
		uart_putc(*str++);
	}
}

int main(void) {
	uart_puts("Hello from ${projectName} on QEMU virt (${mcuId})!\\n");
	return 0;
}
`;
}

export function generateQemuVirtStartupS(): string {
	return `	.section .init, "ax", @progbits
	.global _start
	.type _start, @function
_start:
	.option push
	.option norelax
	la gp, __global_pointer$
	.option pop
	la sp, _eusrstack

	/* Clear .bss section */
	la a0, _sbss
	la a1, _ebss
	bgeu a0, a1, 2f
1:
	sw zero, 0(a0)
	addi a0, a0, 4
	bltu a0, a1, 1b
2:
	call main

	/* Request clean exit via QEMU virt SiFive Test finisher (0x00100000) */
	li t0, 0x00100000
	li t1, 0x5555
	sw t1, 0(t0)
3:
	wfi
	j 3b
	.size _start, . - _start
`;
}

export function generateQemuVirtLinkerScript(ramKB: number): string {
	const safeRamMB = Math.max(1, Math.floor((ramKB || 131072) / 1024));
	return `ENTRY(_start)

__stack_size = 64K;
PROVIDE(_stack_size = __stack_size);

MEMORY
{
	RAM (rwx) : ORIGIN = 0x80000000, LENGTH = ${safeRamMB}M
}

SECTIONS
{
	.init :
	{
		KEEP(*(SORT_NONE(.init)))
		. = ALIGN(4);
	} >RAM

	.text :
	{
		*(.text .text.*)
		. = ALIGN(4);
	} >RAM

	.rodata :
	{
		*(.rodata .rodata.*)
		*(.srodata .srodata.*)
		. = ALIGN(4);
	} >RAM

	.data :
	{
		. = ALIGN(4);
		PROVIDE(_data_vma = .);
		*(.data .data.*)
		. = ALIGN(8);
		PROVIDE(__global_pointer$ = . + 0x800);
		*(.sdata .sdata.*)
		. = ALIGN(4);
		PROVIDE(_edata = .);
	} >RAM

	.bss (NOLOAD) :
	{
		. = ALIGN(4);
		PROVIDE(_sbss = .);
		*(.sbss .sbss.*)
		*(.bss .bss.*)
		*(COMMON)
		. = ALIGN(4);
		PROVIDE(_ebss = .);
	} >RAM

	.stack (NOLOAD) :
	{
		. = ALIGN(16);
		PROVIDE(_susrstack = .);
		. = . + __stack_size;
		PROVIDE(_eusrstack = .);
	} >RAM
}
`;
}

export function generateBlankMainC(projectName: string, mcuId: string): string {
	return `/*
 * Project: ${projectName}
 * Target:  ${mcuId}
 */
#include <stdint.h>

int main(void) {
	while (1) {
		__asm__ volatile ("nop");
	}
	return 0;
}
`;
}

export function generateBlankStartupS(): string {
	return `	.section .init, "ax", @progbits
	.global _start
	.type _start, @function
_start:
	.option push
	.option norelax
	la gp, __global_pointer$
	.option pop
	la sp, _eusrstack

	/* Copy .data section from FLASH to RAM */
	la a0, _data_lma
	la a1, _data_vma
	la a2, _edata
	bgeu a1, a2, 2f
1:
	lw t0, 0(a0)
	sw t0, 0(a1)
	addi a0, a0, 4
	addi a1, a1, 4
	bltu a1, a2, 1b
2:
	/* Clear .bss section */
	la a0, _sbss
	la a1, _ebss
	bgeu a0, a1, 4f
3:
	sw zero, 0(a0)
	addi a0, a0, 4
	bltu a0, a1, 3b
4:
	call main
5:
	j 5b
	.size _start, . - _start
`;
}

export function generateBlankLinkerScript(flashKB: number, ramKB: number): string {
	const safeFlashKB = Math.max(4, Math.floor(flashKB || 64));
	const safeRamKB = Math.max(1, Math.floor(ramKB || 16));
	const stackSize = safeRamKB <= 2 ? 512 : (safeRamKB <= 8 ? 1024 : 2048);
	return `ENTRY(_start)

__stack_size = ${stackSize};
PROVIDE(_stack_size = __stack_size);

MEMORY
{
	FLASH (rx)  : ORIGIN = 0x00000000, LENGTH = ${safeFlashKB}K
	RAM   (xrw) : ORIGIN = 0x20000000, LENGTH = ${safeRamKB}K
}

SECTIONS
{
	.init :
	{
		KEEP(*(SORT_NONE(.init)))
		. = ALIGN(4);
	} >FLASH AT>FLASH

	.text :
	{
		*(.text .text.*)
		. = ALIGN(4);
	} >FLASH AT>FLASH

	.rodata :
	{
		*(.rodata .rodata.*)
		*(.srodata .srodata.*)
		. = ALIGN(4);
	} >FLASH AT>FLASH

	. = ALIGN(4);
	PROVIDE(_data_lma = .);

	.data :
	{
		. = ALIGN(4);
		PROVIDE(_data_vma = .);
		*(.data .data.*)
		. = ALIGN(8);
		PROVIDE(__global_pointer$ = . + 0x800);
		*(.sdata .sdata.*)
		. = ALIGN(4);
		PROVIDE(_edata = .);
	} >RAM AT>FLASH

	.bss (NOLOAD) :
	{
		. = ALIGN(4);
		PROVIDE(_sbss = .);
		*(.sbss .sbss.*)
		*(.bss .bss.*)
		*(COMMON)
		. = ALIGN(4);
		PROVIDE(_ebss = .);
	} >RAM AT>RAM

	.stack ORIGIN(RAM) + LENGTH(RAM) - __stack_size (NOLOAD) :
	{
		. = ALIGN(4);
		PROVIDE(_susrstack = .);
		. = . + __stack_size;
		PROVIDE(_eusrstack = .);
	} >RAM
}
`;
}
