/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { forAnsiStringParts } from '../../../../base/common/strings.js';
import { Position } from '../../../../editor/common/core/position.js';
import { Range } from '../../../../editor/common/core/range.js';
import { IModelDeltaDecoration, TrackedRangeStickiness } from '../../../../editor/common/model.js';

/** Projects a stream of ANSI output onto clean editor text and themed color ranges. */
export class AnsiOutput {
	private foreground: number | undefined;
	private background: number | undefined;
	private pending = '';

	reset(): void {
		this.foreground = this.background = undefined;
		this.pending = '';
	}

	parse(content: string, position: Position): { text: string; decorations: IModelDeltaDecoration[] } {
		let text = '';
		const decorations: IModelDeltaDecoration[] = [];
		content = this.pending + content;
		this.pending = '';
		for (const part of forAnsiStringParts(content)) {
			if (part.isCode) {
				this.applySequence(part.str);
				continue;
			}
			const pending = /(?:\x1b(?:\[[\d;:]*)?|\x9b[\d;:]*)$/.exec(part.str);
			const visible = pending ? part.str.slice(0, pending.index) : part.str;
			this.pending = pending?.[0] ?? '';
			const lines = visible.split(/\r\n|\r|\n/);
			const end = lines.length === 1
				? new Position(position.lineNumber, position.column + visible.length)
				: new Position(position.lineNumber + lines.length - 1, lines[lines.length - 1].length + 1);
			const classes = [];
			if (this.foreground !== undefined) { classes.push('output-ansi-fg-' + this.foreground); }
			if (this.background !== undefined) { classes.push('output-ansi-bg-' + this.background); }
			if (visible && classes.length) {
				decorations.push({
					range: Range.fromPositions(position, end),
					options: { description: 'output-ansi-color', inlineClassName: classes.join(' '), stickiness: TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges }
				});
			}
			text += visible;
			position = end;
		}
		return { text, decorations };
	}

	private applySequence(sequence: string): void {
		const match = /^(?:\x1b\[|\x9b)([\d;]*)m$/.exec(sequence);
		if (!match) { return; }
		const codes = match[1].split(';').map(Number);
		for (let i = 0; i < codes.length; i++) {
			const code = codes[i];
			if (code === 0) {
				this.foreground = this.background = undefined;
			} else if (code === 39) {
				this.foreground = undefined;
			} else if (code === 49) {
				this.background = undefined;
			} else if (code >= 30 && code <= 37 || code >= 90 && code <= 97) {
				this.foreground = code >= 90 ? code - 82 : code - 30;
			} else if (code >= 40 && code <= 47 || code >= 100 && code <= 107) {
				this.background = code >= 100 ? code - 92 : code - 40;
			} else if (code === 38 || code === 48 || code === 58) {
				const format = codes[++i];
				if (format === 5) {
					const index = codes[++i];
					if (code === 38) { this.foreground = index >= 0 && index < 16 ? index : undefined; }
					if (code === 48) { this.background = index >= 0 && index < 16 ? index : undefined; }
				} else if (format === 2) {
					i += 3;
				}
			}
		}
	}
}
