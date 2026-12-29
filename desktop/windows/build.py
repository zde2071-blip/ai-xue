"""Build x64 WinForms, embedded CPython and the per-user NSIS installer on Windows or macOS."""
from pathlib import Path, PureWindowsPath
import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from resources import OUT, ROOT, PYTHON_SOURCES, VERSION, checksum, bundle_translation, copy_assets, python_source_path
from updates import PUBLIC_KEY, RELEASES

CACHE = OUT / 'deps'
NET = ('microsoft.netframework.referenceassemblies.net48', '1.0.3',
       '8a7e348538e7eb91351696911689f49e3d4f63f8bab517432bbe159b8b1104a2')
WEB = ('microsoft.web.webview2', '1.0.4370.26',
       '1c0dacac84b70109b3fd42f90c53a0ba942abc3a87590d7a4e0ccd86e4a06cf4')
BOUNCY = ('bouncycastle.cryptography', '2.7.0',
          'f091ffccab4d03993e660bace277659a79dee0972f54d7f1f4bd46d680966241')
PYTHON = ('3.14.11', '52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964')


def archive(name, url, expected):
    path = CACHE / name
    if not path.exists():
        with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
            download = Path(tmp) / name
            subprocess.run(['curl.exe' if os.name == 'nt' else 'curl', '--proto', '=https',
                            '--proto-redir', '=https', '-fsSL', '--max-time', '180', '--retry', '2',
                            '-o', download, url], check=True)
            if checksum(download) != expected:
                raise RuntimeError('Unexpected download for ' + name)
            download.replace(path)
    if checksum(path) != expected:
        raise RuntimeError('Unexpected checksum for ' + name)
    return ZipFile(path)


def nuget(alias, spec):
    name, version, sha = spec
    url = f'https://api.nuget.org/v3-flatcontainer/{name}/{version}/{name}.{version}.nupkg'
    return archive(alias + '.nupkg', url, sha)


def compile_shell(work, dest):
    sdk = subprocess.check_output(['dotnet', '--list-sdks'], text=True).strip().splitlines()[-1]
    version, folder = sdk.split(' [', 1)
    compiler = Path(folder.rstrip(']')) / version / 'Roslyn/bincore/csc.dll'
    libraries = []
    with nuget('net48', NET) as framework:
        for name in ['mscorlib', 'System', 'System.Core', 'System.Drawing', 'System.Web.Extensions', 'System.Windows.Forms']:
            file = work / (name + '.dll')
            file.write_bytes(framework.read('build/.NETFramework/v4.8/' + file.name))
            libraries.append(file)
    with nuget('bouncycastle', BOUNCY) as crypto:
        dll = dest / 'BouncyCastle.Cryptography.dll'
        dll.write_bytes(crypto.read('lib/net461/' + dll.name))
        libraries.append(dll)
        (dest / 'BouncyCastle-LICENSE.md').write_bytes(crypto.read('LICENSE.md'))
    with nuget('webview2', WEB) as web:
        for name in ['Core', 'WinForms']:
            file = dest / ('Microsoft.Web.WebView2.' + name + '.dll')
            file.write_bytes(web.read('lib/net462/' + file.name))
            libraries.append(file)
        (dest/'WebView2Loader.dll').write_bytes(web.read('build/native/x64/WebView2Loader.dll'))
        (dest/'WebView2-Notice.txt').write_bytes(web.read('LICENSE.txt') + b'\r\n' + web.read('NOTICE.txt'))
    shutil.copyfile(HERE.parent/'shared/school-reader.js', work/'school-reader.js')
    args = ['dotnet', compiler, '-nologo', '-noconfig', '-nostdlib+', '-langversion:latest', '-utf8output',
            '-warnaserror+', '-target:winexe', '-platform:x64', '-optimize+', '-deterministic+', '-codepage:65001',
            '-win32manifest:' + str(HERE/'app.manifest'), '-win32icon:' + str(HERE/'Study.ico'),
            '-resource:school-reader.js,school-reader.js', '-out:' + str(dest/'Study.exe')]
    config = work / 'Release.cs'
    config.write_text(f'''[assembly: System.Reflection.AssemblyVersion("{VERSION}.0")]
namespace AiXue {{
    static class UpdateChannel {{
        public const string Key = "{PUBLIC_KEY}", Url = "{RELEASES}", Current = "{VERSION}";
    }}
}}''', encoding='utf-8')
    subprocess.run(args + [config] + ['-r:' + str(p) for p in libraries] + sorted(HERE.glob('*.cs')), cwd=work, check=True)
    if (dest/'Study.exe').read_bytes()[:2] != b'MZ':
        raise RuntimeError('Not a Windows executable')


def embed(dest, offline, reading):
    version, sha = PYTHON
    runtime = dest / 'runtime'
    package = f'python-{version}-embed-amd64.zip'
    with archive(package, f'https://www.python.org/ftp/python/{version}/{package}', sha) as source:
        source.extractall(runtime)
    # Isolate imports from user site packages and the working directory.
    (runtime/'python314._pth').write_text('python314.zip\n.\nLib\\site-packages\n..\\app\nimport site\n', encoding='ascii')
    wheels = CACHE / 'win-wheels'
    wheels.mkdir(exist_ok=True)
    locks = []
    for prefix in (['', 'reading-'] if reading else ['']):
        lock = HERE / (prefix+'wheels.lock')
        pins = HERE.parent / (prefix+'requirements.txt')
        locked = [s.split(' ')[0] for s in lock.read_text().splitlines()]
        if locked != [s for s in pins.read_text().splitlines() if '==' in s]:
            raise RuntimeError('Update '+lock.name+' to match '+pins.name)
        locks.extend(['-r', lock])
    args = [sys.executable, '-m', 'pip', 'install', '--no-deps', '--disable-pip-version-check',
            '--only-binary=:all:', '--platform', 'win_amd64', '--implementation', 'cp', '--python-version',
            '3.14', '--abi', 'cp314', '--find-links', wheels, '--target', runtime/'Lib/site-packages',
            '--no-compile', '--require-hashes', *locks]
    subprocess.run(args + (['--no-index'] if offline else []), check=True)
    # pip can install host-specific launchers. Only the embedded interpreter is invoked.
    site = runtime/'Lib/site-packages'
    for extra in [site/'bin', site/'Scripts', *site.glob('*/tests')]:
        if extra.is_dir():
            shutil.rmtree(extra)
    # Exclude nested numeric library test fixtures from the installer.
    for folder in sorted(site.rglob('tests'), reverse=True):
        if folder.is_dir():
            shutil.rmtree(folder)
    app = dest/'app'
    copy_assets(app)
    if reading:
        bundle_translation(app, offline)
    for module in PYTHON_SOURCES:
        shutil.copyfile(python_source_path(module), app/(module+'.py'))
    (app/'desktop').mkdir()
    shutil.copyfile(HERE.parent/'backend.py', app/'desktop/backend.py')


def uninstaller(work, dest):
    # Delete only the files in this release, never a user directory recursively.
    paths = list(dest.rglob('*'))
    commands = []
    for p in sorted(paths, key=lambda p: -len(p.parts)):
        rel = str(PureWindowsPath(p.relative_to(dest)))
        if any(c in rel for c in '$"\r\n') or p.is_symlink() or len(rel) > 190:
            raise RuntimeError('Invalid package member: ' + rel)
        commands.append(('RMDir' if p.is_dir() else 'Delete') + ' "$INSTDIR\\' + rel + '"')
    (work/'uninstall-files.nsh').write_text('\n'.join(commands) + '\n', encoding='utf-8-sig')


def build(offline=False, shell_only=False, reading=False):
    CACHE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as tmp:
        work = Path(tmp)
        dest = work / 'payload'
        dest.mkdir()
        compile_shell(work, dest)
        if shell_only:
            print('Compiled x64 desktop shell')
            return
        embed(dest, offline, reading)
        uninstaller(work, dest)
        for name in ('Study.ico', 'setup.nsi'):
            shutil.copyfile(HERE/name, work/name)
        flag = '/' if os.name == 'nt' else '-'
        subprocess.run(['makensis', flag+'V2', flag+'DVERSION='+VERSION, 'setup.nsi'], cwd=work, check=True)
        setup = work/'AI-Xue-Setup.exe'
        if setup.read_bytes()[:2] != b'MZ' or setup.stat().st_size < 10000000:
            raise RuntimeError('Incomplete NSIS installer')
        result = OUT/f'AI-Xue-{VERSION}-Windows-x64.exe'
        setup.replace(result)
        target = OUT/'windows-x64'
        if target.exists():
            shutil.rmtree(target)
        dest.rename(target)
        print('Compiled', result.name, checksum(result))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--offline', action='store_true', help='use local wheels in desktop/build/deps/win-wheels')
    parser.add_argument('--shell-only', action='store_true')
    parser.add_argument('--reading', action='store_true', help='bundle offline English/Chinese translation')
    build(**vars(parser.parse_args()))
