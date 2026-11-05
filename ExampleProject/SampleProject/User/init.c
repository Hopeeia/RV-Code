/* Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License. */
#include <stdio.h>
#include "uart.h"

/* Preserve the original SampleProject timestamp demo with an actual NS16550 UART backend. */
int _write(int file, char *ptr, int length) {
	(void)file;
	for (int index = 0; index < length; ++index) { uart_putc(ptr[index]); }
	return length;
}

static unsigned long long get_cycles(void) {
	unsigned int high, low, again;
	__asm__ __volatile__(
		"1: rdtimeh %0\nrdtime %1\nrdtimeh %2\nbne %0, %2, 1b"
		: "=&r"(high), "=&r"(low), "=&r"(again));
	return ((unsigned long long)high << 32) | low;
}

static unsigned int get_timestamp_ms(void) { return (unsigned int)(get_cycles() / 10000); }

int main(void) {
	puts("HelloWorld: Timestamp demo starting...");
	for (int index = 0; index < 5; ++index) {
		const unsigned int start = get_timestamp_ms();
		while ((get_timestamp_ms() - start) < 1000) { }
		printf("Time: %u ms\n", get_timestamp_ms());
	}
	puts("Done!");
	for (;;) { __asm__ __volatile__("wfi"); }
}
