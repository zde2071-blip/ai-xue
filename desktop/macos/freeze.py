"""Build an architecture-native, self-contained backend using the current clean venv."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from resources import ROOT, OUT, bundle_translation, copy_assets, copy_licenses


def freeze(reading=False, offline=False):
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as temp:
        work = Path(temp)
        inputs = work / 'inputs'
        copy_assets(inputs)
        copy_licenses(inputs / 'licenses', reading)
        if reading:
            bundle_translation(inputs, offline)
            runtime = ['--collect-all', 'ctranslate2', '--collect-all', 'sentencepiece']
        else:
            runtime = ['--exclude-module', 'numpy', '--exclude-module', 'ctranslate2',
                       '--exclude-module', 'sentencepiece']
        subprocess.run([sys.executable, '-m', 'PyInstaller', '--noconfirm', '--onedir',
                        '--name', 'ai-xue-service', '--paths', ROOT, '--paths', ROOT / 'backend',
                        '--distpath', work / 'dist',
                        '--workpath', work / 'work', '--specpath', work,
                        '--add-data', f'{inputs}:.', '--collect-all', 'pypdfium2',
                        '--collect-all', 'pypdfium2_raw', '--collect-data', 'pptx',
                        '--collect-data', 'certifi', '--collect-data', 'tzdata',
                        '--exclude-module', 'tkinter', '--exclude-module', 'sherpa_onnx',
                        *runtime, HERE.parent / 'backend.py'],
                       check=True, cwd=work)
        service = work / 'dist' / 'ai-xue-service'
        # Include Vision OCR if available. No Swift runtime compilation on first launch.
        tools = service / '_internal' / 'tools'
        tools.mkdir(exist_ok=True)
        subprocess.run(['xcrun', 'swiftc', '-O', ROOT / 'tools' / 'ocr.swift',
                        '-o', tools / 'ocr-runtime'], check=True)
        target = OUT / 'mac-service'
        if target.is_dir():
            shutil.rmtree(target)
        service.rename(target)
        return target


if __name__ == '__main__':
    print(freeze())
