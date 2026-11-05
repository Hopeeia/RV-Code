/* Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License. */
#include "uart.h"
#include <stdint.h>
void uart_putc(char value) {
	volatile uint8_t *uart = (volatile uint8_t *)(uintptr_t)0x10000000;
	while ((uart[5] & 0x20u) == 0) { }
	uart[0] = (uint8_t)value;
}
