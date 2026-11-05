/* Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License. */
#include <errno.h>
#include "uart.h"

/* Retarget newlib stdout/stderr to the QEMU virt NS16550 UART. */
int _write(int file, char *buffer, int length) {
	if (file != 1 && file != 2) {
		errno = EBADF;
		return -1;
	}
	for (int index = 0; index < length; ++index) { uart_putc(buffer[index]); }
	return length;
}
