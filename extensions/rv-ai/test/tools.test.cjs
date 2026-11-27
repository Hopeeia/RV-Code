/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const extRoot = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(extRoot, 'package.json'), 'utf8'));

function loadWithVscodeStub(modPath, vscodeStub) {
	const origLoad = Module._load;
	Module._load = function (req, parent, isMain) {
		if (req === 'vscode') { return vscodeStub; }
		return origLoad.apply(this, arguments);
	};
	try {
		delete require.cache[require.resolve(modPath)];
		return require(modPath);
	} finally {
		Module._load = origLoad;
	}
}

test('manifest contributes native Chat tools/participant/provider with ZERO extra UI entries', () => {
	const c = pkg.contributes;
	assert.equal(c.viewsContainers, undefined, 'must not add Activity Bar viewsContainers');
	assert.equal(c.views, undefined, 'must not add custom sidebar views');
	assert.equal(c.menus, undefined, 'must not add extra menus or toolbar buttons');
	assert.equal(c.commands, undefined, 'must not add extra command entries');

	const toolNames = c.languageModelTools.map(t => t.name);
	assert.equal(toolNames.length, 12);
	assert.deepEqual(c.languageModelToolSets[0].tools, toolNames);
	assert.equal(c.chatParticipants[0].isDefault, true);
	assert.equal(c.chatParticipants[0].id, 'rvcode.ai');

	// Verify native Manage Models providers are unified (no separate rvcode.ai.baseUrl/apiKey/model settings)
	const vendors = c.languageModelChatProviders.map(p => p.vendor);
	assert.deepEqual(vendors, ['openai-compatible', 'deepseek', 'openai', 'anthropic', 'ollama']);
	for (const p of c.languageModelChatProviders) {
		assert.equal(p.configuration?.type, 'object', `${p.vendor} must declare native configuration schema`);
		assert.ok(p.configuration.properties?.contextWindow?.enum?.includes('1M'), `${p.vendor} must include 1M context window option`);
	}
	const cfgProps = Object.keys(c.configuration.properties);
	assert.equal(cfgProps.includes('rvcode.ai.apiKey'), false, 'must not duplicate API key outside native Manage Models');
	assert.equal(cfgProps.includes('rvcode.ai.baseUrl'), false, 'must not duplicate baseUrl outside native Manage Models');
	assert.equal(cfgProps.includes('rvcode.ai.model'), false, 'must not duplicate model outside native Manage Models');
});

test('NativeChatModelProvider reads native Manage Models options.configuration and 1M context', async () => {
	const stub = {
		EventEmitter: class { event = () => ({ dispose() { } }); fire() { } dispose() { } }
	};
	const { NativeChatModelProvider, resolveContextWindowTokens } = loadWithVscodeStub(path.join(extRoot, 'out/openaiProvider.js'), stub);
	assert.equal(resolveContextWindowTokens('1M', 'deepseek-chat', 64_000), 1_000_000);
	assert.equal(resolveContextWindowTokens('512k', 'deepseek-chat', 64_000), 512_000);
	assert.equal(resolveContextWindowTokens('auto', 'gpt-4.1', 128_000), 1_000_000);
	assert.equal(resolveContextWindowTokens('auto', 'deepseek-chat', 64_000), 64_000);

	const oai = new NativeChatModelProvider('openai-compatible');
	// Unconfigured returns empty list
	assert.deepEqual(await oai.provideLanguageModelChatInformation({ silent: true }), []);
	// Configured via native Manage Models with 1M context returns tool-calling models carrying endpoint credentials
	const models = await oai.provideLanguageModelChatInformation({
		silent: true,
		configuration: {
			baseUrl: 'https://api.deepseek.com/v1',
			apiKey: 'sk-test-secret',
			model: 'deepseek-chat, deepseek-reasoner',
			contextWindow: '1M'
		}
	});
	assert.deepEqual(models.map(m => m.id), ['deepseek-chat', 'deepseek-reasoner']);
	assert.equal(models[0].capabilities.toolCalling, true);
	assert.equal(models[0].maxInputTokens, 1_000_000);
	assert.equal(models[0].maxContextWindowTokens, 1_000_000);
	assert.ok(models[0].configurationSchema?.properties?.contextWindow?.enum?.includes('1M'));
	assert.equal(models[0]._endpoint.baseUrl, 'https://api.deepseek.com/v1');
	assert.equal(models[0]._endpoint.apiKey, 'sk-test-secret');
	oai.dispose();
});

test('registerRvLanguageModelTools registers every declared languageModelTool', () => {
	const registered = [];
	const stub = {
		lm: {
			registerTool(name, impl) {
				registered.push({ name, impl });
				return { dispose() { } };
			}
		}
	};
	const { registerRvLanguageModelTools } = loadWithVscodeStub(path.join(extRoot, 'out/tools.js'), stub);
	const subs = [];
	registerRvLanguageModelTools({ subscriptions: subs });
	const declared = pkg.contributes.languageModelTools.map(t => t.name);
	assert.deepEqual(registered.map(r => r.name), declared);
	assert.equal(subs.length, declared.length);
});

test('projectHelper utilities format hex dumps, slice objdump around PC, and guard workspace paths', () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rv-ai-test-'));
	try {
		fs.mkdirSync(path.join(tmpDir, 'User'), { recursive: true });
		fs.mkdirSync(path.join(tmpDir, 'Build/Debug'), { recursive: true });
		fs.writeFileSync(path.join(tmpDir, 'User/main.c'), 'int main(void) { return 0; }\n', 'utf8');
		fs.writeFileSync(path.join(tmpDir, 'Build/Debug/ignored.o'), 'bin', 'utf8');

		const stub = {
			workspace: { workspaceFolders: [{ uri: { fsPath: tmpDir } }] },
			window: { activeTextEditor: undefined }
		};
		const helper = loadWithVscodeStub(path.join(extRoot, 'out/projectHelper.js'), stub);

		// Safe path check
		const okPath = helper.resolveSafeWorkspacePath('User/main.c', tmpDir);
		assert.equal(path.normalize(okPath), path.normalize(path.join(tmpDir, 'User/main.c')));
		assert.throws(() => helper.resolveSafeWorkspacePath('../../outside.txt', tmpDir), /outside the open workspace/);

		// File collection excludes Build/
		const files = helper.collectProjectFiles(tmpDir);
		assert.deepEqual(files, ['User/main.c']);

		// Hex dump
		const dump = helper.formatHexDump(0x80000000n, Buffer.from('Hello RISC-V!\x00\x01\x02'));
		assert.match(dump, /^0x80000000:\s+48 65 6c 6c 6f/);
		assert.match(dump, /\|Hello RISC-V!\.\.\.\|$/);

		// Objdump PC slicing
		const sampleObjdump = [
			'80000080 <main>:',
			'e:/RISCV/virt/User/main.c:33',
			'80000080:\t1141\taddi\tsp,sp,-16',
			'80000082:\t00000517\tauipc\ta0,0x0',
			'80000086:\t8082\tret'
		].join('\n');
		const sliced = helper.sliceObjdumpAroundPc(sampleObjdump, '0x80000082', 10);
		assert.match(sliced, /==> 80000082:\s+00000517\s+auipc/);
		assert.match(sliced, /80000080:\s+1141\s+addi/);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});
