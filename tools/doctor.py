"""学记一体本机环境诊断。仅在指定 --verify 时运行测试。"""
import argparse
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
sys.path.insert(0, str(ROOT))
previous_bytecode_setting = sys.dont_write_bytecode
try:
    sys.dont_write_bytecode = True
    import note_export
    import reading_paths
    import source_preview
finally:
    sys.dont_write_bytecode = previous_bytecode_setting
    sys.path.pop(0)
    sys.path.pop(0)

IMPORTS = {
    'python-pptx': ('pptx',),
    'pillow': ('PIL',),
    'recurring-ical-events': ('recurring_ical_events', 'dateutil.rrule'),
}
READING_HINT = '运行 python tools/install_reading_tools.py。'
TRANSLATION = [f'translate-{pair}-1_9/{name}' for pair in ('en_zh', 'zh_en')
               for name in ('model/model.bin', 'sentencepiece.model')] + ['ecdict.sqlite3']
SPEECH = ['kokoro-multi-lang-v1_0/' + name for name in
          ('model.onnx', 'voices.bin', 'tokens.txt', 'lexicon-us-en.txt',
           'lexicon-zh.txt', 'LICENSE', 'README.md')]
MERMAID = ['mermaid-runtime.js', 'mermaid-runtime.version', 'licenses/mermaid-LICENSE']


def result(name, status, summary, hint='', **details):
    return dict(name=name, status=status, summary=summary, hint=hint, details=details)


def runtime(version, bits):
    supported = (3, 11) <= version[:2] <= (3, 14) and bits == 64
    return result('Python', 'ok' if supported else 'fail',
                  f'Python {".".join(map(str, version))}，{bits} 位',
                  '' if supported else '安装 64 位 Python 3.11 至 3.14。')


def required_modules(source):
    modules = []
    for line in source.splitlines():
        line = line.partition('#')[0].strip()
        if line:
            match = re.fullmatch(r'([\w.-]+)\s*(?:[=<>!~].*)?', line)
            if not match:
                raise ValueError('不支持的依赖声明')
            name = re.sub(r'[-_.]+', '-', match[1]).lower()
            modules.extend(IMPORTS.get(name, (name.replace('-', '_'),)))
    return list(dict.fromkeys(modules))


def import_problem(module):
    # Native extensions can abort the interpreter or write to stdout at import time.
    code = """
import importlib, sys
try:
    importlib.import_module(sys.argv[1])
except ModuleNotFoundError as error:
    print(error.name)
    sys.exit(2)
"""
    try:
        proc = subprocess.run([sys.executable, '-B', '-c', code, module],
                              capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return module
    if proc.returncode == 2:
        name = proc.stdout.decode('ascii', 'ignore').strip()
        if re.fullmatch(r'[a-zA-Z_]\w*(?:\.\w+)*', name):
            return name
    return module if proc.returncode else None


def dependencies(root, probe):
    try:
        modules = required_modules((root / 'requirements.txt').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return result('Python 依赖', 'fail', '无法读取或解析 requirements.txt。', '检查项目依赖清单。')
    broken = {module: problem for module in modules if (problem := probe(module))}
    missing = sorted(set(broken.values()))
    return result('Python 依赖', 'fail' if broken else 'ok',
                  '导入失败：' + '、'.join(missing) if broken else f'{len(modules)} 个模块可导入。',
                  '运行 python setup.py。' if broken else '', failed_imports=broken)


def assets(name, directory, files, hint):
    missing = [file for file in files if not (directory / file).is_file()]
    return result(name, 'warn' if missing else 'ok',
                  '缺少 ' + '、'.join(missing) if missing else '资源齐全。',
                  hint if missing else '', missing=missing)


def has_secret(value):
    if isinstance(value, dict):
        return any((key.lower().replace('_', '') == 'apikey'
                    and isinstance(item, str) and item.strip())
                   or has_secret(key) or has_secret(item) for key, item in value.items())
    if isinstance(value, list):
        return any(map(has_secret, value))
    return isinstance(value, str) and bool(re.search(r'\bsk-[\w-]+', value))


def config_safety(root):
    leaks = unreadable = 0
    local = root / '.local'
    if local.exists():
        def traversal_error(_):
            nonlocal unreadable
            unreadable += 1

        for directory, _, files in os.walk(local, onerror=traversal_error):
            for name in files:
                if not name.lower().endswith('.json'):
                    continue
                try:
                    raw = (Path(directory) / name).read_bytes()
                    # Preserve duplicate keys: superseded values are still on disk.
                    value = json.loads(raw, object_pairs_hook=lambda pairs: [{k: v} for k, v in pairs])
                    leaks += bool(has_secret(value))
                except (OSError, ValueError, RecursionError):
                    unreadable += 1
    if leaks or unreadable:
        return result('本地配置', 'fail', f'{leaks} 个文件疑含明文密钥，{unreadable} 个文件无法核验。',
                      '检查 .local 下的 JSON，移除并轮换已落盘密钥。')
    return result('本地配置', 'ok', '未发现明文 API 密钥。')


def binary(name, locate, hint):
    try:
        path = locate()
    except ValueError:
        path = None
    if path and os.access(path, os.X_OK):
        return result(name, 'ok', '已找到可执行文件。', path=str(path))
    return result(name, 'warn', '缺少可执行文件。', hint)


def node_version(node, run):
    if node:
        try:
            response = run([node, '--version'], capture_output=True, timeout=10)
            version = response.stdout.strip()
            match = re.fullmatch(rb'v(\d+)\.\d+\.\d+', version)
            if not response.returncode and match:
                if int(match[1]) >= 18:
                    return result('Node.js', 'ok', version.decode('ascii'))
                return result('Node.js', 'warn', '版本低于 18。', '升级到 Node.js 18 或更高版本。')
        except (OSError, subprocess.SubprocessError):
            pass
    return result('Node.js', 'warn', '未找到可用版本。', '安装 Node.js 18 或更高版本。')


def health(root, *, probe=import_problem, pandoc=note_export.pandoc_command,
           office=source_preview.office_executable, translation=reading_paths.MODEL_ROOT,
           speech=reading_paths.SPEECH_ROOT, node=None, run=subprocess.run):
    vendor = root / 'web/vendor'
    venv = (root / '.venv').is_dir()
    fonts = []
    css = vendor / 'katex.min.css'
    if css.is_file():
        try:
            fonts = re.findall(r'url\(["\']?(fonts/[\w.-]+)', css.read_text(encoding='utf-8'))
        except (ValueError, OSError):
            pass
    vendor_files = ['katex.min.js', 'katex.min.css', 'lucide.min.js',
                    *dict.fromkeys(fonts or ['fonts/KaTeX_Main-Regular.woff2'])]
    vendor_check = assets('KaTeX / Lucide', vendor, vendor_files, '')
    missing = vendor_check['details']['missing']
    if missing:
        vendor_check['hint'] = '运行 git restore -- ' + ' '.join('web/vendor/' + name for name in missing)
    return [
        runtime(sys.version_info[:3], struct.calcsize('P') * 8),
        result('.venv', 'ok' if venv else 'warn', '已找到项目虚拟环境。' if venv else '项目内缺少 .venv。',
               '' if venv else '运行 python setup.py 可创建项目虚拟环境。'),
        dependencies(root, probe),
        binary('Pandoc', pandoc, '运行 python tools/install_note_export.py。'),
        binary('LibreOffice', office, '从 https://www.libreoffice.org/download/download-libreoffice/ 安装 LibreOffice。'),
        assets('翻译模型和词典', translation, TRANSLATION, READING_HINT),
        assets('语音模型', speech, SPEECH, READING_HINT),
        assets('Mermaid', vendor, MERMAID, '运行 python tools/install_markdown_diagrams.py。'),
        vendor_check,
        config_safety(root), node_version(node, run),
    ]


def verify(root, node, run=subprocess.run):
    def step(name, commands, hint):
        failed = []
        for command in commands:
            try:
                response = run(command, cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                               timeout=300, env=environment)
                if response.returncode == 0:
                    continue
            except (OSError, subprocess.SubprocessError):
                pass
            failed.append(command[1:])
        ok = bool(commands) and not failed
        return result(name, 'ok' if ok else 'fail', '通过。' if ok else '验证失败或未找到测试目标。',
                      '' if ok else hint, failed_commands=failed)
    # The server locates .local relative to its source. Run tests on a disposable
    # checkout so even a failing test cannot save into the user's configuration.
    with tempfile.TemporaryDirectory() as temp:
        original = root
        root = Path(temp) / 'project'
        ignore = shutil.ignore_patterns('.git', '.venv', '.local', '知识库', '__pycache__')
        shutil.copytree(original, root, ignore=ignore)
        environment = dict(os.environ, STUDY_VAULT=str(root / '知识库'), PYTHONDONTWRITEBYTECODE='1')
        checks = [step('Python 单元测试', [[sys.executable, '-m', 'unittest', 'discover', '-s', 'tests', '-q']],
                       '运行 python -m unittest discover -s tests -v 查看失败用例。')]
        if node:
            scripts = sorted((root / 'web').glob('*.js'))
            checks.append(step('JavaScript 语法', [[node, '--check', 'web/' + p.name] for p in scripts],
                               '对失败文件运行 node --check。'))
            tests = sorted('tests/' + p.name for p in (root / 'tests').glob('*.cjs'))
            checks.append(step('Node.js 单元测试', [[node, '--test', *tests]] if tests else [],
                               '使用 node --test 运行 tests 下的 .cjs 文件。'))
        return checks


def main(argv=None, *, root=ROOT, check=health, verification=verify, which=shutil.which):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--json', action='store_true', help='输出 JSON 报告')
    parser.add_argument('--verify', action='store_true', help='同时运行项目验证')
    args = parser.parse_args(argv)
    node = which('node')
    checks = check(root, node=node)
    if args.verify:
        try:
            checks.extend(verification(root, node))
        except OSError:
            checks.append(result('项目验证', 'fail', '无法创建或使用临时测试目录。', '检查可用空间和读取权限。'))
    ok = all(item['status'] != 'fail' for item in checks)
    if args.json:
        print(json.dumps(dict(ok=ok, checks=checks), ensure_ascii=False, indent=2))
    else:
        print('学记一体 · 环境诊断')
        for item in checks:
            print(f"[{item['status'].upper()}] {item['name']}　{item['summary']}")
            if item['hint']:
                print('       ' + item['hint'])
    return int(not ok)


if __name__ == '__main__':
    local_python = ROOT / '.venv' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    if sys.prefix == sys.base_prefix and local_python.is_file() and sys.executable != str(local_python):
        sys.exit(subprocess.call([str(local_python), __file__, *sys.argv[1:]]))
    sys.exit(main())
