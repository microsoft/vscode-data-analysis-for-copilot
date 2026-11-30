// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.


import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { downloadContents, downloadFile, extractFile, extractTarBz2, PYODIDE_KERNEL_VERSION, PYODIDE_VERSION } from './common';
import { generateLicenses } from './licenses';


const pydodideKernelApiUrl = `https://api.github.com/repos/jupyterlite/pyodide-kernel/releases/tags/v${PYODIDE_KERNEL_VERSION}`;

const pyodideApiUri = `https://api.github.com/repos/pyodide/pyodide/releases/tags/${PYODIDE_VERSION}`;
const packagesToKeep = ['attrs-', 'decorator', 'distutils', 'fonttools', 'hashlib',
	'matplotlib', 'micropip', 'numpy', 'mpmpath', 'openssl', 'package.json', 'pandas',
	'pydecimal', 'pyodide', 'python_date', 'python_std', 'pytz', 'six', 'sqlite', 'ssl',
	// These are definitely required to get things running.
	'pydoc_data', 'lzma-', 'distutils', 'ffi.d.ts', 'packaging-', 'traitlets-', 'ipython-',
	// These are definitely required to get simple execution like `what is the current time`
	'asttokens', 'executing', 'prompt_toolkit', 'pure_eval', 'pygments', 'stack_data', 'wcwidth',
	// These are definitely required to get simple execution like plot a matplot lib graph
	'cycler', 'kiwisolver', 'pyparsing',
	// Do not distribute these due to licensing issues.
	// 'pillow'
]

type ReleaseInfo = {
	assets: {
		url: string;
		browser_download_url: string;
		name: string;
		content_type: string;
		size: number;
	}[];
};
export async function downloadPyodideScripts() {
	console.log('Downloading pyodide scripts');
	// `git checkout` will stage the changes, we don't want that. Hence use `git restore`
	spawnSync('git restore --source=origin/pyodide --worktree resources/pyodide.zip', { cwd: path.join(__dirname, '..'), shell: true });
	const tarFile = path.join(__dirname, '..', 'resources', 'pyodide.zip');
	const dir = path.join(__dirname, '..', 'pyodide');
	if (!fs.existsSync(dir)) {
		fs.mkdirSync(dir);
	}
	await extractFile(tarFile, path.join(__dirname, '..', 'pyodide'));
	console.debug(`Extracted to ${dir}`);
}

export async function downloadPyodideKernel() {
	const contents = await downloadContents(pydodideKernelApiUrl);
	const json: ReleaseInfo = JSON.parse(contents);
	const fileToDownload = json.assets.find((asset) =>
		asset.name.toLowerCase() === `jupyterlite-pyodide-kernel-${PYODIDE_KERNEL_VERSION}.tgz`
	)!;
	console.debug(`Download ${fileToDownload.name} (${fileToDownload.url})`);
	const tarFile = path.join(tmpdir(), fileToDownload.name);
	if (fs.existsSync(tarFile)) {
		fs.rmSync(tarFile);
	}
	await downloadFile(fileToDownload.url, tarFile);
	console.debug(`Downloaded to ${tarFile}`);
	const dir = path.join(__dirname, '..', 'pyodide');
	if (!fs.existsSync(dir)) {
		fs.mkdirSync(dir);
	}
	await extractFile(tarFile, dir);
	await deleteUnwantedFilesFromPyodideKernel(dir);
	console.debug(`Extracted to ${dir}`);
}


async function deleteUnwantedFilesFromPyodideKernel(dir: string) {
	const files = [
		path.join(dir, 'lib'),
		path.join(dir, 'style'),
		path.join(dir, 'package.json'),
		path.join(dir, 'tsconfig.tsbuildinfo')
	];
	files.forEach((file) => {
		if (fs.existsSync(file)) {
			fs.rmSync(file, { recursive: true });
		}
	});
	const pypiFiles = fs.readdirSync(path.join(dir, 'pypi'));
	pypiFiles
		.filter((file) => file.toLowerCase().startsWith('widgetsnbextension'))
		.forEach((file) => fs.rmSync(path.join(dir, 'pypi', file), { recursive: true }));
}


async function stageWheel(filename: string, sha256: string) {
	const bytes = await fs.promises.readFile(path.join(__dirname, 'wheels', filename));
	if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
		throw new Error(`SHA-256 mismatch for ${filename}`);
	}
	await fs.promises.writeFile(path.join(__dirname, '..', 'pyodide', filename), bytes);
}


export async function downloadPyodideArtifacts() {
	const contents = await downloadContents(pyodideApiUri);
	const json: ReleaseInfo = JSON.parse(contents);
	const fileToDownload = json.assets.find((asset) =>
		asset.name.toLowerCase() === `pyodide-${PYODIDE_VERSION}.tar.bz2`
	)!;
	console.debug(`Downloading ${fileToDownload.name} (${fileToDownload.url})`);
	const tarFile = path.join(__dirname, '..', 'temp', fileToDownload.name);
	if (!fs.existsSync(path.dirname(tarFile))) {
		fs.mkdirSync(path.dirname(tarFile), { recursive: true });
	}
	await downloadFile(fileToDownload.url, tarFile);
	console.debug(`Downloaded to ${tarFile}`);
	const dir = path.join(__dirname, '..', 'temp');
	console.debug(`Extracting into ${dir}`);
	// Extraction is slow, use the previously extracted files if they exist.
	if (!fs.existsSync(path.join(dir, 'pyodide')) || !fs.readdirSync(path.join(dir, 'pyodide')).length) {
		await extractTarBz2(tarFile, dir);
	}

	// Extract only the files we need.
	fs.readdirSync(path.join(dir, 'pyodide')).forEach(file => {
		const dest = path.join(__dirname, '..', 'pyodide', file);
		const source = path.join(dir, 'pyodide', file);
		if (file.toLowerCase().endsWith('-tests.tar')) {
			return;
		}
		if (fs.existsSync(dest)) {
			fs.rmSync(dest, { recursive: true });
		}
		if (!fs.existsSync(path.dirname(dest))) {
			fs.mkdirSync(path.dirname(dest), { recursive: true });
		}

		if (packagesToKeep.some(keep => file.toLowerCase().startsWith(keep.toLowerCase()))) {
			if (fs.statSync(source).isDirectory()) {
				fs.cpSync(source, dest, { recursive: true });
			} else {
				fs.copyFileSync(source, dest);
			}
		}
	});
	console.debug(`Extracted to ${dir}`);
}

async function main() {
	const pyodideDir = path.join(__dirname, '..', 'pyodide');
	if (fs.existsSync(pyodideDir)) {
		fs.rmSync(pyodideDir, { recursive: true });
	}
	await downloadPyodideKernel();
	await stageWheel('comm-0.2.2-py3-none-any.whl', 'e6fb86cb70ff661ee8c9c14e7d36d6de3b4066f1441be4063df9c5009f0a64d3');
	await stageWheel('seaborn-0.13.2-py3-none-any.whl', '636f8336facf092165e27924f223d3c62ca560b1f2bb5dff7ab7fad265361987');
	await downloadPyodideScripts();
	await downloadPyodideArtifacts();
	await generateLicenses();
	// renameLicense();
}

main();
